import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { env } from "../../env.ts";

/**
 * 敏感设置项的落库加密。
 *
 * 为什么不是哈希：这些值要能取回明文（拿它去连 SMTP、去跟 GitHub 换 token），
 * 单向哈希在这里没有意义。所以用对称加密，密钥由环境变量提供、不落库 ——
 * 单独泄露一份数据库备份，不足以拿到里面的第三方凭据。
 *
 * 为什么自己写这三十行：AES-256-GCM 是 node:crypto 的标准原语，
 * 「加密」这个动作本身没有需要引库的业务复杂度；引一层包装库反而会
 * 把密钥派生方式藏进别人的默认值里。
 *
 * 密文格式：v1.<iv>.<tag>.<ciphertext>，三段都是 base64url。
 * 带版本号是为了将来换算法时能同时读旧格式，而不是一次全量重加密。
 */

const VERSION = "v1";
const HKDF_SALT = "tiez-settings";
const HKDF_INFO = "settings-secret-v1";

/** 加密密钥。SETTINGS_SECRET 优先，没配就用 SESSION_SECRET（开发期它有兜底值）。 */
function encryptionKey(): Buffer {
  return Buffer.from(hkdfSync("sha256", env.SETTINGS_SECRET ?? env.SESSION_SECRET, HKDF_SALT, HKDF_INFO, 32));
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/**
 * 解密。解不开返回 null —— 调用方据此把这一项当作「未配置」，
 * 而不是抛错让整个设置页打不开（换过密钥的部署会立刻撞上这种情况）。
 */
export function decryptSecret(stored: string): string | null {
  const parts = stored.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const [, iv, tag, data] = parts;
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * 一项敏感设置的对外状态。
 *
 * broken 单独成一态：密钥换过之后，密文还在库里但解不开。这时候既不能
 * 说「已配置」（实际用不了），也不能当「未配置」一删了之（管理员看不出
 * 为什么邮件突然发不出去）。后台据此提示「需要重新填写」。
 */
export type SecretState = "unset" | "set" | "broken";

export function secretStateOf(stored: unknown): SecretState {
  if (typeof stored !== "string" || stored.length === 0) return "unset";
  return decryptSecret(stored) === null ? "broken" : "set";
}
