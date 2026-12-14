import type { Database, Embedder } from "../catalog/import";
import { nearestLiveQuotes } from "../catalog/search";
import type { QuoteSearch } from "./match";

/** 真实的向量检索：给心事算向量，再到 live_quotes 里取最近的一条。 */
export function liveQuoteSearch(db: Database, embedder: Embedder): QuoteSearch {
  return {
    async nearest(text, excludeIds, { avoidCrisisExcluded }) {
      const [vector] = await embedder.embed([text]);
      const [quote] = await nearestLiveQuotes(db, vector, { limit: 1, excludeIds, avoidCrisisExcluded });
      return quote ?? null;
    },
  };
}
