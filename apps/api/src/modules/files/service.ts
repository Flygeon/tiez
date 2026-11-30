import { randomUUID } from "node:crypto";
import { fileTypeFromBuffer } from "file-type";
import sharp, { type Metadata } from "sharp";
import { validationFailed } from "../../lib/errors.ts";
import type { SessionUser } from "../../lib/session.ts";
import { findFileByKey, insertFile } from "./repo.ts";
import { readObject, removeObject, writeObject } from "./storage.ts";

/** 单文件上限 5 MB。也是 multipart 的硬上限，两处都用这个常量。 */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** 只收位图：SVG 可带脚本形成存储型 XSS，GIF 多帧动画会拖慢整页 */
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

/** 图片类型只按文件头魔数判定，不信任客户端给的 Content-Type 与扩展名 */
export interface UploadLimits {
  /** 单文件字节上限。 */
  maxBytes: number;
  /** 允许的 MIME → 落盘扩展名。 */
  allowed: ReadonlyMap<string, string>;
  /** 超限时给用户看的那句话。 */
  tooLargeMessage: string;
  /** 类型不在白名单时给用户看的那句话。 */
  unsupportedMessage: string;
  /** 落盘前长边缩到不超过这个像素数（只缩不放）。 */
  maxDimension: number;
}

/** 帖子插图的默认限额：5 MB，PNG / JPEG / WebP；长边 2560，正文最宽 2x 屏也够用。 */
export const DEFAULT_UPLOAD_LIMITS: UploadLimits = {
  maxBytes: MAX_UPLOAD_BYTES,
  allowed: ALLOWED_MIME,
  tooLargeMessage: "图片不能超过 5 MB",
  unsupportedMessage: "只支持 PNG / JPEG / WebP 图片",
  maxDimension: 2560,
};

const MIME_LABELS: Readonly<Record<string, string>> = {
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/webp": "WebP",
};

/** 头像格式枚举须与 settings/catalog.ts 一致；未知值兜底为全部格式避免上传失效 */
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
    // 头像最大显示 xl 档，512 留足 2x 屏余量
    maxDimension: 512,
  };
}

/**
 * 落盘前重新编码静态图：按 EXIF 方向转正后丢掉全部元数据（手机照片带 GPS 坐标与机型，
 * 公开帖子里原样发出去就是泄露住址），长边超过 maxDimension 的等比缩小，统一转成 WebP。
 * 动图（多帧 WebP）原样保留：按整条帧带的总高缩放会把每帧压扁。
 * sharp 解不开的文件拒收——魔数对了但内容坏了的图，浏览器多半也显示不出来。
 */
async function normalizeImage(
  buffer: Buffer,
  mime: string,
  maxDimension: number,
): Promise<{ body: Buffer; width: number | null; height: number | null; mime: string; ext: string | null }> {
  let meta: Metadata;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw validationFailed("图片已损坏，无法读取", [
      { field: "file", message: "这个文件不是能被识别的图片" },
    ]);
  }
  if ((meta.pages ?? 1) > 1) {
    return {
      body: buffer,
      width: meta.width ?? null,
      height: meta.pageHeight ?? meta.height ?? null,
      mime,
      ext: null,
    };
  }

  // 静态图统一转 WebP：同画质下比 JPEG 小约三成、比 PNG 小得多，且保留透明通道
  const { data, info } = await sharp(buffer)
    .rotate()
    .resize({ width: maxDimension, height: maxDimension, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  return { body: data, width: info.width, height: info.height, mime: "image/webp", ext: "webp" };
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

  const processed = await normalizeImage(buffer, detected.mime, limits.maxDimension);

  const finalExt = processed.ext ?? ext;
  const key = buildKey(finalExt);
  await writeObject(key, processed.body);

  try {
    const row = await insertFile({
      key,
      filename: input.filename.slice(0, 255) || "upload." + finalExt,
      mimeType: processed.mime,
      size: processed.body.length,
      width: processed.width,
      height: processed.height,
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

/** 取图先查库再读盘：库是权威，磁盘上的孤儿文件不能被 URL 直接读到 */
export async function readUpload(key: string): Promise<ServedFile | null> {
  const row = await findFileByKey(key);
  if (!row) return null;

  try {
    return { mimeType: row.mimeType, body: await readObject(row.key) };
  } catch {
    return null;
  }
}
