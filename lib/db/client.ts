import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

/** 连到 Neon Postgres。DATABASE_URL 由 Vercel 应用市场的 Neon 集成注入。 */
export function connect(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("缺少 DATABASE_URL：先运行 `vercel env pull .env.local`");
  const pool = new Pool({ connectionString: url });
  return { db: drizzle({ client: pool, schema }), close: () => pool.end() };
}
