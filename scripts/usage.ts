/**
 * 看最近几天的使用情况：pnpm usage [天数，默认 14]
 * 数据来自 daily_usage 表（只有次数和 Neurons，没有心事）。日期是 UTC，和免费额度重置时间一致。
 */
import { desc } from "drizzle-orm";
import { connect } from "../lib/db/client";
import { dailyUsage } from "../lib/db/schema";
import { CLASSIFY_BUDGET, DAILY_FREE_NEURONS, RERANK_BUDGET } from "../lib/usage/meter";

/** Workers AI 付费价：每 1,000 Neurons 0.011 美元。免费额度内不花钱，这一列是“如果付费要花多少”。 */
const USD_PER_1000_NEURONS = 0.011;

const days = Number(process.argv[2] ?? 14) || 14;
async function main() {
  const { db, close } = connect();
  try {
    const rows = await db.select().from(dailyUsage).orderBy(desc(dailyUsage.day)).limit(days);
    if (rows.length === 0) {
      console.log("还没有记录。");
    } else {
      const pct = (n: number, of: number) => (of ? `${((n / of) * 100).toFixed(1)}%` : "-");
      console.table(
        rows.map((r) => ({
          日期: r.day,
          匹配: r.matches,
          危机: r.crisis,
          看完: r.exhausted,
          出错: r.errors,
          分类失败: r.classifierFailures,
          重排失败: r.rerankFailures,
          省额度跳过: r.budgetSkips,
          再换一位: r.skips,
          限流: r.rateLimited,
          Neurons: Math.round(r.neurons),
          额度: pct(r.neurons, DAILY_FREE_NEURONS),
          折合费用: `$${((r.neurons / 1000) * USD_PER_1000_NEURONS).toFixed(3)}`,
        })),
      );
      console.log(
        `免费额度每天 ${DAILY_FREE_NEURONS} Neurons；花到 ${RERANK_BUDGET} 停重排，${CLASSIFY_BUDGET} 停 LLM 危机分类。` +
          "\n折合费用按付费价 $0.011 / 1,000 Neurons 算；免费额度内实际不花钱。" +
          "\n本地评测（pnpm eval:*）花的额度不在表里，以 Cloudflare 控制台为准。",
      );
    }
  } finally {
    await close();
  }
}

main().catch((e) => {
  console.error("✗ 读取用量失败：", e instanceof Error ? e.message : e);
  process.exit(1);
});
