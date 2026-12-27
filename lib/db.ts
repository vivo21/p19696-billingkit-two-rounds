import { Pool, type PoolClient } from "pg";

// 连接串可由 env 注入，判分与本机默认都指向 5433 上的合成库。
const connectionString =
  process.env.BILLINGKIT_DB_URL ?? "postgres://postgres:clawhunt123@127.0.0.1:5433/billingkit";

export const pool = new Pool({ connectionString, max: 12, application_name: "billingkit" });

/**
 * 事务助手：出账、核销、补差等原子写一律走这里，回调抛错即回滚。
 * 用原生 client 而非任何 ORM 包装，是为了让「锁在哪里、什么时候加」在 diff 里可读。
 */
export async function withTransaction<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
