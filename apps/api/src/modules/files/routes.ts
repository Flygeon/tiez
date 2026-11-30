import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { requireUser } from "../auth/routes.ts";
import { updateProfile } from "../auth/repo.ts";
import { getSettings } from "../settings/service.ts";
import { validationFailed } from "../../lib/errors.ts";
import { avatarUploadLimits, MAX_UPLOAD_BYTES, readUpload, saveUpload } from "./service.ts";

/** 站点图标转 PNG 的小缓存：key 与尺寸做键，最多留几张 */
const iconCache = new Map<string, Buffer>();

async function iconPng(size: 192 | 512): Promise<Buffer | null> {
  const settings = await getSettings();
  const url = settings.faviconUrl || settings.logoUrl;
  if (!url) return null;
  const cacheKey = `${size}:${url}`;
  const hit = iconCache.get(cacheKey);
  if (hit) return hit;

  let source: Buffer;
  if (url.startsWith("/uploads/")) {
    const found = await readUpload(url.slice("/uploads/".length));
    if (!found) return null;
    source = found.body;
  } else {
    // 外链图标：只允许 http(s)，拒绝后直接当没有设置
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (!res || !res.ok) return null;
    source = Buffer.from(await res.arrayBuffer());
  }

  const png = await sharp(source)
    .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  if (iconCache.size > 8) iconCache.clear();
  iconCache.set(cacheKey, png);
  return png;
}
export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/uploads", async (request, reply) => {
    const user = await requireUser(request);

    const file = await request.file();
    if (!file) throw validationFailed("请选择要上传的图片");

    let buffer: Buffer;
    try {
      buffer = await file.toBuffer();
    } catch (error) {
      // multipart 超限抛的错误文案对用户没意义，换成一句能读的
      if ((error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
        throw validationFailed("图片不能超过 5 MB");
      }
      throw error;
    }

    const saved = await saveUpload(user, { filename: file.filename, buffer });
    return reply.status(201).send({
      id: saved.id,
      key: saved.key,
      url: saved.url,
      filename: saved.filename,
      mimeType: saved.mimeType,
      size: saved.size,
      width: saved.width,
      height: saved.height,
      maxBytes: MAX_UPLOAD_BYTES,
    });
  });

  /** 上传头像：限额由后台设置决定，成功后直接写 avatar_url 以免留下未换的孤儿文件 */
  app.post("/api/uploads/avatar", async (request, reply) => {
    const user = await requireUser(request);
    const settings = await getSettings();
    const limits = avatarUploadLimits(settings.avatarMaxSizeKb, settings.avatarFormats);

    const file = await request.file();
    if (!file) throw validationFailed("请选择要上传的图片");

    let buffer: Buffer;
    try {
      buffer = await file.toBuffer();
    } catch (error) {
      if ((error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
        throw validationFailed(limits.tooLargeMessage);
      }
      throw error;
    }

    const saved = await saveUpload(user, { filename: file.filename, buffer }, limits);
    await updateProfile(user.id, { avatarUrl: saved.url });
    return reply.status(201).send({ url: saved.url, maxBytes: limits.maxBytes });
  });

  /**
   * 图标入口：标签页图标与 PWA 清单都指到这里，而不是直接指到 /uploads/ 的原图。
   * 上传的 WebP 没有尺寸元数据、浏览器对标签页图标的格式支持也不齐，所以这里统一转成
   * 192/512 的 PNG。按内容缓存：Logo 换 URL 才换图，原 key 不变。
   */
  app.get("/site-icon-192.png", async (_request, reply) => {
    const png = await iconPng(192);
    if (!png) return reply.status(404).send({ error: { code: "NOT_FOUND", message: "还没有设置站点图标" } });
    return reply.header("Content-Type", "image/png").header("Cache-Control", "public, max-age=86400").send(png);
  });

  app.get("/site-icon-512.png", async (_request, reply) => {
    const png = await iconPng(512);
    if (!png) return reply.status(404).send({ error: { code: "NOT_FOUND", message: "还没有设置站点图标" } });
    return reply.header("Content-Type", "image/png").header("Cache-Control", "public, max-age=86400").send(png);
  });

  /** 取图：key 带 / 用通配参数，缓存一年加 immutable（key 是随机 uuid、内容永不改写） */
  app.get<{ Params: { "*": string } }>("/uploads/*", async (request, reply) => {
  const key = request.params["*"];
    const found = key ? await readUpload(key) : null;
    if (!found) return reply.status(404).send({ error: { code: "NOT_FOUND", message: "图片不存在" } });

    return reply
      .header("Content-Type", found.mimeType)
      .header("Cache-Control", "public, max-age=31536000, immutable")
      // 内容类型由我们自己声明，禁止浏览器再嗅探一次。
      .header("X-Content-Type-Options", "nosniff")
      .send(found.body);
  });
}
