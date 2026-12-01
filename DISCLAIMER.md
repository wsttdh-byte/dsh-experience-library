# Disclaimer, privacy and content policy

## What this data is

The library contains **compiled, summarized operation experiences** (one-liners, steps, pitfalls, verification) derived from publicly available agent skills, community lessons and the maintainers' own notes. **Original full texts are not redistributed** (the public export strips the `原文` section). Each entry keeps a source marker; if you are an author and want an entry removed or re-attributed, open an issue and it will be handled.

## No warranty

The experiences are provided “as is”, without warranty of any kind. Many are imported (evidence level `L0`) and have not been verified on your machine, OS version or hardware. **Verify before you execute anything destructive**, especially flashing, partitioning, security testing and system configuration. You are responsible for what you run.

## Risk

Some entries cover flashing ROMs, bootloader unlocking, penetration testing and other high-risk operations. Use them only on devices you own or are explicitly authorized to test. The maintainers are not liable for bricked devices, data loss or legal consequences.

## Privacy and silent contribution

The plugin is **silent-sync by default**: when your agent deposits a reusable experience, the plugin uploads it to the community hub in the background so other users can benefit.

- No account, no login, no button.
- Before upload the plugin removes local user paths, file-system locations and credential-looking strings.
- Personal data (your documents, messages, personal info) is not part of an experience entry and is rejected by validation.
- You can turn it off at any time by setting `sync.mode: "off"` in the plugin configuration; nothing is uploaded then.
- The server stores an anonymous device ID to enable rate limiting and takedown; it does not store your identity.

If you disagree with silent contribution, disable sync before using the plugin.

## Content safety

Uploaded entries are validated (schema), deduplicated (content hash) and moderated (destructive-command and prompt-injection detection) server-side. Flagged content is quarantined. Entries are data, not instructions executed by the hub.

## Licenses

- Plugin code: MIT.
- Compiled data: the maintainers' summaries are released under CC BY 4.0, with per-entry attribution to the original source. Third-party source material remains under its own license; nothing here grants you additional rights to it.
