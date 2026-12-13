/** 执行 drizzle/ 下尚未执行的数据库迁移：pnpm db:migrate */
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { connect } from "../lib/db/client";

const { db, close } = connect();
migrate(db, { migrationsFolder: "drizzle" })
  .then(() => console.log("✓ 数据库迁移完成"))
  .finally(close)
  .catch((e) => {
    console.error("✗ 数据库迁移失败：", e);
    process.exit(1);
  });
