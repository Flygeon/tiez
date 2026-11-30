import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../../env.ts";

/** 本地存储提供者：仍抽成接口，以后接对象存储时只改这里 */

/** 存储根目录用 import.meta.url 而非 cwd，且尾斜杠需归一化以免越界判断失效 */
const ROOT = resolve(
  env.UPLOAD_DIR ?? fileURLToPath(new URL("../../../var/uploads/", import.meta.url)),
);

export function storageRoot(): string {
  return ROOT;
}

/** key → 绝对路径：越界检查必须在此做，resolve 后比对前缀是唯一可靠写法 */
function absolutePath(key: string): string {
  const target = resolve(ROOT, key);
  if (target !== ROOT && !target.startsWith(ROOT + sep)) {
    throw new Error("文件路径越界：" + key);
  }
  return target;
}

export async function writeObject(key: string, data: Buffer): Promise<void> {
  const target = absolutePath(key);
  // 先建目录再写：按日期分目录时，当天第一个文件必须能自己把目录建出来。
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, data);
}

export async function readObject(key: string): Promise<Buffer> {
  return readFile(absolutePath(key));
}

export async function removeObject(key: string): Promise<void> {
  await rm(absolutePath(key), { force: true });
}
