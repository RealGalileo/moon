import { sql } from "drizzle-orm";
import type { Database } from "../catalog/import";
import { dailyUsage } from "../db/schema";

/** Workers AI 免费额度：每天 10,000 Neurons，UTC 0 点重置。向量和 LLM 共用。 */
export const DAILY_FREE_NEURONS = 10_000;
/** 今天花到这么多就不再重排（最贵的一步，约 6.7 Neurons / 次），只用向量结果。 */
export const RERANK_BUDGET = 8_500;
/**
 * 花到这么多就连 LLM 危机分类（约 2.3 Neurons / 次）也停掉，只靠关键词，按“疑似”处理。
 * 剩下的约 500 Neurons 留给向量（约 0.004 / 次），保证网站还能出结果。
 * 留这么多余量，是因为本地评测、对冲里被取消的请求也会花额度，但不在这里计数。
 */
export const CLASSIFY_BUDGET = 9_500;

type Counter = Exclude<keyof typeof dailyUsage.$inferInsert, "day" | "neurons">;
export type UsageCounts = Partial<Record<Counter, number>>;

export interface UsageMeter {
  /** 今天已经花掉的 Neurons。读不到时返回 0：计数坏了不该让功能停掉。 */
  neuronsToday(): Promise<number>;
  /** 把计数加到今天这一行，连同这段时间记下的 Neurons。出错只打日志，不影响用户。 */
  record(counts: UsageCounts): Promise<void>;
}

/** 从 Workers AI 的返回里取 Neurons：对话模型在 usage 里，向量模型在 meta 里。 */
function neuronsOf(body: unknown): number {
  const result = (body as { result?: { usage?: { neurons?: unknown }; meta?: { neurons?: unknown } } })?.result;
  const n = result?.usage?.neurons ?? result?.meta?.neurons;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

const today = (now: Date) => now.toISOString().slice(0, 10);

/**
 * 记在数据库里的用量计数器。
 * fetch：把它交给向量和 LLM 的客户端，每个回来的响应都会记下花了多少 Neurons，
 * 下一次 record 时一起写入（同一实例里并发的请求共用这笔账，只做加法，所以总数是对的）。
 */
export function dbUsageMeter(
  db: Database,
  { fetch: inner = fetch, now = () => new Date() }: { fetch?: typeof fetch; now?: () => Date } = {},
): UsageMeter & { fetch: typeof fetch } {
  let pending = 0;

  const metered: typeof fetch = async (...args) => {
    const res = await inner(...args);
    pending += neuronsOf(await res.clone().json().catch(() => null));
    return res;
  };

  return {
    fetch: metered,

    async neuronsToday() {
      try {
        const [row] = await db
          .select({ neurons: dailyUsage.neurons })
          .from(dailyUsage)
          .where(sql`${dailyUsage.day} = ${today(now())}`);
        return (row?.neurons ?? 0) + pending;
      } catch (e) {
        console.error("[usage] 读取今日用量失败：", e instanceof Error ? e.name : "unknown");
        return pending;
      }
    },

    async record(counts) {
      const neurons = pending;
      pending = 0;
      const values = { ...counts, neurons };
      const set = Object.fromEntries(
        Object.entries(values)
          .filter(([, n]) => n)
          .map(([k, n]) => [k, sql`${dailyUsage[k as keyof typeof values]} + ${n}`]),
      );
      if (Object.keys(set).length === 0) return;
      try {
        await db
          .insert(dailyUsage)
          .values({ day: today(now()), ...values })
          .onConflictDoUpdate({ target: dailyUsage.day, set });
      } catch (e) {
        pending += neurons; // 下次再写，别把花掉的额度弄丢。
        console.error("[usage] 记录用量失败：", e instanceof Error ? e.name : "unknown");
      }
    },
  };
}

/** 不计数（本地评测脚本用）：永远当作今天还没花。 */
export const noUsageMeter: UsageMeter = {
  neuronsToday: async () => 0,
  record: async () => {},
};
