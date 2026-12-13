# 千里共婵娟

写下你的心事，找到古今中外一位处境相似的人，看他当时写下的那句话。

- 名言库：`content/`（审核流程见 `content/README.md`）
- 术语：`GLOSSARY.md`
- 架构决定：`docs/adr/`

## 本地开发

```sh
pnpm install
vercel link && vercel env pull .env.local   # 拉取数据库和 Cloudflare 向量服务的环境变量
pnpm db:migrate && pnpm content:import      # 建表并导入名言库
pnpm dev
```

只校验名言库、不写数据库：`pnpm content:validate`。运行测试：`pnpm test`（用内存数据库，不需要联网）。
