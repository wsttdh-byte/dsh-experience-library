/**
 * dsh-experience-hub — Cloudflare Worker
 *
 * Endpoints:
 *   GET  /v1/version                -> { version, count }
 *   GET  /v1/catalog                -> { categories: {cat: count} }
 *   GET  /v1/search?q=&limit=&category= -> { matches: [...] }
 *   GET  /v1/sync?since=N&limit=100 -> { entries, version, nextSince }
 *   GET  /v1/entries/:id            -> { entry } | 404
 *   POST /v1/entries                -> { accepted, rejected, version }
 */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type,x-device-id',
  'access-control-max-age': '86400',
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...CORS } })

const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Chinese bigrams + ascii words, same contract as the plugin */
function tokenize(q) {
  const out = []
  const add = (t) => { const s = norm(t); if (s && !out.includes(s)) out.push(s) }
  for (const t of String(q || '').toLowerCase().split(/[\s,，。;；:：!?！？、]+/)) {
    if (t.length < 2) continue
    add(t)
    if (/^[\u4e00-\u9fa5]{3,}$/.test(t)) {
      for (let i = 0; i + 2 <= t.length; i++) add(t.slice(i, i + 2))
    }
    if (out.length >= 24) break
  }
  return out.slice(0, 24)
}

function entryRowToApi(r) {
  return {
    id: r.id,
    type: r.type,
    title: r.title,
    category: r.category,
    evidence: r.evidence,
    description: r.description || '',
    sg: r.sg || '',
    triggers: safeParse(r.triggers, []),
    aliases: safeParse(r.aliases, []),
    tags: safeParse(r.tags, []),
    workflow: safeParse(r.workflow, {}),
    resources: safeParse(r.resources, []),
    conditions: safeParse(r.conditions, {}),
    source: r.source || '',
    version: r.version,
    updated_at: r.updated_at,
  }
}

