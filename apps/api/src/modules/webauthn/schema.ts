import { z } from "zod";

/** 只校验形状，密码学判断交给 @simplewebauthn/server；response 逐字段列出，非法请求落 422 而不是 500 */

/** clientExtensionResults 类型上必填，老客户端可能省略，这里补成空对象 */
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

/** userHandle 可空，真正的归属仍以服务端按 credential id 反查为准 */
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

/** handle 可空即无用户名登录；登录页同一个输入框也收邮箱 */
export const passkeyLoginOptionsSchema = z.object({
  handle: z.string().trim().max(254).optional(),
});

export type PasskeyLoginOptionsInput = z.infer<typeof passkeyLoginOptionsSchema>;

/** 改名。空名字没有意义：列表里出现一行空白，用户无法判断该删哪一个。 */
export const passkeyRenameSchema = z.object({
  name: z.string().trim().min(1, "请输入名称").max(200, "名称最多 64 个字符"),
});

export type PasskeyRenameInput = z.infer<typeof passkeyRenameSchema>;

/** 先按 uuid 校验再查库，否则 Postgres 抛 22P02 变成 500 */
export const passkeyIdSchema = z.string().uuid();
