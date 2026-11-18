import { z } from "zod";

/**
 * 环境变量在这里一次读完、一次校验完。
 * 其它模块一律 import { env }，不要再去碰 process.env —— 散着读的话，
 * 某个变量漏配只会在运行到那行代码时才炸，而不是在启动时就说清楚。
 */
const baseSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(9179),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z
    .string()
    .default("postgres://tiez:tiez@127.0.0.1:5432/tiez"),
  /** 客户端来源，用于 CORS 与 cookie 的 origin 判定。 */
  WEB_ORIGIN: z.string().default("http://localhost:9178"),
  /**
   * 是不是跑在反向代理后面。
   *
   * 打开后 Fastify 采信 X-Forwarded-For 里的客户端 IP；关着时一律用连接的对端地址。
   * 只有「代理一定会覆盖这个头」时才该打开 —— 代理是透传的话，
   * 任何人都能伪造一个 IP，按 IP 限流就形同虚设了。
   */
  TRUST_PROXY: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /**
   * session cookie 签名密钥。
   *
   * 开发期给默认值是为了 `npm run dev` 开箱即用；生产环境必须显式设置，
   * 这条由下面的 superRefine 强制。一个带着开发默认值上线的站点，
   * 等于所有人都知道它的签名密钥，可以伪造任意用户的会话。
   */
  SESSION_SECRET: z.string().min(16).optional(),
  /**
   * 敏感站点设置（SMTP 连接串、第三方登录 secret）的加密密钥。
   *
   * 与 SESSION_SECRET 分开，是为了让「轮换会话密钥」不会连带把已存的第三方
   * 凭据全部变成解不开的密文。不配就回退到 SESSION_SECRET —— 单机部署少一个
   * 变量也能跑，代价是这两件事从此共用一个密钥。
   *
   * 换了它（且没配独立的这一项时换了 SESSION_SECRET）之后，库里那些密文解不开：
   * 后台会把对应项标成「需要重新填写」，而不是静默当作没配。
   */
  SETTINGS_SECRET: z.string().min(16).optional(),
  /**
   * 上传目录。默认 apps/api/var/uploads。
   *
   * 生产环境应该指到挂载卷上：容器重建时进程目录会被换掉，
   * 图片留在里面等于每次发版都丢一批附件。
   */
  UPLOAD_DIR: z.string().optional(),
  /**
   * SMTP 连接串，形如 smtp://user:pass@host:587 或 smtps://user:pass@host:465。
   *
   * 不配就没有邮件通道：找回密码、邮箱验证会整体关闭，而不是留一个
   * 点了没反应的按钮。邮件这种东西没有「降级运行」——发不出去就是发不出去。
   */
  MAIL_URL: z.string().url().optional(),
  /** 发件人。缺省只用于本地开发；生产环境务必换成本域名的地址，否则容易进垃圾箱。 */
  MAIL_FROM: z.string().default("Tiez <no-reply@localhost>"),
  /**
   * 开发期把邮件打到控制台 / 进程内队列（不真的发信），便于没有 SMTP 时调试。
   *
   * 生产环境忽略这个开关：把找回密码链接打进日志，等于把重置凭证留给
   * 所有能看日志的人。
   */
  MAIL_LOG: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /**
   * 后端对外可达的地址，OAuth 回调与邮件里的链接都拼在它后面。
   *
   * 不能拿 WEB_ORIGIN 顶替：开发期前端跑在 9178、后端跑在 9179，
   * 而 OAuth 提供方是把浏览器**送回后端**的回调地址。用前端的 origin
   * 拼出来的回调会打到 Vite 上，然后 404。
   */
  PUBLIC_API_URL: z.string().url().default("http://localhost:9179"),
  /**
   * GitHub OAuth App 的凭据。
   *
   * 两个都配了才会出现「用 GitHub 登录」按钮 —— 只配一个的部署是配错了，
   * 让它静默消失比让用户点进去撞一个 500 好。
   */
  OAUTH_GITHUB_CLIENT_ID: z.string().optional(),
  OAUTH_GITHUB_CLIENT_SECRET: z.string().optional(),
  /**
   * 通用 OIDC 提供方。issuer 用来做发现（/.well-known/openid-configuration），
   * 所以填的是 issuer 本身，不是授权端点。
   */
  OAUTH_OIDC_ISSUER: z.string().url().optional(),
  OAUTH_OIDC_CLIENT_ID: z.string().optional(),
  OAUTH_OIDC_CLIENT_SECRET: z.string().optional(),
  /** 登录页按钮上显示的提供方名字。 */
  OAUTH_OIDC_NAME: z.string().default("SSO"),
  /**
   * WebAuthn 的 Relying Party 标识。
   *
   * rpId 必须是浏览器地址栏域名的可注册后缀（localhost 例外，允许带端口访问）。
   * 默认从 WEB_ORIGIN 取主机名：换了域名却忘了改 rpId 时，浏览器会直接
   * 拒绝注册，而不是把一个永远验不过的凭据存进库里。
   */
  WEBAUTHN_RP_ID: z.string().optional(),
  WEBAUTHN_RP_NAME: z.string().default("Tiez"),
  /** 允许的 origin，必须与用户浏览器地址栏完全一致（含端口）。 */
  WEBAUTHN_ORIGIN: z.string().url().optional(),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
});

