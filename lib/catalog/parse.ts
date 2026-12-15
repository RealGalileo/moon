import { parse } from "csv-parse/sync";
import type { TagVocabulary } from "./tags";

export const STATUSES = ["draft", "reviewed", "retired"] as const;
export const TONES = ["慰藉", "激励", "释然", "同喜"] as const;
export type Status = (typeof STATUSES)[number];
export type Tone = (typeof TONES)[number];

/** 名言条目：CSV 一行校验通过后的样子。空字段一律是 null。 */
export interface CatalogEntry {
  line: number;
  id: string;
  status: Status;
  reviewedAt: string | null;
  quoteOriginal: string | null;
  originalLang: string | null;
  quoteZhHans: string | null;
  quoteZhHant: string | null;
  quoteEn: string | null;
  contextOriginal: string | null;
  contextZhHans: string | null;
  contextZhHant: string | null;
  contextEn: string | null;
  contextReviewedAt: string | null;
  authorZhHans: string | null;
  authorZhHant: string | null;
  authorEn: string | null;
  workZhHans: string | null;
  workZhHant: string | null;
  workEn: string | null;
  year: string | null;
  source: string | null;
  translationSource: string | null;
  situationZhHans: string | null;
  situationZhHant: string | null;
  situationEn: string | null;
  situationTags: string[];
  emotionTags: string[];
  tone: Tone | null;
  /** 疑似危机时不参与匹配（例如涉及轻生、“忍辱偷生”的条目）。 */
  crisisExclude: boolean;
}

export interface CatalogError {
  /** CSV 中的行号，表头是第 1 行。 */
  line: number;
  field: string;
  message: string;
}

export interface ParsedCatalog {
  entries: CatalogEntry[];
  errors: CatalogError[];
}

const COLUMNS = [
  "id",
  "status",
  "reviewed_at",
  "quote_original",
  "original_lang",
  "quote_zh_hans",
  "quote_zh_hant",
  "quote_en",
  "context_original",
  "context_zh_hans",
  "context_zh_hant",
  "context_en",
  "context_reviewed_at",
  "author_zh_hans",
  "author_zh_hant",
  "author_en",
  "work_zh_hans",
  "work_zh_hant",
  "work_en",
  "year",
  "source",
  "translation_source",
  "situation_zh_hans",
  "situation_zh_hant",
  "situation_en",
  "situation_tags",
  "emotion_tags",
  "tone",
  "reviewer_notes",
] as const;

/** 可选列：表格里没有这一列时按空处理，方便老表格和其他分支合并。 */
const OPTIONAL_COLUMNS = ["crisis_exclude"] as const;
/** crisis_exclude 列的取值：填 yes 表示疑似危机时不推荐这一条。 */
const CRISIS_EXCLUDE_YES = "yes";

/** 标为 reviewed 时必须填写的字段。 */
const REQUIRED_WHEN_REVIEWED = [
  "reviewed_at",
  "original_lang",
  "quote_zh_hans",
  "quote_zh_hant",
  "quote_en",
  "author_zh_hans",
  "author_zh_hant",
  "author_en",
  "work_zh_hans",
  "work_zh_hant",
  "work_en",
  "year",
  "source",
  "translation_source",
  "situation_zh_hans",
  "situation_zh_hant",
  "situation_en",
  "situation_tags",
  "emotion_tags",
  "tone",
] as const;

/** 原文是这些语言时，名句直接写在简繁两栏里，quote_original 留空。 */
const CHINESE_LANGS = new Set(["lzh", "zh"]);

/** 原文选段与名句的对应关系。 */
const CONTEXT_PAIRS = [
  ["context_original", "quote_original"],
  ["context_zh_hans", "quote_zh_hans"],
  ["context_zh_hant", "quote_zh_hant"],
  ["context_en", "quote_en"],
] as const;

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TRAILING_PUNCTUATION = /[。，；！？、…!?.,;:：\s]+$/u;

type Row = Record<string, string>;

