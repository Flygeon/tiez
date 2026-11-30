import { z } from "zod";

/** 环境变量只在这里一次读完校验完，其它模块一律 import { env }，不再碰 process.env */
const baseSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(9179),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z
    .string()
    .default("postgres://tiez:tiez@127.0.0.1:5432/tiez"),
  /** 客户端来源，用于 CORS 与 cookie 的 origin 判定。 */
  WEB_ORIGIN: z.string().default("http://localhost:9178"),
  /** 只在代理一定会覆盖 X-Forwarded-For 时打开，否则客户端 IP 可伪造，按 IP 限流形同虚设 */
  TRUST_PROXY: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /** 生产环境必须显式设置，由下面的 superRefine 强制：带着开发默认值上线等于公开签名密钥 */
  SESSION_SECRET: z.string().min(16).optional(),
  /** 与 SESSION_SECRET 分开，轮换会话密钥时已存的第三方凭据不会变成解不开的密文 */
  SETTINGS_SECRET: z.string().min(16).optional(),
  /** 生产环境应指到挂载卷，容器重建会换掉进程目录，图片留在里面等于每次发版丢一批 */
  UPLOAD_DIR: z.string().optional(),
  /** 不配就没有邮件通道：找回密码、邮箱验证整体关闭，不留点了没反应的按钮 */
  MAIL_URL: z.string().url().optional(),
  /** Resend 的 API Key。只配它没配 MAIL_URL 时默认走 Resend 通道（re_ 开头）。 */
  RESEND_API_KEY: z.string().optional(),
  /** 发件人。缺省只用于本地开发；生产环境务必换成本域名的地址，否则容易进垃圾箱。 */
  MAIL_FROM: z.string().default("Tiez <no-reply@localhost>"),
  /** 生产环境忽略：把找回密码链接打进日志，等于把重置凭证留给所有能看日志的人 */
  MAIL_LOG: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /** OAuth 回调与邮件链接都拼在它后面，不能拿 WEB_ORIGIN 顶替：开发期回调会打到 Vite 上 404 */
  PUBLIC_API_URL: z.string().url().default("http://localhost:9179"),
  /** 两个都配了才出现 GitHub 登录按钮，只配一个是配错了，让它静默消失 */
  OAUTH_GITHUB_CLIENT_ID: z.string().optional(),
  OAUTH_GITHUB_CLIENT_SECRET: z.string().optional(),
  /** 填的是 issuer 本身而不是授权端点，发现文档从 /.well-known/openid-configuration 取 */
  OAUTH_OIDC_ISSUER: z.string().url().optional(),
  OAUTH_OIDC_CLIENT_ID: z.string().optional(),
  OAUTH_OIDC_CLIENT_SECRET: z.string().optional(),
  /** 登录页按钮上显示的提供方名字。 */
  OAUTH_OIDC_NAME: z.string().default("SSO"),
  /** rpId 必须是浏览器地址栏域名的可注册后缀（localhost 例外），默认取 WEB_ORIGIN 的主机名 */
  WEBAUTHN_RP_ID: z.string().optional(),
  WEBAUTHN_RP_NAME: z.string().default("Tiez"),
  /** 允许的 origin，必须与用户浏览器地址栏完全一致（含端口）。 */
  WEBAUTHN_ORIGIN: z.string().url().optional(),
  /** 浏览器推送（Web Push）的 VAPID 密钥对，`npx web-push generate-vapid-keys` 生成；不配就不提供推送 */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  /** 推送服务出问题时联系谁，mailto: 或 https: */
  VAPID_SUBJECT: z.string().default("mailto:admin@localhost"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  /** 关掉后 metrics_daily 不再增长，只影响日报不影响请求路径，多进程部署可只关这一个进程 */
  METRICS_JOB: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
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
    /** OAuth 的 client id 与 secret 必须成对，只配一半时在启动就拦住 */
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

  /** 抛错而不是 process.exit(1)：模块求值阶段 exit 不一定能把退出码传给父进程，CI 会当成成功 */
  throw new Error(message);
}

export const env = parsed.data;