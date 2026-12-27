import { pool } from "@/lib/db";

export const dynamic = "force-dynamic";

/** 第 0 轮的订阅列表页：两轮变更会在此加试用徽标（f3 靶），现在只有状态。 */
export default async function SubscriptionsPage() {
  const r = await pool.query(
    `SELECT s.id, s.status, p.name AS plan_name
       FROM subscriptions s JOIN plans p ON p.id = s.plan_id
      ORDER BY s.id LIMIT 50`,
  );
  return (
    <main>
      <h1>订阅列表</h1>
      <table data-testid="sub-table">
        <tbody>
          {r.rows.map((s) => (
            <tr key={s.id} data-testid={`sub-row-${s.id}`}>
              <td>{s.id}</td>
              <td>{s.plan_name}</td>
              <td data-testid={`sub-status-${s.id}`}>{s.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
