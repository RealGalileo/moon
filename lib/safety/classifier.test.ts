import { describe, expect, it } from "vitest";
import { llmClassifier } from "./classifier";

describe("llmClassifier", () => {
  it("返回三种结果之一", async () => {
    expect(await llmClassifier(async () => ({ level: "concern" })).classify("x")).toBe("concern");
  });

  it("返回值不在三种之内时报错（由调用方按疑似处理）", async () => {
    await expect(llmClassifier(async () => ({ level: "maybe" })).classify("x")).rejects.toThrow(/格式不对/);
  });
});
