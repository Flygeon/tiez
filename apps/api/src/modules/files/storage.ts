import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../../env.ts";

/**
 * 本地存储提供者。
 *
 * 只有一种实现，但仍然写成一层接口：以后接对象存储时，改的是这里，
 * 而不是散在路由里的 readFile / writeFile。接口先立住，实现换起来才不会牵动业务。
 */

/**
 * 存储根目录。
 *
 * 不用 process.cwd()：测试、`node --watch`、以及从仓库根启动时的 cwd 各不相同，
 * 用 cwd 拼出来的路径在三种情况下会指向三个不同的地方，而其中两个会写进仓库目录。
 * import.meta.url 相对的是这个文件自己，与启动方式无关。
 */
/**
 * 末尾的斜杠要归一化掉：fileURLToPath 会把 URL 里的尾斜杠保留下来，
 * 而 absolutePath 里的越界判断是「target 必须以 ROOT + sep 开头」，
 * ROOT 自带一个 sep 就变成双斜杠，任何正常 key 都会被判成越界。
 */
const ROOT = resolve(
  env.UPLOAD_DIR ?? fileURLToPath(new URL("../../../var/uploads/", import.meta.url)),
);

export function storageRoot(): string {
  return ROOT;
}

/**
 * key → 绝对路径。
 *
 * 越界检查必须在这里做：key 来自 URL（`GET /uploads/*`），`../../etc/passwd`
 * 在 readFile 眼里只是另一条路径。resolve 之后比对前缀，是唯一可靠的写法。
 */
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
