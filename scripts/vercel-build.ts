/**
 * Vercel 构建前一步。
 * 生产部署：执行迁移并导入名言库（PR 合并到 main 后，已审核条目随之上线）。
 * 预览部署：只校验，不改数据库。
 */
import { execSync } from "node:child_process";

const run = (cmd: string) => execSync(cmd, { stdio: "inherit" });

if (process.env.VERCEL_ENV === "production") {
  run("pnpm db:migrate");
  run("pnpm content:import");
} else {
  run("pnpm content:validate");
}
