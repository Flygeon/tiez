import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth/routes.ts";
import { updateProfile } from "../auth/repo.ts";
import { getSettings } from "../settings/service.ts";
import { validationFailed } from "../../lib/errors.ts";
import { avatarUploadLimits, MAX_UPLOAD_BYTES, readUpload, saveUpload } from "./service.ts";

/**
 * 上传与取图。
 *
 * 两条路由的认证要求不同，所以分开写：
 *   POST /api/uploads  要登录（写操作，走 CSRF 钩子）
 *   GET  /uploads/*    公开（图片地址会出现在别人浏览的页面里）
 */
export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/uploads", async (request, reply) => {
    const user = await requireUser(request);

    const file = await request.file();
    if (!file) throw validationFailed("请选择要上传的图片");

    let buffer: Buffer;
    try {
      buffer = await file.toBuffer();
    } catch (error) {
      // multipart 在超过 fileSize 时抛的是自己的错误，文案对用户没意义，
      // 换成一句能读的；其它错误照旧往上抛。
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

  /**
   * 上传头像。
   *
   * 和插图分成两条路由，因为限额不同：插图是 5 MB 固定，头像的大小与格式
   * 由后台设置决定。合成一条再按用途分支，只会让「这条路由到底按哪个限额」
   * 变成需要读代码才知道的事。
   *
   * 上传成功就直接写 users.avatar_url —— 让前端再发一次 PATCH 的话，中间
   * 失败会留下一个「传上去了但没换」的文件，用户不知道头像到底改没改。
   */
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
   * 取图。key 里带 /，所以用通配参数。
   *
   * 缓存一年 + immutable：key 里是随机 uuid，内容永不改写，
   * 同一个 key 换内容只可能是有人手工动了磁盘，那种情况不该被缓存照顾。
   */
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
