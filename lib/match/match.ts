import type { Tone } from "../catalog/parse";
import type { LiveQuote } from "../catalog/search";
import type { CrisisClassifier, Mood, SafetyLevel } from "../safety/classifier";
import { hasCrisisKeyword } from "../safety/keywords";
import { DEFAULT_REGION, type CrisisResources, type Region } from "../safety/regions";
import { toCard, type Locale, type QuoteCard } from "./card";
import type { Reranker, RerankInput } from "./rerank";
import { CLASSIFY_BUDGET, RERANK_BUDGET, type UsageCounts, type UsageMeter } from "../usage/meter";

/** 心事至少几个字才去匹配；太短的话找不到像样的处境。 */
export const MIN_LENGTH = 6;
export const MAX_LENGTH = 600;
/** “相关条目”：向量最近的这么多条。用户把它们都看完了，就提示换个说法。 */
export const POOL_SIZE = 20;
/** 交给 LLM 重排的候选数（越多越准，也越贵；6 条是为了每天能跑约 1,000 次，见 ADR 0003）。 */
export const RERANK_SIZE = 6;
const MAX_RESONANCE = 200;

export interface MatchInput {
  /** 用户写下的心事。只在内存里用，不写日志、不入库、不进网址。 */
  text: string;
  locale: Locale;
  /** 用户已经看过、不想再看到的条目（“再换一位”）。 */
  excludeIds: string[];
  /** 这位访客超过了频率限制（#10）。这时只做不花额度的关键词危机检查。 */
  limited?: boolean;
}

export type MatchOutcome =
  /**
   * card 是最贴切的一条；more 是重排挑出的后几名（用模板共鸣句），
   * “再换一位”先在浏览器里依次换这些，换完了才再来请求。
   */
  | { kind: "result"; card: QuoteCard; more: QuoteCard[]; mood: Mood | null }
  /** 心事里有自伤 / 轻生的信号：不给名言，只给援助资源（按地区分组，region 是默认显示的地区）。 */
  | { kind: "crisis"; region: Region; resources: CrisisResources }
  | { kind: "too_short" }
  /** 相关的条目都被排除了（都看过了）。 */
  | { kind: "none" }
  /** 向量服务或数据库出错。 */
  | { kind: "error" }
  /** 超过频率限制（心事里没有危机信号时）。 */
  | { kind: "rate_limited" };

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
  reranker: Reranker;
  /** 当前语言下、核实过的危机援助资源。 */
  crisisResources(locale: Locale): CrisisResources;
  /** 每日用量计数，也用来在快到免费额度时少调 LLM。 */
  usage: UsageMeter;
}

/** 只记错误类型和原因，不记心事。外部服务和数据库的报错里都不含用户输入的文本。 */
function logError(stage: string, e: unknown) {
  console.error(`[match] ${stage}失败：`, e instanceof Error ? `${e.name}: ${e.message}` : String(e));
}

/**
 * 心事评估：关键词命中直接算危机（不再调用 LLM）；否则问 LLM，顺便拿到情绪方向。
 * LLM 出错、超时，或今天的额度快用完了（useLlm = false）时按“疑似”处理：
 * 照常匹配，但跳过涉及轻生的条目；情绪方向未知，不限语气。
 */
async function assess(
  text: string,
  classifier: CrisisClassifier,
  useLlm: boolean,
  counts: UsageCounts,
): Promise<{ level: SafetyLevel; mood: Mood | null }> {
  if (hasCrisisKeyword(text)) return { level: "crisis", mood: null };
  if (!useLlm) return { level: "concern", mood: null };
  try {
    return await classifier.classify(text);
  } catch (e) {
    logError("危机分类", e);
    counts.classifierFailures = 1;
    return { level: "concern", mood: null };
  }
}

/**
 * 情绪方向规则：昂扬时只取“同喜”（库里一条都没有才放开）；低落时绝不推“同喜”。
 * 情绪方向未知或复杂时不做限制。
 */
async function findPool(search: QuoteSearch, text: string, mood: Mood | null, base: SearchOptions) {
  if (mood === "high") {
    const joyful = await search.candidates(text, { ...base, tones: { only: ["同喜"] } });
    return joyful.length > 0 ? joyful : search.candidates(text, base);
  }
  if (mood === "low") return search.candidates(text, { ...base, tones: { except: ["同喜"] } });
  return search.candidates(text, base);
}

