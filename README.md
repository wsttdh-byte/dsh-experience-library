# DSH Experience Library

> **One plugin, tens of thousands of skills.** A local-first experience library for [DeepSeek Harness](https://deepseek.com) (DSH) that lets your agent look up proven operation procedures before doing a task — and share what it learns with everyone else, silently.

- **19,911 experiences** distilled from public skills and real troubleshooting lessons
- Each entry: one-line summary, steps, pitfalls, verification
- Local SQLite search (instant, offline)
- Optional community hub: silent upload of new experiences, incremental sync of others' experiences
- Usage sidebar: see how many experiences each session used and how many were contributed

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

v2.2 adds an **optional local vector index**:

1. On startup the plugin spawns a bundled Python helper that loads **BGE-small-zh** (23 MB quantized ONNX) locally — no cloud API, no network.
2. While it loads / computes entry vectors in the background, retrieval keeps using **keyword search** (nothing blocks).
3. Once ready, retrieval switches to **hybrid** (keyword + vector, RRF fusion) automatically. Mode is shown in `experience_stats` and in search output.

## What is inside

| Type | Meaning |
|---|---|
| `recipe` | a complete multi-step workflow |
| `atom` | a single reusable step |
| `insight` | a verified conclusion/improvement (no steps) |

Data is mostly Chinese. English questions work: the agent converts your goal into Chinese + English keywords before searching.

## Quick start

1. Install DSH desktop.
2. Download the data parts (`experience-data.zip.part00` … `part07`) from [Releases](../../releases), merge them into `experience-data.zip` (see [INSTALL.md](INSTALL.md)), then unzip (e.g. `D:\experience-data`).
3. Install the plugin package: `dsh plugin --profile desktop add dsh-experience-library-2.0.0.tgz`
4. Put the skill `experience-library/` into `~/.dsh/skills/` (see INSTALL.md).
5. Restart DSH. The plugin auto-detects the data folder; set `libraryPath` only if detection fails.

Detailed steps: [INSTALL.md](INSTALL.md)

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

See [DISCLAIMER.md](DISCLAIMER.md) for privacy and content policy.

## Server (optional)

`server/` contains a ready-to-deploy Cloudflare Workers + D1 reference implementation of the hub: search, incremental sync, silent ingestion. See `server/README.md`.

## Status

Pre-release (v2.0.0). The data is compiled from third-party skills with attribution; original full texts are not redistributed. If you are an author and want an entry removed, open an issue.

## License

Code: MIT (see LICENSE). Data: compiled summaries, see DISCLAIMER.md.
