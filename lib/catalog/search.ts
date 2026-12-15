import { and, asc, cosineDistance, eq, getViewSelectedFields, inArray, isNull, notInArray, or } from "drizzle-orm";
import { liveQuotes } from "../db/schema";
import type { Database } from "./import";
import type { Tone } from "./parse";

// 检索结果不带向量本身（1024 个数字，没必要传回来）。
function omit<T extends object, K extends keyof T>(obj: T, ...keys: K[]): Omit<T, K> {
  const out = { ...obj };
  for (const key of keys) delete out[key];
  return out;
}
const entryFields = omit(getViewSelectedFields(liveQuotes), "embedding", "embeddingKey");

/**
 * 按“作者当时的处境”向量，取最相近的上线条目，返回整条记录和余弦距离。
 * 只查 live_quotes 视图：草稿和已下线的条目永远不会出现。
 * `avoidCrisisExcluded`：疑似危机时，跳过标了 crisis_exclude 的条目。
 * `tones`：只取这些语气（only）或排除这些语气（except）。
 */
export async function nearestLiveQuotes(
  db: Database,
  vector: number[],
  opts: {
    limit: number;
    excludeIds?: string[];
    avoidCrisisExcluded?: boolean;
    tones?: { only: Tone[] } | { except: Tone[] };
  },
) {
  const distance = cosineDistance(liveQuotes.embedding, vector);
  const exclude = opts.excludeIds ?? [];
  return db
    .select({ ...entryFields, distance })
    .from(liveQuotes)
    .where(
      and(
        exclude.length > 0 ? notInArray(liveQuotes.id, exclude) : undefined,
        opts.avoidCrisisExcluded ? eq(liveQuotes.crisisExclude, false) : undefined,
        opts.tones && "only" in opts.tones ? inArray(liveQuotes.tone, opts.tones.only) : undefined,
        opts.tones && "except" in opts.tones
          ? or(isNull(liveQuotes.tone), notInArray(liveQuotes.tone, opts.tones.except))
          : undefined,
      ),
    )
    .orderBy(asc(distance))
    .limit(opts.limit);
}

export type LiveQuote = Awaited<ReturnType<typeof nearestLiveQuotes>>[number];
