import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS, quotes } from "../db/schema";
import { importCatalog, validateCatalog, type Database, type Embedder } from "./import";
import { nearestLiveQuotes } from "./search";

const ROOT = join(__dirname, "../..");
const TAGS = readFileSync(join(ROOT, "content/tags.md"), "utf8");
const COLUMNS =
  "id,status,reviewed_at,quote_original,original_lang,quote_zh_hans,quote_zh_hant,quote_en,context_original,context_zh_hans,context_zh_hant,context_en,context_reviewed_at,author_zh_hans,author_zh_hant,author_en,work_zh_hans,work_zh_hant,work_en,year,source,translation_source,situation_zh_hans,situation_zh_hant,situation_en,situation_tags,emotion_tags,tone,reviewer_notes,crisis_exclude".split(
    ",",
  );

type Row = Record<string, string>;

function entry(overrides: Row = {}): Row {
  return {
    id: "su-shi-dingfengbo",
    status: "reviewed",
    reviewed_at: "2026-12-12",
    quote_original: "",
    original_lang: "lzh",
    quote_zh_hans: "竹杖芒鞋轻胜马，谁怕？一蓑烟雨任平生。",
    quote_zh_hant: "竹杖芒鞋輕勝馬，誰怕？一蓑煙雨任平生。",
    quote_en: "Bamboo staff and straw sandals beat a horse. Who's afraid?",
    context_original: "",
    context_zh_hans: "莫听穿林打叶声，何妨吟啸且徐行。竹杖芒鞋轻胜马，谁怕？一蓑烟雨任平生",
    context_zh_hant: "",
    context_en: "",
    context_reviewed_at: "",
    author_zh_hans: "苏轼",
    author_zh_hant: "蘇軾",
    author_en: "Su Shi",
    work_zh_hans: "定风波",
    work_zh_hant: "定風波",
    work_en: "Calming the Waves",
    year: "1082",
    source: "《东坡乐府》",
    translation_source: "英译：自译",
    situation_zh_hans: "乌台诗案后被贬黄州，途中遇雨。",
    situation_zh_hant: "烏臺詩案後被貶黃州，途中遇雨。",
    situation_en: "Exiled to Huangzhou after a political trial; caught in the rain.",
    situation_tags: "仕途受挫|人生低谷",
    emotion_tags: "释然",
    tone: "释然",
    reviewer_notes: "",
    crisis_exclude: "",
    ...overrides,
  };
}

function csv(...rows: Row[]): string {
  const q = (v: string) => `"${v.replaceAll('"', '""')}"`;
  return [COLUMNS.map(q).join(","), ...rows.map((r) => COLUMNS.map((c) => q(r[c] ?? "")).join(","))].join(
    "\n",
  );
}

/** 假的向量模型：同一段文本永远得到同一个向量，并记下被调用了几次。 */
class FakeEmbedder implements Embedder {
  modelId = "fake/embedding";
  calls: string[][] = [];
  fail = false;
  async embed(texts: string[]) {
    this.calls.push(texts);
    if (this.fail) throw new Error("向量服务不可用");
    return texts.map((t) => {
      const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
      for (let i = 0; i < t.length; i++) v[(t.charCodeAt(i) * 31 + i) % EMBEDDING_DIMENSIONS] += 1;
      v[0] += 1;
      return v;
    });
  }
}

let db: Database;
let embedder: FakeEmbedder;

beforeEach(async () => {
  const client = new PGlite({ extensions: { vector } });
  const pglite = drizzle({ client });
  await migrate(pglite, { migrationsFolder: join(ROOT, "drizzle") });
  db = pglite as unknown as Database;
  embedder = new FakeEmbedder();
});

const run = (csvText: string) => importCatalog({ csv: csvText, tagsMarkdown: TAGS }, { db, embedder });
const allRows = () => db.select().from(quotes).orderBy(asc(quotes.id));
const someVector = () => new Array(EMBEDDING_DIMENSIONS).fill(1);

