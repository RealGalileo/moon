import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../catalog/import";
import { dailyUsage } from "../db/schema";
import { dbUsageMeter } from "./meter";

let db: Database;
let clock = new Date("2026-12-15T08:00:00Z");
const now = () => clock;

beforeEach(async () => {
  const pglite = drizzle({ client: new PGlite({ extensions: { vector } }) });
  await migrate(pglite, { migrationsFolder: join(__dirname, "../../drizzle") });
  db = pglite as unknown as Database;
  clock = new Date("2026-12-15T08:00:00Z");
});
afterEach(() => vi.restoreAllMocks());

/** 假的 Workers AI：对话模型把 neurons 放在 usage 里，向量模型放在 meta 里。 */
const chat = (neurons: number) => Response.json({ success: true, result: { usage: { neurons } } });
const embed = (neurons: number) => Response.json({ success: true, result: { data: [[0]], meta: { neurons } } });

describe("dbUsageMeter", () => {
  it("把计数累加到当天（UTC）这一行", async () => {
    const meter = dbUsageMeter(db, { now });
    await meter.record({ matches: 1 });
    await meter.record({ matches: 1, crisis: 1 });
    await meter.record({ skips: 1 });
    expect(await db.select().from(dailyUsage)).toEqual([
      expect.objectContaining({ day: "2026-12-15", matches: 2, crisis: 1, skips: 1, errors: 0, neurons: 0 }),
    ]);
  });

  it("UTC 0 点换一行：额度按 UTC 重置", async () => {
    const meter = dbUsageMeter(db, { now });
    clock = new Date("2026-12-15T23:59:00Z");
    await meter.record({ matches: 1 });
    clock = new Date("2026-12-16T00:01:00Z");
    await meter.record({ matches: 1 });
    const rows = await db.select().from(dailyUsage).orderBy(dailyUsage.day);
    expect(rows.map((r) => [r.day, r.matches])).toEqual([
      ["2026-12-15", 1],
      ["2026-12-16", 1],
    ]);
  });

  it("经过它的 fetch 记下对话和向量花的 Neurons，下次 record 时写入", async () => {
    const replies = [chat(2.5), embed(0.004), chat(6.5)];
    const meter = dbUsageMeter(db, { now, fetch: async () => replies.shift()! });
    for (let i = 0; i < 3; i++) await meter.fetch("https://api.cloudflare.com/x");
    expect(await meter.neuronsToday()).toBeCloseTo(9.004);
    await meter.record({ matches: 1 });
    const [row] = await db.select().from(dailyUsage);
    expect(row.neurons).toBeCloseTo(9.004);
    expect(await meter.neuronsToday()).toBeCloseTo(9.004);
  });

  it("响应体照样能被调用方读取", async () => {
    const meter = dbUsageMeter(db, { now, fetch: async () => chat(1) });
    const res = await meter.fetch("https://api.cloudflare.com/x");
    expect(await res.json()).toMatchObject({ result: { usage: { neurons: 1 } } });
  });

  it("出错的响应、不是 JSON 的响应不算 Neurons，也不报错", async () => {
    const replies = [new Response("Bad gateway", { status: 502 }), Response.json({ success: false })];
    const meter = dbUsageMeter(db, { now, fetch: async () => replies.shift()! });
    await meter.fetch("x");
    await meter.fetch("x");
    expect(await meter.neuronsToday()).toBe(0);
  });

  it("数据库写不进去时只打日志；花掉的 Neurons 留到下次再写", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const meter = dbUsageMeter(db, { now, fetch: async () => chat(3) });
    await meter.fetch("x");
    const insert = vi.spyOn(db, "insert").mockImplementationOnce(() => {
      throw new Error("connection refused");
    });
    await expect(meter.record({ matches: 1 })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith("[usage] 记录用量失败：", "Error");
    insert.mockRestore();
    await meter.record({ matches: 1 });
    const [row] = await db.select().from(dailyUsage);
    expect(row).toMatchObject({ matches: 1, neurons: 3 });
  });

  it("读不到今日用量时当作没花（不因计数坏了停掉功能）", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const meter = dbUsageMeter(db, { now });
    vi.spyOn(db, "select").mockImplementationOnce(() => {
      throw new Error("connection refused");
    });
    expect(await meter.neuronsToday()).toBe(0);
  });
});
