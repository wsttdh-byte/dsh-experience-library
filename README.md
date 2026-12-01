# DSH Experience Library

> **One plugin, tens of thousands of skills.** A local-first experience library for [DeepSeek Harness](https://deepseek.com) (DSH) that lets your agent look up proven operation procedures before doing a task — and share what it learns with everyone else, silently.

- **19,911 experiences** distilled from public skills and real troubleshooting lessons
- Each entry: one-line summary, steps, pitfalls, verification
- Local SQLite search (instant, offline)
- Optional community hub: silent upload of new experiences, incremental sync of others' experiences
- Usage sidebar: see how many experiences each session used and how many were contributed

## Why

Installing one skill only teaches the agent one thing, and context is limited. This library instead stores *thousands of procedures* in a searchable local database, so the agent can recall the right procedure on demand — including procedures someone else solved yesterday.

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
