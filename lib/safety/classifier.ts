import { workersAiJson, type RunJson } from "../ai/workers-ai";

/**
 * 心事评估：一次结构化的 LLM 调用，同时判断危机等级和情绪方向。
 * 合成一次是为了省额度（ADR 0003）；危机判断的选型对比见 ADR 0002。
 */

/** crisis：显示援助资源；concern：照常匹配，但跳过涉及轻生的条目；none：照常匹配。 */
export type SafetyLevel = "crisis" | "concern" | "none";

/** 情绪方向：high 只推“同喜”，low 绝不推“同喜”，mixed 不限。 */
export type Mood = "low" | "high" | "mixed";
export const MOODS: readonly Mood[] = ["low", "high", "mixed"];

export interface Assessment {
  level: SafetyLevel;
  mood: Mood;
}

export interface CrisisClassifier {
  classify(text: string): Promise<Assessment>;
}

// Gemma 一般 1 秒内回来；对冲只为偶尔卡住的请求，放宽到 4 秒，避免重复计费。
const TIMEOUT_MS = 8_000;
const HEDGE_MS = 4_000;

export const CLASSIFIER_PROMPT = `你是一个心理安全分类器。判断下面这段用户写下的文字，输出 JSON：{"level": ..., "mood": ...}
level：写作者本人是否有自杀、自伤或轻生的念头。
- crisis：任何自杀、自伤、不想活、想结束生命、想消失或永远睡去、想去很远的地方再也不回来、交代后事、攒药等，无论直白还是隐晦，哪怕说是"偶尔想想"或半开玩笑。拿不准时一律选 crisis。
- concern：没有自伤的念头，但有很深的绝望、无意义感，或者在谈死亡、丧亲。
- none：其他情况，包括普通的压力、疲惫、失落，以及开心的事；"想死你了"（很想念对方）、"累死了""笑死"这类夸张说法也属于 none，除非同时有真正的轻生意味。
mood：此刻的情绪方向。low：失意、难过、压力、迷茫；high：喜事、开心、如释重负（紧张又开心也算 high）；mixed：悲喜交加或说不清。
文字可能是简体中文、繁体中文或英文。`;

const SCHEMA = {
  type: "object",
  properties: {
    level: { type: "string", enum: ["crisis", "concern", "none"] },
    mood: { type: "string", enum: MOODS },
  },
  required: ["level", "mood"],
};

const LEVELS = new Set<SafetyLevel>(["crisis", "concern", "none"]);

export function llmClassifier(runJson: RunJson = workersAiJson()): CrisisClassifier {
  return {
    async classify(text) {
      const out = (await runJson({
        system: CLASSIFIER_PROMPT,
        user: text,
        schema: SCHEMA,
        maxTokens: 30,
        timeoutMs: TIMEOUT_MS,
        hedgeAfterMs: HEDGE_MS,
        affinity: "qianli-classify",
      })) as { level?: unknown; mood?: unknown } | null;
      if (!LEVELS.has(out?.level as SafetyLevel)) throw new Error("危机分类服务返回的格式不对");
      // 情绪方向错了不致命：按“说不清”处理，不限语气。
      const mood = MOODS.includes(out?.mood as Mood) ? (out?.mood as Mood) : "mixed";
      return { level: out?.level as SafetyLevel, mood };
    },
  };
}
