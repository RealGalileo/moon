import { createHash } from "node:crypto";
import { getTableColumns, inArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { quotes, type QuoteRow } from "../db/schema";
import { parseCatalog, type CatalogEntry, type CatalogError, type Status } from "./parse";
import { parseTagVocabulary } from "./tags";

/** 把文本变成向量。线上用多语言向量模型，测试里用假的。 */
export interface Embedder {
  /** 模型标识。换模型后，所有向量都会重算。 */
  readonly modelId: string;
  embed(texts: string[]): Promise<number[][]>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Database = PgDatabase<PgQueryResultHKT, any>;

export interface CatalogSource {
  /** content/quotes.csv 的内容 */
  csv: string;
  /** content/tags.md 的内容 */
  tagsMarkdown: string;
}

export type StatusCounts = Record<Status, number>;

export interface ValidationReport {
  ok: boolean;
  errors: CatalogError[];
  counts: StatusCounts;
  entries: CatalogEntry[];
}

export interface ImportReport extends ValidationReport {
  /** 写入（新增或更新）的条目数 */
  written: number;
  /** 本次重算了向量的条目 ID */
  embedded: string[];
  /** 数据库里有、CSV 里已经没有的条目，导入时被标为 retired */
  retiredMissing: string[];
}

/** 只校验，不写入。CI 用这个。 */
export function validateCatalog(source: CatalogSource): ValidationReport {
  const vocab = parseTagVocabulary(source.tagsMarkdown);
  const { entries, errors } = parseCatalog(source.csv, vocab);
  const counts: StatusCounts = { draft: 0, reviewed: 0, retired: 0 };
  for (const e of entries) if (e.status in counts) counts[e.status]++;
  return { ok: errors.length === 0, errors, counts, entries };
}

/**
 * 把名言库导入数据库。
 *
 * - 校验有任何错误时，什么都不写。
 * - 按 id 新增或更新，不会产生重复。
 * - 只给“新增或处境改动过”的已审核条目重算向量。
 * - 原文选段只有在 context_reviewed_at 填了日期时才写入。
 * - CSV 里删掉的条目会被标为 retired，不再能被检索到。
 * - 向量计算和写入任一步失败，数据库保持原样。
 */
export async function importCatalog(
  source: CatalogSource,
  deps: { db: Database; embedder: Embedder },
): Promise<ImportReport> {
  const report = validateCatalog(source);
  const empty = { written: 0, embedded: [], retiredMissing: [] };
  if (!report.ok) return { ...report, ...empty };

  const { db, embedder } = deps;
  const existing = new Map(
    (await db.select({ id: quotes.id, embeddingKey: quotes.embeddingKey }).from(quotes)).map(
      (r) => [r.id, r.embeddingKey],
    ),
  );

  const toEmbed = report.entries
    .filter((e) => e.status === "reviewed")
    .map((e) => ({ entry: e, text: embeddingText(e), key: "" }))
    .map((x) => ({ ...x, key: embeddingKey(embedder.modelId, x.text) }))
    .filter((x) => existing.get(x.entry.id) !== x.key);

  const vectors = toEmbed.length > 0 ? await embedder.embed(toEmbed.map((x) => x.text)) : [];
  if (vectors.length !== toEmbed.length) {
    throw new Error(`向量数量不对：要 ${toEmbed.length} 个，拿到 ${vectors.length} 个`);
  }
  const fresh = new Map(toEmbed.map((x, i) => [x.entry.id, { key: x.key, vector: vectors[i] }]));

  const ids = new Set(report.entries.map((e) => e.id));
  const retiredMissing = [...existing.keys()].filter((id) => !ids.has(id));

  const rows = report.entries.map((entry) => {
    const row = toRow(entry);
    const emb = fresh.get(entry.id);
    if (emb) {
      row.embedding = emb.vector;
      row.embeddingKey = emb.key;
    }
    return row;
  });

  await db.transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      await tx
        .insert(quotes)
        .values(rows.slice(i, i + BATCH_SIZE))
        .onConflictDoUpdate({ target: quotes.id, set: UPSERT_SET });
    }
    if (retiredMissing.length > 0) {
      await tx
        .update(quotes)
        .set({ status: "retired", importedAt: sql`now()` })
        .where(inArray(quotes.id, retiredMissing));
    }
  });

  return { ...report, written: report.entries.length, embedded: [...fresh.keys()], retiredMissing };
}

