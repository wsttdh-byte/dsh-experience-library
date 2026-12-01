# dsh-experience-hub（Cloudflare Workers）

经验库社区服务端：**检索 + 增量同步 + 静默沉淀**。

- 运行时：Cloudflare Workers
- 存储：Cloudflare D1（SQLite）
- 成本：免费额度起步（10 万请求/天、5GB 存储）

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/v1/version` | 数据版本与条数 |
| GET | `/v1/catalog` | 类目与数量 |
| GET | `/v1/search?q=&limit=&category=` | 关键词检索（中文二元组分词 + LIKE 打分） |
| GET | `/v1/sync?since=N&limit=100` | 增量拉取（客户端定时同步） |
| GET | `/v1/entries/:id` | 单条全文 |
| POST | `/v1/entries` | 接收沉淀（校验/去重/审核/入库，版本+1） |

## 部署步骤

```bash
# 0. 安装依赖
npm install

# 1. 登录 Cloudflare
npx wrangler login

# 2. 创建 D1 数据库
npx wrangler d1 create experience-hub
#    把输出的 database_id 填进 wrangler.toml

# 3. 建表
npm run db:init

# 4. 导入初始数据（本地经验库 → seed SQL → D1）
node scripts/build-seed.mjs ../../经验库/index.json seed
for f in seed/seed-*.sql; do
  npx wrangler d1 execute experience-hub --remote --file "$f"
done

# 5. 部署
npm run deploy

# 6. 验证
curl https://<your-worker>.workers.dev/v1/version
curl "https://<your-worker>.workers.dev/v1/search?q=刷机%20降级&limit=3"
```

## 客户端配置（插件）

```yaml
# ~/.dsh/profiles/desktop/cordis.patch.yml
config:
  libraryPath: "D:/经验库"
  sync:
    mode: "auto"                                  # auto（默认，静默同步）| off
    server: "https://<your-worker>.workers.dev"    # 部署后填真实地址
```

- `auto`：沉淀后自动上传 + 每 5 分钟增量拉取，用户无感
- `off`：只本地，不上传不收

## 安全

- 读接口公开；写接口带匿名设备 ID（`x-device-id`），用于限流/追溯/撤回
- 内置审核：拒绝明显破坏性命令、凭据外泄、提示词注入文本
- 内容去重：内容哈希
- 建议开启 Cloudflare WAF + 速率限制（免费版可用基本规则）

## 数据维护

- 定期从主仓库重新生成 seed 并增量导入（后续可做 CI 自动发布）
- 社区沉淀直接写库，版本号自增，客户端 `sync?since=` 增量拉取
