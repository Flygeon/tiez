import { randomUUID } from "node:crypto";
import { fileTypeFromBuffer } from "file-type";
import { imageSize } from "image-size";
import { validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { findFileByKey, insertFile } from "./repo.ts";
import { readObject, removeObject, writeObject } from "./storage.ts";

/** 单文件上限 5 MB。也是 multipart 的硬上限，两处都用这个常量。 */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/**
 * 允许的图片类型。
 *
 * 只收位图：SVG 能带脚本，收进来就是一个存储型 XSS（同源图片可以读 DOM）；
 * GIF 能带多帧动画，用在帖子里会把一整页节奏带跑。
 */
const ALLOWED_MIME = new Map<string, string>([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
]);

export interface UploadedFileItem {
  id: string;
  key: string;
  url: string;
  filename: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
}

/** 按年月分目录，避免一个目录里堆几万个文件（readdir、备份、scp 都会因此变慢）。 */
function buildKey(ext: string, now = new Date()): string {
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return year + "/" + month + "/" + randomUUID() + "." + ext;
}

export function publicUrlOf(key: string): string {
  return "/uploads/" + key;
}

/**
 * 存一张图。
 *
 * 类型判定**读文件头魔数**，不看 Content-Type、也不看扩展名：两者都由客户端提供，
 * 客户端说是什么就是什么的话，「只收 png」这行判断等于没写。
 */
export interface UploadLimits {
  /** 单文件字节上限。 */
  maxBytes: number;
  /** 允许的 MIME → 落盘扩展名。 */
  allowed: ReadonlyMap<string, string>;
  /** 超限时给用户看的那句话。 */
  tooLargeMessage: string;
  /** 类型不在白名单时给用户看的那句话。 */
  unsupportedMessage: string;
}

/** 帖子插图的默认限额：5 MB，PNG / JPEG / WebP。 */
export const DEFAULT_UPLOAD_LIMITS: UploadLimits = {
  maxBytes: MAX_UPLOAD_BYTES,
  allowed: ALLOWED_MIME,
  tooLargeMessage: "图片不能超过 5 MB",
  unsupportedMessage: "只支持 PNG / JPEG / WebP 图片",
};

const MIME_LABELS: Readonly<Record<string, string>> = {
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/webp": "WebP",
};

/**
 * 头像格式枚举 → 具体的 MIME 名单。
 *
 * 枚举值定义在 settings/catalog.ts，两边的字符串必须一致：那边是后台下拉框的
 * 候选值，这边是真正落地的白名单。这里刻意用 ?? 兜底成全部格式 —— 管理员配了
 * 一个这里不认识的值时，宁可放宽也不要让「上传头像」整个失效。
 */
const AVATAR_FORMAT_MIME: Readonly<Record<string, readonly string[]>> = {
  all: ["image/png", "image/jpeg", "image/webp"],
  "png-jpeg": ["image/png", "image/jpeg"],
  png: ["image/png"],
  jpeg: ["image/jpeg"],
  webp: ["image/webp"],
};

/** 按站点设置拼出头像上传的限额。 */
export function avatarUploadLimits(maxSizeKb: number, formats: string): UploadLimits {
  const mimes = AVATAR_FORMAT_MIME[formats] ?? AVATAR_FORMAT_MIME.all!;
  const allowed = new Map<string, string>();
  for (const mime of mimes) {
    const ext = ALLOWED_MIME.get(mime);
    if (ext) allowed.set(mime, ext);
  }

  return {
    maxBytes: maxSizeKb * 1024,
    allowed,
    tooLargeMessage: "头像不能超过 " + maxSizeKb + " KB",
    unsupportedMessage: "头像只支持 " + mimes.map((mime) => MIME_LABELS[mime] ?? mime).join(" / "),
  };
}

export async function saveUpload(
  user: SessionUser,
  input: { filename: string; buffer: Buffer },
  limits: UploadLimits = DEFAULT_UPLOAD_LIMITS,
): Promise<UploadedFileItem> {
  const { buffer } = input;
  if (buffer.length === 0) throw validationFailed("文件是空的");
  if (buffer.length > limits.maxBytes) throw validationFailed(limits.tooLargeMessage);

  const detected = await fileTypeFromBuffer(buffer);
  const ext = detected ? limits.allowed.get(detected.mime) : undefined;
  if (!detected || !ext) {
    throw validationFailed(limits.unsupportedMessage, [
      { field: "file", message: "这个文件不是能被识别的图片" },
    ]);
  }

  // 尺寸读失败不算错误：图能显示，只是前端拿不到宽高、无法预留位置。
  // 为此拒收一张用户能用的图，是把好图扔了去保一个排版细节。
  let width: number | null = null;
  let height: number | null = null;
  try {
    const dims = imageSize(buffer);
    width = dims.width ?? null;
    height = dims.height ?? null;
  } catch {
    width = null;
    height = null;
  }

  const key = buildKey(ext);
  await writeObject(key, buffer);

  try {
    const row = await insertFile({
      key,
      filename: input.filename.slice(0, 255) || "upload." + ext,
      mimeType: detected.mime,
      size: buffer.length,
      width,
      height,
      uploadedBy: user.id,
    });

    return {
      id: row.id,
      key: row.key,
      url: publicUrlOf(row.key),
      filename: row.filename,
      mimeType: row.mimeType,
      size: row.size,
      width: row.width,
      height: row.height,
    };
  } catch (error) {
    // 行没写成，磁盘上那份也要删掉：否则它会永远留在目录里，谁也不知道它是什么。
    await removeObject(key);
    throw error;
  }
}

export interface ServedFile {
  mimeType: string;
  body: Buffer;
}

/**
 * 取一张要发出的图。
 *
 * 先查库再读盘：库是权威 —— 磁盘上残留的孤儿文件（删档失败、手工拷贝）
 * 不应该能被 URL 直接读到。
 */
export async function readUpload(key: string): Promise<ServedFile | null> {
  const row = await findFileByKey(key);
  if (!row) return null;

  try {
    return { mimeType: row.mimeType, body: await readObject(row.key) };
  } catch {
    return null;
  }
}
