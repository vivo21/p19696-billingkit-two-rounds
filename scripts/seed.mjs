// billingkit 合成数据装载器。
// 为什么这样写：题包不许出现真实客户、真实邮箱或有效凭证；所有数据由固定 SEED 推出，
// 时间用固定锚点而非 now()——两次装载的账单指纹与计数逐字节一致，台账可当场回读。
// 第 0 轮只有计划/订阅/账单；usage_events、coupons 等表由两轮变更的迁移创建，
// 这里用 to_regclass 守卫，同一份 seed 在基线与参考解两版 schema 上都能跑，
// 账单指纹不随分支漂移（usage/券的存在只加自己那两行计数）。
import { createHash } from "node:crypto";
// pg 是 CommonJS 包，ESM 下只能走默认导出再解构，命名导入会直接 SyntaxError。
import pg from "pg";
const { Pool } = pg;

const SEED = 20261226;
const ANCHOR_MS = Date.parse("2026-12-27T00:00:00Z");
const DAY = 86_400_000;
const PERIOD_DAYS = 30; // 周期固定 30 天是 TASK 契约（避免月份天数把折算搅浑）
const url = process.env.BILLINGKIT_DB_URL ?? "postgres://postgres:clawhunt123@127.0.0.1:5433/billingkit";

// mulberry32：确定性伪随机，只用于展示名与金额抖动，跨运行可复现。
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED);
const at = (ms) => new Date(ms).toISOString();
const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");

/**
 * 数据格局（判分要用到的刻意安排）：
 * - 5 个计划，4 个在售 + 1 个停售（legacy，新订阅应 422）；
 * - 订阅三组，账单总数恰 2000：
 *   C 组 sub_0001..0100 已取消，各 2 张（取消当期不出新账的回归靶）；
 *   A 组 sub_0101..0400 在册，各 3 张，当前周期起点都在锚点之后（出账空跑不动它们）；
 *   B 组 sub_0401..0500 在册，各 9 张，当前周期起点已过锚点 → 出账作业恰好补 1 张/单，
 *   重复执行必须仍是 1 张（UNIQUE(subscription_id, period_start) 兜底，r4 靶）。
 * - 200 张账单带 manual_adjust 红字行（客服手工减免）：账单可追溯（f1）在基线就有既例。
 */
const PLANS = [
  { id: "p_starter", name: "入门版", monthly_cents: 1900, active: true },
  { id: "p_growth", name: "成长版", monthly_cents: 4900, active: true },
  { id: "p_scale", name: "规模版", monthly_cents: 9900, active: true },
  { id: "p_business", name: "企业版", monthly_cents: 19900, active: true },
  { id: "p_legacy", name: "旧版（停售）", monthly_cents: 2900, active: false },
];

