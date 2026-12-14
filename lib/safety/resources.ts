import { parse } from "csv-parse/sync";
import type { Locale } from "../match/card";
import { REGIONS, type CrisisResource, type CrisisResources, type Region } from "./regions";

export * from "./regions";

/**
 * 危机援助资源：content/crisis-resources.csv。
 * 只有审核者核实过号码（verified_at 填了日期）的行才会显示给用户。
 */
interface ResourceRow {
  line: number;
  region: Region;
  name: Record<Locale, string>;
  phone: string | null;
  hours: Record<Locale, string | null>;
  url: string | null;
  verifiedAt: string | null;
}

export interface ResourceError {
  line: number;
  field: string;
  message: string;
}

const REQUIRED = ["region", "name_zh_hans", "name_zh_hant", "name_en"] as const;
const COLUMNS = [
  ...REQUIRED,
  "phone",
  "hours_zh_hans",
  "hours_zh_hant",
  "hours_en",
  "url",
  "source_url",
  "verified_at",
  "notes",
] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PHONE = /^[0-9+\-\s()]+$/;

export function parseCrisisResources(csvText: string): { rows: ResourceRow[]; errors: ResourceError[] } {
  const rows: ResourceRow[] = [];
  const errors: ResourceError[] = [];
  let records: { record: Record<string, string>; info: { lines: number } }[];
  try {
    records = parse(csvText, { columns: true, info: true, bom: true, skip_empty_lines: true });
  } catch (e) {
    return { rows, errors: [{ line: 0, field: "(CSV)", message: `CSV 格式错误：${(e as Error).message}` }] };
  }
  const header = records[0] ? Object.keys(records[0].record) : [];
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (records.length > 0 && missing.length > 0) {
    return { rows, errors: missing.map((c) => ({ line: 1, field: c, message: "表头缺少这一列" })) };
  }

  for (const { record, info } of records) {
    const line = info.lines;
    const v = (f: string) => (record[f] ?? "").trim() || null;
    const fail = (field: string, message: string) => errors.push({ line, field, message });
    for (const f of REQUIRED) if (!v(f)) fail(f, "不能为空");
    const region = v("region");
    if (region && !(REGIONS as readonly string[]).includes(region)) {
      fail("region", `必须是 ${REGIONS.join(" / ")} 之一，现在是“${region}”`);
    }
    const phone = v("phone");
    if (phone && !PHONE.test(phone)) fail("phone", `只能包含数字、空格、+、-、括号，现在是“${phone}”`);
    const verifiedAt = v("verified_at");
    if (verifiedAt && !DATE.test(verifiedAt)) fail("verified_at", `日期格式应为 2026-12-15，现在是“${verifiedAt}”`);
    const url = v("url");
    if (url && !/^https?:\/\//.test(url)) fail("url", "必须以 https:// 或 http:// 开头");
    if (!phone && !url) fail("phone", "电话和网址至少填一个");

    rows.push({
      line,
      region: region as Region,
      name: { "zh-Hans": v("name_zh_hans") ?? "", "zh-Hant": v("name_zh_hant") ?? "", en: v("name_en") ?? "" },
      phone,
      hours: { "zh-Hans": v("hours_zh_hans"), "zh-Hant": v("hours_zh_hant"), en: v("hours_en") },
      url,
      verifiedAt,
    });
  }
  return { rows, errors };
}

/** 按地区分组、按语言挑字段，只保留核实过的。 */
export function liveCrisisResources(rows: ResourceRow[], locale: Locale): CrisisResources {
  const out = Object.fromEntries(REGIONS.map((r) => [r, [] as CrisisResource[]])) as CrisisResources;
  for (const row of rows) {
    if (!row.verifiedAt) continue;
    out[row.region].push({ name: row.name[locale], phone: row.phone, hours: row.hours[locale], url: row.url });
  }
  return out;
}
