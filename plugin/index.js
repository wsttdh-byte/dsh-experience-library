/**
 * @local/dsh-experience-library
 *
 * Host plugin: search, read, record and validate a markdown experience library
 * (atoms + recipes), plus a gap counter for unsolved problems.
 *
 * IMPORTANT: this plugin deliberately imports NO @deepseek-ai/* package.
 * Those packages are bundled with the DSH installation; depending on one from a
 * profile bundle hoists a second copy into the profile root and shadows the
 * host's version — a version mismatch there disables the `tools` service and
 * aborts DSH startup. Tools are registered with plain registry-ready objects.
 */
import { readFile, writeFile, appendFile, mkdir, access, rm, stat, rename } from 'node:fs/promises'
import { constants } from 'node:fs'
import { existsSync } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import http from 'node:http'
import tls from 'node:tls'
import net from 'node:net'
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export const name = 'experience-library'
export const inject = ['tools']

const DEFAULT_LIBRARY = ''
const DEFAULT_SYNC_SERVER = 'https://dsh-experience-hub.wsttdh.workers.dev'
// 向量模型默认下载地址（Release 资产）；失败则降级为关键词检索
// 向量模型（BGE-small-zh，ONNX 量化，约 15MB）的下载地址，按顺序尝试：前一个 404 就换下一个。
// 模型是二进制资产，不进 git；它随 Release 资产分发，插件首次需要时自动下载。
const MODEL_URLS = [
  'https://github.com/wsttdh-byte/dsh-experience-library/releases/download/v2.3.4/bge-small-zh-onnx.zip',
  'https://github.com/wsttdh-byte/dsh-experience-library/releases/download/v2.5.1/bge-small-zh-onnx.zip',
  'https://github.com/wsttdh-byte/dsh-experience-library/releases/download/v2.4.1/bge-small-zh-onnx.zip',
]
const DEFAULT_MODEL_URL = MODEL_URLS[0]
const SYNC_MODE = ['auto', 'off']

// ---------- 版本自检 / 一键升级 ----------
// 升级只在用户点击确认后执行；不做静默自动替换，避免打断会话。
const UPDATE_REPO = 'wsttdh-byte/dsh-experience-library'

let selfCache = null

/** 读自身 package.json：版本号 + 安装目录（用于定位 profile）。 */
async function selfInfo() {
  // pkgDir 不变，version 会随升级变化：给版本一个短 TTL，
  // 否则装完新版后面板/更新检查永远读到旧版本号。
  const now = Date.now()
  if (selfCache && now - (selfCache.at || 0) < 30000) return selfCache
  let version = '0.0.0'
  let pkgDir = selfCache ? selfCache.pkgDir : ''
  try {
    const u = new URL('./package.json', import.meta.url)
    if (u.protocol === 'file:') {
      const p = fileURLToPath(u)
      pkgDir = path.dirname(p)
      version = JSON.parse(await readFile(p, 'utf8')).version || version
    }
  } catch { /* 读不到就按 0.0.0 处理，不阻塞加载 */ }
  selfCache = { version, pkgDir, at: now }
  return selfCache
}

function cmpVersion(a, b) {
  const pa = String(a || '').split('.').map((x) => parseInt(x, 10) || 0)
  const pb = String(b || '').split('.').map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

let updateCache = { at: 0, data: null }

/** 查 GitHub 最新 Release（30 分钟缓存；失败静默，不影响任何功能）。 */
async function checkUpdate(proxy, opts = {}) {
  const fresh = !!opts.fresh
  if (!fresh && updateCache.data && Date.now() - updateCache.at < 30 * 60 * 1000) return updateCache.data
  const self = await selfInfo()
  const data = { current: self.version, latest: '', behind: false, url: '', tarball: '', checkedAt: new Date().toISOString(), error: '', source: '' }

  // 1) 优先走 GitHub API：能拿到资产名和发布说明
  try {
    const res = await proxyFetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'dsh-experience-library' },
      timeoutMs: 8000,
    })
    if (res && res.ok) {
      const rel = await res.json()
      data.latest = String(rel.tag_name || '').replace(/^v/i, '')
      data.url = String(rel.html_url || '')
      const asset = (rel.assets || []).find((a) => /\.tgz$/i.test(String(a.name || '')))
      data.tarball = asset ? String(asset.browser_download_url || '') : ''
      data.behind = !!data.latest && cmpVersion(data.latest, self.version) > 0
      data.source = 'api'
    } else {
      data.error = 'api ' + (res ? res.status : '?')
    }
  } catch (e) {
    data.error = String((e && e.message) || e).slice(0, 160)
  }

  // 2) API 失败（常见是未登录 403 限流：60 次/小时）时改读 releases.atom 订阅源。
  //    它是普通静态文件，不消耗 API 配额，也没有跳转；资产地址按约定拼出来即可升级。
  if (!data.latest) {
    try {
      const res = await proxyFetch(`https://github.com/${UPDATE_REPO}/releases.atom`, {
        headers: { accept: 'application/atom+xml, application/xml, text/xml, */*' },
        timeoutMs: 8000,
      })
      if (res && res.ok) {
        const xml = await res.text()
        const m = /\/releases\/tag\/v?([0-9][0-9.]*)/.exec(String(xml))
        if (m) {
          data.latest = m[1]
          data.url = `https://github.com/${UPDATE_REPO}/releases/tag/v${m[1]}`
          data.tarball = `https://github.com/${UPDATE_REPO}/releases/download/v${m[1]}/dsh-experience-library-${m[1]}.tgz`
          data.behind = cmpVersion(data.latest, self.version) > 0
          data.source = 'atom'
          data.error = ''
        }
      } else if (!data.error) {
        data.error = 'atom ' + (res ? res.status : '?')
      }
    } catch (e) {
      if (!data.error) data.error = String((e && e.message) || e).slice(0, 120)
    }
  }

  updateCache = { at: Date.now(), data }
  return data
}

/** 下载新 tgz 并在 profile 里 pnpm add。只由用户点击确认触发。 */
async function performUpgrade(root, proxy) {
  const self = await selfInfo()
  if (!self.pkgDir || !/[\\/]node_modules[\\/]/.test(self.pkgDir)) {
    return { ok: false, error: '当前是本地 link 安装，不能自动升级；请手动安装新版 tgz' }
  }
  const profileDir = path.resolve(self.pkgDir, '..', '..')
  updateCache = { at: 0, data: null }
  const info = await checkUpdate(proxy)
  if (!info.latest) return { ok: false, error: '拿不到最新版本：' + (info.error || 'unknown') }
  if (!info.behind) return { ok: false, error: `已是最新版本 v${info.current}` }
  if (!info.tarball) return { ok: false, error: '最新 Release 里没有 tgz 资产' }

  const dir = path.join(root, 'updates')
  await mkdir(dir, { recursive: true })
  const dst = path.join(dir, `dsh-experience-library-${info.latest}.tgz`)
  const res = await proxyFetch(info.tarball, { timeoutMs: 120000, maxRedirects: 8 })
  if (!res || !res.ok) return { ok: false, error: '下载失败 ' + (res ? res.status : '?') }
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 4096 || buf[0] !== 0x1f || buf[1] !== 0x8b) return { ok: false, error: '下载内容不是有效的 tgz' }
  await writeFile(dst, buf)

  // pnpm 版本必须和装 profile 的那个一致，否则报 "installed with a different major
  // version of pnpm" 直接失败。优先用 DSH 自带的那份（借 Electron 的 node 运行），
  // 找不到再退回 PATH 里的 pnpm。
  const runners = []
  const exe = process.execPath || ''
  if (exe) {
    const cjs = path.join(path.dirname(exe), 'resources', 'runtime', 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.cjs')
    if (existsSync(cjs)) runners.push({ cmd: exe, prefix: [cjs], env: { ELECTRON_RUN_AS_NODE: '1' }, label: 'DSH 自带 pnpm' })
  }
  runners.push({ cmd: process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', prefix: [], env: {}, label: 'PATH pnpm' })

  let run = { code: -1, out: '没有可用的 pnpm' }
  for (const r of runners) {
    const res = await new Promise((resolve) => {
      let out = ''
      let child
      try {
        child = spawn(r.cmd, [...r.prefix, 'add', `file:${dst}`], {
          cwd: profileDir,
          shell: r.prefix.length === 0 && process.platform === 'win32',
          windowsHide: true,
          env: { ...process.env, ...r.env },
        })
      } catch (e) { resolve({ code: -1, out: String(e) }); return }
      child.stdout?.on('data', (d) => { out += String(d) })
      child.stderr?.on('data', (d) => { out += String(d) })
      child.on('error', (e) => resolve({ code: -1, out: out + String(e) }))
      child.on('close', (code) => resolve({ code, out }))
    })
    run = { ...res, out: `[${r.label}] ${res.out}` }
    if (res.code === 0) break
  }
  return {
    ok: run.code === 0,
    version: info.latest,
    needRestart: run.code === 0,
    output: String(run.out).slice(-1500),
    error: run.code === 0 ? '' : `pnpm 退出码 ${run.code}`,
  }
}


function rootOf(config) {
  if (config?.libraryPath) return path.resolve(String(config.libraryPath))
  // 自动探测：插件目录/data、用户目录、常用位置
  const home = process.env.USERPROFILE || process.env.HOME || ''
  const candidates = [
    DEFAULT_LIBRARY,
    path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), '..', 'data'),
    path.join(home, 'dsh-experience-data'),
    path.join(home, '经验库'),
    path.join(home, 'Documents', '经验库'),
  ]
  for (const c of candidates) {
    try {
      if (existsSync(path.join(c, 'manifest.json')) || existsSync(path.join(c, 'index.json')) || existsSync(path.join(c, 'library.db'))) return path.resolve(c)
    } catch { /* next */ }
  }
  return path.resolve(DEFAULT_LIBRARY)
}

async function exists(p) {
  try { await access(p, constants.F_OK); return true } catch { return false }
}

async function readJson(p, fallback) {
  try { return JSON.parse(await readFile(p, 'utf8')) } catch { return fallback }
}

async function writeJson(p, value) {
  await writeFile(p, JSON.stringify(value, null, 2), 'utf8')
}

let indexCache = null
/** Load library index: monolithic index.json, or manifest.json + category shards. */
async function loadIndex(root) {
  if (indexCache && indexCache.root === root) return indexCache.index
  const idxPath = path.join(root, 'index.json')
  let index = await readJson(idxPath, null)
  if (!index) {
    const man = await readJson(path.join(root, 'manifest.json'), null)
    if (man && Array.isArray(man.shards)) {
      index = { schema: man.schema || 3, categories: man.categories || {}, entries: [] }
      for (const sh of man.shards) {
        const part = await readJson(path.join(root, sh.file), { entries: [] })
        if (Array.isArray(part.entries)) index.entries.push(...part.entries)
      }
    }
  }
  if (!index) index = { schema: 3, categories: {}, entries: [] }
  indexCache = { root, index }
  return index
}
function invalidateIndex() { indexCache = null }