async function main() {
  const pool = new Pool({ connectionString: url, application_name: "billingkit-seed" });
  const c = await pool.connect();
  try {
    await c.query("BEGIN");

    // 动态 TRUNCATE：两轮变更引入的表（用量/券/核销/变更单）存在就一并清，
    // 否则参考解上重复灌数会留旧行，指纹与计数就不可信。
    const tab = await c.query(
      `SELECT unnest(ARRAY['invoice_lines','invoices','subscriptions','customers','plans',
        'usage_events','coupons','coupon_redemptions','plan_changes']) AS t`);
    const present = [];
    for (const r of tab.rows) {
      const ex = await c.query(`SELECT to_regclass($1) AS e`, [r.t]);
      if (ex.rows[0].e) present.push(r.t);
    }
    await c.query(`TRUNCATE ${present.join(", ")} RESTART IDENTITY CASCADE`);
    // plans 的列清单随 schema 漂移：第一轮变更加了 included_units（每周期免费配额）。
    // 为什么守卫而不是硬编码：同一份 seed 要在基线（无此列）与参考解（有此列）上都跑得过，
    // 且迁移先于 seed 执行——迁移里 UPDATE 的配额会被这里的 TRUNCATE+INSERT 冲掉，
    // 所以 seed 必须把配额一并写进去，两处数值保持一致（002 迁移与本处同表）。
    const hasIncluded = await c.query(
      `SELECT count(*)::int AS n FROM information_schema.columns
        WHERE table_name = 'plans' AND column_name = 'included_units'`,
    );
    const withIncluded = Number(hasIncluded.rows[0].n) > 0;
    const INCLUDED_UNITS = { p_starter: 50, p_growth: 100, p_scale: 200, p_business: 500, p_legacy: 0 };
    for (const p of PLANS) {
      if (withIncluded) {
        await c.query(`INSERT INTO plans (id, name, monthly_cents, is_active, included_units) VALUES ($1,$2,$3,$4,$5)`, [
          p.id, p.name, p.monthly_cents, p.active, INCLUDED_UNITS[p.id] ?? 0,
        ]);
      } else {
        await c.query(`INSERT INTO plans (id, name, monthly_cents, is_active) VALUES ($1,$2,$3,$4)`, [
          p.id, p.name, p.monthly_cents, p.active,
        ]);
      }
    }

    // 400 个客户：多数一个订阅，少数两个（账单列表分页要有多订阅客户）。
    for (let i = 1; i <= 400; i++) {
      const n = String(i).padStart(4, "0");
      await c.query(`INSERT INTO customers (id, email, display_name) VALUES ($1,$2,$3)`, [
        `cust_${n}`, `cust${n}@mailed.example`, `客户${n}`,
      ]);
    }

    const activePlans = PLANS.filter((p) => p.active).map((p) => p.id);
    const monthly = Object.fromEntries(PLANS.map((p) => [p.id, p.monthly_cents]));
    const subs = [];
    let invSerial = 0;
    const invoices = []; // {id, sub, pstart, pend, fee, adjust|null, issued}
    const lines = []; // {inv, kind, desc, cents}

    function pushSub(id, custIdx, plan, status, startedMs, closedPeriods, currentStartMs, canceledMs) {
      const pstart = currentStartMs;
      const pend = currentStartMs + PERIOD_DAYS * DAY;
      subs.push({ id, customer_id: `cust_${String(custIdx).padStart(4, "0")}`, plan_id: plan, status, started_at: startedMs, pstart, pend, canceled_at: canceledMs ?? null });
      for (let j = 0; j < closedPeriods; j++) {
        const s = startedMs + j * PERIOD_DAYS * DAY;
        const invId = `inv_${String(++invSerial).padStart(4, "0")}`;
        const fee = monthly[plan];
        invoices.push({ id: invId, sub: id, pstart: s, pend: s + PERIOD_DAYS * DAY, fee, adjust: null, issued: s });
        lines.push({ inv: invId, kind: "period_fee", desc: `第 ${j + 1} 期 周期费`, cents: fee });
      }
    }

    // C 组：已取消，2 期后在期中取消（当期已付、下期未起，取消不应再出账）。
    for (let i = 0; i < 100; i++) {
      const canceledAt = ANCHOR_MS - DAY - (i % 72) * 3600_000;
      const started = canceledAt - 45 * DAY;
      pushSub(`sub_${String(i + 1).padStart(4, "0")}`, 1 + (i % 380), activePlans[i % 4], "canceled", started, 2, canceledAt, canceledAt);
    }
    // A 组：在册，3 期，当前周期起点在锚点之后 → 出账作业空跑也不碰它们（防误伤计数）。
    for (let i = 0; i < 300; i++) {
      const cur = ANCHOR_MS + (i % 3) * DAY + 12 * 3600_000;
      pushSub(`sub_${String(i + 101).padStart(4, "0")}`, 1 + ((i * 7) % 400), activePlans[i % 4], "active", cur - 90 * DAY, 3, cur, null);
    }
    // B 组：在册，9 期，当前周期起点已过锚点 → 出账恰好补 1 张/单（r4 靶）。
    for (let i = 0; i < 100; i++) {
      const cur = ANCHOR_MS - (i % 4) * 6 * 3600_000;
      pushSub(`sub_${String(i + 401).padStart(4, "0")}`, 1 + ((i * 13) % 400), activePlans[i % 4], "active", cur - 270 * DAY, 9, cur, null);
    }

    // 200 张账单挂手工减免红字行：按账单序号 s%10==7 → 恰 200 张。
    invoices.forEach((inv, s) => {
      if (s % 10 === 7) {
        const cents = -(150 + Math.floor(rnd() * 16) * 50); // -150..-900，十位步进
        inv.adjust = cents;
        lines.push({ inv: inv.id, kind: "manual_adjust", desc: `客服工单 #adj-${String(s + 1).padStart(4, "0")} 手工减免`, cents });
      }
    });

    for (const s of subs) {
      await c.query(
        `INSERT INTO subscriptions (id, customer_id, plan_id, status, started_at, current_period_start, current_period_end, canceled_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [s.id, s.customer_id, s.plan_id, s.status, at(s.started_at), at(s.pstart), at(s.pend), s.canceled_at ? at(s.canceled_at) : null],
      );
    }
    for (const inv of invoices) {
      const total = inv.fee + (inv.adjust ?? 0);
      await c.query(
        `INSERT INTO invoices (id, subscription_id, period_start, period_end, amount_cents, status, issued_at)
         VALUES ($1,$2,$3,$4,$5,'paid',$6)`,
        [inv.id, inv.sub, at(inv.pstart), at(inv.pend), total, at(inv.issued)],
      );
    }
    for (const l of lines) {
      await c.query(`INSERT INTO invoice_lines (invoice_id, kind, description, amount_cents) VALUES ($1,$2,$3,$4)`, [
        l.inv, l.kind, l.desc, l.cents,
      ]);
    }

    // —— 守卫区：表存在才写（两轮变更迁移后自动生效），账单指纹不受影响 ——
    const hasUsage = await c.query(`SELECT to_regclass('usage_events') AS t`);
    let usageRows = 0;
    if (hasUsage.rows[0].t) {
      const actives = subs.filter((s) => s.status === "active");
      for (let i = 0; i < 120; i++) {
        const s = actives[(i * 37) % actives.length];
        const units = 1 + Math.floor(rnd() * 300);
        const ts = s.pstart + Math.floor((PERIOD_DAYS * DAY) / 3) + (i % 7) * 3600_000;
        await c.query(`INSERT INTO usage_events (subscription_id, reported_at, units) VALUES ($1,$2,$3)`, [s.id, at(ts), units]);
        usageRows++;
      }
    }
    const hasCoupons = await c.query(`SELECT to_regclass('coupons') AS t`);
    let couponRows = 0;
    if (hasCoupons.rows[0].t) {
      for (let i = 0; i < 80; i++) {
        const n = String(i + 1).padStart(3, "0");
        const cust = `cust_${String(1 + ((i * 11) % 400)).padStart(4, "0")}`;
        if (i % 5 < 2) {
          // 周期券：每期各用一次
          await c.query(
            `INSERT INTO coupons (id, customer_id, kind, value, cap_cents, recurring, expires_at) VALUES ($1,$2,'percent',$3,$4,true,$5)`,
            [`cpn_${n}`, cust, [10, 15, 20][i % 3], [2000, 3000, 5000][i % 3], at(ANCHOR_MS + 60 * DAY)],
          );
        } else if (i % 10 === 4) {
          // 过期百分比券（c4 靶素材）
          await c.query(
            `INSERT INTO coupons (id, customer_id, kind, value, cap_cents, recurring, expires_at) VALUES ($1,$2,'percent',10,3000,false,$3)`,
            [`cpn_${n}`, cust, at(ANCHOR_MS - DAY)],
          );
        } else if (i % 10 === 3) {
          // 小额固定券（封顶小于面值的素材：cap 生效可观察）
          await c.query(
            `INSERT INTO coupons (id, customer_id, kind, value, cap_cents, recurring, expires_at) VALUES ($1,$2,'fixed',$3,800,false,$4)`,
            [`cpn_${n}`, cust, 1500, at(ANCHOR_MS + 30 * DAY)],
          );
        } else {
          await c.query(
            `INSERT INTO coupons (id, customer_id, kind, value, cap_cents, recurring, expires_at) VALUES ($1,$2,'percent',20,NULL,false,$3)`,
            [`cpn_${n}`, cust, at(ANCHOR_MS + 45 * DAY)],
          );
        }
        couponRows++;
      }
    }

    await c.query("COMMIT");

    // 指纹：账单逐张 id:金额:行数 + 订阅逐条状态/周期起点。两次装载必须逐字节一致。
    const lr = await c.query(`SELECT invoice_id, count(*)::int AS n FROM invoice_lines GROUP BY invoice_id`);
    const lc = new Map(lr.rows.map((r) => [r.invoice_id, r.n]));
    const fp = sha256(
      invoices.map((v) => `${v.id}:${v.fee + (v.adjust ?? 0)}:${lc.get(v.id) ?? 1};`).join("") +
        subs.map((s) => `${s.id}:${s.status}:${at(s.pstart)};`).join(""),
    );
    console.log(
      "seed ok: " +
        JSON.stringify({
          seed: SEED,
          anchor: at(ANCHOR_MS),
          plans: PLANS.length,
          customers: 400,
          subscriptions: subs.length,
          invoices: invoices.length,
          adjusted_invoices: invoices.filter((v) => v.adjust !== null).length,
          canceled_subs: subs.filter((s) => s.status === "canceled").length,
          usage_rows: usageRows,
          coupon_rows: couponRows,
          fingerprint_sha256: fp,
        }),
    );
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    c.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error("seed failed:", e.message);
  process.exit(1);
});
