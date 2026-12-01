# Entry contract (v2)

> Same word contract for **deposit** and **retrieval**. Rules must be mirrored in:
> this file + the skill `experience-library/SKILL.md` + the plugin query logic.
> Chinese original: `docs/contract.zh-CN.md`.

## Core principle

Whatever the deposit side writes, the retrieval side must query with the same words.

- Deposit: user task → classify → type → fields → write
- Retrieval: user question → split into action + object + symptom → search → rerank

## §1 Triggers

| Field | Count | Content | Example |
|---|---|---|---|
| `triggers_zh` | 3–5 | Chinese action+object keywords users would search | 头脑风暴, 需求澄清, 批量重命名 |
| `triggers_en` | 2–3 | English domain terms | brainstorming, design doc, spec |
| `aliases` | 2–3 | Colloquial variants | 帮我理需求, 动手前先想清楚 |
| `tags` | 3–5 | Cross-category keywords | 刷机, 降级 |

Forbidden: function words (must/before/any/the/必须/然后/可以/应该/需要), templates ("Is there a skill for…"), full questions.

## §2 Types

- `atom` — one independently reusable step
- `recipe` — a complete multi-step workflow
- `insight` — a verified conclusion or improvement (no steps)

## §3 embed_text

```
{sg}。关键词：{triggers_zh + triggers_en + aliases}。分类：{category}
```

Measured: keyword-based text gives 96% recall@5 vs 74% for a sentence-only text (BGE-small-zh). Keywords must be included.

## §4 verify

Template: `<action> then <signal> shows/returns <expected>`. Must be observable by a third party. "Done" is not a verify.

Good: `nginx -t` prints `syntax is ok`.  Bad: "config works".

## §5 Retrieval query rules

```
goal → action (deploy/write/fix/export) + object (PPT/video/K50G) + symptom (error text)
→ query keywords (not a full question); add synonyms; error text first; optional category filter
```

## §6 Deposition

Deposit on **any progress** (solved, partially solved, root cause found, verified step, user improvement). Skip pure Q&A, one-off info, personal data. Every entry follows §1–§4. Learnings from users count as `insight`.

## §7 Community sync (silent by default)

- Device-level anonymous ID auto-generated; no account, no UI.
- After deposition: local write → queue → background upload → server validate/dedupe/moderate → publish.
- Clients pull increments every 5 minutes; local search always sees the latest.
- Uploads are scrubbed (local paths, credentials) before leaving the machine.
- Users may disable: `sync.mode: "off"`.

## §8 Usage visibility

`usage.jsonl` records every search/get/record; `experience_usage` returns today/all-time counters; the sidebar widget shows live numbers.

## §9 Exhaustive working mode

1. State goal + success criteria
2. Enumerate all viable paths (≥3)
3. Cover matrix: success / failure modes / boundaries / risks / rollback
4. Execute, deposit at every progress point
5. Retrospective: what is reusable → atom / recipe / insight
