import type { Database } from "../catalog/import";
import { feedback } from "../db/schema";
import type { Locale } from "../match/card";

/**
 * 记录“再换一位”：对当前这张卡片的弱负面信号（#9 的反馈表，kind = next）。
 * 只记条目 ID、语言和时间，不记心事。条目 ID 不存在时（例如被篡改的请求）安静地忽略。
 */
export async function recordSkip(db: Database, quoteId: string, locale: Locale): Promise<boolean> {
  try {
    await db.insert(feedback).values({ quoteId, kind: "next", locale });
    return true;
  } catch (e) {
    console.error("[feedback] 记录“再换一位”失败：", e instanceof Error ? e.name : "unknown");
    return false;
  }
}