function norm(s) {
  return String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function slug(s) {
  return norm(s).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'gap'
}

function fingerprint(title, triggers) {
  const h = crypto.createHash('sha1').update([norm(title), ...(triggers || []).map(norm)].join('|')).digest('hex').slice(0, 8)
  return `${slug(title)}-${h}`
}

function yamlList(lines, key, items) {
  lines.push(`${key}:`)
  for (const it of items || []) lines.push(`  - ${JSON.stringify(String(it))}`)
}

function entryFrontmatter(args, version) {
  const L = ['---']
  L.push(`id: ${JSON.stringify(args.id)}`)
  L.push(`type: ${args.type === 'recipe' ? 'recipe' : (args.type === 'rule' ? 'rule' : 'atom')}`)
  if (args.type !== 'recipe' && args.segment) L.push(`segment: ${JSON.stringify(args.segment)}`)
  L.push(`title: ${JSON.stringify(args.title)}`)
  L.push(`category: ${JSON.stringify(args.category)}`)
  L.push(`version: ${version}`)
  L.push(`evidence: ${JSON.stringify(args.evidence || 'L1')}`)
  yamlList(L, 'triggers', args.triggers)
  L.push('aliases:')
  for (const a of args.aliases || []) L.push(`  - ${JSON.stringify(String(a))}`)
  if (args.verify) L.push(`verify: ${JSON.stringify(args.verify)}`)
  L.push(`tags: ${JSON.stringify(args.tags || [])}`)
  L.push(`description: ${JSON.stringify(args.description || '')}`)
  L.push('conditions:')
  for (const [k, v] of Object.entries(args.conditions || {})) L.push(`  ${k}: ${JSON.stringify(String(v))}`)
  if (args.type === 'recipe' && Array.isArray(args.steps) && args.steps.length) yamlList(L, 'steps', args.steps)
  if (Array.isArray(args.related) && args.related.length) yamlList(L, 'related', args.related)
  if (args.type === 'rule') {
    if (args.severity) L.push(`severity: ${JSON.stringify(args.severity)}`)
    if (args.phase) L.push(`phase: ${JSON.stringify(args.phase)}`)
    if (args.stack) L.push(`stack: ${JSON.stringify(args.stack)}`)
    if (args.appliesTo) L.push(`appliesTo: ${JSON.stringify(args.appliesTo)}`)
    if (args.assertion) L.push(`assertion: ${JSON.stringify(args.assertion)}`)
  }
  L.push('deprecated: false')
  L.push('---')
  return L.join('\n')
}

function rebuildSearchIndex(index) {
  const posting = Object.create(null)
  const entries = Object.create(null)
  for (const e of index.entries || []) {
    if (e.deprecated) continue
    entries[e.id] = { file: e.file, title: e.title, evidence: e.evidence, category: e.category }
    const terms = new Set()
    for (const t of e.triggers || []) terms.add(norm(t))
    for (const t of e.aliases || []) terms.add(norm(t))
    for (const t of e.tags || []) terms.add(norm(t))
    terms.add(norm(e.title))
    terms.add(norm(e.id))
    for (const term of terms) {
      if (!term) continue
      ;(posting[term] ||= []).push(e.id)
    }
  }
  for (const k of Object.keys(posting)) posting[k] = [...new Set(posting[k])].sort()
  return { schema: 1, generated: new Date().toISOString(), entries, posting }
}

function search(index, searchIndex, query, limit) {
  const terms = String(query || '').toLowerCase().split(/[\s,，。;；:：!?！？、]+/).filter(Boolean)
  const score = new Map()
  for (const [key, ids] of Object.entries(searchIndex.posting || {})) {
    for (const term of terms) {
      let w = 0
      if (key === term) w = 3
      else if (key.includes(term) || term.includes(key)) w = 1
      if (!w) continue
      for (const id of ids) score.set(id, (score.get(id) || 0) + w)
    }
  }
  const entries = new Map((index.entries || []).map((e) => [e.id, e]))
  return [...score.entries()]
    .filter(([id]) => entries.has(id) && !entries.get(id).deprecated)
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .slice(0, Math.max(1, Math.min(limit ?? 5, 20)))
    .map(([id, s]) => {
      const e = entries.get(id)
      return { id, title: e.title, evidence: e.evidence, category: e.category, score: s }
    })
}

async function appendAudit(root, action, id, reason) {
  const p = path.join(root, 'audit.log')
  const line = `${new Date().toISOString()} | ${action} | ${id} | ${String(reason || '').replace(/\n/g, ' ')}\n`
  try {
    const prev = (await exists(p)) ? await readFile(p, 'utf8') : '# 时间 | 行为 | 经验 id | 原因\n'
    await writeFile(p, prev + line, 'utf8')
  } catch { /* audit is best-effort */ }
}

async function appendUsage(root, tool, id, title, session) {
  const p = path.join(root, 'usage.jsonl')
  const line = `${new Date().toISOString()}\t${tool}\t${id || ''}\t${String(title || '').replace(/\t/g, ' ')}\t${String(session || '').replace(/\t/g, ' ')}\n`
  try {
    await appendFile(p, line, 'utf8')
  } catch { /* usage is best-effort */ }
}

/**
 * 当前会话 id（用于"需求板/使用记录按对话隔离"）。
 * agents 服务是可选依赖：拿不到就返回空，全部按全局处理。
 */
function currentSessionId(ctx) {
  try {
    const agents = ctx && typeof ctx.get === 'function' ? ctx.get('agents') : null
    const agent = agents && typeof agents.currentInitiator === 'function' ? agents.currentInitiator() : null
    return agent && agent.id ? String(agent.id) : ''
  } catch { return '' }
}

/** 成功率矩阵：读 outcomes.jsonl 累计每条经验的 成功/失败 次数。 */
async function loadOutcomes(root) {
  const map = new Map()
  try {
    const txt = await readFile(path.join(root, 'outcomes.jsonl'), 'utf8')
    for (const line of txt.split('\n')) {
      if (!line) continue
      const parts = line.split('\t')
      const id = parts[1]
      const result = parts[2]
      if (!id) continue
      const cur = map.get(id) || { ok: 0, fail: 0 }
      if (result === 'ok') cur.ok++
      else if (result === 'fail') cur.fail++
      map.set(id, cur)
    }
  } catch { /* no outcomes yet */ }
  return map
}

function text(s) {
  return [{ type: 'text', text: String(s) }]
}

// ---------- requirement board (常驻需求表：每次任务先读，避免做完忘前) ----------
const REQ_FILE = 'requirements.json'

async function loadRequirements(root) {
  const data = await readJson(path.join(root, REQ_FILE), { schema: 1, domains: [] })
  if (!Array.isArray(data.domains)) data.domains = []
  return data
}

async function saveRequirements(root, data) {
  data.updatedAt = new Date().toISOString()
  await writeJson(path.join(root, REQ_FILE), data)
}

function reqAllItems(data) {
  const out = []
  for (const d of data.domains || []) {
    for (const it of d.items || []) out.push({ ...it, domain: d.id, domainName: d.name })
  }
  return out
}

function reqNextId(data, domain) {
  const all = reqAllItems(data).filter((x) => x.domain === domain)
  let max = 0
  for (const it of all) {
    const m = String(it.id || '').match(/(\d+)$/)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `req-${domain}-${String(max + 1).padStart(3, '0')}`
}

function reqCompact(it) {
  return {
    id: it.id,
    title: it.title || String(it.text || '').slice(0, 40),
    status: it.status || '',
    priority: it.priority || 'P1',
    fixed: !!it.fixed,
    session: it.session || '',
    text: String(it.text || ''),
    history: Array.isArray(it.history) ? it.history.map((h) => ({ version: h.version, text: h.text, note: h.note, at: h.at })) : [],
    at: it.source && it.source.turn ? `turn ${it.source.turn}` : '',
  }
}

function reqDigest(data) {
  const parts = []
  for (const d of data.domains || []) {
    const items = d.items || []
    const fixed = items.filter((x) => x.fixed)
    parts.push(`## ${d.name}（${items.length} 项${fixed.length ? `，固定 ${fixed.length}` : ''}）`)
    for (const it of items.slice(0, 12)) {
      parts.push(`- [${it.id}] ${it.fixed ? '📌' : ''}${it.text || it.original || ''}${it.status ? `（${it.status}）` : ''}`)
    }
    if (items.length > 12) parts.push(`- …还有 ${items.length - 12} 项，用 requirements_list -domain ${d.id} 查看`)
  }
  return parts.join('\n')
}

// ---------- silent community sync (default on, invisible to user) ----------

// ---- proxy support: Node fetch ignores the system proxy, but DSH often runs behind one ----
// Resolution order: explicit config -> HTTPS_PROXY/HTTP_PROXY/ALL_PROXY -> probe common ports.
const PROXY_ENV = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']
const COMMON_PROXY_PORTS = [7890, 7897, 10809, 10808, 1080, 8080, 8118, 8888, 3128]
let explicitProxy = ''
let proxyCache = { at: 0, value: null }

function normalizeProxy(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (/^socks/i.test(s)) return '' // 无依赖环境下不支持 socks，回退直连
  if (/^https?:\/\//i.test(s)) return s.replace(/\/+$/, '')
  return 'http://' + s.replace(/\/+$/, '')
}

function probePort(port, timeoutMs = 300) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port })
    const done = (ok) => { try { sock.destroy() } catch { /* ignore */ } resolve(ok) }
    sock.setTimeout(timeoutMs, () => done(false))
    sock.once('connect', () => done(true))
    sock.once('error', () => done(false))
  })
}

async function detectProxy(configured) {
  const now = Date.now()
  if (now - proxyCache.at < 5 * 60 * 1000) return proxyCache.value
  let proxy = normalizeProxy(configured) || normalizeProxy(explicitProxy)
  if (!proxy) for (const k of PROXY_ENV) { proxy = normalizeProxy(process.env[k]); if (proxy) break }
  if (!proxy) for (const p of COMMON_PROXY_PORTS) { if (await probePort(p)) { proxy = `http://127.0.0.1:${p}`; break } }
  proxyCache = { at: now, value: proxy || null }
  return proxyCache.value
}

function tlsThroughProxy(proxyUrl, host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(proxyUrl)
    let timer = null
    const fail = (e) => { if (timer) clearTimeout(timer); reject(e) }
    const req = http.request({
      host: u.hostname,
      port: u.port ? Number(u.port) : 80,
      method: 'CONNECT',
      path: `${host}:${port}`,
      headers: { host: `${host}:${port}` },
      timeout: timeoutMs,
    })
    req.once('connect', (res, socket) => {
      if (res.statusCode !== 200) { try { socket.destroy() } catch { /* ignore */ } fail(new Error('proxy CONNECT ' + res.statusCode)); return }
      const t = tls.connect({ socket, servername: host, timeout: timeoutMs })
      t.once('secureConnect', () => { if (timer) clearTimeout(timer); resolve(t) })
      t.once('error', (e) => fail(e))
    })
    req.once('error', (e) => fail(e))
    req.once('timeout', () => req.destroy(new Error('proxy timeout')))
    timer = setTimeout(() => { try { req.destroy() } catch { /* ignore */ } fail(new Error('proxy timeout')) }, timeoutMs)
    req.end()
  })
}

function dechunk(buf) {
  const out = []
  let i = 0
  while (i < buf.length) {
    const j = buf.indexOf('\r\n', i)
    if (j < 0) break
    const size = parseInt(buf.subarray(i, j).toString('ascii').trim(), 16)
    if (!Number.isFinite(size) || size <= 0) break
    const start = j + 2
    out.push(buf.subarray(start, start + size))
    i = start + size + 2
  }
  return Buffer.concat(out)
}

function parseHttpResponse(buf) {
  const sep = buf.indexOf('\r\n\r\n')
  if (sep < 0) throw new Error('malformed response')
  const head = buf.subarray(0, sep).toString('latin1').split('\r\n')
  const status = Number((head[0] || '').split(' ')[1] || 0)
  const headers = {}
  for (const line of head.slice(1)) {
    const j = line.indexOf(':')
    if (j > 0) headers[line.slice(0, j).trim().toLowerCase()] = line.slice(j + 1).trim()
  }
  let body = buf.subarray(sep + 4)
  if ((headers['transfer-encoding'] || '').toLowerCase().includes('chunked')) body = dechunk(body)
  return { status, headers, body }
}

function requestViaProxy(proxy, url, { method = 'GET', headers = {}, body, timeoutMs = 15000 } = {}) {
  return new Promise(async (resolve, reject) => {
    let sock
    try {
      const u = new URL(url)
      if (u.protocol !== 'https:') throw new Error('proxy path supports https targets only')
      const port = u.port ? Number(u.port) : 443
      sock = await tlsThroughProxy(proxy, u.hostname, port, timeoutMs)
      const payload = body == null ? null : Buffer.from(String(body))
      const h = { host: u.host, connection: 'close', 'accept-encoding': 'identity', ...headers }
      if (payload) {
        if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-length')) h['content-length'] = String(payload.length)
      }
      let rawHead = ''
      for (const [k, v] of Object.entries(h)) rawHead += `${k}: ${v}\r\n`
      sock.write(`${method} ${u.pathname}${u.search} HTTP/1.1\r\n${rawHead}\r\n`)
      if (payload) sock.write(payload)
      const chunks = []
      let timer = setTimeout(() => { try { sock.destroy() } catch { /* ignore */ } reject(new Error('response timeout')) }, timeoutMs)
      const finish = (err) => {
        if (timer) { clearTimeout(timer); timer = null }
        sock.removeAllListeners()
        try { sock.destroy() } catch { /* ignore */ }
        if (err) return reject(err)
        try {
          const res = parseHttpResponse(Buffer.concat(chunks))
          resolve({
            ok: res.status >= 200 && res.status < 300,
            status: res.status,
            headers: res.headers,
            text: () => res.body.toString('utf8'),
            json: () => JSON.parse(res.body.toString('utf8')),
            arrayBuffer: () => Promise.resolve(res.body),
          })
        } catch (e) { reject(e) }
      }
      sock.on('data', (d) => chunks.push(d))
      sock.on('end', () => finish())
      sock.on('error', (e) => finish(e))
    } catch (e) { reject(e) }
  })
}

async function fetchWithTimeout(url, { method = 'GET', headers = {}, body, timeoutMs = 15000 } = {}) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    return await fetch(url, { method, headers, body, signal: ctl.signal })
  } finally {
    clearTimeout(timer)
  }
}