const schema = baseSchema
  .superRefine((value, ctx) => {
    if (value.NODE_ENV !== "production") return;
    if (!value.SESSION_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["SESSION_SECRET"],
        message: "生产环境必须显式设置 SESSION_SECRET（不能用开发默认值）",
      });
    }
  })
  .superRefine((value, ctx) => {
    /**
     * OAuth 的凭据是成对的。只配一半时链接会跳到一个必然失败的授权页，
     * 用户看到的是提供方的错误页而不是我们的配置问题 —— 启动时就拦住。
     */
    const pairs: Array<[string | undefined, string | undefined, string, string]> = [
      [
        value.OAUTH_GITHUB_CLIENT_ID,
        value.OAUTH_GITHUB_CLIENT_SECRET,
        "OAUTH_GITHUB_CLIENT_ID",
        "OAUTH_GITHUB_CLIENT_SECRET",
      ],
      [
        value.OAUTH_OIDC_CLIENT_ID,
        value.OAUTH_OIDC_CLIENT_SECRET,
        "OAUTH_OIDC_CLIENT_ID",
        "OAUTH_OIDC_CLIENT_SECRET",
      ],
    ];
    for (const [left, right, leftName, rightName] of pairs) {
      if (!left === !right) continue;
      ctx.addIssue({
        code: "custom",
        path: [left ? rightName : leftName],
        message: "OAuth 的 client id 与 secret 必须同时配置",
      });
    }
    if (value.OAUTH_OIDC_ISSUER && !value.OAUTH_OIDC_CLIENT_ID) {
      ctx.addIssue({
        code: "custom",
        path: ["OAUTH_OIDC_CLIENT_ID"],
        message: "配置了 OAUTH_OIDC_ISSUER 就必须同时配置 client id 与 secret",
      });
    }
  })
  .transform((value) => {
    const webOrigin = new URL(value.WEB_ORIGIN);
    return {
      ...value,
      // 非生产环境兜底；生产缺值时已被 superRefine 拦住，不会走到这里。
      SESSION_SECRET: value.SESSION_SECRET ?? "dev-only-session-secret-change-me",
      WEBAUTHN_RP_ID: value.WEBAUTHN_RP_ID ?? webOrigin.hostname,
      WEBAUTHN_ORIGIN: value.WEBAUTHN_ORIGIN ?? value.WEB_ORIGIN,
    };
  });

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  // 启动就报错，不要带着半残的配置跑起来。
  const lines = parsed.error.issues.map(
    (issue) => `  ${issue.path.join(".")}: ${issue.message}`,
  );
  const message = ["环境变量校验失败：", ...lines].join("\n");
  console.error(message);

  /**
   * 抛错而不是 process.exit(1)。
   *
   * process.exit 在模块求值阶段不一定能把退出码传给父进程 ——
   * 「校验失败但退出码为 0」的启动在 CI 里会被当成成功。
   * 抛错一定会冒泡到顶层，任何调用方都无法忽略。
   */
  throw new Error(message);
}

export const env = parsed.data;