import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  pgView,
  text,
  timestamp,
  vector,
} from "drizzle-orm/pg-core";

export const EMBEDDING_DIMENSIONS = 1024;

/**
 * 名言条目。一行对应 content/quotes.csv 的一行，以 `id` 为准做 upsert。
 * 草稿可能缺字段，所以除了 id / status 之外都可以为空；
 * 上线条目的完整性由导入校验保证，不靠数据库约束。
 */
export const quotes = pgTable(
  "quotes",
  {
    id: text("id").primaryKey(),
    status: text("status", { enum: ["draft", "reviewed", "retired"] }).notNull(),
    reviewedAt: text("reviewed_at"),

    quoteOriginal: text("quote_original"),
    originalLang: text("original_lang"),
    quoteZhHans: text("quote_zh_hans"),
    quoteZhHant: text("quote_zh_hant"),
    quoteEn: text("quote_en"),

    // 原文选段：只有 context_reviewed_at 填了日期才写入，否则为 null。
    contextOriginal: text("context_original"),
    contextZhHans: text("context_zh_hans"),
    contextZhHant: text("context_zh_hant"),
    contextEn: text("context_en"),
    contextReviewedAt: text("context_reviewed_at"),

    authorZhHans: text("author_zh_hans"),
    authorZhHant: text("author_zh_hant"),
    authorEn: text("author_en"),
    workZhHans: text("work_zh_hans"),
    workZhHant: text("work_zh_hant"),
    workEn: text("work_en"),
    year: text("year"),
    source: text("source"),
    translationSource: text("translation_source"),

    situationZhHans: text("situation_zh_hans"),
    situationZhHant: text("situation_zh_hant"),
    situationEn: text("situation_en"),
    situationTags: text("situation_tags").array().notNull().default(sql`'{}'::text[]`),
    emotionTags: text("emotion_tags").array().notNull().default(sql`'{}'::text[]`),
    tone: text("tone", { enum: ["慰藉", "激励", "释然", "同喜"] }),
    // 疑似危机时不参与匹配。
    crisisExclude: boolean("crisis_exclude").notNull().default(false),

    // 匹配用的向量。embeddingKey 是“向量模型 + 被向量化文本”的哈希，
    // 两者都没变就不重算。
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingKey: text("embedding_key"),

    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("quotes_status_idx").on(t.status),
    index("quotes_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
  ],
);

/**
 * 可被检索的条目：只有已审核、且已有向量的。
 * 匹配服务只从这里取，草稿和已下线的永远查不到。
 */
export const liveQuotes = pgView("live_quotes").as((qb) =>
  qb
    .select()
    .from(quotes)
    .where(sql`${quotes.status} = 'reviewed' and ${quotes.embedding} is not null`),
);

/**
 * 用户反馈（用法见 #9）。
 * kind：not_fit = 点了“不贴切”，next = 点了“再换一位”（弱负反馈），share = 分享（正反馈）。
 * 心事原文只有在用户勾选同意（consent）后才写入 userText。
 */
export const feedback = pgTable(
  "feedback",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    quoteId: text("quote_id")
      .notNull()
      .references(() => quotes.id),
    kind: text("kind", { enum: ["not_fit", "next", "share"] }).notNull(),
    reason: text("reason", {
      enum: ["situation_mismatch", "tone_mismatch", "hard_to_understand", "source_doubt"],
    }),
    consent: boolean("consent").notNull().default(false),
    userText: text("user_text"),
    locale: text("locale", { enum: ["zh-Hans", "zh-Hant", "en"] }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("feedback_quote_idx").on(t.quoteId),
    check("feedback_text_needs_consent", sql`${t.userText} is null or ${t.consent}`),
  ],
);

export type QuoteRow = typeof quotes.$inferInsert;
