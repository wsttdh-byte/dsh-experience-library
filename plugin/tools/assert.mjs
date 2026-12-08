#!/usr/bin/env node
/**
 * 「铁律断言」脚本：把 rule 条目里的 assertion 跑成检查。
 *
 * 用法：
 *   node tools/assert.mjs --task dsh-client [--dir <项目目录>] [--rules <index.json>]
 *
 * 规则来源：插件所在经验库的 data/index.json（与插件同一个 libraryPath）。
 * 检查类型：
 *   absent      文件里不能出现 pattern
 *   present     文件里必须出现 pattern
 *   file-exists 路径必须存在
 *
 * 退出码：0 全过；1 有失败。
 */
import { readFile, access } from 'node:fs/promises'
import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const arg = (name, def = '') => {
  const i = argv.indexOf('--' + name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def
}

const task = arg('task', 'general')
const dir = path.resolve(arg('dir', process.cwd()))
// 默认规则库：插件包所在的 data 目录，或环境变量 DSH_EXPERIENCE_LIBRARY
const rulesPath = arg('rules', process.env.DSH_EXPERIENCE_LIBRARY
  ? path.join(process.env.DSH_EXPERIENCE_LIBRARY, 'index.json')
  : path.join(here, '..', '..', '..', '..', 'data', 'index.json'))

const safeRead = async (p) => { try { return await readFile(p, 'utf8') } catch { return null } }
const exists = async (p) => { try { await access(p); return true } catch { return false } }

// 简单文件遍历（跳过 node_modules/.git）
function walk(root, out = [], depth = 0) {
  if (depth > 6) return out
  let entries
  try { entries = readdirSync(root, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist') continue
    const p = path.join(root, e.name)
    if (e.isDirectory()) walk(p, out, depth + 1)
    else out.push(p)
  }
  return out
}

const raw = await safeRead(rulesPath)
if (!raw) {
  console.error(`找不到规则库：${rulesPath}`)
  console.error('提示：用 --rules 指定 index.json，或设置 DSH_EXPERIENCE_LIBRARY')
  process.exit(2)
}

let index
try { index = JSON.parse(raw) } catch (e) {
  console.error('规则库解析失败：' + e.message)
  process.exit(2)
}

const all = (index.entries || []).filter((e) => e.type === 'rule' && !e.deprecated && e.assertion)
const hay = task.toLowerCase()
const rules = all.filter((r) => {
  const marks = [r.stack, r.category, ...(r.triggers || [])].filter(Boolean).map((x) => String(x).toLowerCase())
  return marks.some((m) => hay.includes(m) || m.includes(hay))
})
const target = rules.length ? rules : all

if (!target.length) {
  console.log(`没有可断言的规则（task=${task}）。`)
  process.exit(0)
}

const files = walk(dir)
const pick = (glob) => {
  if (!glob) return files
  return files.filter((f) => f.toLowerCase().includes(String(glob).toLowerCase()))
}

let failed = 0
console.log(`断言 ${target.length} 条规则，目录 ${dir}`)
for (const r of target) {
  const a = r.assertion || {}
  const kind = a.kind || 'present'
  const scope = pick(r.appliesTo)
  let ok = true
  let detail = ''
  try {
    if (kind === 'file-exists') {
      ok = await exists(path.join(dir, a.path || r.appliesTo || ''))
      detail = a.path || r.appliesTo
    } else if (!scope.length) {
      ok = false
      detail = `没有匹配文件：${r.appliesTo || '(全部)'}`
    } else {
      const re = new RegExp(a.pattern, a.flags || 'm')
      for (const f of scope) {
        const text = await safeRead(f)
        if (text == null) continue
        const m = re.test(text)
        if (kind === 'absent' ? m : !m) {
          ok = false
          detail = `${path.relative(dir, f)} ${kind === 'absent' ? '出现了禁止模式' : '缺少必需模式'}：${a.pattern}`
          break
        }
      }
    }
  } catch (e) {
    ok = false
    detail = '检查异常：' + e.message
  }
  console.log(`${ok ? '✓' : '✗'} ${r.id} — ${r.title || ''}${detail ? '｜' + detail : ''}`)
  if (!ok) failed++
}

console.log(`\n结果：${target.length - failed} 通过，${failed} 失败`)
process.exit(failed ? 1 : 0)
