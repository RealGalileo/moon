## Agent skills

### Issue tracker

Issues are tracked in this repo's GitHub Issues via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## 开发

- Next.js 16（App Router）。API 可能和训练数据不同：写代码前先查 `node_modules/next/dist/docs/` 里的对应文档。
- 常用命令：`pnpm dev`、`pnpm test`、`pnpm content:validate`（只校验名言库）、`pnpm content:import`（导入数据库，需要 `.env.local`）、`pnpm db:generate` / `pnpm db:migrate`、`pnpm eval:match`（用真实服务跑匹配评测集，一次约 300 Neurons，和线上共用 Cloudflare 免费额度）、`pnpm eval:crisis`（危机判断 30 句测试，约 90 Neurons；改危机提示词或模型后必须跑，漏判时退出码非 0）、`pnpm usage`（看最近 14 天的匹配次数和 Neurons；评测前先看看今天还剩多少额度）、`pnpm feedback`（“不贴切”最多的条目和原因；`--export` 把用户同意附上的心事导出为评测用例，文件不要提交）。
- 环境变量用 `vercel env pull .env.local` 拉取，不要手写进代码或提交。
- 名言库的导入规则见 `docs/adr/0001-catalog-import-and-embeddings.md`，字段规则见 `content/README.md`。