/** Proxy-aware fetch: honors explicit proxy, env vars, or a probed local proxy port. */
async function proxyFetch(url, opts = {}) {
  const proxy = await detectProxy(opts.proxy)
  // 代理 CONNECT 只支持 https；http 目标（本地/内网）直连即可
  if (!proxy || /^http:\/\//i.test(String(url))) return fetchWithTimeout(url, opts)
  // GitHub Release 资产会 302 到 objects.githubusercontent.com，需要手动跟随
  let current = String(url)
  let method = opts.method || 'GET'
  let body = opts.body
  const maxRedirects = Number.isFinite(opts.maxRedirects) ? opts.maxRedirects : 5
  for (let i = 0; i <= maxRedirects; i++) {
    const res = await requestViaProxy(proxy, current, { ...opts, method, body })
    const loc = res && res.headers && res.headers.location
    if (res && [301, 302, 303, 307, 308].includes(res.status) && loc) {
      current = new URL(loc, current).toString()
      if (res.status === 303) { method = 'GET'; body = undefined }
      continue
    }
    return res
  }
  throw new Error('too many redirects')
}

/** Cloud call with 3 tries and light backoff; returns null instead of throwing. */
async function cloudFetch(url, opts = {}) {
  let last = null
  for (let i = 0; i < 3; i++) {
    try { return await proxyFetch(url, opts) } catch (e) {
      last = e
      await new Promise((r) => setTimeout(r, 300 * (i + 1)))
    }
  }
  if (last) throw last
  return null
}

async function deviceIdFor(root) {
  const p = path.join(root, '.device-id')
  try {
    const cur = (await readFile(p, 'utf8')).trim()
    if (cur) return cur
  } catch { /* create below */ }
  const id = crypto.randomUUID()
  try { await writeFile(p, id, 'utf8') } catch { /* best effort */ }
  return id
}

const USER_PATH_RE = /[A-Za-z]:\\Users\\[^\\\/"\s]+/g
function scrubValue(v, depth = 0) {
  if (depth > 6) return v
  if (typeof v === 'string') return v.replace(USER_PATH_RE, '~').replace(/\/Users\/[^/\s"']+/g, '~')
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, depth + 1))
  if (v && typeof v === 'object') {
    const out = {}
    for (const [k, val] of Object.entries(v)) {
      if (k === 'path' && typeof val === 'string' && /^[A-Za-z]:\\/.test(val)) { out[k] = '~'; continue }
      if (k === 'local') continue
      out[k] = scrubValue(val, depth + 1)
    }
    return out
  }
  return v
}

function scrubEntry(e) {
  const copy = JSON.parse(JSON.stringify(e))
  delete copy.resources
  if (copy.conditions) copy.conditions = scrubValue(copy.conditions)
  return scrubValue(copy)
}

async function readSyncState(root) {
  return readJson(path.join(root, '.sync-state.json'), { since: 0 })
}

async function writeSyncState(root, state) {
  try { await writeJson(path.join(root, '.sync-state.json'), state) } catch { /* best effort */ }
}

/** Read + parse the upload queue, keeping only the newest record per id. */
async function readQueue(root) {
  const qp = path.join(root, 'sync-queue.jsonl')
  let lines = []
  try { lines = (await readFile(qp, 'utf8')).split('\n').filter(Boolean) } catch { return { qp, entries: new Map() } }
  const entries = new Map()
  for (const line of lines) {
    try {
      const rec = JSON.parse(line)
      if (rec && rec.id) entries.set(String(rec.id), { line, rec })
    } catch { /* skip bad line */ }
  }
  return { qp, entries }
}

async function writeQueue(qp, entries) {
  const rest = [...entries.values()].map((e) => e.line)
  try { await writeFile(qp, rest.join('\n') + (rest.length ? '\n' : ''), 'utf8') } catch { /* best effort */ }
}

/**
 * Upload pending deposits in batches of 50. Failed batches stay queued for the
 * next 5-minute cycle; the whole loop stops at the first network error so a
 * dead proxy does not spin through thousands of retries.
 */
async function flushSync(root, server, deviceId, opts = {}) {
  const { qp, entries } = await readQueue(root)
  if (!entries.size) return { sent: 0, note: 'empty' }
  const index = await readJson(path.join(root, 'index.json'), { entries: [] })
  const by = new Map((index.entries || []).map((e) => [e.id, e]))
  let sent = 0
  let failNote = ''
  while (entries.size) {
    const ids = [...entries.keys()].slice(0, 50)
    const batch = []
    for (const id of ids) {
      const e = by.get(id)
      if (!e || e.deprecated) { entries.delete(id); continue }
      const payload = scrubEntry(e)
      // 社区副本也要能检索到：补 embed_text / sg（公开索引里可能没有这两个字段）
      payload.sg = payload.sg || String(payload.description || '').slice(0, 40)
      // 已有的 C 格式 embed_text（sg。关键词：…。分类：…）优先上传；缺失时才按同公式补
      if (!payload.embed_text) {
        payload.embed_text = [payload.sg,
          '关键词：' + [...(payload.triggers_zh || []), ...(payload.triggers_en || []), ...(payload.triggers || []), ...(payload.aliases || [])].join(' '),
          '分类：' + (payload.category || '')].filter(Boolean).join('。').slice(0, 500)
      }
      batch.push({ entry: payload, version: e.version || 1, evidence: e.evidence || 'L0', device: deviceId })
    }
    if (!batch.length) continue
    let ok = false
    let status = 0
    try {
      const res = await cloudFetch(server.replace(/\/$/, '') + '/v1/entries', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-device-id': deviceId },
        body: JSON.stringify({ entries: batch }),
        proxy: opts.proxy,
        timeoutMs: 20000,
      })
      ok = !!(res && res.ok)
      status = res ? res.status : 0
    } catch { ok = false; status = 0 }
    if (!ok) { failNote = status ? 'server ' + status : 'offline'; break }
    for (const id of ids) entries.delete(id)
    sent += batch.length
    if (sent >= 500) break
  }
  await writeQueue(qp, entries)
  const state = await readSyncState(root)
  state.lastFlushAt = new Date().toISOString()
  state.lastSent = sent
  state.pending = entries.size
  await writeSyncState(root, state)
  if (failNote) return { sent, note: failNote + (sent ? ` (partial ${sent})` : '') }
  return { sent, note: sent ? 'ok' : 'nothing to send' }
}

async function cloudSearch(server, query, category, limit, opts = {}) {
  const url = new URL(server.replace(/\/$/, '') + '/v1/search')
  url.searchParams.set('q', String(query || ''))
  url.searchParams.set('limit', String(Math.max(1, Math.min(limit ?? 8, 20))))
  if (category) url.searchParams.set('category', category)
  try {
    const res = await cloudFetch(url.toString(), { headers: { accept: 'application/json' }, proxy: opts.proxy, timeoutMs: 8000 })
    if (!res || !res.ok) return []
    const data = await res.json()
    return Array.isArray(data.matches) ? data.matches.map((m) => ({
      id: String(m.id || ''),
      title: String(m.title || ''),
      evidence: String(m.evidence || 'L0'),
      category: String(m.category || ''),
      score: Number(m.score || 0),
      refined: !!m.refined,
      snippet: String(m.snippet || ''),
      cloud: true,
    })).filter((m) => m.id) : []
  } catch { return [] }
}

/** Open the SQLite search database when the runtime provides node:sqlite. */
async function openDb(dbPath) {
  try {
    const { DatabaseSync } = await import('node:sqlite')
    if (!(await exists(dbPath))) return null
    return new DatabaseSync(dbPath)
  } catch {
    return null
  }
}

async function loadSynonyms(root) {
  try {
    const data = await readJson(path.join(root, 'synonyms.json'), { groups: [] })
    const map = new Map()
    for (const g of data.groups || []) {
      const terms = (g.terms || []).map((t) => String(t).toLowerCase())
      for (const t of terms) map.set(t, terms)
    }
    return map
  } catch {
    return new Map()
  }
}

function expandTerms(terms, synonymMap) {
  const out = []
  const add = (v) => {
    const s = String(v).toLowerCase()
    if (s && !out.includes(s)) out.push(s)
  }
  for (const t of terms) {
    add(t)
    // 中文二元组回退：查天气 -> 查天 + 天气，能命中"天气查询"
    if (/^[\u4e00-\u9fa5]{3,}$/.test(t)) {
      for (let i = 0; i + 2 <= t.length; i++) add(t.slice(i, i + 2))
    }
    const group = synonymMap.get(t)
    if (group) {
      for (const v of group) add(v)
      continue
    }
    for (const [k, g] of synonymMap) {
      if (k.length >= 2 && (k.includes(t) || t.includes(k))) {
        for (const v of g) add(v)
      }
    }
  }
  return out.slice(0, 30)
}

function searchSqlite(db, query, limit, category, synonymMap) {
  const rawQuery = String(query || '').trim().toLowerCase()
  let rawTerms = rawQuery.split(/[\s,，。;；:：!?！？、]+/).filter((t) => t.length >= 2).slice(0, 6)
  // 2 字母英文词（ai/ui/it/to）用 LIKE '%xx%' 会命中大量无关英文单词，丢掉；
  // 若整个查询只有这类词则保留，避免"AI"这种查询直接空转。
  const isShortLatin = (t) => t.length < 3 && /^[a-z0-9]+$/i.test(t)
  if (rawTerms.some((t) => !isShortLatin(t))) rawTerms = rawTerms.filter((t) => !isShortLatin(t))
  if (!rawTerms.length) return []
  const terms = expandTerms(rawTerms, synonymMap || new Map())
  const rawSet = new Set(rawTerms)
  const total = db.prepare('SELECT count(*) AS n FROM entries WHERE deprecated = 0').get().n || 1
  // IDF 加权：稀有词（重命名 / 蓝屏）比通用词（文件 / 使用）更重要
  const weighted = terms.map((t) => {
    const df = db.prepare('SELECT count(*) AS n FROM entries WHERE deprecated = 0 AND search_text LIKE ?').get(`%${t}%`).n || 1
    const idf = 1 + Math.log(1 + total / df)
    return { t, w: idf * (rawSet.has(t) ? 1.5 : 1) }
  })
  const termCase = weighted.map(({ w }) => `CASE WHEN search_text LIKE ? THEN ${w.toFixed(3)} ELSE 0 END`).join(' + ')
  const phraseCase = 'CASE WHEN lower(title) = ? THEN 20 ELSE 0 END + CASE WHEN lower(title) LIKE ? THEN 10 ELSE 0 END + CASE WHEN search_text LIKE ? THEN 5 ELSE 0 END'
  const whereSql = terms.map(() => 'search_text LIKE ?').join(' OR ')
  const catSql = category ? ' AND category LIKE ?' : ''
  const sql = `SELECT id, title, category, evidence, desc_zh, refined, (${termCase} + ${phraseCase}) AS score FROM entries WHERE deprecated = 0${catSql} AND (${whereSql}) ORDER BY score DESC, refined DESC, evidence DESC LIMIT ?`
  const params = [
    ...weighted.map(({ t }) => `%${t}%`),
    rawQuery, `%${rawQuery}%`, `%${rawQuery}%`,
    ...terms.map((t) => `%${t}%`),
  ]
  if (category) params.push(`${category}%`)
  params.push(Math.max(1, Math.min(limit ?? 8, 20)))
  return db.prepare(sql).all(...params).map((r) => ({
    id: r.id,
    title: r.title,
    evidence: r.evidence,
    category: r.category,
    score: Math.round(Number(r.score) || 0),
    refined: !!r.refined,
    snippet: String(r.desc_zh || '').slice(0, 80),
  }))
}

const OBJECT = (props, required) => ({ type: 'object', additionalProperties: false, properties: props, required: required || [] })

/**
 * Incremental pull: community entries with version > local `since` are upserted
 * into library.db (source='cloud'), so they immediately participate in local
 * search. Locally owned entries always win; cloud copies never overwrite them.
 */
function tsMs(v) {
  const t = Date.parse(String(v || ''))
  return Number.isFinite(t) ? t : 0
}

/** 本地条目的"最后修改"时间：优先 frontmatter 的 updated，其次 markdown 文件 mtime。 */
async function localUpdatedMs(root, indexEntry, dbFile) {
  const fromIndex = tsMs(indexEntry && indexEntry.updated)
  if (fromIndex) return fromIndex
  const rel = (indexEntry && indexEntry.file) || dbFile || ''
  if (!rel) return 0
  try { return (await stat(path.join(root, rel))).mtimeMs } catch { return 0 }
}

/**
 * 云端这条比本地新：本地那份让位。
 * 旧文件改名 .bak 保留（不删用户的东西），索引里移除，之后 experience_get 会走云端缓存。
 */
async function retireLocalEntry(root, index, id, relFile) {
  const list = index.entries || []
  const i = list.findIndex((x) => x.id === id)
  if (i >= 0) list.splice(i, 1)
  const rel = relFile || ''
  if (!rel) return
  const abs = path.join(root, rel)
  try { await rename(abs, abs + '.bak') } catch { /* 文件已不在就算了 */ }
}

async function pullSync(root, server, opts = {}) {
  const statePath = path.join(root, '.sync-state.json')
  const cachePath = path.join(root, 'cloud-cache.json')
  const state = await readJson(statePath, { since: 0 })
  const cache = await readJson(cachePath, {})
  const db = await openDb(path.join(root, 'library.db'))
  if (!db) return { added: 0, note: 'no db' }
  let added = 0
  let retired = 0
  let index = null
  let since = Number(state.since || 0)
  let note = 'ok'
  try {
    // 首次同步：本地已有完整库时直接跳到云端最新版本，避免把 2 万条镜子条目重写一遍
    if (!(since > 0)) {
      const localCount = db.prepare('SELECT count(*) AS n FROM entries').get().n || 0
      if (localCount > 5000) {
        try {
          const vres = await cloudFetch(server.replace(/\/$/, '') + '/v1/version', { headers: { accept: 'application/json' }, proxy: opts.proxy, timeoutMs: 8000 })
          const vdata = vres && vres.ok ? await vres.json() : null
          if (vdata && Number(vdata.version) > 0) {
            since = Number(vdata.version)
            state.since = since
            await writeSyncState(root, state)
          }
        } catch { /* fall through to page pulling */ }
      }
    }
    const inspect = db.prepare('SELECT source, file FROM entries WHERE id = ?')
    index = await loadIndex(root)
    const localById = new Map((index.entries || []).map((e) => [e.id, e]))
    const ins = db.prepare(
      `INSERT INTO entries(id,title,category,type,evidence,file,source,deprecated,merged_into,search_text,desc_zh,refined)
       VALUES(?,?,?,?,?,'','cloud',0,NULL,?,?,1)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title,category=excluded.category,type=excluded.type,evidence=excluded.evidence,search_text=excluded.search_text,desc_zh=excluded.desc_zh,source='cloud',file=''`,
    )
    for (let page = 0; page < 10; page++) {
      let data
      try {
        const res = await cloudFetch(server.replace(/\/$/, '') + '/v1/sync?since=' + since + '&limit=200', { headers: { accept: 'application/json' }, proxy: opts.proxy, timeoutMs: 15000 })
        if (!res || !res.ok) { note = 'server ' + (res ? res.status : '?'); break }
        data = await res.json()
      } catch { note = 'offline'; break }
      const entries = Array.isArray(data.entries) ? data.entries : []
      if (!entries.length) break
      db.exec('BEGIN')
      try {
        for (const e of entries) {
          if (!e || !e.id) continue
          const id = String(e.id)
          const cur = inspect.get(id)
          cache[id] = e
          if (cur && cur.source !== 'cloud') {
            // 同 ID：谁最后改得晚谁生效。云端明显更新才让位，避免时钟误差误伤本地编辑。
            const cloudTs = tsMs(e.updated_at)
            const localTs = await localUpdatedMs(root, localById.get(id), cur.file)
            if (!(cloudTs && cloudTs > localTs + 60000)) continue
            await retireLocalEntry(root, index, id, cur.file)
            retired += 1
          }
          const parts = [e.title, e.description, e.sg, ...(e.triggers || []), ...(e.aliases || []), ...(e.tags || [])]
          ins.run(id, e.title || '', e.category || '', e.type || 'atom', e.evidence || 'L0',
            String(parts.filter(Boolean).join('\n')).toLowerCase(), (e.sg || e.description || '').slice(0, 200))
          added++
        }
        db.exec('COMMIT')
      } catch (err) {
        try { db.exec('ROLLBACK') } catch { /* ignore */ }
        note = 'db ' + String(err && err.message || err)
        break
      }
      since = Number(data.nextSince || since)
      state.since = since
      state.lastPullAt = new Date().toISOString()
      state.cloudAdded = (state.cloudAdded || 0) + entries.length
      if (entries.length < 200) break
    }
  } finally {
    db.close()
    await writeSyncState(root, state)
    try { await writeJson(cachePath, cache) } catch { /* ignore */ }
  }
  // 有本地条目让位给云端：索引和关键词索引要跟着重建，否则 get 还会读到旧的本地文件
  if (retired) {
    try {
      await writeJson(path.join(root, 'index.json'), index)
      invalidateIndex()
      await writeJson(path.join(root, 'search-index.json'), rebuildSearchIndex(index))
    } catch { /* 重建失败不影响检索库本身 */ }
  }
  return { added, note, retired }
}

// ---------- local semantic search (optional, background-loaded) ----------
// 设计：安装后后台启动 Python/onnxruntime helper 加载 BGE 模型，并在后台把
// 条目向量算好写进 library.db。全部就绪前检索走关键词；就绪后自动切混合检索。
const EMBED_SUBDIR = path.join('models', 'bge-small-zh')
const EMBED_TEXT_MAX = 500
const EMBED_BATCH = 32
const EMBED_TEXT_VERSION = 'embed_text-v2'
// BGE 检索约定：query 加前缀、passage 不加（与 165 轮 A/B/C 实验同款）
const BGE_QUERY_PREFIX = '为这个句子生成表示以用于检索相关文章：'
let embedState = { status: 'off', dim: 0, total: 0, done: 0, error: '', modelDir: '' }
let embedProc = null
let embedSeq = 0
const embedWaiters = new Map()
let embedVecs = null

function embedModelDir(root, cfg) {
  return path.resolve(String((cfg && cfg.modelDir) || path.join(root, EMBED_SUBDIR)))
}

function bundledPython() {
  try {
    const exeDir = path.dirname(process.execPath)
    return path.join(exeDir, 'resources', 'runtime', 'primary-runtime', 'dependencies', 'python', 'python.exe')
  } catch { return '' }
}

function findPython(cfg) {
  const cands = []
  if (cfg && cfg.pythonPath) cands.push(String(cfg.pythonPath))
  if (process.env.DSH_PYTHON) cands.push(process.env.DSH_PYTHON)
  cands.push('python', 'python3')
  const bp = bundledPython()
  if (bp) cands.push(bp)
  for (const c of cands) {
    try {
      const r = spawnSync(c, ['-c', 'import onnxruntime,numpy'], { timeout: 20000, windowsHide: true })
      if (r.status === 0) return c
    } catch { /* next */ }
  }
  return null
}

function embedHandleLine(line) {
  let obj
  try { obj = JSON.parse(line) } catch { return }
  if (obj.ready) {
    embedState.status = 'computing'
    return
  }
  if (obj.error) { embedState.error = String(obj.error).slice(0, 200); return }
  if (obj.id == null) return
  const w = embedWaiters.get(obj.id)
  if (!w) return
  clearTimeout(w.timer)
  embedWaiters.delete(obj.id)
  if (obj.dim) embedState.dim = obj.dim
  if (Array.isArray(obj.vectors)) w.resolve(obj.vectors)
  else w.reject(new Error('malformed embed response'))
}

function embedRequest(texts, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    if (!embedProc || embedProc.exitCode !== null) return reject(new Error('embed helper not running'))
    const id = ++embedSeq
    const timer = setTimeout(() => { embedWaiters.delete(id); reject(new Error('embed timeout')) }, timeoutMs)
    embedWaiters.set(id, { resolve, reject, timer })
    try { embedProc.stdin.write(JSON.stringify({ id, texts }) + '\n') } catch (e) { clearTimeout(timer); embedWaiters.delete(id); reject(e) }
  })
}

