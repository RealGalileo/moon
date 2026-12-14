import { workersAiJson, type RunJson } from "../ai/workers-ai";
import type { LiveQuote } from "../catalog/search";
import type { Locale } from "./card";
import type { Extraction } from "./extract";

/**
 * 重排：从向量检索的候选里，由 LLM 挑出处境和心境最贴近的一条，并写一句共鸣点。
 * 只能选候选集里的 ID；共鸣点只能用条目里已有的事实。校验在 match.ts 里做。
 */
export interface Pick {
  id: string;
  resonance: string;
}

export interface Reranker {
  rerank(input: { text: string; extraction: Extraction | null; candidates: LiveQuote[]; locale: Locale }): Promise<Pick>;
}

const TIMEOUT_MS = 9_000;
const HEDGE_MS = 4_000;

const LANGUAGE: Record<Locale, string> = {
  "zh-Hans": "简体中文",
  "zh-Hant": "繁體中文（台灣用語）",
  en: "English",
};

const SYSTEM = `你为一个名言网站挑选名言。用户写下了心事；下面有几位古今名人的条目，每条写明了作者写下这句话时的处境。
请完成两件事，输出 JSON：
1. id：挑出一条，作者当时的处境与用户最相似，且语气最适合用户此刻的需要。只能填候选里出现的 id。
2. resonance：写一句共鸣点（一到两句，不超过 60 个字或 40 个英文单词），用“你”称呼用户，说清楚用户和作者的处境哪里相似。
共鸣点的硬性规定：
- 关于作者，只能使用这条候选的“处境”里写到的事实，不得添加任何新的史实、年份、人物或细节。
- 不要逐字复述用户写的话，不要说教，不要给建议，不要用感叹号。
- 用户心情昂扬时，和用户一起高兴；低落时，表达理解，不要强行乐观。`;

const SCHEMA = {
  type: "object",
  properties: { id: { type: "string" }, resonance: { type: "string" } },
  required: ["id", "resonance"],
};

function describe(q: LiveQuote) {
  return [
    `id: ${q.id}`,
    `作者：${q.authorZhHans}《${(q.workZhHans ?? "").replace(/^《|》$/g, "")}》`,
    `名句：${q.quoteZhHans}`,
    `处境：${q.situationZhHans}`,
    `语气：${q.tone}`,
  ].join("\n");
}

export function llmReranker(runJson: RunJson = workersAiJson()): Reranker {
  return {
    async rerank({ text, extraction, candidates, locale }) {
      const user = [
        `用户的心事：\n${text}`,
        extraction &&
          `提炼：${extraction.situation}（情绪方向：${extraction.mood}；需要的语气：${extraction.tone}）`,
        `候选：\n\n${candidates.map(describe).join("\n\n")}`,
        `共鸣点请用${LANGUAGE[locale]}写。`,
      ]
        .filter(Boolean)
        .join("\n\n");
      const out = (await runJson({ system: SYSTEM, user, schema: SCHEMA, maxTokens: 300, timeoutMs: TIMEOUT_MS, hedgeAfterMs: HEDGE_MS })) as {
        id?: unknown;
        resonance?: unknown;
      } | null;
      if (typeof out?.id !== "string" || typeof out?.resonance !== "string") {
        throw new Error("重排返回的格式不对");
      }
      return { id: out.id.trim(), resonance: out.resonance.trim() };
    },
  };
}
