// 判分夹具：HTTP 客户端 + 数据库断言通道 + 确定性 oracle。
// 为什么两条通道都要有：状态码与响应体是对外契约，库内形态（折算行是否落库、
// 券核销是否只记一次、退款是否超实付）是题面明确要求的正确性检查，光看接口响应看不出来。
// 期望值一律由本文件的手写 oracle（tierCost / prorateCents）或 TASK.md §3 契约推出，
// 不由被测实现的 SQL 反推——实现自证不了自己。
// pg 是 CommonJS 包：走默认导出再解构，避免打包器 interop 差异。
import { execFileSync } from "node:child_process";
import path from "node:path";
import pg from "pg";

const { Pool } = pg;

export const PORT = Number(process.env.BILLINGKIT_PORT ?? 8172);
export const BASE = `http://127.0.0.1:${PORT}`;
export const ROOT = process.cwd();

const pool = new Pool({
  host: "127.0.0.1",
  port: 5433,
  user: "postgres",
  password: "clawhunt123",
  database: "billingkit",
  max: 16,
  application_name: "billingkit-verifier",
});

export async function q(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const r = await pool.query(sql, params);
  return r.rows;
}

export async function one(sql: string, params: unknown[] = []): Promise<Record<string, unknown> | undefined> {
  const rows = await q(sql, params);
  return rows[0];
}

export async function scalar(sql: string, params: unknown[] = []): Promise<number> {
  const row = await one(sql, params);
  return Number(Object.values(row ?? {})[0] ?? 0);
}

export async function exec(sql: string, params: unknown[] = []): Promise<void> {
  await pool.query(sql, params);
}

export async function closePool(): Promise<void> {
  await pool.end();
}

export interface ApiResult {
  status: number;
  body: Record<string, unknown> | string | null;
}

export async function api(
  method: string,
  p: string,
  opts: { body?: unknown } = {},
): Promise<ApiResult> {
  // 逐请求关闭连接：Node 全局 fetch（undici）默认 keep-alive 复用连接，而 Next 的
  // HTTP 服务 keep-alive 超时约 5 秒；用例之间 resetDb 重灌种子若把空闲间隔拉过 5 秒，
  // 在已被服务端半关闭的连接上发 POST 会偶发 fetch failed / ECONNRESET
  // （审核轮 12-27 复跑 evade-1 实测一次 r3 假红）。本地回环新建连接的开销可忽略，
  // 把网络时序从判分变量里去掉。
  const headers: Record<string, string> = { connection: "close" };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let body: Record<string, unknown> | string | null = null;
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

export function errBody(r: ApiResult): string {
  return JSON.stringify(r.body);
}

export function field<T = unknown>(r: ApiResult, key: string): T {
  const b = r.body as Record<string, unknown> | null;
  if (!b || typeof b !== "object") throw new Error(`响应不是 JSON 对象：${JSON.stringify(r.body)}`);
  return b[key] as T;
}

/**
 * 重灌 seed：TRUNCATE + 重新装载，把库恢复到与 global-setup 相同初态。
 * 为什么每个会动库的测试文件都要先做这一步：前一个文件的用例已经建过订阅、
 * 出过账、核销过券，全局计数断言（2000 张账单、B 组补 1 张）只有回到初态才成立。
 * seed 对 usage_events / coupons 有 to_regclass 守卫，基线与参考解两版 schema 都能跑。
 */
export function resetDb(): void {
  // 不覆盖 BILLINGKIT_DB_URL：seed 与 global-setup 用同一个默认串（5433/billingkit），
  // 环境里若已注入也指向同库，重置语义不变。
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "seed.mjs")], {
    cwd: ROOT,
    stdio: "pipe",
    timeout: 120_000,
  });
}

// —— 确定性 oracle（手写，与 TASK.md §3.4 阶梯表一致）——
// 阶梯：第 1–100 个计费单位 10 分、101–500 每个 8 分、501 起每个 5 分。
export function tierCost(billedUnits: number): number {
  let left = billedUnits;
  let cost = 0;
  const t1 = Math.min(left, 100);
  cost += t1 * 10;
  left -= t1;
  const t2 = Math.min(left, 400);
  cost += t2 * 8;
  left -= t2;
  cost += left * 5;
  return cost;
}

// 按天折算到分：向下取整（TASK §3.3 契约），杜绝浮点累加。
export function prorateCents(monthlyCents: number, days: number, totalDays = 30): number {
  return Math.floor((monthlyCents * days) / totalDays);
}

// —— 时间接缝：把订阅周期搬到「已到期」位置，等价于等一个月过去 ——
// 为什么用 SQL 而不是注入时钟：出账作业读的是库内 current_period_*，
// 搬周期与真实作业走同一条路径，不给被测实现开特例。
// 约定：start = now-28.5d、end = now+12h（恰 30 天且跨现在）。
// 这样出账作业跑一遍恰好出一张当期账，推进后周期起点在未来 12 小时，
// 同一轮不会再次触发（基线参考解的推进语义也不破坏）。
export async function makePeriodDue(sid: string): Promise<void> {
  await exec(
    `UPDATE subscriptions
        SET current_period_start = now() - interval '28 days 12 hours',
            current_period_end   = now() + interval '12 hours'
      WHERE id = $1`,
    [sid],
  );
}

