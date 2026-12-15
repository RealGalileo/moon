import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Database } from "../catalog/import";
import { rateLimits } from "../db/schema";

export interface Rule {
  /** 写进 key 里，区分不同的计数。 */
  name: string;
  limit: number;
  windowSeconds: number;
}

/**
 * 匹配：每次约 9 Neurons，免费额度每天约 1,100 次（ADR 0003）。
 * 一个人认真用，10 分钟里写几段心事、各换几位，20 次足够；一天 150 次以内，刷满也只占额度的一成多。
 */
export const MATCH_RULES: Rule[] = [
  { name: "match-10m", limit: 20, windowSeconds: 600 },
  { name: "match-1d", limit: 150, windowSeconds: 86_400 },
];

/** 反馈（说中了 / 不贴切 / 再换一位）：只写数据库，宽松一些。 */
export const FEEDBACK_RULES: Rule[] = [{ name: "feedback-10m", limit: 60, windowSeconds: 600 }];

export interface RateLimiter {
  /** 这次请求是否放行。会把这次也计进去。 */
  allow(client: string, rules: Rule[]): Promise<boolean>;
}

/**
 * 把访客 IP 变成不可逆的 key：HMAC-SHA256，密钥只在服务端。
 * 不用不带密钥的哈希：IPv4 只有 40 亿个，不带密钥很容易被逐个试出来。
 */
export function clientKey(ip: string, secret: string): string {
  return createHmac("sha256", secret).update(ip).digest("hex").slice(0, 32);
}

/** 超过这么久的计数行没用了（最长的窗口是一天）。 */
const KEEP_MS = 2 * 86_400_000;

/**
 * 记在数据库里的固定窗口计数：每条规则一行，一条 upsert 完成“过期就重置、否则加一”。
 * 数据库出错时放行：限流坏了不该让网站不能用。
 */
export function dbRateLimiter(
  db: Database,
  { now = () => new Date(), cleanupChance = 0.01 }: { now?: () => Date; cleanupChance?: number } = {},
): RateLimiter {
  async function hit(key: string, rule: Rule, at: Date): Promise<number> {
    const nowTs = sql`${at.toISOString()}::timestamptz`;
    const expired = sql`${rateLimits.windowStart} <= ${new Date(at.getTime() - rule.windowSeconds * 1000).toISOString()}::timestamptz`;
    const [row] = await db
      .insert(rateLimits)
      .values({ key, windowStart: at, count: 1 })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`case when ${expired} then 1 else ${rateLimits.count} + 1 end`,
          windowStart: sql`case when ${expired} then ${nowTs} else ${rateLimits.windowStart} end`,
        },
      })
      .returning({ count: rateLimits.count });
    return row.count;
  }

  return {
    async allow(client, rules) {
      const at = now();
      try {
        const counts = await Promise.all(rules.map((r) => hit(`${client}:${r.name}`, r, at)));
        if (Math.random() < cleanupChance) {
          await db.delete(rateLimits).where(
            sql`${rateLimits.windowStart} < ${new Date(at.getTime() - KEEP_MS).toISOString()}::timestamptz`,
          );
        }
        return counts.every((n, i) => n <= rules[i].limit);
      } catch (e) {
        console.error("[ratelimit] 计数失败，已放行：", e instanceof Error ? e.name : "unknown");
        return true;
      }
    },
  };
}

/** 不限流（本地评测脚本和测试用）。 */
export const noRateLimit: RateLimiter = { allow: async () => true };
