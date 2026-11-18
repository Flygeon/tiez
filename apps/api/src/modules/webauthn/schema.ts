import { z } from "zod";

/**
 * 通行密钥的输入契约。
 *
 * 只校验「形状」：断言里的签名、挑战、来源这些真伪判断全在
 * @simplewebauthn/server 里做。在这里重写一遍密码学校验只会多出一份会过时的副本，
 * 而真正危险的是「少校验」——所以形状之外的东西一概交给库。
 *
 * 为什么 response 要逐字段列出来而不是 z.any()：路由拿到的 body 是外部输入，
 * 直接透传给库意味着一个不带 `response` 的对象也能走到验证函数里，最后变成一个
 * 500 而不是 422。把必填字段点名，错误就落在「请求不合法」这一侧。
 */

/**
 * 浏览器产出的注册凭据（RegistrationResponseJSON）。
 *
 * clientExtensionResults 在类型上是必填的，但浏览器没开扩展时会给它 `{}`；
 * 老一些的客户端有直接省略的情况，这里补成空对象，避免为一个空字段回 422。
 */
const registrationResponseSchema = z.object({
  id: z.string().trim().min(1, "缺少凭据标识").max(1024),
  rawId: z.string().trim().min(1, "缺少凭据标识").max(1024),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: z.string().min(1, "缺少 clientDataJSON").max(8192),
    attestationObject: z.string().min(1, "缺少 attestationObject").max(32768),
    authenticatorData: z.string().max(8192).optional(),
    transports: z.array(z.string().max(32)).max(10).optional(),
    publicKeyAlgorithm: z.number().optional(),
    publicKey: z.string().max(4096).optional(),
  }),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.string().max(32).optional(),
});

/** 注册第二步：凭据 + 用户给它起的名字。名字可以为空（落库时补默认名）。 */
export const passkeyRegistrationVerifySchema = z.object({
  response: registrationResponseSchema,
  name: z.string().max(200).optional(),
});

export type PasskeyRegistrationVerifyInput = z.infer<typeof passkeyRegistrationVerifySchema>;

/**
 * 浏览器产出的认证断言（AuthenticationResponseJSON）。
 *
 * userHandle 可空：认证器在「无用户名登录」时用它告诉服务端凭据属于谁，
 * 但有些平台认证器不返回它——真正的归属仍以服务端按 credential id 反查为准。
 */
const authenticationResponseSchema = z.object({
  id: z.string().trim().min(1, "缺少凭据标识").max(1024),
  rawId: z.string().trim().min(1, "缺少凭据标识").max(1024),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: z.string().min(1, "缺少 clientDataJSON").max(8192),
    authenticatorData: z.string().min(1, "缺少 authenticatorData").max(8192),
    signature: z.string().min(1, "缺少签名").max(8192),
    userHandle: z.string().max(1024).optional(),
  }),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.string().max(32).optional(),
});

export const passkeyLoginVerifySchema = z.object({
  response: authenticationResponseSchema,
});

export type PasskeyLoginVerifyInput = z.infer<typeof passkeyLoginVerifySchema>;

/**
 * 发起认证。
 *
 * handle 可空 = 无用户名登录：前端在用户还没填账号时也能直接按「用通行密钥登录」，
 * 由浏览器弹出选择器。邮箱也允许传：登录页那一个输入框本来就同时收两种。
 */
export const passkeyLoginOptionsSchema = z.object({
  handle: z.string().trim().max(254).optional(),
});

export type PasskeyLoginOptionsInput = z.infer<typeof passkeyLoginOptionsSchema>;

/** 改名。空名字没有意义：列表里出现一行空白，用户无法判断该删哪一个。 */
export const passkeyRenameSchema = z.object({
  name: z.string().trim().min(1, "请输入名称").max(200, "名称最多 64 个字符"),
});

export type PasskeyRenameInput = z.infer<typeof passkeyRenameSchema>;

/**
 * 路径参数里的 id。
 *
 * 先按 uuid 校验再查库：直接把 "abc" 拼进 uuid 比较，Postgres 会抛
 * 22P02（invalid input syntax for type uuid），那会变成一个 500 —— 一个
 * 拼错的链接不该看起来像服务器坏了。
 */
export const passkeyIdSchema = z.string().uuid();