describe("名言库校验", () => {
  it("仓库里的 content/quotes.csv 能通过校验", () => {
    const report = validateCatalog({
      csv: readFileSync(join(ROOT, "content/quotes.csv"), "utf8"),
      tagsMarkdown: TAGS,
    });
    expect(report.errors).toEqual([]);
    expect(report.counts.reviewed).toBeGreaterThan(0);
  });

  it("已审核的条目缺 reviewed_at：报出行号和字段名，什么都不写", async () => {
    const report = await run(csv(entry({ id: "a" }), entry({ id: "b", reviewed_at: "" })));
    expect(report.ok).toBe(false);
    expect(report.errors).toContainEqual(expect.objectContaining({ line: 3, field: "reviewed_at" }));
    expect(await allRows()).toEqual([]);
    expect(embedder.calls).toEqual([]);
  });

  it("已审核的条目缺任何必填字段都会报错", async () => {
    const report = await run(csv(entry({ source: "", situation_en: "" })));
    expect(report.errors.map((e) => e.field)).toEqual(["source", "situation_en"]);
  });

  it("外文原文的已审核条目必须填 quote_original", () => {
    const report = validateCatalog({ csv: csv(entry({ original_lang: "en" })), tagsMarkdown: TAGS });
    expect(report.errors).toContainEqual(expect.objectContaining({ line: 2, field: "quote_original" }));
  });

  it("草稿可以缺字段", () => {
    const report = validateCatalog({
      csv: csv(entry({ status: "draft", reviewed_at: "", source: "", tone: "" })),
      tagsMarkdown: TAGS,
    });
    expect(report.errors).toEqual([]);
    expect(report.counts).toEqual({ draft: 1, reviewed: 0, retired: 0 });
  });

  it("标签不在 tags.md 里时报错", async () => {
    const report = await run(csv(entry({ situation_tags: "仕途受挫|摸鱼", emotion_tags: "开心" })));
    expect(report.errors).toEqual([
      expect.objectContaining({ line: 2, field: "situation_tags", message: expect.stringContaining("摸鱼") }),
      expect.objectContaining({ line: 2, field: "emotion_tags", message: expect.stringContaining("开心") }),
    ]);
    expect(await allRows()).toEqual([]);
  });

  it("ID 重复时报出两处行号", async () => {
    const report = await run(csv(entry({ id: "a" }), entry({ id: "b" }), entry({ id: "a" })));
    expect(report.errors).toEqual([
      expect.objectContaining({ line: 4, field: "id", message: expect.stringContaining("第 2 行") }),
    ]);
    expect(await allRows()).toEqual([]);
  });

  it("字段里有换行时，行号仍然指向这条记录的第一行", () => {
    const report = validateCatalog({
      csv: csv(entry({ id: "a", context_zh_hans: "" , situation_zh_hans: "第一行\n第二行" }), entry({ id: "b", tone: "开心" })),
      tagsMarkdown: TAGS,
    });
    expect(report.errors).toEqual([expect.objectContaining({ line: 4, field: "tone" })]);
  });

  it("原文选段不包含名句时报错；名句句末标点不同不算错", () => {
    const bad = validateCatalog({
      csv: csv(entry({ context_zh_hans: "莫听穿林打叶声，何妨吟啸且徐行。" })),
      tagsMarkdown: TAGS,
    });
    expect(bad.errors).toEqual([expect.objectContaining({ line: 2, field: "context_zh_hans" })]);

    const ok = validateCatalog({ csv: csv(entry()), tagsMarkdown: TAGS });
    expect(ok.errors).toEqual([]);
  });
});

describe("crisis_exclude 列", () => {
  it("只能留空或填 yes", () => {
    const report = validateCatalog({ csv: csv(entry({ crisis_exclude: "是" })), tagsMarkdown: TAGS });
    expect(report.errors).toEqual([expect.objectContaining({ line: 2, field: "crisis_exclude" })]);
  });

  it("没有这一列的老表格照样能通过", () => {
    const old = csv(entry()).replace(/,"crisis_exclude"/, "").replace(/,""$/m, "");
    expect(old).not.toContain("crisis_exclude");
    expect(validateCatalog({ csv: old, tagsMarkdown: TAGS }).errors).toEqual([]);
  });

  it("疑似危机时检索跳过标了 yes 的条目，平时照常检索", async () => {
    await run(csv(entry({ id: "a", crisis_exclude: "yes" }), entry({ id: "b" })));
    const normal = await nearestLiveQuotes(db, someVector(), { limit: 10 });
    expect(normal.map((h) => h.id).sort()).toEqual(["a", "b"]);
    const careful = await nearestLiveQuotes(db, someVector(), { limit: 10, avoidCrisisExcluded: true });
    expect(careful.map((h) => h.id)).toEqual(["b"]);
  });
});