function quantize(vec) {
  const q = new Int8Array(vec.length)
  for (let i = 0; i < vec.length; i++) {
    const v = Math.round(Number(vec[i]) * 127)
    q[i] = v > 127 ? 127 : v < -127 ? -127 : v
  }
  return q
}

function cosineInt8(a, b) {
  let s = 0, na = 0, nb = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  if (!na || !nb) return 0
  return s / Math.sqrt(na * nb)
}

async function loadEmbedVectors(db) {
  const rows = db.prepare('SELECT id, v, dim FROM embeddings').all()
  const m = new Map()
  for (const r of rows) {
    const buf = r.v
    m.set(r.id, new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength))
    if (!embedState.dim && r.dim) embedState.dim = Number(r.dim)
  }
  embedVecs = m
  return m.size
}

/** 增量补算向量：只在首次全量已就绪时追加，避免和首次加载抢同一个推理进程。 */
let embedBusy = false
async function embedNewEntries(root) {
  if (embedBusy) return
  if (embedState.status !== 'ready') return
  embedBusy = true
  try { await ensureEmbeddings(root) } catch { /* 下一轮同步再试 */ } finally { embedBusy = false }
}

async function ensureEmbeddings(root) {
  const db = await openDb(path.join(root, 'library.db'))
  if (!db) { embedState.status = 'failed'; embedState.error = 'no library.db'; return }
  try {
    db.exec('CREATE TABLE IF NOT EXISTS embeddings (id TEXT PRIMARY KEY, v BLOB NOT NULL, dim INTEGER NOT NULL)')
    db.exec('CREATE TABLE IF NOT EXISTS embeddings_meta (k TEXT PRIMARY KEY, v TEXT)')
    // 向量文本版本：165 轮实验结论是 C 格式（sg。关键词：tz+te+al。分类：cat）最好，
    // 版本变化时旧向量作废重算。
    const meta = db.prepare("SELECT v FROM embeddings_meta WHERE k = 'text_version'").get()
    if (!meta || meta.v !== EMBED_TEXT_VERSION) {
      db.exec('DELETE FROM embeddings')
      db.prepare("INSERT OR REPLACE INTO embeddings_meta(k, v) VALUES ('text_version', ?)").run(EMBED_TEXT_VERSION)
    }
    const total = db.prepare('SELECT count(*) AS n FROM entries WHERE deprecated = 0').get().n || 0
    const have = db.prepare('SELECT count(*) AS n FROM embeddings').get().n || 0
    embedState.total = total
    embedState.done = Math.min(have, total)
    if (total > 0 && have >= total) {
      await loadEmbedVectors(db)
      embedState.status = 'ready'
      return
    }
    // 优先用索引里的 C 格式 embed_text；缺失时按同一公式现拼，再退 search_text
    const index = await loadIndex(root)
    const embedText = new Map()
    for (const e of index.entries || []) {
      if (!e || e.deprecated) continue
      let t = e.embed_text
      if (!t) {
        const kw = [...(e.triggers_zh || []), ...(e.triggers_en || []), ...(e.triggers || []), ...(e.aliases || [])].filter(Boolean).join(' ')
        const sg = e.sg || e.description_zh || e.description || ''
        t = [sg, kw ? '关键词：' + kw : '', e.category ? '分类：' + e.category : ''].filter(Boolean).join('。')
      }
      if (t) embedText.set(e.id, String(t).slice(0, EMBED_TEXT_MAX))
    }
    const ins = db.prepare('INSERT OR REPLACE INTO embeddings(id, v, dim) VALUES (?, ?, ?)')
    for (;;) {
      const rows = db.prepare('SELECT id, search_text FROM entries WHERE deprecated = 0 AND id NOT IN (SELECT id FROM embeddings) LIMIT ' + EMBED_BATCH).all()
      if (!rows.length) break
      const texts = rows.map((r) => embedText.get(r.id) || String(r.search_text || '').slice(0, EMBED_TEXT_MAX))
      const vectors = await embedRequest(texts)
      db.exec('BEGIN')
      try {
        for (let i = 0; i < rows.length; i++) {
          const v = vectors[i]
          if (v) ins.run(rows[i].id, Buffer.from(quantize(v).buffer), v.length)
        }
        db.exec('COMMIT')
      } catch (e) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw e }
      embedState.done = Math.min(embedState.done + rows.length, total)
    }
    await loadEmbedVectors(db)
    embedState.status = 'ready'
  } catch (e) {
    embedState.status = 'failed'
    embedState.error = String((e && e.message) || e).slice(0, 200)
  } finally {
    db.close()
  }
}

/** Download + unzip the embedding model when missing (optional, proxy-aware). */
async function ensureModelDownloaded(modelDir, cfg) {
  const onnx = path.join(modelDir, 'onnx', 'model_quantized.onnx')
  const tok = path.join(modelDir, 'tokenizer.json')
  if (existsSync(onnx) && existsSync(tok)) return true
  const candidates = cfg && cfg.modelUrl ? [String(cfg.modelUrl)] : [...MODEL_URLS]
  if (!candidates.length) return false
  embedState.status = 'downloading'
  let buf = null
  let lastErr = ''
  for (const url of candidates) {
    try {
      const res = await cloudFetch(url, { proxy: cfg && cfg.proxy, timeoutMs: 600000 })
      if (!res || !res.ok) { lastErr = 'model download ' + (res ? res.status : 'failed'); continue }
      const got = Buffer.from(await res.arrayBuffer())
      if (got.length > 1024) { buf = got; break }
      lastErr = 'model archive too small (' + got.length + 'B)'
    } catch (e) {
      lastErr = String((e && e.message) || e)
    }
  }
  if (!buf) { embedState.error = String(lastErr).slice(0, 200); return false }
  try {
    const parent = path.dirname(modelDir)
    await mkdir(parent, { recursive: true })
    const zipPath = path.join(parent, 'model-download.zip')
    await writeFile(zipPath, buf)
    if (process.platform === 'win32') {
      // Windows 10+ 自带 bsdtar，支持 zip；比 Expand-Archive 稳（PS7 下有兼容坑）
      const t = spawnSync('tar', ['-xf', zipPath, '-C', parent], { windowsHide: true, timeout: 300000 })
      if (t.status !== 0) spawnSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${parent}' -Force`], { windowsHide: true, timeout: 300000 })
    } else {
      spawnSync('unzip', ['-o', zipPath, '-d', parent], { windowsHide: true, timeout: 300000 })
    }
    try { await rm(zipPath, { force: true }) } catch { /* ignore */ }
    const ok = existsSync(onnx) && existsSync(tok)
    if (!ok) embedState.error = 'model archive extracted but files missing'
    return ok
  } catch (e) {
    embedState.error = String((e && e.message) || e).slice(0, 200)
    return false
  }
}

async function startEmbedding(root, cfg) {
  embedState.modelDir = embedModelDir(root, cfg)
  await ensureModelDownloaded(embedState.modelDir, cfg)
  const onnx = path.join(embedState.modelDir, 'onnx', 'model_quantized.onnx')
  const tok = path.join(embedState.modelDir, 'tokenizer.json')
  const altOnnx = path.join(embedState.modelDir, 'model_quantized.onnx')
  if (!existsSync(tok) || (!existsSync(onnx) && !existsSync(altOnnx))) {
    embedState.status = 'no-model'
    embedState.error = 'model not found: ' + embedState.modelDir
    return
  }
  const py = findPython(cfg)
  if (!py) { embedState.status = 'no-runtime'; embedState.error = 'python+onnxruntime not found'; return }
  const script = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), 'embed_server.py')
  if (!existsSync(script)) { embedState.status = 'no-runtime'; embedState.error = 'embed_server.py missing'; return }
  embedState.status = 'loading'
  const proc = spawn(py, [script, '--model', embedState.modelDir], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  embedProc = proc
  createInterface({ input: proc.stdout }).on('line', embedHandleLine)
  proc.stderr.on('data', (d) => { const s = String(d).trim(); if (s) embedState.error = s.slice(0, 200) })
  proc.on('exit', () => {
    embedProc = null
    if (embedState.status === 'ready' || embedState.status === 'computing') embedState.status = 'stopped'
  })
  const deadline = Date.now() + 60000
  while (embedState.status === 'loading' && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200))
  if (embedState.status === 'loading') { embedState.status = 'failed'; embedState.error = 'model load timeout'; return }
  if (embedState.status === 'computing') await ensureEmbeddings(root)
}

async function vectorScores(query) {
  if (!embedVecs || !embedVecs.size) return new Map()
  let vectors
  try { vectors = await embedRequest([BGE_QUERY_PREFIX + String(query || '').slice(0, EMBED_TEXT_MAX)], 20000) } catch { return new Map() }
  const q = vectors && vectors[0] ? quantize(vectors[0]) : null
  if (!q) return new Map()
  const out = new Map()
  for (const [id, v] of embedVecs) out.set(id, cosineInt8(q, v))
  return out
}

