// Build seed SQL for D1 from the local experience library index.json.
// Usage: node scripts/build-seed.mjs <path/to/index.json> <outDir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const [, , indexPath, outDir = 'seed'] = process.argv
if (!indexPath) {
  console.error('usage: node scripts/build-seed.mjs <index.json> [outDir]')
  process.exit(1)
}
const index = JSON.parse(readFileSync(indexPath, 'utf8'))
const active = (index.entries || []).filter((e) => !e.deprecated && !e.merged_into)
mkdirSync(outDir, { recursive: true })

const esc = (s) => String(s ?? '').replace(/'/g, "''")
const j = (v) => esc(JSON.stringify(v ?? null))
const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

function searchTextOf(e) {
  const parts = [e.title, e.description, e.description_zh, e.sg, e.embed_text,
    ...(e.triggers || []), ...(e.triggers_zh || []), ...(e.triggers_en || []), ...(e.aliases || []), ...(e.tags || [])]
  return norm(parts.filter(Boolean).join('\n'))
}

const CHUNK = 1000
let version = 0
let fileIdx = 0
let rows = []
const flush = () => {
  if (!rows.length) return
  const f = join(outDir, `seed-${String(fileIdx).padStart(3, '0')}.sql`)
  writeFileSync(f, 'BEGIN;\n' + rows.join('\n') + `\nINSERT INTO meta (k,v) VALUES ('version','${version}') ON CONFLICT(k) DO UPDATE SET v=excluded.v;\nCOMMIT;\n`)
  console.log('wrote', f, rows.length, 'rows')
  rows = []
  fileIdx++
}

for (const e of active) {
  version++
  const now = new Date().toISOString()
  rows.push(
    `INSERT OR REPLACE INTO entries (id,type,title,category,evidence,description,sg,embed_text,triggers,aliases,tags,workflow,resources,conditions,source,device,content_hash,version,deleted,created_at,updated_at,search_text,desc_zh) VALUES (` +
    [e.id, e.type || 'atom', e.title, e.category, e.evidence || 'L0', e.description || '', e.sg || '', e.embed_text || '',
      JSON.stringify(e.triggers || []), JSON.stringify(e.aliases || []), JSON.stringify(e.tags || []),
      JSON.stringify(e.workflow || {}), JSON.stringify(e.resources || []), JSON.stringify(e.conditions || {}),
      e.source || 'seed', 'seed', '', version, 0, now, now, searchTextOf(e), e.description_zh || '']
      .map((v, i) => (typeof v === 'number' ? String(v) : `'${esc(v)}'`)).join(',') +
    ');',
  )
  if (rows.length >= CHUNK) flush()
}
flush()
writeFileSync(join(outDir, 'seed-manifest.json'), JSON.stringify({ total: active.length, version, files: fileIdx }, null, 2))
console.log(`done: ${active.length} entries, version=${version}, ${fileIdx} files`)
