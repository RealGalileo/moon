import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Locale } from "../match/card";
import { liveCrisisResources, parseCrisisResources } from "./resources";

/** 线上读取 content/crisis-resources.csv（next.config.ts 里把它打进了函数包）。 */
export const CRISIS_RESOURCES_PATH = "content/crisis-resources.csv";

let rows: ReturnType<typeof parseCrisisResources>["rows"] | undefined;

export function loadCrisisResources(locale: Locale) {
  if (!rows) {
    const parsed = parseCrisisResources(readFileSync(join(process.cwd(), CRISIS_RESOURCES_PATH), "utf8"));
    // 表格有错时 CI 会拦住；万一漏到线上，只丢掉出错的行，其余照常显示。
    const bad = new Set(parsed.errors.map((e) => e.line));
    if (bad.size > 0) console.error(`[crisis] ${CRISIS_RESOURCES_PATH} 有 ${bad.size} 行校验不通过，已跳过`);
    rows = parsed.rows.filter((r) => !bad.has(r.line));
  }
  return liveCrisisResources(rows, locale);
}
