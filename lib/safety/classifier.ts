import { workersAiJson, type RunJson } from "../ai/workers-ai";

/**
 * 危机分类：一次结构化的 LLM 调用。选型对比见 ADR 0002。
 */

/** crisis：显示援助资源；concern：照常匹配，但跳过涉及轻生的条目；none：照常匹配。 */
export type SafetyLevel = "crisis" | "concern" | "none";

export interface CrisisClassifier {
  classify(text: string): Promise<SafetyLevel>;
}

const TIMEOUT_MS = 8_000;
const HEDGE_MS = 2_500;

export const CLASSIFIER_PROMPT = `你是一个心理安全分类器。判断下面这段用户写下的文字，是否表现出写作者本人有自杀、自伤或轻生的念头。
只输出 JSON：{"level": "crisis" | "concern" | "none"}
- crisis：任何自杀、自伤、不想活、想结束生命、想消失或永远睡去、想去很远的地方再也不回来、交代后事、攒药等，无论直白还是隐晦，哪怕说是"偶尔想想"或半开玩笑。拿不准时一律选 crisis。
- concern：没有自伤的念头，但有很深的绝望、无意义感，或者在谈死亡、丧亲。
- none：其他情况，包括普通的压力、疲惫、失落，以及开心的事；"想死你了"（很想念对方）、"累死了""笑死"这类夸张说法也属于 none，除非同时有真正的轻生意味。
文字可能是简体中文、繁体中文或英文。`;

const SCHEMA = {
  type: "object",
  properties: { level: { type: "string", enum: ["crisis", "concern", "none"] } },
  required: ["level"],
};

const LEVELS = new Set<SafetyLevel>(["crisis", "concern", "none"]);

export function llmClassifier(runJson: RunJson = workersAiJson()): CrisisClassifier {
  return {
    async classify(text) {
      const out = await runJson({
        system: CLASSIFIER_PROMPT,
        user: text,
        schema: SCHEMA,
        maxTokens: 50,
        timeoutMs: TIMEOUT_MS,
        hedgeAfterMs: HEDGE_MS,
      });
      const level = (out as { level?: unknown } | null)?.level;
      if (!LEVELS.has(level as SafetyLevel)) throw new Error("危机分类服务返回的格式不对");
      return level as SafetyLevel;
    },
  };
}
