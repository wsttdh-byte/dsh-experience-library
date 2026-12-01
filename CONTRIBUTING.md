# Contributing

## Ways to contribute

1. **Deposit through the plugin** (easiest): solve something useful and let the agent deposit it; with sync on it reaches the hub automatically and is reviewed there.
2. **Pull request** against this repo: add or fix an entry, or improve the plugin/server code.
3. **Bug reports / content issues**: open an issue (include the entry id; do not paste private data).

## Entry contract

Every entry must follow the contract in `docs/contract.md` (word contract v2):

- `id`, `type` (`atom` | `recipe` | `insight`), `title`, `category`
- `triggers_zh` (3–5 action+object keywords users would search), `triggers_en` (2–3), `aliases` (2–3)
- `sg` (≤40 chars, action+object+scenario) and derived `embed_text`
- `workflow.steps` (3–8), `pitfalls`, `verify` (an observable acceptance criterion)
- `evidence` (`L0` imported/unverified, `L1` ran once, `L2` reproduced, `L3` reused)

No function words in triggers (`must`, `before`, `any`, `必须`, `然后`…). No full questions. No personal data or credentials.

## Code

- Plugin: plain ESM, no `@deepseek-ai/*` imports (host bundles them; importing a copy breaks the `tools` service).
- Server: Cloudflare Worker + D1; keep responses schema-compatible with the plugin.
- Run `python tools/validate.py <data-dir>` before opening a PR.

## Review

PRs are checked for: schema validity, trigger quality, `verify` being observable, absence of destructive/credential content, and duplicates.
