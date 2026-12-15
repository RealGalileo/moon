import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { liveCrisisResources, parseCrisisResources } from "./resources";

const HEADER =
  '"region","name_zh_hans","name_zh_hant","name_en","phone","hours_zh_hans","hours_zh_hant","hours_en","url","source_url","verified_at","notes"';
const row = (cells: Partial<Record<string, string>>) =>
  HEADER.split(",")
    .map((h) => `"${cells[h.replaceAll('"', "")] ?? ""}"`)
    .join(",");
const base = { region: "cn", name_zh_hans: "热线", name_zh_hant: "熱線", name_en: "Hotline", phone: "12356" };

describe("危机援助资源表", () => {
  it("仓库里的 content/crisis-resources.csv 能通过校验", () => {
    const text = readFileSync(join(__dirname, "../../content/crisis-resources.csv"), "utf8");
    expect(parseCrisisResources(text).errors).toEqual([]);
  });

  it("只显示核实过（verified_at 有日期）的号码，按地区分组", () => {
    const { rows, errors } = parseCrisisResources(
      [
        HEADER,
        row({ ...base, verified_at: "2026-12-15", hours_zh_hans: "24 小时" }),
        row({ ...base, phone: "400-000-0000" }),
        row({ ...base, region: "hk", phone: "18111", verified_at: "2026-12-15" }),
      ].join("\n"),
    );
    expect(errors).toEqual([]);
    const live = liveCrisisResources(rows, "zh-Hans");
    expect(live.cn).toEqual([{ name: "热线", phone: "12356", hours: "24 小时", url: null }]);
    expect(live.hk.map((r) => r.phone)).toEqual(["18111"]);
    expect(live.tw).toEqual([]);
  });

  it("按界面语言挑名称", () => {
    const { rows } = parseCrisisResources([HEADER, row({ ...base, verified_at: "2026-12-15" })].join("\n"));
    expect(liveCrisisResources(rows, "en").cn[0].name).toBe("Hotline");
    expect(liveCrisisResources(rows, "zh-Hant").cn[0].name).toBe("熱線");
  });

  it("地区、号码、日期写错时报出行号和字段", () => {
    const { errors } = parseCrisisResources(
      [HEADER, row({ ...base, region: "jp" }), row({ ...base, phone: "一二三" }), row({ ...base, verified_at: "12/15" })].join("\n"),
    );
    expect(errors.map((e) => [e.line, e.field])).toEqual([
      [2, "region"],
      [3, "phone"],
      [4, "verified_at"],
    ]);
  });

  it("电话和网址至少要有一个", () => {
    const { errors } = parseCrisisResources([HEADER, row({ ...base, phone: "" })].join("\n"));
    expect(errors.map((e) => e.field)).toEqual(["phone"]);
  });
});
