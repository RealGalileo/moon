import type { Database, Embedder } from "../catalog/import";
import { nearestLiveQuotes } from "../catalog/search";
import type { QuoteSearch } from "./match";

/** 真实的向量检索：给文本算向量，再到 live_quotes 里按距离取候选。 */
export function liveQuoteSearch(db: Database, embedder: Embedder): QuoteSearch {
  return {
    async candidates(text, opts) {
      const [vector] = await embedder.embed([text]);
      return nearestLiveQuotes(db, vector, opts);
    },
  };
}
