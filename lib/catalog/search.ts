import { asc, cosineDistance, notInArray } from "drizzle-orm";
import { liveQuotes } from "../db/schema";
import type { Database } from "./import";

/**
 * 按“作者当时的处境”向量，取最相近的上线条目。
 * 只查 live_quotes 视图：草稿和已下线的条目永远不会出现。
 */
export async function nearestLiveQuotes(
  db: Database,
  vector: number[],
  opts: { limit: number; excludeIds?: string[] },
) {
  const distance = cosineDistance(liveQuotes.embedding, vector);
  const exclude = opts.excludeIds ?? [];
  return db
    .select({ id: liveQuotes.id, distance })
    .from(liveQuotes)
    .where(exclude.length > 0 ? notInArray(liveQuotes.id, exclude) : undefined)
    .orderBy(asc(distance))
    .limit(opts.limit);
}
