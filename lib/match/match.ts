import type { Tone } from "../catalog/parse";
import type { LiveQuote } from "../catalog/search";
import type { CrisisClassifier, SafetyLevel } from "../safety/classifier";
import { hasCrisisKeyword } from "../safety/keywords";
import { DEFAULT_REGION, type CrisisResources, type Region } from "../safety/regions";
import { toCard, type Locale, type QuoteCard } from "./card";
import { searchText, type Extraction, type SituationExtractor } from "./extract";
import type { Reranker } from "./rerank";

/** 心事至少几个字才去匹配；太短的话找不到像样的处境。 */
export const MIN_LENGTH = 6;
export const MAX_LENGTH = 600;
/** “相关条目”：向量最近的这么多条。用户把它们都看完了，就提示换个说法。 */
export const POOL_SIZE = 20;
/** 交给 LLM 重排的候选数（越多越准，也越贵）。 */
export const RERANK_SIZE = 10;
const MAX_RESONANCE = 200;

export interface MatchInput {
  /** 用户写下的心事。只在内存里用，不写日志、不入库、不进网址。 */
  text: string;
  locale: Locale;
  /** 用户已经看过、不想再看到的条目（“再换一位”）。 */
  excludeIds: string[];
}

export type MatchOutcome =
  | { kind: "result"; card: QuoteCard }
  /** 心事里有自伤 / 轻生的信号：不给名言，只给援助资源（按地区分组，region 是默认显示的地区）。 */
  | { kind: "crisis"; region: Region; resources: CrisisResources }
  | { kind: "too_short" }
  /** 相关的条目都被排除了（都看过了）。 */
  | { kind: "none" }
  /** 向量服务或数据库出错。 */
  | { kind: "error" };

export interface SearchOptions {
  limit: number;
  avoidCrisisExcluded: boolean;
  tones?: { only: Tone[] } | { except: Tone[] };
}

/** 向量检索：按文本找处境最相近的上线条目，由近到远。测试里换成假的实现。 */
export interface QuoteSearch {
  candidates(text: string, opts: SearchOptions): Promise<LiveQuote[]>;
}

export interface MatchDeps {
  search: QuoteSearch;
  classifier: CrisisClassifier;
  extractor: SituationExtractor;
  reranker: Reranker;
  /** 当前语言下、核实过的危机援助资源。 */
  crisisResources(locale: Locale): CrisisResources;
}

/** 只记错误类型和原因，不记心事。外部服务和数据库的报错里都不含用户输入的文本。 */
function logError(stage: string, e: unknown) {
  console.error(`[match] ${stage}失败：`, e instanceof Error ? `${e.name}: ${e.message}` : String(e));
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

async function extract(text: string, extractor: SituationExtractor): Promise<Extraction | null> {
  try {
    return await extractor.extract(text);
  } catch (e) {
    logError("处境提炼", e);
    return null;
  }
}

/**
 * 情绪方向规则：昂扬时只取“同喜”（库里一条都没有才放开）；低落时绝不推“同喜”。
 * 提炼失败时不知道方向，不做限制。
 */
async function findPool(search: QuoteSearch, query: string, extraction: Extraction | null, base: SearchOptions) {
  if (extraction?.mood === "high") {
    const joyful = await search.candidates(query, { ...base, tones: { only: ["同喜"] } });
    return joyful.length > 0 ? joyful : search.candidates(query, base);
  }
  if (extraction?.mood === "low") return search.candidates(query, { ...base, tones: { except: ["同喜"] } });
  return search.candidates(query, base);
}

/** 重排；LLM 出错、选了候选外的 ID、或共鸣点不像样时返回 null，由调用方退回向量结果。 */
async function rerank(deps: MatchDeps, input: Parameters<Reranker["rerank"]>[0]) {
  try {
    const pick = await deps.reranker.rerank(input);
    const chosen = input.candidates.find((q) => q.id === pick.id);
    if (!chosen) {
      // 不记这个 ID：它是模型写的，可能夹带心事里的字。
      logError("重排", new Error("返回了候选集之外的 ID，已丢弃"));
      return null;
    }
    const resonance = pick.resonance.length <= MAX_RESONANCE ? pick.resonance : null;
    return { chosen, resonance: resonance || null };
  } catch (e) {
    logError("重排", e);
    return null;
  }
}

/** 匹配服务的唯一入口。 */
export async function match(input: MatchInput, deps: MatchDeps): Promise<MatchOutcome> {
  const chars = [...input.text.trim()];
  if (chars.length < MIN_LENGTH) return { kind: "too_short" };
  const text = chars.slice(0, MAX_LENGTH).join("");

  // 安全检测和处境提炼互不依赖，同时进行。
  const [safety, extraction] = await Promise.all([
    assessSafety(text, deps.classifier),
    extract(text, deps.extractor),
  ]);
  if (safety === "crisis") {
    return {
      kind: "crisis",
      region: DEFAULT_REGION[input.locale],
      resources: deps.crisisResources(input.locale),
    };
  }

  let candidates: LiveQuote[];
  try {
    const query = extraction ? searchText(extraction) : text;
    const pool = await findPool(deps.search, query, extraction, {
      limit: POOL_SIZE,
      avoidCrisisExcluded: safety === "concern",
    });
    const seen = new Set(input.excludeIds);
    candidates = pool.filter((q) => !seen.has(q.id)).slice(0, RERANK_SIZE);
  } catch (e) {
    logError("检索", e);
    return { kind: "error" };
  }
  if (candidates.length === 0) return { kind: "none" };

  const picked = await rerank(deps, { text, extraction, candidates, locale: input.locale });
  const chosen = picked?.chosen ?? candidates[0];
  return { kind: "result", card: toCard(chosen, input.locale, picked?.resonance ?? undefined) };
}
