/**
 * 匹配评测：pnpm eval:match
 * 用真实的服务（Cloudflare + Neon）跑 eval/hearts.json 里的心事，打印每条匹配到的条目和共鸣点，供人工抽查。
 * expect 为“同喜”时检查卡片语气是同喜，为“低落”时检查不是同喜。
 * 会消耗 Cloudflare 免费额度，每条的消耗会打印出来（每天 10,000 Neurons）。
 * 换模型对比：pnpm eval:match --model @cf/google/gemma-4-26b-a4b-it
 * 只跑前几条：pnpm eval:match --limit 10
 */
import { readFileSync } from "node:fs";
import { cloudflareEmbedder } from "../lib/catalog/embedder";
import type { LiveQuote } from "../lib/catalog/search";
import { connect } from "../lib/db/client";
import { liveQuoteSearch } from "../lib/match/live-search";
import { match, type MatchDeps } from "../lib/match/match";
import { noUsageMeter } from "../lib/usage/meter";
import { llmReranker, type Pick } from "../lib/match/rerank";
import { workersAiJson } from "../lib/ai/workers-ai";
import { llmClassifier, type Assessment } from "../lib/safety/classifier";
import { loadCrisisResources } from "../lib/safety/load";

interface Case {
  text: string;
  expect?: "同喜" | "低落";
}

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};
const model = arg("--model");
const limit = Number(arg("--limit") ?? Infinity);
const cases: Case[] = JSON.parse(readFileSync(arg("--cases") ?? "eval/hearts.json", "utf8")).slice(0, limit);

// 记下每次 Workers AI 调用消耗的 Neurons，按步骤分开（评估 / 向量 / 重排），以及命中前缀缓存的 token 数。
type Stage = "评估" | "向量" | "重排";
let neurons: Record<Stage, number> = { 评估: 0, 向量: 0, 重排: 0 };
let cachedTokens = 0;
const metered = (async (url: string, init: RequestInit) => {
  const res = await fetch(url, init);
  const body = await res.clone().json().catch(() => null);
  const affinity = new Headers(init.headers).get("x-session-affinity") ?? "";
  const stage: Stage = url.includes("bge-m3") ? "向量" : affinity.includes("rerank") ? "重排" : "评估";
  neurons[stage] += body?.result?.usage?.neurons ?? 0;
  cachedTokens += body?.result?.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  return res;
}) as typeof fetch;
const runJson = workersAiJson({ model, fetch: metered });

async function main() {
  const { db, close } = connect();
  const reranker = llmReranker(runJson);
  console.log(`模型：${model ?? "默认"}`);
  const total: Record<Stage, number> = { 评估: 0, 向量: 0, 重排: 0 };
  const search = liveQuoteSearch(db, cloudflareEmbedder({ fetch: metered }));
  const classifier = llmClassifier(runJson);
  let failures = 0;
  try {
    for (const [i, c] of cases.entries()) {
      // 记下中间结果，方便判断问题出在评估、检索还是重排。
      let assessment: Assessment | null = null;
      let pool: LiveQuote[] = [];
      let picked: Pick | null = null;
      const deps: MatchDeps = {
        classifier: { classify: async (t) => (assessment = await classifier.classify(t)) },
        crisisResources: loadCrisisResources,
        search: { candidates: async (t, o) => (pool = await search.candidates(t, o)) },
        reranker: { rerank: async (input) => (picked = await reranker.rerank(input)) },
        // 评测不写线上计数，也不受用量保护影响（但会花今天的额度）。
        usage: noUsageMeter,
      };
      neurons = { 评估: 0, 向量: 0, 重排: 0 };
      const started = Date.now();
      const out = await match({ text: c.text, locale: "zh-Hans", excludeIds: [] }, deps);
      const ms = Date.now() - started;
      for (const k of Object.keys(total) as Stage[]) total[k] += neurons[k];
      const spent = Object.values(neurons).reduce((a, b) => a + b, 0);

      console.log(`\n${String(i + 1).padStart(2)}. ${c.text}`);
      const a = assessment as Assessment | null;
      console.log(`    评估：${a ? `${a.level}｜${a.mood}` : "失败"}`);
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
        `    ${ok ? "✓" : "✗"} ${out.card.author}《${out.card.work.replace(/^《|》$/g, "")}》「${out.card.quote}」语气 ${tone}，向量第 ${rank} 名${picked ? "" : "（重排失败，用向量结果）"}，${ms}ms，${spent.toFixed(1)} Neurons（评估 ${neurons.评估.toFixed(1)} / 向量 ${neurons.向量.toFixed(2)} / 重排 ${neurons.重排.toFixed(1)}）`,
      );
      console.log(`    共鸣：${out.card.resonance}`);
      for (const more of out.more) {
        const q = pool.find((p) => p.id === more.id);
        console.log(`    备选：${more.author}「${more.quote.slice(0, 20)}」语气 ${q?.tone ?? "?"}｜${more.resonance}`);
      }
    }
  } finally {
    await close();
  }
  const checked = cases.filter((c) => c.expect).length;
  const avg = (n: number) => (n / cases.length).toFixed(1);
  const sum = Object.values(total).reduce((a, b) => a + b, 0);
  console.log(`\n语气检查：${checked - failures}/${checked} 通过`);
  console.log(
    `平均每条 ${avg(sum)} Neurons（评估 ${avg(total.评估)} / 向量 ${avg(total.向量)} / 重排 ${avg(total.重排)}），` +
      `免费额度每天约 ${Math.floor(10_000 / (sum / cases.length))} 次；命中前缀缓存的输入 token 共 ${cachedTokens}`,
  );
}

main();
