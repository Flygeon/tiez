import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..");
const CLI = path.join("scripts", "check-compliance.mjs");

const ALL_RULES = [
  "DS-IMPORT",
  "DS-DEEP",
  "DS-COMPONENT",
  "DS-COLOR",
  "DS-PALETTE",
  "DS-ARBITRARY",
  "DS-SPACING",
  "DS-TYPE",
  "DS-INLINE",
  "DS-CSS",
  "DS-WIRING",
];

/** 以仓库根为 cwd 调用 CLI，返回退出码与合并输出。 */
function runCli(args) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    output: (result.stdout || "") + (result.stderr || ""),
  };
}

test("pass 夹具零违规，退出码 0 且报告扫描文件数", () => {
  const run = runCli(["--roots", "tests/fixtures/pass"]);
  assert.equal(run.status, 0, run.output);
  assert.match(run.stdout, /✓ 遵守检测通过（\d+ 个文件）/);
  assert.ok(!run.stdout.includes("✗"), "通过时不应出现违规行：" + run.stdout);
});

test("fail 夹具退出码 1，且 11 条规则 ID 全部出现", () => {
  const run = runCli(["--roots", "tests/fixtures/fail"]);
  assert.equal(run.status, 1, run.output);
  const missing = ALL_RULES.filter((id) => !run.stdout.includes("✗ " + id));
  assert.deepEqual(missing, [], "未触发的规则：" + missing.join(", ") + "\n" + run.stdout);
  assert.match(run.stdout, /共扫描 \d+ 个文件，发现 \d+ 处违规：/);
});

test("扫描根不存在时不报错，退出码 0", () => {
  const run = runCli(["--roots", "tests/fixtures/__does_not_exist__"]);
  assert.equal(run.status, 0, run.output);
  assert.match(run.stdout, /未发现可扫描的应用源码/);
});

test("违规行号准确，且注释内容不计入违规", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-compliance-"));
  const file = path.join(dir, "sample.tsx");
  const lines = [
    "// 注释里写 p-13 与 <button> 不该被报",
    "/* 块注释里的 #ffffff 与 bg-slate-100 也不该被报 */",
    'import "@flygeon/design-system/styles.css";',
    'const url = "https://example.com"; const afterUrl = "p-13";',
    'export const cls = "p-4 text-sm bg-background";',
    'export const bad = "mt-27";',
    "",
  ];
  fs.writeFileSync(file, lines.join("\n"));
  try {
    const run = runCli(["--roots", dir, "--json"]);
    assert.equal(run.status, 1, run.output);
    const report = JSON.parse(run.stdout);
    const spacing = report.violations.filter((v) => v.rule === "DS-SPACING");
    assert.equal(spacing.length, 2, JSON.stringify(report.violations, null, 2));
    // 第 4 行的违规在 https:// 之后：证明 URL 里的双斜杠没有被当成注释起点。
    assert.deepEqual(
      spacing.map((v) => v.line),
      [4, 6],
      "注释里的类名不应被报，URL 之后的类名应被报：" + JSON.stringify(spacing, null, 2),
    );
    assert.equal(spacing[1].column, lines[5].indexOf("mt-27") + 1, "列号应指向违规类名起点");
    assert.ok(spacing[1].source.includes("mt-27"));
    assert.equal(report.violations.some((v) => v.rule === "DS-COMPONENT"), false);
    assert.equal(report.violations.some((v) => v.rule === "DS-COLOR"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("默认根在 apps/ 与 src/ 都不存在时退出码 0", () => {
  // 默认根按 cwd 解析，而本仓库现在有 apps/preview，直接跑会扫到真实源码。
  // 这条用例只验证「所有默认根都不存在」时的行为，所以把 cwd 挪到空目录。
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-compliance-empty-"));
  try {
    const result = spawnSync(process.execPath, [path.join(REPO_ROOT, CLI)], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1" },
    });
    const output = (result.stdout || "") + (result.stderr || "");
    assert.equal(result.status, 0, output);
    assert.match(result.stdout || "", /未发现可扫描的应用源码/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
