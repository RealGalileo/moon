/**
 * 名言库导入：pnpm content:import
 * 只校验不写入：pnpm content:validate（CI 用）
 */
import { readFileSync } from "node:fs";
import { formatReport, importCatalog, validateCatalog } from "../lib/catalog/import";

const dryRun = process.argv.includes("--dry-run");
const source = {
  csv: readFileSync("content/quotes.csv", "utf8"),
  tagsMarkdown: readFileSync("content/tags.md", "utf8"),
};

async function main() {
  if (dryRun) {
    const report = validateCatalog(source);
    console.log(formatReport(report, { dryRun }));
    if (process.env.GITHUB_ACTIONS) {
      for (const e of report.errors) {
        console.log(`::error file=content/quotes.csv,line=${e.line},title=${e.field}::${e.message}`);
      }
    }
    return report.ok;
  }

  const { connect } = await import("../lib/db/client");
  const { gatewayEmbedder } = await import("../lib/catalog/embedder");
  const { db, close } = connect();
  try {
    const report = await importCatalog(source, { db, embedder: gatewayEmbedder });
    console.log(formatReport(report, { dryRun }));
    return report.ok;
  } finally {
    await close();
  }
}

main().then(
  (ok) => process.exit(ok ? 0 : 1),
  (e) => {
    console.error("✗ 导入失败，数据库未改动：", e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
