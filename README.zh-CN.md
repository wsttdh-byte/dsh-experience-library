# DSH 经验库

> **一个插件 = 19,911 个 skill。** 给 [DeepSeek Harness](https://deepseek.com)（DSH）用的本地经验库：AI 做任务前先查「前人验证过的操作流程」，做完新经验自动沉淀，并静默同步给社区。

- **19,911 条经验**（recipe 流程 / atom 单步 / insight 结论），来自公开 skill 与真实踩坑记录
- 每条都有：一句话摘要、步骤、踩坑、验证方法、证据等级
- 本地 SQLite 检索（毫秒级、离线可用）
- 可选社区网络：静默上传新经验、5 分钟内增量拉取别人的经验
- 侧边栏统计：本次会话用了几条、沉淀了几条

---

## 为什么不是「装很多个 skill」

装 skill 是「一次学一件事」，而且每个 skill 都常驻上下文，装几十个就开始挤占 AI 的脑子。

经验库换了个思路：**把几万条流程放进一个可检索的本地数据库**，AI 平时只带一个「检索工具」，**任务来了才把最匹配的几条读进来**。

## 一个插件 = 19,911 个 skill（按需调用）

装一次，AI 就**拥有库里全部流程的调用权**——不用一个个装 skill，不占上下文，也不用你判断今天该装哪个。

它不会把 19,911 条全部塞进提示词（那不可能），而是：

```
AI 做任务 → 用「动作+对象+症状」查库 → 命中 3-5 条候选 → 精排读 1-2 条全文 → 按步骤执行
         → 遇到新坑 → 自动沉淀成新条目 → 静默上传社区
```

| | 逐个装 skill | 装这个插件 |
|---|---|---|
| 可用技能数 | 装一个 = 1 个 | **19,911 个**（社区还在涨） |
| 上下文占用 | 每个 skill 都常驻 | **≈0，检索命中才读** |
| 更新 | 手动一个个换 | **静默社区同步** |
| 成长 | 你教它 | 它自己学，还给所有人用 |

所以「装一个插件 = 装下几万个 skill」在**可用性**层面是成立的：**全部随叫随到，但不用全部背下来。** 每个任务都会自动获得最匹配的流程，这就是默认行为，不需要你额外操作。

---

## 里面有什么

| 类型 | 含义 |
|---|---|
| `recipe` | 完整多步流程（如「K50G 刷移植 ROM」） |
| `atom` | 单个可复用步骤（如「刷工程 abl」） |
| `insight` | 验证过的结论/判断（如「售后刷机保留解锁」） |

数据以中文为主。英文提问也能用：AI 会把目标拆成中英关键词再检索。

## 快速开始

### 一键安装（Windows）

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
# 需要代理时： -Proxy http://127.0.0.1:7890
```

脚本会：下载数据 → 合并解压到 `%USERPROFILE%\dsh-experience-data` → 安装插件 → 复制 skill → 验证条数。

### 手动安装

1. 安装 DSH desktop
2. 从 [Releases](../../releases) 下载 `experience-data.zip` 的 8 个分片，合并解压（见 [INSTALL.md](INSTALL.md)）
3. 安装插件：`dsh plugin --profile desktop add dsh-experience-library-2.1.0.tgz`
4. 把 `experience-library/` skill 放进 `~/.dsh/skills/`
5. 重启 DSH，插件会自动找到数据目录

## AI 拿到哪些工具

| 工具 | 作用 |
|---|---|
| `experience_search` | 按关键词召回（id/标题/类目/摘要） |
| `experience_get` | 读一条经验全文 |
| `experience_record` | 沉淀新经验 |
| `experience_sync` | 社区同步状态 / 手动上传 / 拉取 |
| `experience_usage` | 使用统计（今日/累计） |
| `experience_catalog` | 按类目浏览 |
| `experience_gap` | 记录「还没有经验」的问题 |
| `experience_validate` | 检查库一致性 |

## 社区同步（默认开启）

每次沉淀后，插件在后台把条目上传到社区中心——**无账号、无按钮、无打扰**。别人几分钟内就能增量拿到。上传前会自动脱敏（本地路径、凭据等），服务端还有内容审核。

不想参与：配置里设 `sync.mode: "off"`。

## 服务端（可选）

`server/` 是一套开箱即用的 Cloudflare Workers + D1 参考实现：检索、增量同步、静默入库。详见 `server/README.md`。

## 状态

v2.1.0。数据来自第三方 skill 的摘要与真实排错记录，标注来源；不重新分发原文。作者要求下架请开 issue。

## 许可

代码 MIT（见 LICENSE）。数据为编译摘要，见 DISCLAIMER.md。
