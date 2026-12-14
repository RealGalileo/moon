import { workersAiJson, type RunJson } from "../ai/workers-ai";
import { TONES, type Tone } from "../catalog/parse";
import type { TagVocabulary } from "../catalog/tags";

/**
 * 处境提炼：把心事转成和名言条目同一种写法的结构化描述，再拿它去做向量检索。
 * 条目的向量来自“处境 + 标签”，所以这里也产出一句处境和几个标签。
 */
export interface Extraction {
  /** 用第三人称、一两句话写出这个人的处境，风格和条目的 situation_zh_hans 一样。 */
  situation: string;
  situationTags: string[];
  emotionTags: string[];
  /** 情绪方向：低落 / 昂扬 / 复杂。决定要不要推“同喜”的条目。 */
  mood: Mood;
  /** 这个人此刻更想要哪种回应。 */
  tone: Tone;
}

export const MOODS = ["low", "high", "mixed"] as const;
export type Mood = (typeof MOODS)[number];

export interface SituationExtractor {
  extract(text: string): Promise<Extraction>;
}

const TIMEOUT_MS = 8_000;
const HEDGE_MS = 3_500;

function prompt(vocab: TagVocabulary) {
  return `你帮一个名言网站理解用户写下的心事。用户会写下自己的心情和处境，网站要从古今名人的经历里，找一位当年处境相似的人。
请把心事提炼成 JSON：
- situation：用第三人称，一两句话写出这个人遇到了什么事、处在什么境地。只写心事里有的内容，不要猜测或补充细节。例如“第二次考研仍然落榜，觉得辜负了家人，不知道还要不要再考”。
- situation_tags：从下面的处境标签里选 1–3 个最贴切的。
- emotion_tags：从下面的情绪标签里选 1–3 个。
- mood：情绪方向。low = 低落、难过、焦虑；high = 高兴、得意、期待（喜事）；mixed = 喜忧参半，或看不出来。
- tone：这个人此刻最需要哪种回应。慰藉 = 被理解、有人懂；激励 = 打气、往前走；释然 = 放下、换个角度；同喜 = 一起高兴（只用于喜事）。

处境标签：${[...vocab.situation].join("、")}
情绪标签：${[...vocab.emotion].join("、")}
心事可能是简体中文、繁体中文或英文；situation 一律用简体中文写。`;
}

function schema(vocab: TagVocabulary) {
  const tags = (values: Set<string>) => ({
    type: "array",
    items: { type: "string", enum: [...values] },
    maxItems: 3,
  });
  return {
    type: "object",
    properties: {
      situation: { type: "string" },
      situation_tags: tags(vocab.situation),
      emotion_tags: tags(vocab.emotion),
      mood: { type: "string", enum: MOODS },
      tone: { type: "string", enum: TONES },
    },
    required: ["situation", "situation_tags", "emotion_tags", "mood", "tone"],
  };
}

export function llmExtractor(vocab: TagVocabulary, runJson: RunJson = workersAiJson()): SituationExtractor {
  const system = prompt(vocab);
  const jsonSchema = schema(vocab);
  return {
    async extract(text) {
      const out = (await runJson({ system, user: text, schema: jsonSchema, maxTokens: 300, timeoutMs: TIMEOUT_MS, hedgeAfterMs: HEDGE_MS })) as {
        situation?: unknown;
        situation_tags?: unknown;
        emotion_tags?: unknown;
        mood?: unknown;
        tone?: unknown;
      } | null;
      const situation = typeof out?.situation === "string" ? out.situation.trim() : "";
      const mood = out?.mood as Mood;
      const tone = out?.tone as Tone;
      if (!situation || !MOODS.includes(mood) || !TONES.includes(tone)) {
        throw new Error("处境提炼返回的格式不对");
      }
      // 模型偶尔会编出词表外的标签，丢掉即可，不影响整体。
      const keep = (v: unknown, allowed: Set<string>) =>
        Array.isArray(v) ? v.filter((t): t is string => typeof t === "string" && allowed.has(t)).slice(0, 3) : [];
      return {
        situation: situation.slice(0, 200),
        situationTags: keep(out?.situation_tags, vocab.situation),
        emotionTags: keep(out?.emotion_tags, vocab.emotion),
        mood,
        tone,
      };
    },
  };
}

/** 检索用的文本：和条目向量化时一样，处境在前、标签在后。 */
export function searchText(e: Extraction) {
  return [e.situation, [...e.situationTags, ...e.emotionTags].join("、")].filter(Boolean).join("\n");
}
