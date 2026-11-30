#!/usr/bin/env node
/**
 * 构建后把 apps/web/dist 里的文本产物压成 brotli（.br）放在原文件旁边。
 *
 * 为什么在构建期压：@fastify/static 打开 preCompressed 后会按 Accept-Encoding 直接吐
 * 同名 .br，运行时零 CPU；现场压 148 KB 的 JS 每个请求都要几十毫秒，CPU 白烧。
 * nginx 没编 brotli 模块，浏览器又都能收 br，所以这一步只能落在 Node 侧。
 *
 * 只处理文本类产物：字体与图片本身就是压缩格式，再压只会白白变大。
 * 压完比原文件大就不写，交给不压缩的那份原始文件。
 *
 * 放在根 scripts/ 而不是 apps/web/：它与 check-compliance.mjs 一样是构建期工具，
 * 不属于应用层代码，不该受 DS-IMPORT（浏览器依赖白名单）约束。
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";

const DIST = fileURLToPath(new URL("../apps/web/dist/", import.meta.url));
const TARGET_EXTENSIONS = new Set([".js", ".css", ".html", ".svg", ".json", ".txt", ".xml", ".webmanifest"]);
const SKIP_SUFFIXES = [".br", ".gz"];

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
  }
}

const rows = [];

for await (const path of walk(DIST)) {
  if (!TARGET_EXTENSIONS.has(extname(path))) continue;
  if (SKIP_SUFFIXES.some((suffix) => path.endsWith(suffix))) continue;

  const source = await readFile(path);
  const compressed = brotliCompressSync(source, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 11,
      [constants.BROTLI_PARAM_SIZE_HINT]: source.byteLength,
    },
  });

  if (compressed.byteLength >= source.byteLength) {
    rows.push({ file: relative(DIST, path), raw: source.byteLength, br: source.byteLength, skipped: true });
    continue;
  }

  await writeFile(path + ".br", compressed);
  rows.push({ file: relative(DIST, path), raw: source.byteLength, br: compressed.byteLength, skipped: false });
}

const written = rows.filter((row) => !row.skipped);
const rawTotal = rows.reduce((sum, row) => sum + row.raw, 0);
const brTotal = rows.reduce((sum, row) => sum + row.br, 0);

for (const row of rows) {
  const ratio = row.raw === 0 ? 0 : (row.br / row.raw) * 100;
  console.log(`  ${row.skipped ? "跳过" : "brotli"} ${row.file}  ${row.raw} → ${row.br} B (${ratio.toFixed(1)}%)`);
}

console.log(
  `brotli 预压缩：${written.length} 个文件，${rawTotal} → ${brTotal} B（${((brTotal / rawTotal) * 100).toFixed(1)}%）`,
);
