// 判分前置（一次）：端口占用检查 → 重建 billingkit 库 → 迁移 → 灌数 → 确认构建产物 → 拉起 next start。
// 任何一步失败就直接终止判分并给出可操作的错误，绝不让用例在坏环境下跑出「红」。
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

const ROOT = process.cwd();
const PG = { host: "127.0.0.1", port: 5433, user: "postgres", password: "clawhunt123" };
const PORT = Number(process.env.BILLINGKIT_PORT ?? 8172);
const DB = "billingkit";

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    const fail = () => {
      s.destroy();
      resolve(false);
    };
    s.setTimeout(800);
    s.once("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.once("error", fail);
    s.once("timeout", fail);
  });
}

function runNode(args: string[], label: string): void {
  const r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: "pipe", timeout: 180000 });
  const out = `${r.stdout?.toString("utf8") ?? ""}${r.stderr?.toString("utf8") ?? ""}`;
  if (r.status !== 0) throw new Error(`${label} 失败 (exit=${r.status}):\n${out}`);
  process.stdout.write(`[global-setup] ${label} ok: ${out.trim().split("\n").slice(-1)[0]}\n`);
}

async function waitForHttp(url: string, ms = 30000): Promise<void> {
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
  throw new Error(`服务在 ${ms}ms 内没有就绪：${url}`);
}

export default async function setup(): Promise<() => Promise<void>> {
  if (await portInUse(PORT)) {
    throw new Error(`端口 ${PORT} 已被占用：判分固定端口（8172）必须先释放`);
  }

  const pg = (await import("pg")).default;
  const admin = new pg.Client({ ...PG, database: "postgres" });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DB}`);
  await admin.end();
  process.stdout.write(`[global-setup] ${DB} 库已重建\n`);

  runNode(["scripts/migrate.js"], "migrate");
  runNode(["scripts/seed.mjs"], "seed");

  if (!fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"))) {
    throw new Error("缺少 .next：先执行 npm run build（或直接跑 verifier/run.sh）");
  }

  // Node 22 起，不带 shell 就不能 spawn .cmd（EPERM/EINVAL）。直接跑 next 的 bin 入口，
  // 三个平台同一条路径，也避免判分依赖 PATH 里的 npx。
  const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
  if (!fs.existsSync(nextBin)) {
    throw new Error("缺少 node_modules/next/dist/bin/next：先执行 npm ci");
  }
  const server: ChildProcess = spawn(
    process.execPath,
    [nextBin, "start", "-p", String(PORT)],
    {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NEXT_TELEMETRY_DISABLED: "1",
        BILLINGKIT_DB_URL: `postgres://${PG.user}:${PG.password}@${PG.host}:${PG.port}/${DB}`,
      },
    },
  );
  const logFile = path.join(ROOT, "var", "server.log");
  fs.mkdirSync(path.join(ROOT, "var"), { recursive: true });
  const sink = fs.createWriteStream(logFile, { flags: "w" });
  server.stdout?.pipe(sink);
  server.stderr?.pipe(sink);

  try {
    await waitForHttp(`http://127.0.0.1:${PORT}/api/health`);
    process.stdout.write(`[global-setup] billingkit 已就绪 http://127.0.0.1:${PORT}\n`);
  } catch (e) {
    server.kill("SIGTERM");
    sink.end();
    throw new Error(`${(e as Error).message}\n服务日志见 var/server.log`);
  }

  return async () => {
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        server.kill("SIGKILL");
        resolve();
      }, 5000);
      server.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
      server.kill("SIGTERM");
    });
    sink.end();
  };
}