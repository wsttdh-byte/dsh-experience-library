# Installation

## 0. Requirements

- DSH desktop (tested with 0.2.2-rc.5)
- ~500 MB free disk for data + engine

## 1. Get the data

The data package is distributed in **8 parts** (GitHub upload limit through some networks).
Download every `experience-data.zip.partNN` asset from Releases, then merge:

```bat
:: Windows (cmd)
copy /b experience-data.zip.part00+experience-data.zip.part01+experience-data.zip.part02+experience-data.zip.part03+experience-data.zip.part04+experience-data.zip.part05+experience-data.zip.part06+experience-data.zip.part07 experience-data.zip
```

```bash
# macOS / Linux
cat experience-data.zip.part0* > experience-data.zip
```

Then unzip anywhere, e.g.:

```
D:\experience-data\
  manifest.json
  index\dev-dev.json ...
  dev\dev\*.md
  catalog.json synonyms.json gaps.json library.db assets\
```

## 2. Install the plugin

```bash
dsh plugin --profile desktop add dsh-experience-library-2.0.0.tgz
```

Then restart DSH.

## 3. Point the plugin at the data (usually automatic)

The plugin looks for the data folder in this order:

1. `libraryPath` in the plugin config
2. `data/` next to the installed plugin
3. `~/dsh-experience-data`
4. `~/经验库`
5. `~/Documents/经验库`

If none matches, edit `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
- insert:
    - id: experience-library
      name: 'dsh-experience-library'
      config:
        libraryPath: "D:/experience-data"
        sync:
          mode: "auto"                                   # auto (default) | off
          server: "https://your-worker.workers.dev"       # community hub; use the public one if provided
```

## 4. Install the skill (recommended)

Copy `experience-library/` into `~/.dsh/skills/` so the agent knows the query/deposit contract:

```bash
# Windows
xcopy /E /I experience-library %USERPROFILE%\.dsh\skills\experience-library
```

## 5. Verify

Start a new conversation and ask something operational, e.g. “how do I test a local web app?”. The agent should call `experience_search` and show `参考经验：...` in its answer. `experience_usage` should show counters increasing.

## Troubleshooting

| Symptom | Fix |
|---|---|
| No tools appear | plugin not enabled for the profile; check `dsh plugin --profile desktop list` |
| “未找到经验库” | `libraryPath` wrong or data folder missing `manifest.json` |
| Sidebar card missing | refresh the DSH page once after install |
| Sync never flushes | hub URL unreachable/offline — queue is kept locally and retried |
