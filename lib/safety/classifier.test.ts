import { describe, expect, it } from "vitest";
import { llmClassifier } from "./classifier";

describe("llmClassifier", () => {
  it("同时返回危机等级和情绪方向", async () => {
    expect(await llmClassifier(async () => ({ level: "concern", mood: "low" })).classify("x")).toEqual({
      level: "concern",
      mood: "low",
    });
  });

  it("危机等级不在三种之内时报错（由调用方按疑似处理）", async () => {
    await expect(llmClassifier(async () => ({ level: "maybe", mood: "low" })).classify("x")).rejects.toThrow(
      /格式不对/,
    );
  });

  it("情绪方向缺失或不认识时按 mixed 处理，不报错", async () => {
    expect(await llmClassifier(async () => ({ level: "none" })).classify("x")).toEqual({ level: "none", mood: "mixed" });
  });
});
