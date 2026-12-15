"use server";

import { headers } from "next/headers";
import { workersAiJson } from "@/lib/ai/workers-ai";
import { cloudflareEmbedder } from "@/lib/catalog/embedder";
import { connect } from "@/lib/db/client";
import { asPosition, parseFeedback, recordFeedback, recordSkip } from "@/lib/feedback/record";
import { liveQuoteSearch } from "@/lib/match/live-search";
import { match, type MatchDeps, type MatchOutcome } from "@/lib/match/match";
import { llmReranker } from "@/lib/match/rerank";
import { clientKey, dbRateLimiter, FEEDBACK_RULES, MATCH_RULES, type Rule } from "@/lib/ratelimit/limiter";
import { llmClassifier } from "@/lib/safety/classifier";
import { loadCrisisResources } from "@/lib/safety/load";
import { dbUsageMeter } from "@/lib/usage/meter";

// 同一个函数实例里复用数据库连接池。
let db: ReturnType<typeof connect>["db"] | undefined;
const getDb = () => (db ??= connect().db);
let usage: ReturnType<typeof dbUsageMeter> | undefined;
const getUsage = () => (usage ??= dbUsageMeter(getDb()));
let limiter: ReturnType<typeof dbRateLimiter> | undefined;
const getLimiter = () => (limiter ??= dbRateLimiter(getDb()));
let deps: MatchDeps | undefined;
const getDeps = () => {
  if (deps) return deps;
  // 向量和 LLM 都走计数的 fetch，每次调用花了多少 Neurons 记进每日用量。
  const { fetch } = getUsage();
  return (deps = {
    search: liveQuoteSearch(getDb(), cloudflareEmbedder({ fetch })),
    classifier: llmClassifier(workersAiJson({ fetch })),
    reranker: llmReranker(workersAiJson({ fetch })),
    crisisResources: loadCrisisResources,
    usage: getUsage(),
  });
};

/**
 * 这位访客是否还在频率限制以内。按 IP 计数，但只存 IP 的 HMAC。
 * 密钥用 RATE_LIMIT_SECRET；没配时借用同样只在服务端的 CLOUDFLARE_API_TOKEN。
 * Vercel 会覆盖 x-forwarded-for 的第一个值，访客伪造不了。
 */
async function withinLimit(rules: Rule[]): Promise<boolean> {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  const secret = process.env.RATE_LIMIT_SECRET || process.env.CLOUDFLARE_API_TOKEN || "local-dev";
  return getLimiter().allow(clientKey(ip, secret), rules);
}

/**
 * 首页“寻找”和“再换一位”。心事放在 POST 请求体里，不进网址；这里不打印任何输入。
 */
export async function findQuote(text: unknown, excludeIds: unknown): Promise<MatchOutcome> {
  if (typeof text !== "string") return { kind: "too_short" };
  const ids = Array.isArray(excludeIds)
    ? excludeIds.filter((id): id is string => typeof id === "string").slice(0, 200)
    : [];
  const limited = !(await withinLimit(MATCH_RULES));
  return match({ text, locale: "zh-Hans", excludeIds: ids, limited }, getDeps());
}

/** “再换一位”：记下用户跳过了哪张卡片（弱负面信号）。不涉及心事。 */
export async function skipQuote(quoteId: unknown, position?: unknown): Promise<void> {
  if (typeof quoteId !== "string" || quoteId.length > 100) return;
  if (!(await withinLimit(FEEDBACK_RULES))) {
    await getUsage().record({ rateLimited: 1 });
    return;
  }
  await recordSkip(getDb(), quoteId, "zh-Hans", asPosition(position));
  await getUsage().record({ skips: 1 });
}

export type FeedbackResult = { ok: true } | { ok: false; reason: "invalid" | "rate_limited" | "error" };

/**
 * “说中了”和“不贴切”。心事只有在用户勾选“附上我写的话”时才随请求发来并保存（先匿名化）。
 */
export async function sendFeedback(raw: unknown): Promise<FeedbackResult> {
  const input = parseFeedback(raw);
  if (!input) return { ok: false, reason: "invalid" };
  if (!(await withinLimit(FEEDBACK_RULES))) {
    await getUsage().record({ rateLimited: 1 });
    return { ok: false, reason: "rate_limited" };
  }
  return (await recordFeedback(getDb(), input, "zh-Hans")) ? { ok: true } : { ok: false, reason: "error" };
}
