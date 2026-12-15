import { describe, expect, it } from "vitest";
import type { JsonRequest } from "../ai/workers-ai";
import type { LiveQuote } from "../catalog/search";
import { INVALID_ID, llmReranker } from "./rerank";

const q = (id: string, situation = "乌台诗案后被贬黄州，第三年春天出游遇雨。") =>
  ({ id, authorZhHans: "苏轼", quoteZhHans: "也无风雨也无晴。", situationZhHans: situation }) as LiveQuote;

function run(out: unknown) {
  const sent: JsonRequest[] = [];
  const reranker = llmReranker(async (req) => (sent.push(req), out));
  return { sent, reranker };
}

const input = (candidates: LiveQuote[]) => ({ text: "被贬到外地", mood: "low" as const, candidates, locale: "zh-Hans" as const });

describe("llmReranker", () => {
  it("编号换回条目 ID，保持顺序；越界编号换成占位 ID", async () => {
    const { reranker } = run({ order: [2, 9, 1], resonance: " 苏轼被贬黄州，你也被调去了外地。 " });
    expect(await reranker.rerank(input([q("a"), q("b")]))).toEqual({
      ids: ["b", INVALID_ID, "a"],
      resonance: "苏轼被贬黄州，你也被调去了外地。",
    });
  });

  it("提示词里候选用编号，不带条目 ID；处境截到 60 字；固定的系统提示词放前面", async () => {
    const { sent, reranker } = run({ order: [1], resonance: "x" });
    await reranker.rerank(input([q("su-shi-dingfengbo", "长".repeat(100))]));
    expect(sent[0].user).not.toContain("su-shi-dingfengbo");
    expect(sent[0].user).toContain(`1. 苏轼「也无风雨也无晴。」${"长".repeat(60)}…`);
    expect(sent[0].user).toContain("心事（情绪低落）：被贬到外地");
    expect(sent[0].system).not.toContain("被贬到外地");
    expect(sent[0].affinity).toBe("qianli-rerank");
  });

  it("格式不对时报错（由调用方退回向量结果）", async () => {
    await expect(run({ id: "a" }).reranker.rerank(input([q("a")]))).rejects.toThrow(/格式不对/);
  });
});
