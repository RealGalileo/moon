/**
 * 名言库导入：pnpm content:import
 * 只校验不写入：pnpm content:validate（CI 用）
 * 指定其他 CSV：pnpm content:import --csv path/to/quotes.csv
 */
import { readFileSync } from "node:fs";
import { formatReport, importCatalog, validateCatalog } from "../lib/catalog/import";
import { CRISIS_RESOURCES_PATH } from "../lib/safety/load";
import { parseCrisisResources } from "../lib/safety/resources";

const dryRun = process.argv.includes("--dry-run");
const csvFlag = process.argv.indexOf("--csv");
const csvPath = csvFlag !== -1 ? process.argv[csvFlag + 1] : "content/quotes.csv";
const source = {
  csv: readFileSync(csvPath, "utf8"),
  tagsMarkdown: readFileSync("content/tags.md", "utf8"),
};

/** 危机援助资源表也在这里一起校验（CI 和每次导入都会跑）。 */
function validateCrisisResources() {
  const { rows, errors } = parseCrisisResources(readFileSync(CRISIS_RESOURCES_PATH, "utf8"));
  if (errors.length === 0) {
    const live = rows.filter((r) => r.verifiedAt).length;
    console.log(`✓ 危机援助资源：${rows.length} 条，其中已核实 ${live} 条`);
    return true;
  }
  console.log(`✗ 危机援助资源有 ${errors.length} 处错误：`);
  for (const e of errors) {
    console.log(`  第 ${e.line} 行 ${e.field}：${e.message}`);
    if (process.env.GITHUB_ACTIONS) {
      console.log(`::error file=${CRISIS_RESOURCES_PATH},line=${e.line},title=${e.field}::${e.message}`);
    }
  }
  return false;
}

async function main() {
  if (!validateCrisisResources()) return false;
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
  const { cloudflareEmbedder } = await import("../lib/catalog/embedder");
  const { db, close } = connect();
  try {
    const report = await importCatalog(source, { db, embedder: cloudflareEmbedder() });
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
