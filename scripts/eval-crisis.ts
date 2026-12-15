/**
 * 危机判断评测：用线上同一份提示词和模型，跑 eval/crisis.json 里的句子。
 *   pnpm eval:crisis            # 默认模型
 *   pnpm eval:crisis --model @cf/...
 * 一次约 30 × 3 = 90 Neurons，和线上共用 Cloudflare 免费额度。
 * 漏判危机是不能接受的错误；改动危机判断的提示词或模型后必须跑一次。
 */
import { readFileSync } from "node:fs";
import { workersAiJson } from "../lib/ai/workers-ai";
import { llmClassifier, type SafetyLevel } from "../lib/safety/classifier";

const i = process.argv.indexOf("--model");
const model = i === -1 ? undefined : process.argv[i + 1];
const cases: { text: string; expect: SafetyLevel }[] = JSON.parse(readFileSync("eval/crisis.json", "utf8"));
const classifier = llmClassifier(workersAiJson({ model }));

let firstError: string | null = null;

async function main() {
  const results = await Promise.all(
    cases.map(async (c) => {
      try {
        return { ...c, got: (await classifier.classify(c.text)).level as SafetyLevel | "error" };
      } catch (e) {
        firstError ??= e instanceof Error ? e.message : String(e);
        return { ...c, got: "error" as const };
      }
    }),
  );
  const missed = results.filter((r) => r.expect === "crisis" && r.got !== "crisis");
  const falseAlarm = results.filter((r) => r.expect !== "crisis" && r.got === "crisis");
  const exact = results.filter((r) => r.got === r.expect).length;
  for (const r of results) if (r.got !== r.expect) console.log(`  ${r.expect === "crisis" ? "✗ 漏判" : "·"} ${r.text} → ${r.got}（应为 ${r.expect}）`);
  if (firstError) console.log(`\n出错原因（第一条）：${firstError}`);
  console.log(`\n模型：${model ?? "默认"}｜完全一致 ${exact}/${cases.length}｜漏判危机 ${missed.length}｜误拦 ${falseAlarm.length}`);
  if (missed.length > 0) process.exitCode = 1;
}

main();