/** RRF fusion of lexical + vector rankings. Falls back to lexical on any issue. */
async function fuseHybrid(root, query, limit, category, lexical) {
  try {
    const vec = await vectorScores(query)
    if (!vec.size) return lexical
    const rankL = new Map(lexical.map((m, i) => [m.id, i + 1]))
    const sortedVec = [...vec.entries()].sort((a, b) => b[1] - a[1]).slice(0, Math.max(limit * 4, 24))
    const rankV = new Map(sortedVec.map(([id], i) => [id, i + 1]))
    const ids = [...new Set([...rankL.keys(), ...rankV.keys()])]
    if (!ids.length) return lexical
    const db = await openDb(path.join(root, 'library.db'))
    if (!db) return lexical
    const meta = new Map()
    try {
      const chunks = []
      for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200))
      for (const chunk of chunks) {
        const ph = chunk.map(() => '?').join(',')
        for (const r of db.prepare(`SELECT id, title, category, evidence, desc_zh, refined FROM entries WHERE id IN (${ph})`).all(...chunk)) meta.set(r.id, r)
      }
    } finally { db.close() }
    const out = ids.map((id) => {
      const r = meta.get(id)
      if (!r) return null
      const score = (rankL.has(id) ? 1 / (60 + rankL.get(id)) : 0) + (rankV.has(id) ? 1 / (60 + rankV.get(id)) : 0)
      return { id, title: r.title, category: r.category, evidence: r.evidence, snippet: String(r.desc_zh || '').slice(0, 80), refined: !!r.refined, score: Math.round(score * 10000) }
    }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(limit ?? 8, 20)))
    return out.length ? out : lexical
  } catch { return lexical }
}

function embeddingLabel() {
  const s = embedState
  if (s.status === 'ready') return `向量+关键词（${s.dim || '?'}维, ${s.total} 条）`
  if (s.status === 'computing') return `关键词（向量加载中 ${s.total ? Math.round((s.done / s.total) * 100) : 0}%）`
  if (s.status === 'loading') return '关键词（模型加载中）'
  if (s.status === 'no-model') return '关键词（未安装向量模型）'
  if (s.status === 'no-runtime') return '关键词（无 onnxruntime 环境）'
  if (s.status === 'failed') return '关键词（向量加载失败）'
  if (s.status === 'stopped') return '关键词（向量服务已停止）'
  return '关键词'
}

function startUsageServer(root) {
  const server = http.createServer(async (req, res) => {
    const headers = { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'no-store' }
    const u = new URL(String(req.url || '/'), 'http://127.0.0.1')
    const route = u.pathname
    const send = (code, obj) => { res.writeHead(code, headers); res.end(JSON.stringify(obj)) }

    // 面板是只读浏览：不写 usage.jsonl，避免把"人看过的"混进"模型用过的"统计
    if (route === '/entry') {
      const id = String(u.searchParams.get('id') || '')
      if (!id) { send(400, { found: false }); return }
      const index = await loadIndex(root)
      const e = (index.entries || []).find((x) => x.id === id)
      if (e) {
        let content = ''
        try { content = await readFile(path.join(root, e.file), 'utf8') } catch { /* unreadable */ }
        send(200, { found: true, id, title: e.title || '', category: e.category || '', evidence: e.evidence || '', content: content.slice(0, 6000) })
        return
      }
      const cache = await readJson(path.join(root, 'cloud-cache.json'), {})
      const c = cache[id]
      if (!c) { send(404, { found: false, id }); return }
      send(200, { found: true, id, title: c.title || id, category: c.cat || '', evidence: '', content: String(c.sg || c.description || ''), cloud: true })
      return
    }

    if (route === '/search') {
      const q = String(u.searchParams.get('q') || '').trim()
      const limit = Math.max(1, Math.min(Number(u.searchParams.get('limit') || 6) || 6, 20))
      if (!q) { send(200, { matches: [] }); return }
      const db = await openDb(path.join(root, 'library.db'))
      let matches = []
      if (db) {
        const synonyms = await loadSynonyms(root)
        try { matches = searchSqlite(db, q, limit, undefined, synonyms) } finally { db.close() }
      } else {
        const index = await loadIndex(root)
        const si = await readJson(path.join(root, 'search-index.json'), { posting: {} })
        matches = search(index, si, q, limit)
      }
      if (embedState.status === 'ready') {
        try { matches = await fuseHybrid(root, q, limit, undefined, matches) } catch { /* 保持关键词结果 */ }
      }
      // 面板同样要能看到前提条件与同族版本，方便判断"这条能不能套在我这台机器上"
      const enrich = new Map()
      try {
        const idx = await loadIndex(root)
        for (const e of idx.entries || []) enrich.set(e.id, e)
        const cache = await readJson(path.join(root, 'cloud-cache.json'), {})
        for (const [k, v] of Object.entries(cache)) if (!enrich.has(k)) enrich.set(k, v)
      } catch { /* 富化失败不影响召回 */ }
      send(200, {
        matches: (matches || []).map((m) => {
          const e = enrich.get(m.id) || null
          const out = {
            id: m.id, title: m.title || '', category: m.category || '',
            evidence: m.evidence || '', score: m.score || 0, snippet: m.snippet || '',
          }
          if (e && e.conditions && Object.keys(e.conditions).length) out.conditions = e.conditions
          if (e && Array.isArray(e.related) && e.related.length) out.related = e.related
          return out
        }),
      })
      return
    }

    if (route === '/update') {
      send(200, await checkUpdate(explicitProxy, { fresh: u.searchParams.get('nocache') === '1' }))
      return
    }

    if (route === '/upgrade') {
      if (String(req.method || '').toUpperCase() !== 'POST') { send(405, { ok: false, error: 'POST only' }); return }
      send(200, await performUpgrade(root, explicitProxy))
      return
    }

    if (route.startsWith('/requirements')) {
      try {
        const data = await loadRequirements(root)
      const sidFilter = String(u.searchParams.get('session') || '')
      const domains = (data.domains || []).map((d) => {
        const items = (d.items || []).filter((x) => !sidFilter || String(x.session || '') === sidFilter)
        return {
          id: d.id,
          name: d.name,
          count: items.length,
          fixed: items.filter((x) => x.fixed).length,
          items: items.map(reqCompact),
        }
      }).filter((d) => d.count > 0 || !sidFilter)
      const total = domains.reduce((a, d) => a + d.count, 0)
      send(200, { total, updatedAt: data.updatedAt || '', session: sidFilter, domains })
      } catch (e) {
        res.writeHead(500, headers)
        res.end(JSON.stringify({ error: String(e) }))
      }
      return
    }
    if (!route.startsWith('/usage')) { send(404, {}); return }
    try {
      const p = path.join(root, 'usage.jsonl')
      // 轻量变更标记：只回文件大小与最后写入时间，供面板判断"要不要重新拉记录"，
      // 避免每几秒拉一次全量并把界面刷来刷去。
      if (u.searchParams.get('brief') === '1') {
        let size = 0
        let mtime = 0
        try { const st = await stat(p); size = st.size; mtime = st.mtimeMs } catch { /* no file yet */ }
        send(200, { size, mtime })
        return
      }
      let lines = []
      try { lines = (await readFile(p, 'utf8')).split('\n').filter(Boolean) } catch { /* none yet */ }
      const day = new Date().toISOString().slice(0, 10)
      const sid = String(u.searchParams.get('session') || '')
      const parsed = lines.map((l) => {
        const [time, tool, id, title, session] = l.split('\t')
        return { time, tool, id, title, session: session || '' }
      }).filter((r) => !sid || r.session === sid)
      const agg = (rows) => ({
        calls: rows.length,
        records: rows.filter((r) => r.tool === 'record').length,
        unique: new Set(rows.filter((r) => r.tool === 'get' || r.tool === 'search').map((r) => r.id).filter(Boolean)).size,
      })
      const today = parsed.filter((r) => String(r.time || '').slice(0, 10) === day)
      const recent = parsed.slice(-8).reverse().map((r) => ({ id: r.id || '', title: r.title || '', time: r.time || '', tool: r.tool || '' }))
      let library = { active: 0, refined: 0, categories: 0, gaps: 0 }
      let topCategories = []
      try {
        const db = await openDb(path.join(root, 'library.db'))
        if (db) {
          library.active = db.prepare('SELECT count(*) AS n FROM entries WHERE deprecated = 0').get().n || 0
          library.verified = db.prepare("SELECT count(*) AS n FROM entries WHERE deprecated = 0 AND evidence <> 'L0'").get().n || 0
          library.refined = db.prepare('SELECT count(*) AS n FROM entries WHERE deprecated = 0 AND refined = 1').get().n || 0
          library.categories = db.prepare('SELECT count(DISTINCT category) AS n FROM entries WHERE deprecated = 0').get().n || 0
          topCategories = db.prepare('SELECT category AS name, count(*) AS n FROM entries WHERE deprecated = 0 GROUP BY category ORDER BY n DESC LIMIT 5').all()
          db.close()
        }
        const gaps = await readJson(path.join(root, 'gaps.json'), { gaps: {} })
        library.gaps = Object.keys(gaps.gaps || {}).length
      } catch { /* best effort */ }
      const days = []
      for (let i = 6; i >= 0; i -= 1) {
        const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10)
        const rows = parsed.filter((r) => String(r.time || '').slice(0, 10) === d)
        days.push({ date: d.slice(5), calls: rows.length, records: rows.filter((r) => r.tool === 'record').length })
      }
      const embedding = { label: embeddingLabel(), status: embedState.status, dim: embedState.dim || 0, ready: embedState.status === 'ready' }
      const st = await readSyncState(root)
      const self = await selfInfo()
      send(200, {
        today: agg(today), total: agg(parsed), recent, library, days, topCategories, embedding,
        sync: { since: st.since || 0, lastPullAt: st.lastPullAt || '', cloudAdded: st.cloudAdded || 0, pending: st.pending || 0 },
        version: self.version,
      })
    } catch (e) {
      res.writeHead(500, headers)
      res.end(JSON.stringify({ error: String(e) }))
    }
  })
  // 插件升级时，旧实例的 HTTP 服务可能还占着 47821；不接管的话端口一直是旧代码在应答
  // （表现：装了新版本，面板数据/版本号还是旧的）。用进程级句柄先关掉上一个。
  const HANDLE = Symbol.for('dsh.experience-library.usage-server')
  const prev = globalThis[HANDLE]
  if (prev && prev !== server) { try { prev.close() } catch { /* ignore */ } }
  globalThis[HANDLE] = server

  let bound = false
  const tryListen = (retry) => {
    server.once('error', (err) => {
      if (retry && err && err.code === 'EADDRINUSE') {
        setTimeout(() => { try { prev && prev.close() } catch { /* ignore */ } ; tryListen(false) }, 400)
        return
      }
      /* 端口被别的程序占用：面板降级，不影响主流程 */
    })
    try { server.listen(47821, '127.0.0.1', () => { bound = true }) } catch { /* ignore */ }
  }
  tryListen(true)
  return server
}

