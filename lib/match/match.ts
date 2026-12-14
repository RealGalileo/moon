import type { LiveQuote } from "../catalog/search";
import type { CrisisClassifier, SafetyLevel } from "../safety/classifier";
import { hasCrisisKeyword } from "../safety/keywords";
import { DEFAULT_REGION, type CrisisResources, type Region } from "../safety/regions";
import { toCard, type Locale, type QuoteCard } from "./card";

/** 心事至少几个字才去匹配；太短的话找不到像样的处境。 */
export const MIN_LENGTH = 6;
export const MAX_LENGTH = 600;

export interface MatchInput {
  /** 用户写下的心事。只在内存里用，不写日志、不入库、不进网址。 */
  text: string;
  locale: Locale;
  /** 用户已经看过、不想再看到的条目。 */
  excludeIds: string[];
}

export type MatchOutcome =
  | { kind: "result"; card: QuoteCard }
  /** 心事里有自伤 / 轻生的信号：不给名言，只给援助资源（按地区分组，region 是默认显示的地区）。 */
  | { kind: "crisis"; region: Region; resources: CrisisResources }
  | { kind: "too_short" }
  /** 没有可推荐的条目了（例如都被排除了）。 */
  | { kind: "none" }
  /** 向量服务或数据库出错。 */
  | { kind: "error" };

/** 向量检索：按心事找处境最相近的一条上线条目。测试里换成假的实现。 */
export interface QuoteSearch {
  nearest(
    text: string,
    excludeIds: string[],
    opts: { avoidCrisisExcluded: boolean },
  ): Promise<LiveQuote | null>;
}

export interface MatchDeps {
  search: QuoteSearch;
  classifier: CrisisClassifier;
  /** 当前语言下、核实过的危机援助资源。 */
  crisisResources(locale: Locale): CrisisResources;
}

/** 只记错误类型和原因，不记心事。外部服务和数据库的报错里都不含用户输入的文本。 */
function logError(stage: string, e: unknown) {
  console.error(`[match] ${stage}失败：`, e instanceof Error ? `${e.name}: ${e.message}` : "unknown");
}

/**
 * 安全检测：关键词命中直接算危机（不再调用 LLM）；否则问 LLM。
 * LLM 出错或超时时按“疑似”处理：照常匹配，但跳过涉及轻生的条目。
 */
async function assessSafety(text: string, classifier: CrisisClassifier): Promise<SafetyLevel> {
  if (hasCrisisKeyword(text)) return "crisis";
  try {
    return await classifier.classify(text);
  } catch (e) {
    logError("危机分类", e);
    return "concern";
  }
}

/** 匹配服务的唯一入口。 */
export async function match(input: MatchInput, deps: MatchDeps): Promise<MatchOutcome> {
  const chars = [...input.text.trim()];
  if (chars.length < MIN_LENGTH) return { kind: "too_short" };
  const text = chars.slice(0, MAX_LENGTH).join("");

  const safety = await assessSafety(text, deps.classifier);
  if (safety === "crisis") {
    return {
      kind: "crisis",
      region: DEFAULT_REGION[input.locale],
      resources: deps.crisisResources(input.locale),
    };
  }

  try {
    const quote = await deps.search.nearest(text, input.excludeIds, {
      avoidCrisisExcluded: safety === "concern",
    });
    return quote ? { kind: "result", card: toCard(quote, input.locale) } : { kind: "none" };
  } catch (e) {
    logError("检索", e);
    return { kind: "error" };
  }
}
