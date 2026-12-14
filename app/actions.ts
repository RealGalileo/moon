"use server";

import { cloudflareEmbedder } from "@/lib/catalog/embedder";
import { loadTagVocabulary } from "@/lib/catalog/vocabulary";
import { connect } from "@/lib/db/client";
import { recordSkip } from "@/lib/feedback/record";
import { llmExtractor } from "@/lib/match/extract";
import { liveQuoteSearch } from "@/lib/match/live-search";
import { match, type MatchDeps, type MatchOutcome } from "@/lib/match/match";
import { llmReranker } from "@/lib/match/rerank";
import { llmClassifier } from "@/lib/safety/classifier";
import { loadCrisisResources } from "@/lib/safety/load";

// 同一个函数实例里复用数据库连接池。
let db: ReturnType<typeof connect>["db"] | undefined;
const getDb = () => (db ??= connect().db);
let deps: MatchDeps | undefined;
const getDeps = () =>
  (deps ??= {
    search: liveQuoteSearch(getDb(), cloudflareEmbedder()),
    classifier: llmClassifier(),
    extractor: llmExtractor(loadTagVocabulary()),
    reranker: llmReranker(),
    crisisResources: loadCrisisResources,
  });

/**
 * 首页“寻找”和“再换一位”。心事放在 POST 请求体里，不进网址；这里不打印任何输入。
 */
export async function findQuote(text: unknown, excludeIds: unknown): Promise<MatchOutcome> {
  if (typeof text !== "string") return { kind: "too_short" };
  const ids = Array.isArray(excludeIds)
    ? excludeIds.filter((id): id is string => typeof id === "string").slice(0, 200)
    : [];
  return match({ text, locale: "zh-Hans", excludeIds: ids }, getDeps());
}

/** “再换一位”：记下用户跳过了哪张卡片（弱负面信号）。不涉及心事。 */
export async function skipQuote(quoteId: unknown): Promise<void> {
  if (typeof quoteId !== "string" || quoteId.length > 100) return;
  await recordSkip(getDb(), quoteId, "zh-Hans");
}
