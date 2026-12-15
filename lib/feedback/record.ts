import type { Database } from "../catalog/import";
import { FEEDBACK_REASONS, feedback } from "../db/schema";
import type { Locale } from "../match/card";
import { MAX_LENGTH } from "../match/match";
import { MOODS, type Mood } from "../safety/classifier";
import { anonymize } from "./anonymize";

export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

/** 用户点“说中了”或“不贴切”时提交的内容（已校验）。 */
export interface FeedbackInput {
  quoteId: string;
  kind: "fit" | "not_fit";
  /** 只有 not_fit 才有原因。 */
  reason: FeedbackReason | null;
  /** 这段心事看到的第几张卡片。 */
  position: number | null;
  mood: Mood | null;
  /** 只有用户勾选“附上我写的话”时才有，已经去掉电话、邮箱等。 */
  userText: string | null;
}

const isQuoteId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 100;
/** 第几张卡片：1–1000 的整数，否则当作未知。 */
export const asPosition = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 1000 ? (v as number) : null);
const asMood = (v: unknown) => (MOODS.includes(v as Mood) ? (v as Mood) : null);

/**
 * 校验浏览器发来的反馈。不合格返回 null。
 * 心事只在 consent === true 时保留，先截到 MAX_LENGTH 字、再匿名化；没勾选时无论发来什么都丢掉。
 */
export function parseFeedback(raw: unknown): FeedbackInput | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!isQuoteId(r.quoteId)) return null;
  if (r.kind !== "fit" && r.kind !== "not_fit") return null;
  const reason = r.kind === "not_fit" ? r.reason : null;
  if (r.kind === "not_fit" && !FEEDBACK_REASONS.includes(reason as FeedbackReason)) return null;

  const text = r.consent === true && typeof r.text === "string" ? r.text.trim() : "";
  return {
    quoteId: r.quoteId,
    kind: r.kind,
    reason: reason as FeedbackReason | null,
    position: asPosition(r.position),
    mood: asMood(r.mood),
    userText: text ? anonymize([...text].slice(0, MAX_LENGTH).join("")) : null,
  };
}

/** 写入一条“说中了 / 不贴切”。条目不存在等错误只记错误类型，不记内容。 */
export async function recordFeedback(db: Database, input: FeedbackInput, locale: Locale): Promise<boolean> {
  try {
    await db.insert(feedback).values({
      quoteId: input.quoteId,
      kind: input.kind,
      reason: input.reason,
      consent: input.userText !== null,
      userText: input.userText,
      position: input.position,
      mood: input.mood,
      locale,
    });
    return true;
  } catch (e) {
    console.error("[feedback] 记录反馈失败：", e instanceof Error ? e.name : "unknown");
    return false;
  }
}

/**
 * 记录“再换一位”：对当前这张卡片的弱负面信号（kind = next）。
 * 只记条目 ID、第几张、语言和时间，不记心事。条目 ID 不存在时（例如被篡改的请求）安静地忽略。
 */
export async function recordSkip(
  db: Database,
  quoteId: string,
  locale: Locale,
  position: number | null = null,
): Promise<boolean> {
  try {
    await db.insert(feedback).values({ quoteId, kind: "next", locale, position });
    return true;
  } catch (e) {
    console.error("[feedback] 记录“再换一位”失败：", e instanceof Error ? e.name : "unknown");
    return false;
  }
}
