// 迁移器：按文件名序应用 migrations/*.sql，已应用的记录在 schema_migrations 台账里跳过。
// 不用 drizzle-kit：离线、可复现、不依赖网络与生成物；四段 SQL 本身就是两轮变更的轨迹证据。
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");

const url = process.env.BILLINGKIT_DB_URL ?? "postgres://postgres:clawhunt123@127.0.0.1:5433/billingkit";

async function main() {
  const dir = path.join(__dirname, "..", "migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const pool = new Pool({ connectionString: url, application_name: "billingkit-migrate" });
  const client = await pool.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    for (const f of files) {
      const seen = await client.query("SELECT 1 FROM schema_migrations WHERE name = $1", [f]);
      if (seen.rowCount) {
        console.log(`skip ${f}`);
        continue;
      }
      const sql = fs.readFileSync(path.join(dir, f), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]);
        await client.query("COMMIT");
        console.log(`apply ${f}`);
      } catch (e) {
        await client.query("ROLLBACK");
        throw new Error(`${f}: ${e.message}`);
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error("migrate failed:", e.message);
  process.exit(1);
});