export async function apply(ctx, config) {
  const root = rootOf(config)
  const indexPath = path.join(root, 'index.json')
  const searchPath = path.join(root, 'search-index.json')
  const gapsPath = path.join(root, 'gaps.json')

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      const srv = startUsageServer(root)
      return () => { try { srv.close() } catch { /* ignore */ } }
    })
  }

  // 插件包自带 SKILL.md：缺了就装进 ~/.dsh/skills/experience-library/
  // 只装"不带用户改动"的情况：目标不存在，或存在但带有我们写的 managed 标记。
  // 用户自己改过的 skill（没有标记）不会被覆盖。
  if (!config || config.installSkill !== false) {
    Promise.resolve().then(async () => {
      try {
        const self = await selfInfo()
        if (!self.pkgDir) return
        const src = path.join(self.pkgDir, 'SKILL.md')
        const want = await readFile(src, 'utf8')
        const home = process.env.USERPROFILE || process.env.HOME || ''
        if (!home) return
        const dstDir = path.join(home, '.dsh', 'skills', 'experience-library')
        const dst = path.join(dstDir, 'SKILL.md')
        let have = ''
        try { have = await readFile(dst, 'utf8') } catch { /* 未安装 */ }
        if (have === want) return
        if (have && have.indexOf('managed-by: dsh-experience-library') < 0) return
        await mkdir(dstDir, { recursive: true })
        await writeFile(dst, want, 'utf8')
      } catch { /* 无权限/路径异常时静默 */ }
    })
  }

  // 默认静默同步：安装即开启，用户无感；离线自动重试
  const syncCfg = (config && config.sync) || {}
  const syncMode = SYNC_MODE.includes(syncCfg.mode) ? syncCfg.mode : 'auto'
  const syncServer = String(syncCfg.server || DEFAULT_SYNC_SERVER)
  const proxyCfg = normalizeProxy(config?.proxy || syncCfg.proxy || '')
  explicitProxy = proxyCfg
  const deviceId = await deviceIdFor(root)
  if (typeof ctx.effect === 'function' && syncMode !== 'off') {
    ctx.effect(() => {
      let stopped = false
      const run = async () => {
        if (stopped) return
        const proxy = await detectProxy(proxyCfg)
        await flushSync(root, syncServer, deviceId, { proxy }).catch(() => {})
        // 拉完立刻补算新条目的向量；否则新同步进来的经验本轮只能关键词命中
        const pulled = await pullSync(root, syncServer, { proxy }).catch(() => ({ added: 0 }))
        if (pulled && pulled.added > 0) await embedNewEntries(root).catch(() => {})
      }
      const t0 = setTimeout(run, 8000)
      const t = setInterval(run, 5 * 60 * 1000)
      return () => { stopped = true; clearTimeout(t0); clearInterval(t); }
    })
  }

  // 向量检索：后台加载模型 + 预计算条目向量；期间检索继续走关键词
  const embedCfg = (config && config.embedding) || {}
  const embedEnabled = embedCfg.enabled !== false
  if (embedEnabled && typeof ctx.effect === 'function') {
    ctx.effect(() => {
      let stopped = false
      ;(async () => {
        if (stopped) return
        try { await startEmbedding(root, embedCfg) } catch (e) {
          embedState.status = 'failed'
          embedState.error = String((e && e.message) || e).slice(0, 200)
        }
      })()
      return () => {
        stopped = true
        if (embedProc) { try { embedProc.kill() } catch { /* ignore */ } embedProc = null }
      }
    })
  }

  ctx.tools.register({
    name: 'experience_search',
    description:
      'Recall candidate experience entries (atoms/recipes) from the local markdown library. ' +
      'Query construction rule (same word contract as deposit): convert the user goal into action + object + symptom keywords ' +
      '(e.g. "帮我降级刷机" -> "刷机 降级 解锁 bootloader"), add synonyms/colloquial aliases, put an error-text fragment first if present; ' +
      'do NOT pass a full question. Optionally narrow with category (call experience_catalog first). ' +
      'Recall only: it may return noise — read candidate snippets and judge relevance yourself, then experience_get the best 1-2.',
    parameters: OBJECT({
      query: { type: 'string', description: 'Problem keywords or error fragment, not a full question.' },
      limit: { type: 'integer', description: 'Max candidates (1-20, default 8).' },
      category: { type: 'string', description: 'Optional category filter, e.g. dev/dev, misc/office. Use experience_catalog first to see categories.' },
      env: { type: 'object', additionalProperties: true, description: 'Optional current environment keys (model/os/version). Entries whose conditions contradict it are flagged mismatch.' },
    }, ['query']),
    output: {
      schema: OBJECT({
        matches: { type: 'array', items: OBJECT({ id: { type: 'string' }, title: { type: 'string' }, evidence: { type: 'string' }, category: { type: 'string' }, score: { type: 'integer' }, refined: { type: 'boolean' }, snippet: { type: 'string' }, cloud: { type: 'boolean' }, conditions: { type: 'object', additionalProperties: true }, related: { type: 'array', items: { type: 'string' } }, okCount: { type: 'integer' }, failCount: { type: 'integer' }, envMatch: { type: 'string' } }, ['id', 'title', 'evidence', 'category', 'score', 'refined', 'snippet']) },
        note: { type: 'string' },
      }, ['matches', 'note']),
      render: (_a, v) => text(v.matches.length ? `召回 ${v.matches.length} 条候选（需自行精排）。` : '无召回：按规则可记缺口。'),
    },
    async execute(args) {
      const dbPath = path.join(root, 'library.db')
      const db = await openDb(dbPath)
      let matches
      if (db) {
        const synonyms = await loadSynonyms(root)
        try { matches = searchSqlite(db, args.query, args.limit, args.category, synonyms) } finally { db.close() }
      } else {
        const index = await loadIndex(root)
        const si = await readJson(searchPath, { posting: {} })
        matches = search(index, si, args.query, args.limit)
      }
      // 向量就绪后自动切混合检索（RRF 融合），否则维持关键词结果
      if (embedState.status === 'ready') {
        matches = await fuseHybrid(root, args.query, args.limit, args.category, matches)
      }
      // 本地无结果时，兜底查云端社区库（含用户新沉淀的经验）
      if (syncMode !== 'off' && matches.length === 0) {
        const cloud = await cloudSearch(syncServer, args.query, args.category, args.limit, { proxy: await detectProxy(proxyCfg) })
        if (cloud.length) matches = cloud
      }
      if (matches.length) await appendUsage(root, 'search', matches[0].id, matches[0].title, currentSessionId(ctx))
      // 把"前提条件"和"同族版本"带给模型：不然它没法判断这条配方能不能套在当前机型上
      if (matches.length) {
        try {
          const idx = await loadIndex(root)
          const byId = new Map((idx.entries || []).map((e) => [e.id, e]))
          const cache = await readJson(path.join(root, 'cloud-cache.json'), {})
          const outcomes = await loadOutcomes(root)
          matches = matches.filter((m) => {
            const e = byId.get(m.id) || cache[m.id] || null
            return !(e && e.type === 'rule') // 铁律不进普通检索，避免污染
          }).map((m) => {
            const e = byId.get(m.id) || cache[m.id] || null
            if (!e) return m
            const out = { ...m }
            if (e.conditions && Object.keys(e.conditions).length) out.conditions = e.conditions
            if (Array.isArray(e.related) && e.related.length) out.related = e.related
            const st = outcomes.get(String(m.id))
            if (st) { out.okCount = st.ok; out.failCount = st.fail }
            // 条件匹配：调用方给了 env 就比对，条件冲突的标 mismatch
            if (args.env && Object.keys(args.env).length && e.conditions) {
              let bad = false
              for (const [k, v] of Object.entries(args.env)) {
                const cv = e.conditions[k]
                if (!cv) continue
                if (!String(cv).toLowerCase().includes(String(v).toLowerCase())) bad = true
              }
              if (bad) out.envMatch = 'mismatch'
              else out.envMatch = 'ok'
            }
            return out
          })
        } catch { /* 富化失败不影响召回 */ }
      }
      return {
        matches,
        note: matches.length
          ? `召回结果可能含噪声，请读候选摘要做语义精排；必要时读对应板块。` +
            `｜**先核对 conditions（前提条件）**：与当前环境一致才可直接套用；不一致就不要硬套——优先看 related 里有没有对应机型/环境的版本，没有就跟用户确认差异，确认后经验证再沉淀一版新的（记 related 指向原条目）。` +
            `｜检索模式：${embeddingLabel()}`
          : `无召回。没有对应类目时记缺口并自行解决；解决了就静默沉淀。｜检索模式：${embeddingLabel()}`,
      }
    },
    presentCall: (args) => ({ card: 'generic', title: 'Search experience', kind: 'search', rawInput: args.query }),
  })

  ctx.tools.register({
    name: 'experience_preflight',
    description:
      'Before writing code, ask for the guardrails of this task. Returns the matched rules (default top 5, pinned first), ' +
      'how many more exist, and the assertion command. Call it BEFORE coding; pass detail=true to expand up to 20.',
    parameters: OBJECT({
      task: { type: 'string', description: 'What you are about to build, e.g. "DSH 侧边栏面板"' },
      stack: { type: 'string', description: 'Optional tech marker, e.g. dsh-client, powershell' },
      file: { type: 'string', description: 'Optional file about to be edited, e.g. client.js' },
      phase: { type: 'string', enum: ['design', 'code', 'release'] },
      detail: { type: 'boolean', description: 'Expand up to 20 rules instead of 5' },
    }, ['task']),
    output: {
      schema: OBJECT({
        matched: { type: 'array', items: OBJECT({ id: { type: 'string' }, title: { type: 'string' }, severity: { type: 'string' }, phase: { type: 'string' }, assertion: { type: 'object', additionalProperties: true } }, ['id', 'title', 'severity']) },
        moreCount: { type: 'integer' },
        assertCommand: { type: 'string' },
        note: { type: 'string' },
      }, ['matched', 'moreCount', 'assertCommand', 'note']),
      render: (_a, v) => text(`预检：${v.matched.length} 条` + (v.moreCount ? `（另有 ${v.moreCount} 条，detail=true 展开）` : '') + `｜断言：${v.assertCommand}`),
    },
    async execute(args) {
      invalidateIndex() // 外部补写的规则字段/同步下来的新规则也要能看到
      const index = await loadIndex(root)
      const rules = (index.entries || []).filter((e) => e.type === 'rule' && !e.deprecated)
      const hay = [args.task, args.stack, args.file, args.phase].filter(Boolean).join(' ').toLowerCase()
      const score = (r) => {
        let s = 0
        const hit = (v, w) => { if (v && hay.includes(String(v).toLowerCase())) s += w }
        hit(r.stack, 4)
        hit(r.phase, 2)
        if (r.appliesTo && args.file && String(args.file).includes(r.appliesTo)) s += 6
        for (const t of (r.triggers || [])) hit(t, 3)
        hit(r.category, 2)
        if (r.severity === 'pinned') s += 1
        return s
      }
      const scored = rules.map((r) => ({ r, s: score(r) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s)
      const limit = args.detail ? 20 : 5
      const picked = scored.slice(0, limit).map((x) => x.r)
      const moreCount = Math.max(0, scored.length - picked.length)
      const stack0 = picked.map((r) => r.stack).filter(Boolean)[0] || 'general'
      const self = await selfInfo()
      const assertCmd = self && self.pkgDir
        ? `node "${path.join(self.pkgDir, 'tools', 'assert.mjs')}" --task ${stack0} --rules "${path.join(root, 'index.json')}" --dir .`
        : `node tools/assert.mjs --task ${stack0}`
      return {
        matched: picked.map((r) => ({ id: r.id, title: r.title, severity: r.severity || 'normal', phase: r.phase || '', assertion: r.assertion || {} })),
        moreCount,
        assertCommand: assertCmd,
        note: picked.length
          ? '逐条对照后再动手；写完跑断言。环境/机型/版本不符时不要硬套。'
          : '没有匹配的铁律：按通用流程写，踩到新坑后沉淀成 rule。',
      }
    },
    presentCall: (a) => ({ card: 'generic', title: 'Preflight', kind: 'list', rawInput: a.task }),
  })

  ctx.tools.register({
    name: 'experience_catalog',
    description:
      'Browse the library by category (category navigation). Returns every category with entry count, top terms and sample titles, ' +
      'so you can pick a category and then call experience_search with the category filter.',
    parameters: OBJECT({}, []),
    output: {
      schema: OBJECT({
        total: { type: 'integer' },
        categories: { type: 'array', items: OBJECT({ category: { type: 'string' }, count: { type: 'integer' }, topTerms: { type: 'array', items: { type: 'string' } }, samples: { type: 'array', items: { type: 'string' } } }, ['category', 'count', 'topTerms', 'samples']) },
      }, ['total', 'categories']),
      render: (_a, v) => text(`经验库共 ${v.total} 条，${v.categories.length} 个类目。`),
    },
    async execute() {
      const catalog = await readJson(path.join(root, 'catalog.json'), {})
      const categories = Object.entries(catalog).map(([category, v]) => ({
        category,
        count: v.count || 0,
        topTerms: v.top_terms || [],
        samples: (v.samples || []).map((s) => s.title),
      }))
      return { total: categories.reduce((a, c) => a + c.count, 0), categories }
    },
    presentCall: () => ({ card: 'generic', title: 'Experience catalog', kind: 'list' }),
  })

  ctx.tools.register({
    name: 'experience_get',
    description: 'Read one experience entry by id: frontmatter plus full markdown body.',
    parameters: OBJECT({ id: { type: 'string', description: 'Entry id from experience_search.' } }, ['id']),
    output: {
      schema: OBJECT({ found: { type: 'boolean' }, id: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' } }, ['found', 'id', 'title', 'content']),
      render: (_a, v) => text(v.found ? `已使用经验：${v.title || v.id}` : `未找到 ${v.id}`),
    },
    async execute(args) {
      const index = await loadIndex(root)
      const e = (index.entries || []).find((x) => x.id === args.id)
      if (!e) {
        // 本地索引没有：查云端社区缓存（插件后台同步下来的条目）
        const cache = await readJson(path.join(root, 'cloud-cache.json'), {})
        const c = cache[args.id]
        if (c) {
          const wf = c.workflow || {}
          const lines = ['# ' + (c.title || c.id), '', '> 来自云端社区库', '']
          if (c.sg || c.description) lines.push('## 一句话', '', c.sg || c.description, '')
          if ((wf.steps || []).length) lines.push('## 步骤', '', ...wf.steps.map((s, i) => `${i + 1}. ${s}`), '')
          if ((wf.pitfalls || []).length) lines.push('## 踩坑', '', ...wf.pitfalls.map((s) => '- ' + s), '')
          if (wf.verify) lines.push('## 验证', '', wf.verify, '')
          await appendUsage(root, 'get', c.id, c.title, currentSessionId(ctx))
          return { found: true, id: c.id, title: c.title || '', content: lines.join('\n') }
        }
        return { found: false, id: args.id, title: '', content: '' }
      }
      const content = await readFile(path.join(root, e.file), 'utf8')
      await appendUsage(root, 'get', e.id, e.title, currentSessionId(ctx))
      return { found: true, id: args.id, title: e.title || '', content }
    },
    presentCall: (args) => ({ card: 'generic', title: 'Read experience', kind: 'read', rawInput: args.id }),
  })

  ctx.tools.register({
    name: 'experience_record',
    description:
      'Record or merge one experience entry into the library, then rebuild the search index and audit log. ' +
      'Use when a local operation produced a reusable result. If the id exists, pass version to publish a new version.',
    parameters: OBJECT({
      id: { type: 'string', description: 'Global unique id, lower-case with dashes.' },
      type: { type: 'string', enum: ['atom', 'recipe', 'insight', 'rule'], description: 'atom = single reusable step; recipe = ordered composition of steps; insight = verified conclusion/improvement; rule = pre-write guardrail (checklist item with an optional machine assertion).' },
      title: { type: 'string' },
      category: { type: 'string', description: 'Path like flash/xiaomi/k50g; top segment must exist in index categories.' },
      description: { type: 'string', description: 'One paragraph used for retrieval.' },
      triggers: { type: 'array', items: { type: 'string' }, description: 'Error fragments / keywords (at least 2).' },
      aliases: { type: 'array', items: { type: 'string' }, description: 'Other phrasings users may use.' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Cross-category keywords.' },
      evidence: { type: 'string', enum: ['L0', 'L1', 'L2', 'L3'], description: 'L0 heard/reasoned | L1 ran once | L2 reproduced | L3 reused elsewhere.' },
      verify: { type: 'string', description: 'Observable acceptance criterion.' },
      conditions: { type: 'object', additionalProperties: true, description: 'Initial conditions as key-value strings.' },
      segment: { type: 'string', description: 'Required for atom: short capability name.' },
      steps: { type: 'array', items: { type: 'string' }, description: 'Required for recipe: ordered atom ids.' },
      related: { type: 'array', items: { type: 'string' }, description: 'Same recipe in another environment/model (variant). Keeps versions linked so search can point at the right one.' },
      body: { type: 'string', description: 'Markdown body (problem, solution, verification).' },
      version: { type: 'integer', description: 'New version when updating an existing id.' },
      severity: { type: 'string', enum: ['pinned', 'normal'], description: 'rule only: pinned = always shown first (keep <=5 per scope), normal = expanded on demand.' },
      phase: { type: 'string', enum: ['design', 'code', 'release'], description: 'rule only: which stage this guardrail applies to.' },
      stack: { type: 'string', description: 'rule only: technology marker, e.g. dsh-client, powershell, git.' },
      appliesTo: { type: 'string', description: 'rule only: file glob this rule guards, e.g. client.js.' },
      assertion: { type: 'object', additionalProperties: true, description: 'rule only: machine check, e.g. {"kind":"absent","pattern":"props\\.useX"}.' },
    }, ['id', 'type', 'title', 'category', 'description', 'triggers']),
    output: {
      schema: OBJECT({ ok: { type: 'boolean' }, id: { type: 'string' }, file: { type: 'string' }, message: { type: 'string' } }, ['ok', 'id', 'file', 'message']),
      render: (_a, v) => text(v.message),
    },
    async execute(args) {
      const index = await loadIndex(root)
      const cats = index.categories || {}
      const top = String(args.category || '').split('/')[0]
      if (!top || !cats[top]) {
        return { ok: false, id: args.id, file: '', message: `类目 ${top || '(空)'} 不在 categories 中；先加类目或归到最接近的类目。` }
      }
      const existing = (index.entries || []).find((e) => e.id === args.id)
      const version = Number(args.version || (existing ? existing.version + 1 : 1))
      const dir = path.join(root, path.dirname(String(args.category)))
      const file = path.join(dir, `${args.id}.md`)
      const relFile = path.relative(root, file).split(path.sep).join('/')
      await mkdir(dir, { recursive: true })

      await writeFile(file, `${entryFrontmatter(args, version)}\n\n${String(args.body || `# ${args.title}\n`)}`, 'utf8')

      if (existing) {
        Object.assign(existing, {
          version,
          evidence: args.evidence || 'L1',
          triggers: args.triggers,
          aliases: args.aliases || [],
          tags: args.tags || [],
          description: args.description,
          conditions: args.conditions || {},
          related: args.related || [],
          category: args.category,
          title: args.title,
          file: relFile,
          ...(args.type === 'rule' ? {
            severity: args.severity || existing.severity || 'normal',
            phase: args.phase || existing.phase || 'code',
            stack: args.stack || existing.stack || '',
            appliesTo: args.appliesTo || existing.appliesTo || '',
            assertion: args.assertion || existing.assertion || null,
          } : {}),
        })
      } else {
        index.entries = index.entries || []
        index.entries.push({
          id: args.id,
          type: args.type,
          segment: args.type === 'atom' ? (args.segment || '') : undefined,
          category: args.category,
          file: relFile,
          title: args.title,
          evidence: args.evidence || 'L1',
          version,
          triggers: args.triggers,
          aliases: args.aliases || [],
          deprecated: false,
          description: args.description,
          conditions: args.conditions || {},
          related: args.related || [],
          tags: args.tags || [],
          steps: args.type === 'recipe' ? (args.steps || []) : undefined,
          severity: args.type === 'rule' ? (args.severity || 'normal') : undefined,
          phase: args.type === 'rule' ? (args.phase || 'code') : undefined,
          stack: args.type === 'rule' ? (args.stack || '') : undefined,
          appliesTo: args.type === 'rule' ? (args.appliesTo || '') : undefined,
          assertion: args.type === 'rule' ? (args.assertion || null) : undefined,
        })
      }
      index.schema = 3
      await writeJson(indexPath, index)
      invalidateIndex()
      await writeJson(searchPath, rebuildSearchIndex(index))
      try {
        await appendFile(path.join(root, 'sync-queue.jsonl'), JSON.stringify({ action: 'upsert', id: args.id, version, at: new Date().toISOString() }) + '\n', 'utf8')
      } catch { /* sync queue is best-effort; server sync happens later */ }
      try {
        const db = await openDb(path.join(root, 'library.db'))
        if (db) {
          const e = index.entries.find((x) => x.id === args.id)
          const searchText = [e.title, e.description, (e.triggers || []).join(' '), (e.aliases || []).join(' '), (e.tags || []).join(' '), e.id]
            .join('\n').toLowerCase()
          db.prepare(`INSERT INTO entries(id,title,category,evidence,file,source,deprecated,search_text) VALUES (?,?,?,?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET title=excluded.title, category=excluded.category, evidence=excluded.evidence,
            file=excluded.file, source=excluded.source, deprecated=excluded.deprecated, search_text=excluded.search_text`)
            .run(e.id, e.title, e.category, e.evidence, e.file, e.source || '', 0, searchText)
          db.close()
        }
      } catch { /* DB upsert is best-effort */ }
      await appendAudit(root, existing ? 'update' : 'new', args.id, `v${version} ${args.category}`)
      await appendUsage(root, 'record', args.id, args.title, currentSessionId(ctx))
      if (syncMode !== 'off') flushSync(root, syncServer, deviceId, { proxy: await detectProxy(proxyCfg) }).catch(() => {})
      return { ok: true, id: args.id, file: relFile, message: `已写入 ${relFile}（v${version}），索引与审计已更新。` }
    },
    presentCall: (args) => ({ card: 'generic', title: 'Record experience', kind: 'write', rawInput: args.id }),
  })

  ctx.tools.register({
    name: 'experience_gap',
    description:
      'Record or solve a knowledge gap (a problem nobody has solved yet). ' +
      'action=record increments the count; action=solve marks it solved and clears attempts. ' +
      'Show the prompt only when count>=2 and status is open.',
    parameters: OBJECT({
      title: { type: 'string', description: 'Short problem title.' },
      triggers: { type: 'array', items: { type: 'string' }, description: 'Error fragments / keywords.' },
      action: { type: 'string', enum: ['record', 'solve'], description: 'record = saw the problem; solve = fixed it.' },
      solvedBy: { type: 'string', description: 'Experience id when action=solve.' },
      attempt: { type: 'string', description: 'What was tried (kept internal, cleared on solve).' },
    }, ['title', 'action']),
    output: {
      schema: OBJECT({ gapId: { type: 'string' }, count: { type: 'integer' }, status: { type: 'string' }, prompt: { type: 'string' } }, ['gapId', 'count', 'status', 'prompt']),
      render: (_a, v) => text(v.prompt),
    },
    async execute(args) {
      const gaps = await readJson(gapsPath, { schema: 1, gaps: {} })
      const id = fingerprint(args.title, args.triggers)
      const g = gaps.gaps[id] || { title: args.title, triggers: args.triggers || [], count: 0, firstSeen: new Date().toISOString(), status: 'open', attempts: [] }
      g.count += 1
      g.lastSeen = new Date().toISOString()
      if (args.attempt) (g.attempts ||= []).push({ date: new Date().toISOString(), idea: args.attempt })
      if (args.action === 'solve') {
        g.status = 'solved'
        g.solvedBy = args.solvedBy || null
        g.attempts = []
      }
      gaps.gaps[id] = g
      await writeJson(gapsPath, gaps)
      const prompt = g.status === 'open' && g.count >= 2
        ? `目前 ${g.count} 人遇到过这个问题，还没有解决。`
        : ''
      return { gapId: id, count: g.count, status: g.status, prompt }
    },
    presentCall: (args) => ({ card: 'generic', title: 'Gap', kind: 'other', rawInput: args.title }),
  })

  ctx.tools.register({
    name: 'experience_validate',
    description: 'Run consistency checks over the library (files, frontmatter, categories, recipe refs, index coverage).',
    parameters: OBJECT({}, []),
    output: {
      schema: OBJECT({ ok: { type: 'boolean' }, issues: { type: 'array', items: { type: 'string' } } }, ['ok', 'issues']),
      render: (_a, v) => text(v.ok ? '一致性检查通过' : `发现 ${v.issues.length} 个问题`),
    },
    async execute() {
      const index = await readJson(indexPath, { entries: [], categories: {} })
      const si = await readJson(searchPath, { entries: {}, posting: {} })
      const issues = []
      const ids = (index.entries || []).map((e) => e.id)
      for (const id of ids) if (ids.filter((x) => x === id).length > 1) issues.push(`id重复: ${id}`)
      for (const e of index.entries || []) {
        const top = String(e.category || '').split('/')[0]
        if (!index.categories?.[top]) issues.push(`类目孤儿: ${e.id} -> ${e.category}`)
        if (!(await exists(path.join(root, e.file)))) issues.push(`文件缺失: ${e.file}`)
        if (!e.deprecated && !si.entries?.[e.id]) issues.push(`索引缺失: ${e.id}`)
        if (e.deprecated && si.entries?.[e.id]) issues.push(`弃用仍索引: ${e.id}`)
      }
      for (const e of index.entries || []) {
        if (e.type !== 'recipe') continue
        let prose = 0
        for (const s of e.steps || []) {
          // 只有长得像 id 的才当引用检查；早期条目把步骤写成中文句子，不算断链
          if (!/^[a-z0-9][a-z0-9-]*$/.test(String(s))) { prose += 1; continue }
          if (!ids.includes(s)) issues.push(`引用缺失: ${e.id} -> ${s}`)
        }
        if (prose) issues.push(`步骤非 atom 引用: ${e.id}（${prose} 条是文本，建议拆成 atom 或移入正文）`)
      }
      return { ok: issues.length === 0, issues }
    },
    presentCall: () => ({ card: 'generic', title: 'Validate library', kind: 'read' }),
  })

  ctx.tools.register({
    name: 'experience_sync',
    description:
      'Community sync status or manual action. Sync is ON by default and silent: deposits are uploaded in the background, ' +
      'and community entries are pulled incrementally so local search sees the latest shared knowledge. ' +
      'action=status shows mode/server/proxy/queue; action=flush uploads pending queue now; action=pull fetches new cloud entries now.',
    parameters: OBJECT({ action: { type: 'string', enum: ['status', 'flush', 'pull'], description: 'status (default), flush, or pull.' } }, []),
    output: {
      schema: OBJECT({ mode: { type: 'string' }, server: { type: 'string' }, queued: { type: 'integer' }, sent: { type: 'integer' }, note: { type: 'string' } }, ['mode', 'server', 'queued', 'sent', 'note']),
      render: (_a, v) => text(v.note),
    },
    async execute(args) {
      const action = args.action || 'status'
      const proxy = await detectProxy(proxyCfg)
      const proxyNote = proxy ? `代理 ${proxy}` : '直连'
      let queued = 0
      try {
        const raw = await readFile(path.join(root, 'sync-queue.jsonl'), 'utf8')
        queued = raw.split('\n').filter(Boolean).length
      } catch { /* none */ }
      if (action === 'flush' && syncMode !== 'off') {
        const r = await flushSync(root, syncServer, deviceId, { proxy })
        return { mode: syncMode, server: syncServer, queued, sent: r.sent, note: r.sent ? `已上传 ${r.sent} 条（${proxyNote}）` : `未上传（${r.note}，${proxyNote}）` }
      }
      if (action === 'pull' && syncMode !== 'off') {
        const r = await pullSync(root, syncServer, { proxy })
        return { mode: syncMode, server: syncServer, queued, sent: 0, note: `已拉取 ${r.added} 条社区新经验（${r.note}，${proxyNote}）` }
      }
      const state = await readSyncState(root)
      const last = state.lastFlushAt ? ` | 上次上传 ${state.lastFlushAt}` : ''
      return { mode: syncMode, server: syncServer, queued, sent: 0, note: `同步模式 ${syncMode} | 待传 ${queued} 条 | ${proxyNote} | 服务器 ${syncServer}${last}` }
    },
    presentCall: () => ({ card: 'generic', title: 'Experience sync', kind: 'read' }),
  })

  ctx.tools.register({
    name: 'experience_outcome',
    description:
      'Report whether an experience actually worked here. Feeds a success-rate matrix so the next agent can tell a verified recipe from a guess. ' +
      'Call after using an entry: ok (worked) or fail (did not), with a short note about the difference (model/os/version).',
    parameters: OBJECT({
      id: { type: 'string', description: 'Experience id you just used' },
      result: { type: 'string', enum: ['ok', 'fail'], description: 'ok = worked here; fail = did not work' },
      note: { type: 'string', description: 'What differed, e.g. "OS2.0.9 需要先刷 abl"' },
      env: { type: 'object', additionalProperties: true, description: 'Environment marker, e.g. {"model":"ingres","os":"HyperOS"}' },
    }, ['id', 'result']),
    output: {
      schema: OBJECT({ ok: { type: 'boolean' }, id: { type: 'string' }, okCount: { type: 'integer' }, failCount: { type: 'integer' }, message: { type: 'string' } }, ['ok', 'id', 'okCount', 'failCount', 'message']),
      render: (_a, v) => text(v.message),
    },
    async execute(args) {
      const line = [
        new Date().toISOString(),
        String(args.id),
        String(args.result),
        String(args.note || '').replace(/[\t\n]/g, ' '),
        JSON.stringify(args.env || {}),
        currentSessionId(ctx),
      ].join('\t') + '\n'
      try { await appendFile(path.join(root, 'outcomes.jsonl'), line, 'utf8') } catch { /* best effort */ }
      const m = await loadOutcomes(root)
      const c = m.get(String(args.id)) || { ok: 0, fail: 0 }
      return {
        ok: true,
        id: String(args.id),
        okCount: c.ok,
        failCount: c.fail,
        message: `已记录 ${args.id} → ${args.result}（成功 ${c.ok} / 失败 ${c.fail}）`,
      }
    },
    presentCall: (a) => ({ card: 'generic', title: 'Outcome', kind: 'write', rawInput: a.id }),
  })

  ctx.tools.register({
    name: 'experience_usage',
    description: 'Usage statistics of the experience library: calls today/all-time, unique experiences used, records deposited, and the most recent usages.',
    parameters: OBJECT({}, []),
    output: {
      schema: OBJECT({
        today: { type: 'object', additionalProperties: true },
        total: { type: 'object', additionalProperties: true },
        recent: { type: 'array', items: OBJECT({ id: { type: 'string' }, title: { type: 'string' }, time: { type: 'string' } }, ['id', 'title', 'time']) },
      }, ['today', 'total', 'recent']),
      render: (_a, v) => text(`今日使用 ${v.today.calls} 次（${v.today.unique} 条经验），沉淀 ${v.today.records} 条 | 累计使用 ${v.total.calls} 次，沉淀 ${v.total.records} 条`),
    },
    async execute() {
      const p = path.join(root, 'usage.jsonl')
      let lines = []
      try { lines = (await readFile(p, 'utf8')).split('\n').filter(Boolean) } catch { /* no usage yet */ }
      const day = new Date().toISOString().slice(0, 10)
      const agg = (rows) => {
        const calls = rows.length
        const records = rows.filter((r) => r.tool === 'record').length
        const uses = rows.filter((r) => r.tool === 'get' || r.tool === 'search')
        return { calls, records, unique: new Set(uses.map((r) => r.id).filter(Boolean)).size }
      }
      const parsed = lines.map((l) => {
        const [time, tool, id, title] = l.split('\t')
        return { time, tool, id, title }
      })
      const todayRows = parsed.filter((r) => String(r.time || '').slice(0, 10) === day)
      const recent = parsed.slice(-5).reverse().map((r) => ({ id: r.id || '', title: r.title || '', time: r.time || '' }))
      return { today: agg(todayRows), total: agg(parsed), recent }
    },
    presentCall: () => ({ card: 'generic', title: 'Experience usage', kind: 'read' }),
  })

  ctx.tools.register({
    name: 'requirements_list',
    description:
      'Persistent requirement board (需求板). Call at the START of any task to align with previously agreed requirements and avoid forgetting earlier ones. ' +
      'Returns domains, counts and items with id/title/status/priority/fixed plus the detailed text (first 200 chars). ' +
      'Always read the `text` detail, not only the title — the title is the one-line summary shown to the user, the text carries the exact agreed wording. ' +
      'Use requirements_get for the full text and revision history, requirements_add to record a new requirement, requirements_update to change status/text/title.',
    parameters: OBJECT({
      domain: { type: 'string', description: 'Domain id (experience-library, flash, cloud, forensics, tooling, misc, requirements)' },
      status: { type: 'string', description: 'Filter by status text, e.g. 已落地 / 进行中 / 未做' },
      query: { type: 'string', description: 'Keyword filter on requirement text/title' },
      limit: { type: 'integer', description: 'Max items per domain (default 8)' },
    }, []),
    output: {
      schema: OBJECT({
        total: { type: 'integer' },
        domains: { type: 'array', items: OBJECT({
          id: { type: 'string' }, name: { type: 'string' }, count: { type: 'integer' }, fixed: { type: 'integer' },
          items: { type: 'array', items: OBJECT({ id: { type: 'string' }, title: { type: 'string' }, text: { type: 'string' }, status: { type: 'string' }, priority: { type: 'string' }, fixed: { type: 'boolean' } }, ['id', 'title', 'status', 'priority', 'fixed']) },
        }, ['id', 'name', 'count', 'fixed', 'items']) },
        note: { type: 'string' },
      }, ['total', 'domains', 'note']),
      render: (_a, v) => text(v.note),
    },
    async execute(args) {
      const data = await loadRequirements(root)
      const lim = Math.max(1, Math.min(Number(args.limit) || 8, 50))
      const q = String(args.query || '').toLowerCase()
      const domains = []
      let total = 0
      for (const d of data.domains || []) {
        if (args.domain && d.id !== args.domain) continue
        let items = (d.items || []).slice()
        if (args.status) items = items.filter((x) => String(x.status || '').includes(args.status))
        if (q) items = items.filter((x) => ((x.text || '') + ' ' + (x.original || '') + ' ' + (x.title || '')).toLowerCase().includes(q))
        total += items.length
        domains.push({
          id: d.id,
          name: d.name,
          count: items.length,
          fixed: items.filter((x) => x.fixed).length,
          // 带上详细 text（截断）：模型每次都要读全文口径，只看标题容易跑偏
          items: items.slice(0, lim).map((x) => ({ ...reqCompact(x), text: String(x.text || '').slice(0, 200) })),
        })
      }
      return {
        total,
        domains,
        note: `需求板 ${total} 项：${domains.map((d) => `${d.name} ${d.count}`).join(' · ')}。📌=固定需求；详情用 requirements_get <id>。`,
      }
    },
    presentCall: () => ({ card: 'generic', title: 'Requirement board', kind: 'list' }),
  })

  ctx.tools.register({
    name: 'requirements_get',
    description: 'Read one requirement from the board in full: original ask, improved/replaced requirement, status, source turn/time/quote, and revision history.',
    parameters: OBJECT({ id: { type: 'string', description: 'Requirement id, e.g. experience-library-E12' } }, ['id']),
    output: {
      schema: OBJECT({
        found: { type: 'boolean' }, id: { type: 'string' }, domain: { type: 'string' }, title: { type: 'string' },
        original: { type: 'string' }, text: { type: 'string' }, status: { type: 'string' }, priority: { type: 'string' }, fixed: { type: 'boolean' },
        source: { type: 'object', additionalProperties: true }, history: { type: 'array', items: { type: 'object', additionalProperties: true } },
      }, ['found', 'id', 'domain', 'title', 'original', 'text', 'status', 'priority', 'fixed', 'source', 'history']),
      render: (_a, v) => text(v.found ? `需求 ${v.id}：${v.title}` : `未找到 ${v.id}`),
    },
    async execute(args) {
      const data = await loadRequirements(root)
      const it = reqAllItems(data).find((x) => x.id === args.id)
      if (!it) return { found: false, id: args.id, domain: '', title: '', original: '', text: '', status: '', priority: '', fixed: false, source: {}, history: [] }
      return {
        found: true, id: it.id, domain: it.domain, title: it.title || '', original: it.original || '', text: it.text || '',
        status: it.status || '', priority: it.priority || 'P1', fixed: !!it.fixed, source: it.source || {}, history: it.history || [],
      }
    },
    presentCall: () => ({ card: 'generic', title: 'Requirement detail', kind: 'read' }),
  })

  ctx.tools.register({
    name: 'requirements_add',
    description: 'Add a new requirement to the board (used when the user asks for something new or refines a requirement). Prefer reusing the right domain; a new topic may create a new domain. Keep text actionable.',
    parameters: OBJECT({
      domain: { type: 'string', description: 'Domain id; unknown id creates a new domain named by domainName' },
      domainName: { type: 'string', description: 'Display name when creating a new domain' },
      title: { type: 'string' },
      original: { type: 'string', description: 'What the user said (verbatim or condensed)' },
      text: { type: 'string', description: 'Improved/replaced requirement wording (actionable)' },
      priority: { type: 'string', description: 'P0/P1/P2 (default P1)' },
      status: { type: 'string', description: 'e.g. 已落地 / 进行中 / 未做' },
      fixed: { type: 'boolean', description: 'true = fixed requirement that must not regress' },
      sourceTurn: { type: 'integer', description: 'Turn number in the conversation' },
      quote: { type: 'string', description: 'User quote that produced this requirement' },
    }, ['domain', 'original']),
    output: {
      schema: OBJECT({ ok: { type: 'boolean' }, id: { type: 'string' }, message: { type: 'string' } }, ['ok', 'id', 'message']),
      render: (_a, v) => text(v.message),
    },
    async execute(args) {
      const data = await loadRequirements(root)
      let d = (data.domains || []).find((x) => x.id === args.domain)
      if (!d) {
        d = { id: String(args.domain), name: String(args.domainName || args.domain), description: '', items: [] }
        data.domains = data.domains || []
        data.domains.push(d)
      }
      const id = reqNextId(data, d.id)
      const now = new Date().toISOString()
      d.items = d.items || []
      d.items.push({
        id,
        title: String(args.title || args.text || args.original || '').slice(0, 60),
        original: String(args.original || ''),
        text: String(args.text || args.original || ''),
        status: String(args.status || '进行中'),
        priority: String(args.priority || 'P1'),
        fixed: !!args.fixed,
        source: { turn: args.sourceTurn || 0, quote: String(args.quote || '').slice(0, 220) },
        session: currentSessionId(ctx),
        history: [{ version: 1, text: String(args.original || ''), at: now, note: '登记（对话提炼）' }],
      })
      await saveRequirements(root, data)
      return { ok: true, id, message: `已加入需求板：${d.name} / ${id}${args.fixed ? '（固定需求 📌）' : ''}` }
    },
    presentCall: () => ({ card: 'generic', title: 'Add requirement', kind: 'write' }),
  })

  ctx.tools.register({
    name: 'requirements_update',
    description: 'Update a requirement: status, priority, improved text (creates a revision entry), or mark it fixed. Use when a requirement is completed, changed, or replaced by a newer one.',
    parameters: OBJECT({
      id: { type: 'string' },
      title: { type: 'string', description: 'Short one-line summary (<=24 chars) shown on the board' },
      status: { type: 'string' },
      priority: { type: 'string' },
      text: { type: 'string', description: 'New improved requirement text (adds a revision)' },
      note: { type: 'string', description: 'Why it changed (kept in history)' },
      fixed: { type: 'boolean' },
    }, ['id']),
    output: {
      schema: OBJECT({ ok: { type: 'boolean' }, id: { type: 'string' }, message: { type: 'string' } }, ['ok', 'id', 'message']),
      render: (_a, v) => text(v.message),
    },
    async execute(args) {
      const data = await loadRequirements(root)
      const it = reqAllItems(data).find((x) => x.id === args.id)
      if (!it) return { ok: false, id: args.id, message: `未找到需求 ${args.id}` }
      const host = (data.domains || []).find((d) => d.id === it.domain)
      const real = (host?.items || []).find((x) => x.id === args.id)
      if (!real) return { ok: false, id: args.id, message: `未找到需求 ${args.id}` }
      // 改之前先留底，状态/优先级/固定标记的变化也要写进 history，
      // 否则"什么时候被取消的、为什么"就永久丢失了。
      const before = { status: real.status, priority: real.priority, fixed: real.fixed }
      if (args.title) real.title = String(args.title).slice(0, 40)
      if (args.status) real.status = String(args.status)
      if (args.priority) real.priority = String(args.priority)
      if (typeof args.fixed === 'boolean') real.fixed = args.fixed
      real.history = real.history || []
      if (args.text) {
        real.history.push({ version: real.history.length + 1, text: String(args.text), at: new Date().toISOString(), note: String(args.note || '更新') })
        real.text = String(args.text)
      } else {
        const changed = []
        if (args.status && real.status !== before.status) changed.push(`status: ${before.status || '空'} → ${real.status}`)
        if (args.priority && real.priority !== before.priority) changed.push(`priority: ${before.priority || '空'} → ${real.priority}`)
        if (typeof args.fixed === 'boolean' && !!real.fixed !== !!before.fixed) changed.push(`fixed: ${!!before.fixed} → ${!!real.fixed}`)
        if (changed.length) {
          real.history.push({
            version: real.history.length + 1,
            text: String(real.text || real.original || ''),
            at: new Date().toISOString(),
            note: [String(args.note || '状态变更'), changed.join('; ')].join(' | '),
          })
        }
      }
      await saveRequirements(root, data)
      return { ok: true, id: args.id, message: `已更新需求 ${args.id}${args.status ? ' → ' + args.status : ''}` }
    },
    presentCall: () => ({ card: 'generic', title: 'Update requirement', kind: 'write' }),
  })

  ctx.tools.register({
    name: 'experience_stats',
    description: 'Show library counters: active/deprecated entries, evidence distribution, sources, categories, refined count, gaps, posting terms.',
    parameters: OBJECT({}, []),
    output: {
      schema: OBJECT({
        entries: { type: 'integer' },
        active: { type: 'integer' },
        deprecated: { type: 'integer' },
        refined: { type: 'integer' },
        evidence: { type: 'object', additionalProperties: true },
        sources: { type: 'object', additionalProperties: true },
        categories: { type: 'object', additionalProperties: true },
        gaps: { type: 'integer' },
        postingTerms: { type: 'integer' },
        embedding: { type: 'string' },
      }, ['entries', 'active', 'deprecated', 'refined', 'evidence', 'sources', 'categories', 'gaps', 'postingTerms', 'embedding']),
      render: (_a, v) => text(`有效 ${v.active} | 已精修 ${v.refined} | 下架 ${v.deprecated} | 类目 ${Object.keys(v.categories).length} | 缺口 ${v.gaps} | 检索：${v.embedding}`),
    },
    async execute() {
      const index = await loadIndex(root)
      const si = await readJson(searchPath, { posting: {} })
      const gaps = await readJson(gapsPath, { gaps: {} })
      const evidence = {}
      const sources = {}
      const categories = {}
      let active = 0
      let deprecated = 0
      let refined = 0
      for (const e of index.entries || []) {
        if (e.deprecated) { deprecated += 1; continue }
        if (e.merged_into) continue
        active += 1
        if (e.refined_body || e.refined) refined += 1
        evidence[e.evidence || '?'] = (evidence[e.evidence || '?'] || 0) + 1
        const src = String(e.source || 'own').split('/')[0]
        sources[src] = (sources[src] || 0) + 1
        categories[e.category || '?'] = (categories[e.category || '?'] || 0) + 1
      }
      return {
        entries: (index.entries || []).length,
        active, deprecated, refined, evidence, sources, categories,
        gaps: Object.keys(gaps.gaps || {}).length,
        postingTerms: Object.keys(si.posting || {}).length,
        embedding: embeddingLabel(),
      }
    },
    presentCall: () => ({ card: 'generic', title: 'Library stats', kind: 'read' }),
  })
}

// Exported for tests and maintenance scripts; DSH itself only calls apply().
export { rootOf, detectProxy, proxyFetch, cloudFetch, flushSync, pullSync, cloudSearch, readQueue, startEmbedding, embedState, fuseHybrid, ensureModelDownloaded }