describe("名言库导入", () => {
  it("导入后打印三类数量", async () => {
    const report = await run(
      csv(entry({ id: "a" }), entry({ id: "b", status: "draft" }), entry({ id: "c", status: "retired" })),
    );
    expect(report.ok).toBe(true);
    expect(report.counts).toEqual({ draft: 1, reviewed: 1, retired: 1 });
    expect(report.written).toBe(3);
  });

  it("用已有 ID 重新导入会更新条目，不产生重复", async () => {
    await run(csv(entry({ id: "a" })));
    await run(csv(entry({ id: "a", year: "1083" })));
    const rows = await allRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].year).toBe("1083");
  });

  it("只给新增或处境改动过的条目重算向量", async () => {
    await run(csv(entry({ id: "a" }), entry({ id: "b" })));
    expect(embedder.calls.flat()).toHaveLength(2);

    embedder.calls = [];
    const report = await run(
      csv(entry({ id: "a", year: "1083" }), entry({ id: "b", situation_zh_hans: "新的处境" }), entry({ id: "c" })),
    );
    expect(report.embedded.sort()).toEqual(["b", "c"]);
    expect(embedder.calls.flat()).toHaveLength(2);
  });

  it("没重算向量的条目保留原来的向量", async () => {
    await run(csv(entry({ id: "a" })));
    const [before] = await allRows();
    await run(csv(entry({ id: "a", year: "1083" })));
    const [after] = await allRows();
    expect(after.year).toBe("1083");
    expect(after.embedding).toEqual(before.embedding);
    expect(after.embedding).not.toBeNull();
  });

  it("只有已审核的条目能被检索到，草稿和已下线的不行", async () => {
    await run(csv(entry({ id: "live" }), entry({ id: "draft", status: "draft" }), entry({ id: "gone", status: "retired" })));
    const hits = await nearestLiveQuotes(db, someVector(), { limit: 10 });
    expect(hits.map((h) => h.id)).toEqual(["live"]);
  });

  it("已审核的条目改为 retired 后就检索不到了", async () => {
    await run(csv(entry({ id: "a" }), entry({ id: "b" })));
    await run(csv(entry({ id: "a" }), entry({ id: "b", status: "retired" })));
    const hits = await nearestLiveQuotes(db, someVector(), { limit: 10 });
    expect(hits.map((h) => h.id)).toEqual(["a"]);
  });

  it("CSV 里删掉的条目被标为下线", async () => {
    await run(csv(entry({ id: "a" }), entry({ id: "b" })));
    const report = await run(csv(entry({ id: "a" })));
    expect(report.retiredMissing).toEqual(["b"]);
    const rows = await allRows();
    expect(rows.map((r) => [r.id, r.status])).toEqual([
      ["a", "reviewed"],
      ["b", "retired"],
    ]);
  });

  it("检索时可以排除指定条目", async () => {
    await run(csv(entry({ id: "a" }), entry({ id: "b" })));
    const hits = await nearestLiveQuotes(db, someVector(), { limit: 10, excludeIds: ["a"] });
    expect(hits.map((h) => h.id)).toEqual(["b"]);
  });

  it("context_reviewed_at 为空时不导出原文选段，名句照常上线", async () => {
    await run(csv(entry({ id: "a" }), entry({ id: "b", context_reviewed_at: "2026-12-14" })));
    const [a, b] = await allRows();
    expect(a.status).toBe("reviewed");
    expect(a.quoteZhHans).toContain("竹杖芒鞋");
    expect(a.contextZhHans).toBeNull();
    expect(b.contextZhHans).toContain("莫听穿林打叶声");
  });

  it("向量服务出错时，数据库保持原样", async () => {
    await run(csv(entry({ id: "a" })));
    embedder.fail = true;
    await expect(run(csv(entry({ id: "a", year: "1083" }), entry({ id: "b" })))).rejects.toThrow();
    const rows = await allRows();
    expect(rows.map((r) => [r.id, r.year])).toEqual([["a", "1082"]]);
  });
});
