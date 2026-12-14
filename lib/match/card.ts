import type { LiveQuote } from "../catalog/search";

export type Locale = "zh-Hans" | "zh-Hant" | "en";

/** 卡片上要显示的一切，已按语言挑好字段。 */
export interface QuoteCard {
  id: string;
  /** 当前语言的名句。中文原作就是原文本身，外文原作是译文。 */
  quote: string;
  /** 外文原文（原作不是中文、也不是当前语言时才有），显示在译文上方。 */
  original: { text: string; lang: string } | null;
  author: string;
  work: string;
  year: string;
  /** 作者当时的处境。 */
  situation: string;
  /** 共鸣点：AI 为这位用户写的一句话；重排失败时是通用模板句。 */
  resonance: string;
  source: string;
  /** 原文选段，名句在其中高亮。未核对或没有选段时为 null。 */
  context: { before: string; highlight: string; after: string } | null;
}

/** 按语言取字段，例如 ("quote", "zh-Hans") → quoteZhHans。上线条目的这些字段在导入时都校验过非空。 */
type Field = "quote" | "context" | "author" | "work" | "situation";
const SUFFIX = { "zh-Hans": "ZhHans", "zh-Hant": "ZhHant", en: "En" } as const;
const pick = (q: LiveQuote, field: Field, locale: Locale) =>
  q[`${field}${SUFFIX[locale]}` as keyof LiveQuote] as string | null;

const CHINESE = new Set(["lzh", "zh"]);
const LOCALE_LANG: Record<Locale, string> = { "zh-Hans": "zh", "zh-Hant": "zh", en: "en" };

const RESONANCE: Record<Locale, (author: string) => string> = {
  "zh-Hans": (a) => `${a}写下这句话的时候，也走在和你相似的路上。`,
  "zh-Hant": (a) => `${a}寫下這句話的時候，也走在和你相似的路上。`,
  en: (a) => `When ${a} wrote this, they were walking a road much like yours.`,
};

const TRAILING_PUNCTUATION = /[。，；！？、…!?.,;:：\s]+$/u;

/** 在选段里找到名句（允许名句末尾的标点在选段里不同），切成三段用于高亮。 */
export function highlight(context: string, quote: string) {
  for (const needle of [quote, quote.replace(TRAILING_PUNCTUATION, "")]) {
    const at = needle ? context.indexOf(needle) : -1;
    if (at >= 0) {
      return {
        before: context.slice(0, at),
        highlight: needle,
        after: context.slice(at + needle.length),
      };
    }
  }
  return null;
}

function contextFor(q: LiveQuote, locale: Locale) {
  if (!q.contextReviewedAt) return null;
  const local = pick(q, "context", locale);
  const quote = pick(q, "quote", locale);
  if (local && quote) return highlight(local, quote);
  if (q.contextOriginal && q.quoteOriginal) return highlight(q.contextOriginal, q.quoteOriginal);
  return null;
}

export function toCard(q: LiveQuote, locale: Locale, resonance?: string): QuoteCard {
  const lang = q.originalLang ?? "";
  const foreign = !CHINESE.has(lang) && lang !== LOCALE_LANG[locale] && q.quoteOriginal;
  const author = pick(q, "author", locale) ?? "";
  return {
    id: q.id,
    quote: pick(q, "quote", locale) ?? "",
    original: foreign ? { text: q.quoteOriginal!, lang } : null,
    author,
    work: pick(q, "work", locale) ?? "",
    year: q.year ?? "",
    situation: pick(q, "situation", locale) ?? "",
    resonance: resonance ?? RESONANCE[locale](author),
    source: q.source ?? "",
    context: contextFor(q, locale),
  };
}
