import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../catalog/import";
import { feedback, quotes } from "../db/schema";
import { parseFeedback, recordFeedback, recordSkip } from "./record";

let db: Database;

beforeEach(async () => {
  const pglite = drizzle({ client: new PGlite({ extensions: { vector } }) });
  await migrate(pglite, { migrationsFolder: join(__dirname, "../../drizzle") });
  db = pglite as unknown as Database;
  await db.insert(quotes).values({ id: "su-shi-dingfengbo", status: "reviewed" });
});
afterEach(() => vi.restoreAllMocks());

describe("recordSkip", () => {
  it("记一条 kind = next 的反馈，只有条目 ID 和语言", async () => {
    expect(await recordSkip(db, "su-shi-dingfengbo", "zh-Hans")).toBe(true);
    const rows = await db.select().from(feedback);
    expect(rows).toEqual([
      expect.objectContaining({
        quoteId: "su-shi-dingfengbo",
        kind: "next",
        locale: "zh-Hans",
        userText: null,
        consent: false,
        reason: null,
      }),
    ]);
  });

  it("条目不存在时不报错，也不写入", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await recordSkip(db, "no-such-entry", "zh-Hans")).toBe(false);
    expect(await db.select().from(feedback)).toEqual([]);
  });
});

describe("parseFeedback", () => {
  const base = { quoteId: "su-shi-dingfengbo", position: 2, mood: "low" };

  it("说中了：没有原因，不带心事", () => {
    expect(parseFeedback({ ...base, kind: "fit", reason: "tone_mismatch", text: "心事", consent: true })).toEqual({
      quoteId: "su-shi-dingfengbo",
      kind: "fit",
      reason: null,
      position: 2,
      mood: "low",
      userText: "心事",
    });
  });

  it("不贴切必须带合法的原因", () => {
    expect(parseFeedback({ ...base, kind: "not_fit" })).toBeNull();
    expect(parseFeedback({ ...base, kind: "not_fit", reason: "boring" })).toBeNull();
    expect(parseFeedback({ ...base, kind: "not_fit", reason: "source_doubt" })).toMatchObject({ reason: "source_doubt" });
  });

  it("没勾选同意时，发来的心事一律丢掉", () => {
    for (const consent of [false, "true", 1, undefined]) {
      expect(parseFeedback({ ...base, kind: "not_fit", reason: "tone_mismatch", text: "被裁员了", consent })?.userText).toBeNull();
    }
  });

  it("勾选同意时保存心事：截到 600 字，去掉电话等", () => {
    const out = parseFeedback({
      ...base,
      kind: "not_fit",
      reason: "situation_mismatch",
      consent: true,
      text: "  被裁员了，有事打 13812345678" + "啊".repeat(700),
    });
    expect(out?.userText?.startsWith("被裁员了，有事打 [号码]")).toBe(true);
    expect([...out!.userText!].length).toBeLessThanOrEqual(600);
  });

  it("不合格的请求返回 null；位置、情绪方向不合法时当作未知", () => {
    expect(parseFeedback(null)).toBeNull();
    expect(parseFeedback({ kind: "fit" })).toBeNull();
    expect(parseFeedback({ quoteId: "x".repeat(101), kind: "fit" })).toBeNull();
    expect(parseFeedback({ quoteId: "a", kind: "next" })).toBeNull();
    expect(parseFeedback({ quoteId: "a", kind: "fit", position: -1, mood: "angry" })).toMatchObject({
      position: null,
      mood: null,
    });
  });
});

describe("recordFeedback", () => {
  it("写入不贴切：原因、第几张、情绪方向；同意时连同心事", async () => {
    const input = parseFeedback({
      quoteId: "su-shi-dingfengbo",
      kind: "not_fit",
      reason: "tone_mismatch",
      position: 3,
      mood: "high",
      consent: true,
      text: "拿到 offer 了",
    })!;
    expect(await recordFeedback(db, input, "zh-Hans")).toBe(true);
    expect(await db.select().from(feedback)).toEqual([
      expect.objectContaining({
        kind: "not_fit",
        reason: "tone_mismatch",
        position: 3,
        mood: "high",
        consent: true,
        userText: "拿到 offer 了",
      }),
    ]);
  });

  it("条目不存在时不报错，日志里没有心事", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const input = parseFeedback({ quoteId: "nope", kind: "not_fit", reason: "tone_mismatch", consent: true, text: "秘密心事" })!;
    expect(await recordFeedback(db, input, "zh-Hans")).toBe(false);
    expect(JSON.stringify(error.mock.calls)).not.toContain("秘密心事");
  });
});
