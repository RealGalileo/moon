/**
 * 反馈汇总（#9）：
 *   pnpm feedback [天数，默认 30]      按条目列出“不贴切”最多的，附原因分布
 *   pnpm feedback --export [文件]       把用户同意附上的心事导出为评测用例（默认 eval/from-feedback.json）
 * 导出的文件含用户写的话（已匿名化），只在本地用来改进匹配，不要提交到仓库。
 */
import { writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { connect } from "../lib/db/client";

const REASON_NAMES: Record<string, string> = {
  situation_mismatch: "处境不像",
  tone_mismatch: "语气不对",
  hard_to_understand: "看不懂",
  source_doubt: "出处存疑",
};

/** 反馈次数少于这个数的条目不排名：一两次反馈说明不了什么。 */
const MIN_FEEDBACK = 3;

async function summary(days: number) {
  const { db, close } = connect();
  try {
    const since = sql`now() - make_interval(days => ${days})`;
    const totals = await db.execute(sql`
      select kind, count(*)::int n, count(*) filter (where consent)::int consented
      from feedback where created_at >= ${since} group by kind order by n desc`);
    console.log(`最近 ${days} 天的反馈：`);
    console.table(
      (totals.rows as { kind: string; n: number; consented: number }[]).map((r) => ({
        类型: { fit: "说中了", not_fit: "不贴切", next: "再换一位", share: "分享" }[r.kind] ?? r.kind,
        次数: r.n,
        附上心事: r.consented,
      })),
    );

    const rows = await db.execute(sql`
      select f.quote_id,
             q.author_zh_hans author, q.quote_zh_hans quote,
             count(*) filter (where f.kind = 'fit')::int fit,
             count(*) filter (where f.kind = 'not_fit')::int not_fit,
             count(*) filter (where f.kind = 'next')::int next,
             count(*) filter (where f.reason = 'situation_mismatch')::int situation_mismatch,
             count(*) filter (where f.reason = 'tone_mismatch')::int tone_mismatch,
             count(*) filter (where f.reason = 'hard_to_understand')::int hard_to_understand,
             count(*) filter (where f.reason = 'source_doubt')::int source_doubt
      from feedback f join quotes q on q.id = f.quote_id
      where f.created_at >= ${since} and f.kind in ('fit', 'not_fit', 'next')
      group by f.quote_id, q.author_zh_hans, q.quote_zh_hans
      having count(*) >= ${MIN_FEEDBACK}
      order by count(*) filter (where f.kind = 'not_fit')::float / count(*) desc, count(*) desc
      limit 30`);

    type Row = Record<string, number | string>;
    const list = rows.rows as Row[];
    if (list.length === 0) {
      console.log(`还没有条目收到 ${MIN_FEEDBACK} 次以上的反馈。`);
      return;
    }
    console.log(`\n“不贴切”占比最高的条目（反馈 ≥ ${MIN_FEEDBACK} 次；占比 = 不贴切 ÷（说中了 + 不贴切 + 再换一位））：`);
    console.table(
      list.map((r) => {
        const total = Number(r.fit) + Number(r.not_fit) + Number(r.next);
        const reasons = Object.keys(REASON_NAMES)
          .filter((k) => Number(r[k]) > 0)
          .map((k) => `${REASON_NAMES[k]} ${r[k]}`)
          .join("，");
        return {
          条目: r.quote_id,
          名句: `${r.author}「${String(r.quote).slice(0, 14)}…」`,
          不贴切占比: `${Math.round((Number(r.not_fit) / total) * 100)}%`,
          说中了: r.fit,
          不贴切: r.not_fit,
          再换一位: r.next,
          原因: reasons || "-",
        };
      }),
    );
  } finally {
    await close();
  }
}

/** 导出成 eval-match 能直接读的用例：{ text, expect?, note }。 */
async function exportCases(file: string) {
  const { db, close } = connect();
  try {
    const rows = await db.execute(sql`
      select user_text, mood, kind, reason, quote_id from feedback
      where consent and user_text is not null order by created_at`);
    const cases = (rows.rows as { user_text: string; mood: string | null; kind: string; reason: string | null; quote_id: string }[]).map(
      (r) => ({
        text: r.user_text,
        ...(r.mood === "high" ? { expect: "同喜" } : r.mood === "low" ? { expect: "低落" } : {}),
        note: `${r.quote_id}：${r.kind === "fit" ? "说中了" : `不贴切（${REASON_NAMES[r.reason ?? ""] ?? r.reason}）`}`,
      }),
    );
    writeFileSync(file, JSON.stringify(cases, null, 2) + "\n");
    console.log(`✓ 导出 ${cases.length} 条到 ${file}。跑评测：pnpm eval:match --cases ${file}`);
    console.log("  这个文件含用户写的话（已匿名化），只在本地用，不要提交。");
  } finally {
    await close();
  }
}

const args = process.argv.slice(2);
const run = args[0] === "--export" ? exportCases(args[1] ?? "eval/from-feedback.json") : summary(Number(args[0]) || 30);
run.catch((e) => {
  console.error("✗ 读取反馈失败：", e instanceof Error ? e.message : e);
  process.exit(1);
});
