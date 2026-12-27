// 跨实现账单等价检查（投标【五】独立验证第 4 条：「两套金额逐张账单到分一致」）。
// 流程与 global-setup 同构：重建 billingkit 库 → migrate → seed → 重锚到「seed 当天」
// → POST /api/billing/run 两次（幂等）→ 导出全部账单 → 规范化文本 + sha256。
// 用法：node var/equiv-check.mjs <tag>   （tag = solution / alt / baseline…）
// 产出：var/equiv/invoices-<tag>.txt（逐张规范化文本，可跨分支 byte-diff）
//       var/equiv/summary-<tag>.json（seed 指纹、issued、账单数、总额、规范化哈希）
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

const tag = process.argv[2];
if (!tag) {
  console.error("usage: node var/equiv-check.mjs <tag>");
  process.exit(1);
}
const ROOT = process.cwd();
const PG = { host: "127.0.0.1", port: 5433, user: "postgres", password: "clawhunt123" };
const PORT = 8172;
const DB = "billingkit";
const ANCHOR = "2026-12-27T00:00:00Z";

// 1) 重建库（与 global-setup 相同口径）
const admin = new pg.Client({ ...PG, database: "postgres" });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${DB}`);
await admin.end();
console.log("[1/6] 库已重建");

// 2) 迁移 + 灌数（捕获 seed 指纹全文）
execFileSync(process.execPath, ["scripts/migrate.js"], { cwd: ROOT, stdio: "inherit" });
const seedOut = execFileSync(process.execPath, ["scripts/seed.mjs"], { cwd: ROOT, encoding: "utf8" });
const seedLine = seedOut.trim().split("\n").pop();
console.log("[2/6] " + seedLine);

// 3) 重锚：把全库周期平移到「现在」，等价于在 seed 当天跑作业（与 harness.reanchorPeriods 同句）
const c = new pg.Client({ ...PG, database: DB });
await c.connect();
await c.query(
  `UPDATE subscriptions
      SET current_period_start = current_period_start + (now() - $1::timestamptz),
          current_period_end   = current_period_end   + (now() - $1::timestamptz)`,
  [ANCHOR],
);
await c.end();
console.log("[3/6] 周期已重锚");

// 4) 拉起服务（与 global-setup 相同 spawn 口径）
const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
const server = spawn(process.execPath, [nextBin, "start", "-p", String(PORT)], {
  cwd: ROOT,
  stdio: "ignore",
  env: {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: "1",
    BILLINGKIT_DB_URL: `postgres://${PG.user}:${PG.password}@${PG.host}:${PG.port}/${DB}`,
  },
});
const waitHttp = async (url, ms = 30000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* 还没起来 */
    }
    await new Promise((s) => setTimeout(s, 300));
  }
  throw new Error(`服务未在 ${ms}ms 内就绪`);
};
try {
  await waitHttp(`http://127.0.0.1:${PORT}/api/health`);
  console.log("[4/6] 服务已就绪");

  // 5) 出账两次：首轮应 100 张，重跑应 0 张（幂等）
  const run1 = await (await fetch(`http://127.0.0.1:${PORT}/api/billing/run`, { method: "POST" })).json();
  const run2 = await (await fetch(`http://127.0.0.1:${PORT}/api/billing/run`, { method: "POST" })).json();
  console.log(`[5/6] billing run issued: ${run1.issued} -> ${run2.issued}`);

  // 6) 导出全部账单并规范化
  const c2 = new pg.Client({ ...PG, database: DB });
  await c2.connect();
  const { rows } = await c2.query(
    `SELECT subscription_id, period_start, amount_cents, status
       FROM invoices
      ORDER BY subscription_id, period_start, id`,
  );
  const sum = await c2.query(`SELECT count(*)::int AS n, COALESCE(SUM(amount_cents),0)::bigint AS s FROM invoices`);
  await c2.end();
  const text = rows
    .map((r) => `${r.subscription_id}|${new Date(r.period_start).toISOString()}|${String(r.amount_cents)}|${r.status}`)
    .join("\n");
  const sha = crypto.createHash("sha256").update(text, "utf8").digest("hex");
  mkdirSync(path.join(ROOT, "var", "equiv"), { recursive: true });
  writeFileSync(path.join(ROOT, "var", "equiv", `invoices-${tag}.txt`), text + "\n", "utf8");
  writeFileSync(
    path.join(ROOT, "var", "equiv", `summary-${tag}.json`),
    JSON.stringify(
      {
        tag,
        branch: execFileSync("git", ["branch", "--show-current"], { cwd: ROOT, encoding: "utf8" }).trim(),
        head: execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(),
        seed: seedLine,
        issued_run1: run1.issued,
        issued_run2: run2.issued,
        invoice_count: Number(sum.rows[0].n),
        amount_sum_cents: String(sum.rows[0].s),
        canonical_sha256: sha,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  console.log(`[6/6] 账单 ${sum.rows[0].n} 张、总额 ${sum.rows[0].s} 分、规范化 sha256=${sha}`);
} finally {
  server.kill("SIGTERM");
}