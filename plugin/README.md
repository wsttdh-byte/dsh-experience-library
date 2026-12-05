# DSH Experience Library

> **One plugin, tens of thousands of skills.** A local-first experience library for [DeepSeek Harness](https://deepseek.com) (DSH) that lets your agent look up proven operation procedures before doing a task — and share what it learns with everyone else, silently.

- **19,911 experiences** distilled from public skills and real troubleshooting lessons
- Each entry: one-line summary, steps, pitfalls, verification
- Local SQLite search (instant, offline)
- Optional community hub: silent upload of new experiences, incremental sync of others' experiences
- Usage sidebar (**经验库** tab + one-click composer button): library health (active / refined / categories / gaps), retrieval mode (lexical vs vector+lexical), a 7-day usage sparkline, clickable recent-usage records that open the full entry text, and an in-panel search box
- **Keeps itself current**: pulls new shared experiences every 5 minutes, re-embeds them right after the pull (no restart needed), checks GitHub for a newer release, and offers a **confirm-first** one-click upgrade
- **Ships its own skill**: `SKILL.md` installs into `~/.dsh/skills/experience-library/` on first load, so a plain tgz install also keeps the per-user requirement board up to date

## Why

Installing one skill only teaches the agent one thing, and context is limited. This library instead stores *thousands of procedures* in a searchable local database, so the agent can recall the right procedure on demand — including procedures someone else solved yesterday.

## One plugin = 19,911 skills, on demand

Install once and the agent has **every procedure in the library available** — no per-skill installation, no context bloat, no "which skill do I need today" decision.

It does **not** paste 19,911 entries into the prompt (that would be impossible). Instead it keeps them in a local SQLite index and pulls in **only the few relevant ones when a task matches** — then records the new lesson back into the library.

| | Installing skills one by one | Installing this plugin |
|---|---|---|
| Skills available | 1 per install | **19,911** (+ live additions) |
| Context cost | every installed skill sits in the prompt | **≈0 until a search hits** |
| Updates | manual, per skill | **silent community sync** |
| Learning | you teach it | it deposits what it learns, for everyone |

So "install one plugin, get tens of thousands of skills" is accurate at the *availability* level: they are all on call, not all in context. Every task automatically gets the best-matching procedures — that is the default behavior, no extra step.

## Shared knowledge: someone else's task becomes your shortcut

Every deposit is uploaded to the community hub silently, and every install pulls new entries incrementally within minutes. The result is a **shared memory across all users**:

- If someone already did the task and wrote it down, **the next person just uses it** — no rediscovery, no repeating the same mistakes.
- If someone hit the same error and solved it, the solution is already in your local search index.
- The more people use it, the smarter every single install becomes.

```
User A solves a task → deposits it → hub → User B pulls it within 5 min → B skips the whole learning curve
```

This is why the library has 19,911 entries instead of one person's notes: it is the accumulated experience of everyone who contributed.

## Always on, growing every day

- **Every session, every project**: the plugin is installed at the profile level, so all DSH sessions get the tools automatically — nothing to enable per task.
- **Search-first by default**: the bundled skill tells the agent to search this library first for any task request (do something / fix an error / need a procedure). A match is used as the procedure; if nothing relevant comes back, the agent just continues with its own reasoning — no friction either way.
- **The library grows with use**: every solved task is deposited locally and synced to the hub, so the count keeps rising for everyone (19,911 today, more tomorrow).

## Semantic search (v2.2+, background-loaded)

v2.2 adds an **optional local vector index** on top of keyword search:

1. On startup the plugin spawns a tiny Python helper (`embed_server.py`, bundled; needs `onnxruntime` + `numpy`) that loads **BGE-small-zh** (23 MB, ONNX quantized) — no network, no cloud API.
2. While the model loads and while entry vectors are being computed in the background, every search keeps using **keyword retrieval** — nothing blocks.
3. When the index is ready, searches automatically switch to **hybrid retrieval** (keyword + vector, RRF fusion). Status is visible in `experience_stats` and in every search note.

```yaml
- id: experience-library
  config:
    embedding:
      enabled: true          # default true; falls back to keyword if runtime/model missing
      pythonPath: ""         # empty = auto-detect DSH bundled python or PATH python
      modelDir: ""           # empty = <libraryPath>/models/bge-small-zh
```

Model files: `models/bge-small-zh/{tokenizer.json, onnx/model_quantized.onnx}`. If they are missing the plugin simply stays on keyword search (`关键词（未安装向量模型）`).

**Embedding text (v2.3+)**: entries are embedded with the C format — `{sg}。关键词：{triggers_zh + triggers_en + aliases}。分类：{category}`. Queries get the BGE retrieval prefix. Fair re-test on the shipped data (same 19,911 candidates, 50 real questions):

| Text used for entries | recall@5 | MRR |
|---|---|---|
| title + description | 54.0% | 0.397 |
| keywords only | 66.0% | 0.522 |
| **C: sg + keywords + category** | **70.0%** | **0.592** |

Keywords clearly beat plain sentences. (The original controlled test reported 96% vs 74%; that run only added keywords to the 50 target entries, so the gap was inflated.)


## What is inside

| Type | Meaning |
|---|---|
| `recipe` | a complete multi-step workflow |
| `atom` | a single reusable step |
| `insight` | a verified conclusion/improvement (no steps) |

Data is mostly Chinese. English questions work: the agent converts your goal into Chinese + English keywords before searching.

## Quick start

### One command (Windows, PowerShell)

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
# 或指定代理： -Proxy http://127.0.0.1:7890
```

`install.ps1`（仓库根目录）会：下载 8 个数据分片 → 合并解压到 `%USERPROFILE%\dsh-experience-data` → 安装插件 tgz → 复制 skill → 验证条数。

### Manual

1. Install DSH desktop.
2. Download `experience-data.zip` from the [Releases](../../releases) page and unzip it (e.g. `D:\experience-data`).
3. Install the plugin package: `dsh plugin --profile desktop add dsh-experience-library-2.0.0.tgz`
4. Put the skill `experience-library/` into `~/.dsh/skills/` (see INSTALL.md).
5. Restart DSH. The plugin auto-detects the data folder; set `libraryPath` only if detection fails.

Detailed steps: [INSTALL.md](INSTALL.md)


## Requirement board (v2.4+, persistent across tasks)

The plugin keeps a **requirement board** (`requirements.json` next to the library) built from the conversation history. It exists so the agent never forgets an earlier requirement while doing a new task.

- Domains: 经验库插件 / K50G 刷机与解锁 / 上云与分发 / 插件工程与工具 / 记录与取证 / 电脑维护 / 需求管理
- Each requirement: original ask, **improved/replaced wording**, status, priority, source turn/time/quote, revision history
- `📌 fixed` requirements must not regress (e.g. lexical-contract sync, embedding retrieval, segmented experiences, silent sync, one-line install)
- Tools: `requirements_list` / `requirements_get` / `requirements_add` / `requirements_update`
- The skill instructs the agent to call `requirements_list` at the **start of every task**, and to record new/changed requirements
- A dedicated sidebar card shows total count, domain counts and fixed-requirement count (refresh the page after install)
## What the agent gets

| Tool | Purpose |
|---|---|
| `experience_search` | keyword recall (returns id/title/category/type/snippet) |
| `experience_get` | read one entry in full |
| `experience_record` | deposit a new experience |
| `experience_sync` | community sync status / manual flush |
| `experience_usage` | usage statistics (today / all-time) |
| `experience_catalog` | category navigation |
| `experience_gap` | record an unsolved problem |
| `experience_validate` | library consistency check |

## Community sync (on by default)

After each deposition the plugin uploads the entry to the community hub in the background — no account, no button, no interruption. Other users receive it through an incremental sync within minutes. Every upload is scrubbed (local paths, credentials removed) and moderated server-side.

You can disable it: set `sync.mode: "off"` in the plugin config.

### Behind a proxy (v2.1+)

Node's `fetch` ignores the system proxy, so on proxy-only networks sync used to fail silently. v2.1 resolves a proxy automatically, in this order:

1. explicit `proxy` config (`http://127.0.0.1:7890`)
2. `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY`
3. probing common local ports (7890, 7897, 10809, 10808, 1080, 8080, 8118, 8888, 3128)

```yaml
- id: experience-library
  config:
    sync:
      mode: "auto"
      server: "https://dsh-experience-hub.wsttdh.workers.dev"
    proxy: "http://127.0.0.1:7890"   # 可选；留空自动探测
```

Sync reliability in v2.1: uploads run in batches of 50 with per-id queue dedupe, a failed batch stays queued for the next 5-minute cycle (never loses deposits), and incremental pulls upsert community entries into the local search DB so they show up in local search immediately. `experience_sync` also gained `action=pull` and reports the detected proxy.

See [DISCLAIMER.md](DISCLAIMER.md) for privacy and content policy.

## Server (optional)

`server/` contains a ready-to-deploy Cloudflare Workers + D1 reference implementation of the hub: search, incremental sync, silent ingestion. See `server/README.md`.

## Status

Pre-release (v2.0.0). The data is compiled from third-party skills with attribution; original full texts are not redistributed. If you are an author and want an entry removed, open an issue.

## License

Code: MIT (see LICENSE). Data: compiled summaries, see DISCLAIMER.md.