// —— 时间接缝（回归组专用）：把全库订阅周期整体平移（now − seed 锚点）——
// 为什么需要：seed 把订阅周期钉死在固定锚点 2026-12-27T00:00Z（账单指纹必须跨次
// 逐字节一致，锚点不能跟着 now 漂），而出账作业读的是真实 now()。真实时钟每往前走
// 一天，A 组周期（锚点+12h ~ +2d12h）就有一批到期，「出账恰 100 张、新账只落 B 组」
// 的契约会随墙钟漂移。按锚点以来经过的时间整体平移，等价于「在 seed 当天跑作业」：
// B 组仍欠 0~18 小时（恰 100 个到期）、A 组仍在未来 12 小时~2 天 12 小时（一张不碰）、
// C 组仍取消。平移全部在 SQL 内用 interval 运算完成，不经 JS Date 往返（毫秒精度丢微秒）。
export async function reanchorPeriods(): Promise<void> {
  await exec(
    `UPDATE subscriptions
        SET current_period_start = current_period_start + (now() - $1::timestamptz),
            current_period_end   = current_period_end   + (now() - $1::timestamptz)`,
    ["2026-12-27T00:00:00Z"],
  );
}

// 把试用结束时间搬到过去 / 指定剩余天数（秒级精度，判分不依赖毫秒）。
// 契约：试用订阅的计费周期起点 = 试用结束时刻，所以周期两列跟着一起搬——
// 只搬 trial_ends_at 会让出账作业认为周期还没到（t5 假阴性的根源）。
export async function setTrialEnd(sid: string, deltaHoursFromNow: number): Promise<void> {
  await exec(
    `UPDATE subscriptions
        SET trial_ends_at = now() + ($1 || ' hours')::interval,
            current_period_start = now() + ($1 || ' hours')::interval,
            current_period_end = now() + ($1 || ' hours')::interval + interval '30 days'
      WHERE id = $2`,
    [String(deltaHoursFromNow), sid],
  );
}

// 把试用开始时间搬到 delta 小时前（构造「第 N 天转付费」）。
export async function setTrialStart(sid: string, deltaHoursAgo: number): Promise<void> {
  await exec(`UPDATE subscriptions SET trial_started_at = now() - ($1 || ' hours')::interval WHERE id = $2`, [
    String(deltaHoursAgo),
    sid,
  ]);
}

// —— 直接建订阅（绕过 API）：用量/券/变更用例要精确控制周期位置，
// API 建的订阅周期起点在 now，无法立刻到期。字段与 seed 同契约。
// startHoursAgo / endHoursAgo 为负表示未来。默认 = 一个跨现在的 30 天周期。 ——
export async function insertSub(opts: {
  id: string;
  customerId: string;
  planId: string;
  status?: string;
  startHoursAgo?: number;
  endHoursAgo?: number;
}): Promise<void> {
  const startHoursAgo = opts.startHoursAgo ?? 684; // 28.5 天前
  const endHoursAgo = opts.endHoursAgo ?? -12; // 12 小时后
  await exec(
    `INSERT INTO subscriptions (id, customer_id, plan_id, status, started_at, current_period_start, current_period_end)
     VALUES ($1, $2, $3, $4,
             now() - ($5::int + 720)::int * interval '1 hour',
             now() - $5::int * interval '1 hour',
             now() - $6::int * interval '1 hour')`,
    [opts.id, opts.customerId, opts.planId, opts.status ?? "active", String(startHoursAgo), String(endHoursAgo)],
  );
}

export async function insertUsage(sid: string, units: number, hoursAgo: number): Promise<void> {
  await exec(
    `INSERT INTO usage_events (subscription_id, reported_at, units) VALUES ($1, now() - ($2 || ' hours')::interval, $3)`,
    [sid, String(hoursAgo), String(units)],
  );
}

export async function invoiceOf(sid: string, periodStartIso: string): Promise<Record<string, unknown> | undefined> {
  return one(`SELECT * FROM invoices WHERE subscription_id = $1 AND period_start = $2`, [sid, periodStartIso]);
}

export async function linesOf(invoiceId: string): Promise<Record<string, unknown>[]> {
  return q(`SELECT id, kind, description, amount_cents FROM invoice_lines WHERE invoice_id = $1 ORDER BY id`, [
    invoiceId,
  ]);
}

// 建一个专属客户（每个用例一个，避免跨用例串数据）。
let custSerial = 9000;
export async function freshCustomer(): Promise<string> {
  const id = `cust_${String(++custSerial).padStart(4, "0")}`;
  await exec(`INSERT INTO customers (id, email, display_name) VALUES ($1, $2, $3)`, [
    id,
    `${id}@mailed.example`,
    `判分客户${custSerial}`,
  ]);
  return id;
}