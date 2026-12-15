import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../catalog/import";
import { rateLimits } from "../db/schema";
import { clientKey, dbRateLimiter, type Rule } from "./limiter";

let db: Database;
let clock: Date;
const now = () => clock;
const advance = (seconds: number) => (clock = new Date(clock.getTime() + seconds * 1000));

beforeEach(async () => {
  const pglite = drizzle({ client: new PGlite({ extensions: { vector } }) });
  await migrate(pglite, { migrationsFolder: join(__dirname, "../../drizzle") });
  db = pglite as unknown as Database;
  clock = new Date("2026-12-16T08:00:00Z");
});
afterEach(() => vi.restoreAllMocks());

const THREE_PER_MINUTE: Rule = { name: "t", limit: 3, windowSeconds: 60 };

async function hits(n: number, rules: Rule[], client = "a") {
  const limiter = dbRateLimiter(db, { now, cleanupChance: 0 });
  const out: boolean[] = [];
  for (let i = 0; i < n; i++) out.push(await limiter.allow(client, rules));
  return out;
}

describe("dbRateLimiter", () => {
  it("窗口内超过上限就挡下", async () => {
    expect(await hits(5, [THREE_PER_MINUTE])).toEqual([true, true, true, false, false]);
  });

  it("窗口过了重新计数", async () => {
    await hits(4, [THREE_PER_MINUTE]);
    advance(61);
    expect(await hits(1, [THREE_PER_MINUTE])).toEqual([true]);
    const [row] = await db.select().from(rateLimits);
    expect(row.count).toBe(1);
  });

  it("不同访客分开计数", async () => {
    await hits(3, [THREE_PER_MINUTE], "a");
    expect(await hits(1, [THREE_PER_MINUTE], "b")).toEqual([true]);
    expect(await hits(1, [THREE_PER_MINUTE], "a")).toEqual([false]);
  });

  it("多条规则任一超限就挡下", async () => {
    const daily: Rule = { name: "d", limit: 4, windowSeconds: 86_400 };
    expect(await hits(3, [THREE_PER_MINUTE, daily])).toEqual([true, true, true]);
    advance(61);
    // 分钟窗口重置了，但一天的上限是 4。
    expect(await hits(2, [THREE_PER_MINUTE, daily])).toEqual([true, false]);
  });

  it("顺手删掉两天前的计数行", async () => {
    await dbRateLimiter(db, { now, cleanupChance: 0 }).allow("old", [THREE_PER_MINUTE]);
    advance(3 * 86_400);
    await dbRateLimiter(db, { now, cleanupChance: 1 }).allow("new", [THREE_PER_MINUTE]);
    const keys = (await db.select().from(rateLimits)).map((r) => r.key);
    expect(keys).toEqual(["new:t"]);
  });

  it("数据库出错时放行，只记错误类型", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db, "insert").mockImplementation(() => {
      throw new Error("connection refused");
    });
    expect(await hits(1, [THREE_PER_MINUTE])).toEqual([true]);
    expect(error).toHaveBeenCalledWith("[ratelimit] 计数失败，已放行：", "Error");
  });
});

describe("clientKey", () => {
  it("不含 IP 原文，同一 IP 同一密钥得到同一个 key，换密钥就不同", () => {
    const k = clientKey("203.0.113.7", "secret");
    expect(k).not.toContain("203");
    expect(k).toHaveLength(32);
    expect(clientKey("203.0.113.7", "secret")).toBe(k);
    expect(clientKey("203.0.113.7", "other")).not.toBe(k);
  });
});
