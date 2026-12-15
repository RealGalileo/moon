import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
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

export const FEEDBACK_KINDS = ["fit", "not_fit", "next", "share"] as const;
export const FEEDBACK_REASONS = ["situation_mismatch", "tone_mismatch", "hard_to_understand", "source_doubt"] as const;

/**
 * 用户反馈（#9）。
 * kind：fit = 点了“说中了”，not_fit = 点了“不贴切”（reason 写原因），
 * next = 点了“再换一位”（弱负反馈），share = 分享（正反馈）。
 * 心事只有在用户勾选同意（consent）后才写入 userText，并且先去掉电话、邮箱等（lib/feedback/anonymize.ts）。
 */
export const feedback = pgTable(
  "feedback",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    quoteId: text("quote_id")
      .notNull()
      .references(() => quotes.id),
    kind: text("kind", { enum: FEEDBACK_KINDS }).notNull(),
    reason: text("reason", { enum: FEEDBACK_REASONS }),
    consent: boolean("consent").notNull().default(false),
    userText: text("user_text"),
    locale: text("locale", { enum: ["zh-Hans", "zh-Hant", "en"] }),
    /** 这是这段心事看到的第几张卡片（从 1 开始）。 */
    position: integer("position"),
    /** 当时判断的情绪方向（low / high / mixed；未知时为空）。 */
    mood: text("mood", { enum: ["low", "high", "mixed"] }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("feedback_quote_idx").on(t.quoteId),
    check("feedback_text_needs_consent", sql`${t.userText} is null or ${t.consent}`),
  ],
);

/**
 * 每天的用量计数（UTC 日期，和 Workers AI 免费额度的重置时间一致）。
 * 只有次数和 Neurons，不存心事、不存条目、不存任何能认出用户的信息。
 * 用量保护靠 neurons 这一列：快到免费额度时先停掉重排，再停掉 LLM 危机分类（见 ADR 0004）。
 */
export const dailyUsage = pgTable("daily_usage", {
  day: date("day").primaryKey(),
  /** 走到匹配这一步的请求（太短的不算）。 */
  matches: integer("matches").notNull().default(0),
  /** 判为危机、给出援助资源。 */
  crisis: integer("crisis").notNull().default(0),
  /** 相关条目都看过了。 */
  exhausted: integer("exhausted").notNull().default(0),
  /** 向量检索或数据库出错，用户看到“出错了”。 */
  errors: integer("errors").notNull().default(0),
  /** LLM 危机分类出错或超时，按“疑似”处理。 */
  classifierFailures: integer("classifier_failures").notNull().default(0),
  /** 重排出错或结果不合格，退回向量第一名 + 模板共鸣句。 */
  rerankFailures: integer("rerank_failures").notNull().default(0),
  /** 因为快到额度而跳过了 LLM（重排或危机分类）的请求。 */
  budgetSkips: integer("budget_skips").notNull().default(0),
  /** 点了“再换一位”。 */
  skips: integer("skips").notNull().default(0),
  /** 超过频率限制被挡下的请求（匹配和反馈都算）。 */
  rateLimited: integer("rate_limited").notNull().default(0),
  /** 线上请求花掉的 Neurons（Workers AI 返回值里的 neurons 之和；本地评测不算在内）。 */
  neurons: doublePrecision("neurons").notNull().default(0),
});

/**
 * 频率限制的计数（#10）。key = 访客 IP 的 HMAC（不存 IP 本身）+ 规则名。
 * 固定窗口：窗口过期后下一次请求把计数重置为 1。超过一天的行会被顺手删掉。
 */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull(),
});

export type QuoteRow = typeof quotes.$inferInsert;
