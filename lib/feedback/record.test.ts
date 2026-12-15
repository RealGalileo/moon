import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../catalog/import";
import { feedback, quotes } from "../db/schema";
import { recordSkip } from "./record";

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
