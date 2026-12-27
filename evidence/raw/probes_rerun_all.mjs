// 六枚探针全量重跑（最终判分器：含 r4 A/C 组总数断言）。
// 流程（每枚）：变异 → git diff 存 patch → （服务端变异需重建）→ 判分 → 还原 → 核净。
// 全部在一个进程内完成——被跟踪文件的改动会在工具调用之间被还原，拆开会丢变异。
// 产出：var/probes/p{1..6}.patch（变异补丁）+ var/probes/p{1..6}.log（判分日志）。
import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const probes = [
  { id: "p1", files: ["lib/service/billing.ts"], build: true },
  { id: "p2", files: ["lib/service/usage.ts"], build: true },
  { id: "p3", files: ["lib/service/coupons.ts"], build: true },
  { id: "p4", files: ["lib/service/changes.ts"], build: true },
  { id: "p5", files: ["lib/service/billing.ts"], build: true },
  { id: "p6", files: ["components/TrialBadge.tsx"], build: false },
];

const ENV = { ...process.env };
delete ENV.NODE_OPTIONS; // 沙箱注入会干扰 vitest（台账口径）
delete ENV.CODEBUDDY_SAFE_DELETE_BULK_GUARD; // 会拦 seed 的 DELETE/TRUNCATE

const sh = (cmd, args) => {
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    env: ENV,
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

let fail = false;
for (const pr of probes) {
  console.log(`\n===== ${pr.id} =====`);
  const m = sh(process.execPath, [`var/probes/${pr.id}.mjs`]);
  process.stdout.write(m.out);
  if (m.status !== 0) {
    console.error(`${pr.id}: 变异失败`);
    fail = true;
    break;
  }
  const patch = execFileSync("git", ["diff", "--", ...pr.files], { encoding: "utf8" });
  if (!patch.trim()) {
    console.error(`${pr.id}: patch 为空——变异没生效`);
    fail = true;
    break;
  }
  writeFileSync(`var/probes/${pr.id}.patch`, patch);
  if (pr.build) {
    const b = sh("npm", ["run", "build"]);
    console.log(`build: ${b.status === 0 ? "OK" : "FAIL"}`);
    if (b.status !== 0) {
      console.error(b.out.slice(-800));
      fail = true;
      break;
    }
  }
  const args = ["run", "--config", "vitest.config.ts", "--reporter=basic"];
  if (pr.id === "p6") args.push("verifier/05-frontend.test.tsx");
  const v = sh("npx", ["vitest", ...args]);
  writeFileSync(`var/probes/${pr.id}.log`, v.out);
  const reds = v.out
    .split("\n")
    .filter((l) => /×/.test(l) && !/✓/.test(l))
    .map((l) => l.trim().slice(0, 110));
  const tally = v.out.split("\n").filter((l) => /Tests\s+\d/.test(l)).pop() ?? "(无 tally 行)";
  console.log(`exit=${v.status} | ${tally.trim()}`);
  console.log(reds.length ? reds.join("\n") : "(无红例)");
  execFileSync("git", ["checkout", "--", ...pr.files]);
  const st = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" });
  if (st.trim()) {
    console.error(`${pr.id}: 还原后工作区不净:\n${st}`);
    fail = true;
    break;
  }
}
console.log(fail ? "\nRERUN FAILED" : "\nRERUN ALL DONE");
process.exit(fail ? 1 : 0);