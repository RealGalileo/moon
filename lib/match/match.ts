import type { LiveQuote } from "../catalog/search";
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
  /** 心事里有自伤 / 轻生的信号，显示援助资源而不是名言（判断在 #4 实现）。 */
  | { kind: "crisis" }
  | { kind: "too_short" }
  /** 没有可推荐的条目了（例如都被排除了）。 */
  | { kind: "none" }
  /** 向量服务或数据库出错。 */
  | { kind: "error" };

/** 向量检索：按心事找处境最相近的一条上线条目。测试里换成假的实现。 */
export interface QuoteSearch {
  nearest(text: string, excludeIds: string[]): Promise<LiveQuote | null>;
}

/** 匹配服务的唯一入口。 */
export async function match(input: MatchInput, search: QuoteSearch): Promise<MatchOutcome> {
  const chars = [...input.text.trim()];
  if (chars.length < MIN_LENGTH) return { kind: "too_short" };
  const text = chars.slice(0, MAX_LENGTH).join("");

  try {
    const quote = await search.nearest(text, input.excludeIds);
    return quote ? { kind: "result", card: toCard(quote, input.locale) } : { kind: "none" };
  } catch (e) {
    // 只记错误类型和原因，不记心事。向量服务和数据库的报错里都不含用户输入的文本。
    console.error("[match] 检索失败：", e instanceof Error ? `${e.name}: ${e.message}` : "unknown");
    return { kind: "error" };
  }
}