export function parseCatalog(csvText: string, vocab: TagVocabulary): ParsedCatalog {
  const errors: CatalogError[] = [];
  const entries: CatalogEntry[] = [];

  let records: { record: Row; info: { lines: number } }[];
  try {
    records = parse(csvText, {
      columns: true,
      info: true,
      bom: true,
      skip_empty_lines: true,
    });
  } catch (e) {
    const err = e as Error & { lines?: number };
    return {
      entries,
      errors: [{ line: err.lines ?? 0, field: "(CSV)", message: `CSV 格式错误：${err.message}` }],
    };
  }

  const header = records[0] ? Object.keys(records[0].record) : [];
  const missingColumns = COLUMNS.filter((c) => !header.includes(c));
  if (records.length > 0 && missingColumns.length > 0) {
    return {
      entries,
      errors: missingColumns.map((c) => ({ line: 1, field: c, message: "表头缺少这一列" })),
    };
  }

  const seenIds = new Map<string, number>();

  for (const { record, info } of records) {
    // info.lines 是这条记录结束的行号；字段里的换行数就是它跨了几行。
    const newlines = Object.values(record).reduce((n, v) => n + (v.match(/\n/g)?.length ?? 0), 0);
    const line = info.lines - newlines;
    const fail = (field: string, message: string) => errors.push({ line, field, message });
    const v = (field: string): string | null => {
      const value = (record[field] ?? "").trim();
      return value === "" ? null : value;
    };

    const id = v("id");
    if (!id) fail("id", "不能为空");
    else if (!ID_PATTERN.test(id)) fail("id", `“${id}”只能用小写字母、数字和连字符`);
    else if (seenIds.has(id)) fail("id", `“${id}”与第 ${seenIds.get(id)} 行重复`);
    else seenIds.set(id, line);

    const status = v("status");
    if (!status || !(STATUSES as readonly string[]).includes(status)) {
      fail("status", `必须是 ${STATUSES.join(" / ")} 之一，现在是“${status ?? ""}”`);
    }

    if (status === "reviewed") {
      for (const field of REQUIRED_WHEN_REVIEWED) {
        if (!v(field)) fail(field, "已审核（reviewed）的条目必须填写");
      }
      const lang = v("original_lang");
      if (lang && !CHINESE_LANGS.has(lang) && !v("quote_original")) {
        fail("quote_original", "原文不是中文时必须填写外文原文");
      }
    }

    for (const field of ["reviewed_at", "context_reviewed_at"]) {
      const date = v(field);
      if (date && !isValidDate(date)) fail(field, `日期格式应为 2026-12-15，现在是“${date}”`);
    }

    const situationTags = splitTags(v("situation_tags"));
    for (const tag of situationTags) {
      if (!vocab.situation.has(tag)) fail("situation_tags", `“${tag}”不在 content/tags.md 的处境标签里`);
    }
    const emotionTags = splitTags(v("emotion_tags"));
    for (const tag of emotionTags) {
      if (!vocab.emotion.has(tag)) fail("emotion_tags", `“${tag}”不在 content/tags.md 的情绪标签里`);
    }

    const tone = v("tone");
    if (tone && !(TONES as readonly string[]).includes(tone)) {
      fail("tone", `必须是 ${TONES.join(" / ")} 之一，现在是“${tone}”`);
    }

    const crisisExclude = v(OPTIONAL_COLUMNS[0]);
    if (crisisExclude && crisisExclude !== CRISIS_EXCLUDE_YES) {
      fail("crisis_exclude", `只能留空或填 ${CRISIS_EXCLUDE_YES}，现在是“${crisisExclude}”`);
    }

    for (const [contextField, quoteField] of CONTEXT_PAIRS) {
      const context = v(contextField);
      if (!context) continue;
      const quote = v(quoteField);
      if (!quote) {
        fail(contextField, `填了原文选段，但 ${quoteField} 为空`);
      } else if (!context.includes(quote.replace(TRAILING_PUNCTUATION, ""))) {
        fail(contextField, `原文选段里找不到名句（${quoteField}）`);
      }
    }

    entries.push({
      line,
      id: id ?? "",
      status: status as Status,
      reviewedAt: v("reviewed_at"),
      quoteOriginal: v("quote_original"),
      originalLang: v("original_lang"),
      quoteZhHans: v("quote_zh_hans"),
      quoteZhHant: v("quote_zh_hant"),
      quoteEn: v("quote_en"),
      contextOriginal: v("context_original"),
      contextZhHans: v("context_zh_hans"),
      contextZhHant: v("context_zh_hant"),
      contextEn: v("context_en"),
      contextReviewedAt: v("context_reviewed_at"),
      authorZhHans: v("author_zh_hans"),
      authorZhHant: v("author_zh_hant"),
      authorEn: v("author_en"),
      workZhHans: v("work_zh_hans"),
      workZhHant: v("work_zh_hant"),
      workEn: v("work_en"),
      year: v("year"),
      source: v("source"),
      translationSource: v("translation_source"),
      situationZhHans: v("situation_zh_hans"),
      situationZhHant: v("situation_zh_hant"),
      situationEn: v("situation_en"),
      situationTags,
      emotionTags,
      tone: tone as Tone | null,
      crisisExclude: crisisExclude === CRISIS_EXCLUDE_YES,
    });
  }

  return { entries, errors };
}

function splitTags(value: string | null): string[] {
  if (!value) return [];
  return value
    .split("|")
    .map((t) => t.trim())
    .filter(Boolean);
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}
