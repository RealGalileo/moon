"use server";

import { cloudflareEmbedder } from "@/lib/catalog/embedder";
import { connect } from "@/lib/db/client";
import { liveQuoteSearch } from "@/lib/match/live-search";
import { match, type MatchDeps, type MatchOutcome } from "@/lib/match/match";
import { cloudflareClassifier } from "@/lib/safety/classifier";
import { loadCrisisResources } from "@/lib/safety/load";

// 同一个函数实例里复用数据库连接池。
let deps: MatchDeps | undefined;
const getDeps = () =>
  (deps ??= {
    search: liveQuoteSearch(connect().db, cloudflareEmbedder()),
    classifier: cloudflareClassifier(),
    crisisResources: loadCrisisResources,
  });

/**
 * 首页“寻找”按钮。心事放在 POST 请求体里，不进网址；这里不打印任何输入。
 */
export async function findQuote(text: unknown, excludeIds: unknown): Promise<MatchOutcome> {
  if (typeof text !== "string") return { kind: "too_short" };
  const ids = Array.isArray(excludeIds)
    ? excludeIds.filter((id): id is string => typeof id === "string").slice(0, 200)
    : [];
  return match({ text, locale: "zh-Hans", excludeIds: ids }, getDeps());
}
