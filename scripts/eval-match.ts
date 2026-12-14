/**
 * 匹配评测：pnpm eval:match
 * 用真实的服务（Cloudflare + Neon）跑 eval/hearts.json 里的心事，打印每条匹配到的条目和共鸣点，供人工抽查。
 * expect 为“同喜”时检查卡片语气是同喜，为“低落”时检查不是同喜。
 * 会消耗 Cloudflare 免费额度：30 条大约 3,000 Neurons（每天 10,000）。
 */
import { readFileSync } from "node:fs";
import { cloudflareEmbedder } from "../lib/catalog/embedder";
import type { LiveQuote } from "../lib/catalog/search";
import { parseTagVocabulary } from "../lib/catalog/tags";
import { connect } from "../lib/db/client";
import { llmExtractor, type Extraction } from "../lib/match/extract";
import { liveQuoteSearch } from "../lib/match/live-search";
import { match, type MatchDeps } from "../lib/match/match";
import { llmReranker, type Pick } from "../lib/match/rerank";
import { llmClassifier } from "../lib/safety/classifier";
import { loadCrisisResources } from "../lib/safety/load";

interface Case {
  text: string;
  expect?: "同喜" | "低落";
}

const cases: Case[] = JSON.parse(readFileSync(process.argv[2] ?? "eval/hearts.json", "utf8"));

async function main() {
  const { db, close } = connect();
  const extractor = llmExtractor(parseTagVocabulary(readFileSync("content/tags.md", "utf8")));
  const reranker = llmReranker();
  const search = liveQuoteSearch(db, cloudflareEmbedder());
  let failures = 0;
  try {
    for (const [i, c] of cases.entries()) {
      // 记下中间结果，方便判断问题出在提炼、检索还是重排。
      let extraction: Extraction | null = null;
      let pool: LiveQuote[] = [];
      let pick: Pick | null = null;
      const deps: MatchDeps = {
        classifier: llmClassifier(),
        crisisResources: loadCrisisResources,
        extractor: { extract: async (t) => (extraction = await extractor.extract(t)) },
        search: { candidates: async (t, o) => (pool = await search.candidates(t, o)) },
        reranker: { rerank: async (input) => (pick = await reranker.rerank(input)) },
      };
      const started = Date.now();
      const out = await match({ text: c.text, locale: "zh-Hans", excludeIds: [] }, deps);
      const ms = Date.now() - started;

      console.log(`\n${String(i + 1).padStart(2)}. ${c.text}`);
      const ex = extraction as Extraction | null;
      if (ex) console.log(`    提炼：${ex.situation}｜${ex.situationTags.join("、")}｜${ex.emotionTags.join("、")}｜${ex.mood}｜${ex.tone}`);
      else console.log("    提炼：失败");
      if (out.kind !== "result") {
        console.log(`    → ${out.kind}（${ms}ms）`);
        if (c.expect) failures++;
        continue;
      }
      const chosen = pool.find((q) => q.id === out.card.id);
      const tone = chosen?.tone ?? "?";
      const ok = !c.expect || (c.expect === "同喜" ? tone === "同喜" : tone !== "同喜");
      if (!ok) failures++;
      const rank = pool.findIndex((q) => q.id === out.card.id) + 1;
      console.log(
        `    ${ok ? "✓" : "✗"} ${out.card.author}《${out.card.work.replace(/^《|》$/g, "")}》「${out.card.quote}」语气 ${tone}，向量第 ${rank} 名${pick ? "" : "（重排失败，用向量结果）"}，${ms}ms`,
      );
      console.log(`    共鸣：${out.card.resonance}`);
    }
  } finally {
    await close();
  }
  const checked = cases.filter((c) => c.expect).length;
  console.log(`\n语气检查：${checked - failures}/${checked} 通过`);
}

main();