const BATCH_SIZE = 500;

/**
 * 冲突时的更新规则：除 id 外全部取新值；
 * 但本次没重算向量的条目（新值为 null）保留数据库里原有的向量。
 */
const UPSERT_SET = Object.fromEntries(
  Object.entries(getTableColumns(quotes))
    .filter(([key]) => key !== "id")
    .map(([key, col]) => [
      key,
      key === "embedding" || key === "embeddingKey"
        ? sql`coalesce(excluded.${sql.identifier(col.name)}, ${col})`
        : sql`excluded.${sql.identifier(col.name)}`,
    ]),
);

/** 被向量化的文本：作者当时的处境（简体 + 英文，方便跨语言匹配）加处境标签。 */
export function embeddingText(e: CatalogEntry): string {
  return [e.situationZhHans, e.situationEn, e.situationTags.join("、")].filter(Boolean).join("\n");
}

function embeddingKey(modelId: string, text: string): string {
  return createHash("sha256").update(`${modelId}\n${text}`).digest("hex");
}

function toRow(e: CatalogEntry): QuoteRow {
  const contextLive = e.contextReviewedAt !== null;
  return {
    id: e.id,
    status: e.status,
    reviewedAt: e.reviewedAt,
    quoteOriginal: e.quoteOriginal,
    originalLang: e.originalLang,
    quoteZhHans: e.quoteZhHans,
    quoteZhHant: e.quoteZhHant,
    quoteEn: e.quoteEn,
    contextOriginal: contextLive ? e.contextOriginal : null,
    contextZhHans: contextLive ? e.contextZhHans : null,
    contextZhHant: contextLive ? e.contextZhHant : null,
    contextEn: contextLive ? e.contextEn : null,
    contextReviewedAt: e.contextReviewedAt,
    authorZhHans: e.authorZhHans,
    authorZhHant: e.authorZhHant,
    authorEn: e.authorEn,
    workZhHans: e.workZhHans,
    workZhHant: e.workZhHant,
    workEn: e.workEn,
    year: e.year,
    source: e.source,
    translationSource: e.translationSource,
    situationZhHans: e.situationZhHans,
    situationZhHant: e.situationZhHant,
    situationEn: e.situationEn,
    situationTags: e.situationTags,
    emotionTags: e.emotionTags,
    tone: e.tone,
    crisisExclude: e.crisisExclude,
    importedAt: sql`now()` as unknown as Date,
  };
}

/** 给人看的一段导入结果。 */
export function formatReport(r: ValidationReport | ImportReport, opts: { dryRun: boolean }): string {
  const lines: string[] = [];
  if (!r.ok) {
    lines.push(`✗ 名言库校验失败，共 ${r.errors.length} 处错误，什么都没有写入：`);
    for (const e of r.errors) lines.push(`  第 ${e.line} 行 · ${e.field}：${e.message}`);
  } else if (opts.dryRun) {
    lines.push("✓ 名言库校验通过（只校验，未写入）");
  } else {
    const ir = r as ImportReport;
    lines.push(`✓ 导入完成：写入 ${ir.written} 条，重算向量 ${ir.embedded.length} 条`);
    if (ir.retiredMissing.length > 0) {
      lines.push(`  CSV 里已删除、已标为下线：${ir.retiredMissing.join("、")}`);
    }
  }
  const c = r.counts;
  lines.push(`  草稿 ${c.draft} 条 · 已审核 ${c.reviewed} 条 · 已下线 ${c.retired} 条`);
  return lines.join("\n");
}