/**
 * 重排并校验：丢掉候选集之外的 ID 和重复的 ID；共鸣点为空或过长时改用模板句。
 * LLM 出错或一条合格的都没有时返回 null，由调用方退回向量结果。
 */
async function rerank(deps: MatchDeps, input: RerankInput) {
  let pick;
  try {
    pick = await deps.reranker.rerank(input);
  } catch (e) {
    logError("重排", e);
    return null;
  }
  const byId = new Map(input.candidates.map((q) => [q.id, q]));
  const valid = [...new Set(pick.ids)].filter((id) => byId.has(id));
  // 不记那个 ID：它是模型写的，可能夹带心事里的字。
  if (valid.length < new Set(pick.ids).size) logError("重排", new Error("返回了候选集之外的 ID，已丢弃"));
  if (valid.length === 0) return null;
  const quotes = valid.map((id) => byId.get(id)!);
  // 共鸣点是为模型排的第一条写的；第一条不合格被丢掉时，共鸣点也不能挪给别的条目。
  const ok = pick.ids[0] === valid[0] && pick.resonance.length > 0 && pick.resonance.length <= MAX_RESONANCE;
  return { quotes, resonance: ok ? pick.resonance : null };
}

function crisisOutcome(locale: Locale, deps: MatchDeps): MatchOutcome {
  return { kind: "crisis", region: DEFAULT_REGION[locale], resources: deps.crisisResources(locale) };
}

/** 匹配服务的唯一入口。每次请求（太短的除外）都会在每日用量里记一笔。 */
export async function match(input: MatchInput, deps: MatchDeps): Promise<MatchOutcome> {
  const chars = [...input.text.trim()];
  if (chars.length < MIN_LENGTH) return { kind: "too_short" };
  const text = chars.slice(0, MAX_LENGTH).join("");

  if (input.limited) {
    // 被限流的人如果正处在危机中，仍然要看到援助热线：关键词检查不花额度，照做。
    const crisis = hasCrisisKeyword(text);
    await deps.usage.record(crisis ? { rateLimited: 1, crisis: 1 } : { rateLimited: 1 });
    return crisis ? crisisOutcome(input.locale, deps) : { kind: "rate_limited" };
  }

  const counts: UsageCounts = { matches: 1 };
  const outcome = await run(text, input, deps, counts);
  if (outcome.kind === "crisis") counts.crisis = 1;
  if (outcome.kind === "none") counts.exhausted = 1;
  if (outcome.kind === "error") counts.errors = 1;
  await deps.usage.record(counts);
  return outcome;
}

async function run(text: string, input: MatchInput, deps: MatchDeps, counts: UsageCounts): Promise<MatchOutcome> {
  const spent = await deps.usage.neuronsToday();
  if (spent >= RERANK_BUDGET) counts.budgetSkips = 1;

  const { level, mood } = await assess(text, deps.classifier, spent < CLASSIFY_BUDGET, counts);
  if (level === "crisis") return crisisOutcome(input.locale, deps);

  let candidates: LiveQuote[];
  try {
    const pool = await findPool(deps.search, text, mood, {
      limit: POOL_SIZE,
      avoidCrisisExcluded: level === "concern",
    });
    const seen = new Set(input.excludeIds);
    candidates = pool.filter((q) => !seen.has(q.id)).slice(0, RERANK_SIZE);
  } catch (e) {
    logError("检索", e);
    return { kind: "error" };
  }
  if (candidates.length === 0) return { kind: "none" };

  const picked =
    spent < RERANK_BUDGET ? await rerank(deps, { text, mood, candidates, locale: input.locale }) : null;
  if (spent < RERANK_BUDGET && !picked) counts.rerankFailures = 1;
  const quotes = picked?.quotes ?? [candidates[0]];
  const cards = quotes.map((q, i) => toCard(q, input.locale, (i === 0 && picked?.resonance) || undefined));
  return { kind: "result", card: cards[0], more: cards.slice(1), mood };
}
