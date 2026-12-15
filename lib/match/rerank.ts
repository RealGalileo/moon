import { workersAiJson, type RunJson } from "../ai/workers-ai";
import type { LiveQuote } from "../catalog/search";
import type { Mood } from "../safety/classifier";
import type { Locale } from "./card";

/**
 * 重排：从向量检索的候选里，由 LLM 按贴切程度排出最多 3 条，只为第一条写共鸣点。
 * 后两条留给“再换一位”，用模板共鸣句，不再调用 LLM。
 *
 * 为了省额度（ADR 0003），提示词尽量短：候选用编号代替 ID，处境截短，输出只有编号和一句话。
 * 编号在这里换回条目 ID；ID 是否在候选集里，match.ts 还会再校验一次。
 */
export const MAX_PICKS = 3;
/** 每条候选的处境最多发这么多字。处境开头一般就交代了作者的境遇。 */
const SITUATION_CHARS = 60;

export interface Pick {
  /** 按贴切程度从高到低的条目 ID。 */
  ids: string[];
  /** 第一条的共鸣点。 */
  resonance: string;
}

export interface RerankInput {
  text: string;
  mood: Mood | null;
  candidates: LiveQuote[];
  locale: Locale;
}

export interface Reranker {
  rerank(input: RerankInput): Promise<Pick>;
}

// Gemma 一般几秒内回来；对冲放宽，避免重复计费。
const TIMEOUT_MS = 10_000;
const HEDGE_MS = 6_000;

const LANGUAGE: Record<Locale, string> = {
  "zh-Hans": "简体中文",
  "zh-Hant": "繁體中文（台灣用語）",
  en: "English",
};

const MOOD: Record<Mood, string> = { low: "低落", high: "昂扬", mixed: "复杂" };

/** 越界编号换成的占位 ID，不可能和真实条目重名；match.ts 会把它当作候选外 ID 丢弃。 */
export const INVALID_ID = "\u0000invalid";

// 固定的部分放最前面，方便前缀缓存。
const SYSTEM = `用户写下了心事。下面是几位作者写下名句时的处境，按编号列出。
输出 JSON：{"order": [编号, ...], "resonance": "..."}
order：处境与用户最相似、语气最合适的最多 ${MAX_PICKS} 个编号，最贴切的在前。
resonance：为第一个写一句共鸣（不超过 50 字或 35 个英文单词），用“你”称呼用户，说清两人处境哪里相似。
- 只写第一个编号那一位作者，不要提其他作者。
- 作者的经历带上作者名字，只用列出的处境里的事实；用户的事只写心事里说了的。不要把作者的经历安到用户身上。
- 不给建议，不说教，不用感叹号，不逐字复述心事。`;

const SCHEMA = {
  type: "object",
  properties: {
    order: { type: "array", items: { type: "integer" }, minItems: 1, maxItems: MAX_PICKS },
    resonance: { type: "string" },
  },
  required: ["order", "resonance"],
};

function describe(q: LiveQuote, n: number) {
  const situation = [...(q.situationZhHans ?? "")];
  const short =
    situation.length > SITUATION_CHARS ? `${situation.slice(0, SITUATION_CHARS).join("")}…` : situation.join("");
  return `${n}. ${q.authorZhHans}「${q.quoteZhHans}」${short}`;
}

export function llmReranker(runJson: RunJson = workersAiJson()): Reranker {
  return {
    async rerank({ text, mood, candidates, locale }) {
      const user = [
        candidates.map((q, i) => describe(q, i + 1)).join("\n"),
        `心事（情绪${mood ? MOOD[mood] : "未知"}）：${text}`,
        `用${LANGUAGE[locale]}写。`,
      ].join("\n\n");
      const out = (await runJson({
        system: SYSTEM,
        user,
        schema: SCHEMA,
        maxTokens: 150,
        timeoutMs: TIMEOUT_MS,
        hedgeAfterMs: HEDGE_MS,
        affinity: "qianli-rerank",
      })) as { order?: unknown; resonance?: unknown } | null;
      if (!Array.isArray(out?.order) || typeof out?.resonance !== "string") {
        throw new Error("重排返回的格式不对");
      }
      const ids = out.order.map((n) =>
        Number.isInteger(n) && n >= 1 && n <= candidates.length ? candidates[n - 1].id : INVALID_ID,
      );
      return { ids, resonance: out.resonance.trim() };
    },
  };
}