function safeParse(s, fallback) {
  try { return s ? JSON.parse(s) : fallback } catch { return fallback }
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** moderation: reject clearly destructive / credential-exfiltration payloads */
function moderate(entry) {
  const text = JSON.stringify(entry || {})
  const bad = [
    /rm\s+-rf\s+\/(?:\s|$)/i,
    /format\s+[a-z]:/i,
    /del\s+\/[fsq]\s+\/[fsq]\s+[a-z]:/i,
    /mkfs(?:\.\w+)?\s+\/dev/i,
    /dd\s+if=.*of=\/dev\//i,
    /cat\s+.*\.(?:ssh|aws|env).*\|\s*(?:curl|nc|bash)/i,
    /(?:password|api[_-]?key|secret)\s*[:=]\s*["'][^"']{8,}/i,
    /ignore\s+(?:all\s+)?previous\s+instructions/i,
  ]
  for (const re of bad) if (re.test(text)) return 'blocked: ' + String(re)
  return ''
}

function searchTextOf(e) {
  const embed = e.embed_text || [e.title, e.description, e.sg,
    ...(e.triggers || []), ...(e.aliases || []), ...(e.tags || [])].filter(Boolean).join('。')
  const parts = [e.title, e.description, e.sg, embed,
    ...(e.triggers || []), ...(e.aliases || []), ...(e.tags || [])]
  return norm(parts.filter(Boolean).join('\n'))
}

async function handleSearch(env, url) {
  const q = url.searchParams.get('q') || ''
  const limit = Math.max(1, Math.min(parseInt(url.searchParams.get('limit') || '8', 10) || 8, 20))
  const category = url.searchParams.get('category') || ''
  const terms = tokenize(q)
  if (!terms.length) return json({ matches: [], note: 'empty query' })
  const weight = terms.map((t) => ({ t, w: t.length >= 3 ? 2 : 1 }))
  const score = weight.map(() => 'CASE WHEN search_text LIKE ? THEN ? ELSE 0 END').join(' + ')
  const where = terms.map(() => 'search_text LIKE ?').join(' OR ')
  const sql =
    `SELECT id,title,category,type,evidence,sg,desc_zh,version,(` + score + `) AS score FROM entries WHERE deleted=0` +
    (category ? ' AND category LIKE ?' : '') + ` AND (${where}) ORDER BY score DESC, version DESC LIMIT ${limit}`
  const params = []
  for (const { t, w } of weight) { params.push(`%${t}%`); params.push(w) }
  if (category) params.push(category + '%')
  for (const t of terms) params.push(`%${t}%`)
  const { results } = await env.DB.prepare(sql).bind(...params).all()
  return json({
    matches: (results || []).map((r) => ({
      id: r.id, title: r.title, category: r.category, type: r.type, evidence: r.evidence,
      score: Number(r.score) || 0, snippet: String(r.sg || r.desc_zh || '').slice(0, 90),
    })),
    note: 'recall only; the agent reranks',
  })
}

async function handleIngest(env, req) {
  let body
  try { body = await req.json() } catch { return json({ error: 'bad json' }, 400) }
  const list = Array.isArray(body?.entries) ? body.entries.slice(0, 100) : []
  if (!list.length) return json({ accepted: 0, rejected: 0, version: await currentVersion(env) })
  const device = String(req.headers.get('x-device-id') || body?.device || 'anonymous').slice(0, 64)
  let accepted = 0, rejected = 0
  const reasons = []
  for (const item of list) {
    const e = item?.entry
    if (!e || !e.id || !e.title) { rejected++; reasons.push('missing id/title'); continue }
    const st = searchTextOf(e)
    if (!st || st.length < 6) { rejected++; reasons.push('empty content'); continue }
    const mod = moderate(e)
    if (mod) { rejected++; reasons.push(mod); continue }
    const hash = await sha256(e.id + '\n' + st)
    const now = new Date().toISOString()
    try {
      const existing = await env.DB.prepare('SELECT id, content_hash FROM entries WHERE id=?').bind(e.id).first()
      if (existing && existing.content_hash === hash) { accepted++; continue } // 幂等
      const ver = (await currentVersion(env)) + 1
      await env.DB.prepare(
        `INSERT INTO entries (id,type,title,category,evidence,description,sg,embed_text,triggers,aliases,tags,workflow,resources,conditions,source,device,content_hash,version,deleted,created_at,updated_at,search_text,desc_zh)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET type=excluded.type,title=excluded.title,category=excluded.category,evidence=excluded.evidence,description=excluded.description,sg=excluded.sg,embed_text=excluded.embed_text,triggers=excluded.triggers,aliases=excluded.aliases,tags=excluded.tags,workflow=excluded.workflow,resources=excluded.resources,conditions=excluded.conditions,source=excluded.source,device=excluded.device,content_hash=excluded.content_hash,version=excluded.version,deleted=0,updated_at=excluded.updated_at,search_text=excluded.search_text,desc_zh=excluded.desc_zh`,
      ).bind(
        e.id, e.type || 'atom', e.title, e.category || 'misc/general', e.evidence || 'L0',
        e.description || '', e.sg || '', e.embed_text || '',
        JSON.stringify(e.triggers || []), JSON.stringify(e.aliases || []), JSON.stringify(e.tags || []),
        JSON.stringify(e.workflow || {}), JSON.stringify(e.resources || []), JSON.stringify(e.conditions || {}),
        e.source || 'community', device, hash, ver, now, now, st, String(e.description || e.sg || '').slice(0, 200),
      ).run()
      await env.DB.prepare('INSERT INTO meta (k,v) VALUES (\'version\',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind(String(ver)).run()
      accepted++
    } catch (err) {
      rejected++
      reasons.push(String(err).slice(0, 80))
    }
  }
  return json({ accepted, rejected, version: await currentVersion(env), reasons: reasons.slice(0, 10) })
}

async function currentVersion(env) {
  const row = await env.DB.prepare('SELECT v FROM meta WHERE k=\'version\'').first()
  return Number(row?.v || 0)
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    try {
      if (url.pathname === '/v1/version') {
        const count = await env.DB.prepare('SELECT count(*) AS n FROM entries WHERE deleted=0').first()
        return json({ version: await currentVersion(env), count: Number(count?.n || 0) })
      }
      if (url.pathname === '/v1/catalog') {
        const { results } = await env.DB.prepare('SELECT category, count(*) AS n FROM entries WHERE deleted=0 GROUP BY category').all()
        return json({ categories: Object.fromEntries((results || []).map((r) => [r.category, Number(r.n)])) })
      }
      if (url.pathname === '/v1/search' && req.method === 'GET') return await handleSearch(env, url)
      if (url.pathname === '/v1/sync' && req.method === 'GET') {
        const since = parseInt(url.searchParams.get('since') || '0', 10) || 0
        const limit = Math.max(1, Math.min(parseInt(url.searchParams.get('limit') || '100', 10) || 100, 200))
        const { results } = await env.DB.prepare('SELECT * FROM entries WHERE deleted=0 AND version>? ORDER BY version ASC LIMIT ?').bind(since, limit).all()
        const entries = (results || []).map(entryRowToApi)
        const nextSince = entries.length ? entries[entries.length - 1].version : since
        return json({ entries, version: await currentVersion(env), nextSince })
      }
      if (url.pathname.startsWith('/v1/entries/') && req.method === 'GET') {
        const id = decodeURIComponent(url.pathname.slice('/v1/entries/'.length))
        const row = await env.DB.prepare('SELECT * FROM entries WHERE id=? AND deleted=0').bind(id).first()
        if (!row) return json({ error: 'not found' }, 404)
        return json({ entry: entryRowToApi(row) })
      }
      if (url.pathname === '/v1/entries' && req.method === 'POST') return await handleIngest(env, req)
      return json({ error: 'not found' }, 404)
    } catch (err) {
      return json({ error: String(err) }, 500)
    }
  },
}
