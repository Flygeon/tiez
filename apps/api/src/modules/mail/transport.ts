/**
 * 邮件发送。
 *
 * 只做一件事：把一个已经写好的主题与正文交给 SMTP。模板、链接、话术都在调用方，
 * 这里不认识「找回密码」——换个通知类型时不用动这个文件。
 *
 * 配置不再直接读环境变量，而是由设置模块推过来（configureMail）：
 * 后台改了 SMTP 连接串要立刻生效，而邮件模块不该反过来依赖设置模块 ——
 * 那会让「发信」依赖「读设置」、再依赖「审计」「数据库」，最后绕成环。
 * 环境变量仍然在 configureMail 之前兜底，保证升级前的部署与测试照常工作。
 */
import { createTransport, type Transporter } from "nodemailer";
import { env } from "../../env.ts";

export interface SentMail {
  to: string;
  subject: string;
  text: string;
  sentAt: Date;
}

export interface MailConfig {
  /** SMTP 连接串；空表示没有真实通道。 */
  smtpUrl: string;
  /** 发件人；空则退回 MAIL_FROM。 */
  from: string;
  /** 非生产环境把邮件打进日志与进程内信箱（仅当没有 SMTP 时）。 */
  logToConsole: boolean;
}

/**
 * 开发期没配 SMTP 时，邮件进这个队列并打到控制台。
 * 它同时是测试的取信箱：测试与服务器跑在同一个进程里，直接读这个数组就能拿到
 * 邮件里的令牌，不必为了测试搭一台 SMTP 服务器。
 */
const outbox: SentMail[] = [];

export function sentMails(): readonly SentMail[] {
  return outbox;
}

/** 当前生效的配置。初始值来自环境变量，之后由 configureMail 覆盖。 */
let runtime: MailConfig = {
  smtpUrl: env.MAIL_URL ?? "",
  from: env.MAIL_FROM,
  logToConsole: env.NODE_ENV !== "production" && env.MAIL_LOG,
};

let transporter: Transporter | null = null;
/** 当前 transporter 对应的连接串，用来判断要不要重建。 */
let transporterUrl = "";

/**
 * 接收设置模块算出来的最终配置，返回「现在能不能发信」。
 *
 * 生产环境无视 logToConsole：把找回密码链接打进日志，等于把重置凭证
 * 交给所有能看日志的人。这条判断放在这里而不是调用方，是因为它关于
 * 「邮件会不会泄漏凭据」，不该允许任何一处漏写。
 */
export function configureMail(config: MailConfig): boolean {
  const smtpUrl = config.smtpUrl.trim();
  const from = config.from.trim() || env.MAIL_FROM;
  const logToConsole = env.NODE_ENV !== "production" && config.logToConsole;

  runtime = { smtpUrl, from, logToConsole };

  if (transporterUrl !== smtpUrl) {
    // 连接串变了就丢掉旧连接：池子里那些连接还连着已经不用的服务器。
    transporter = null;
    transporterUrl = "";
  }

  return mailConfigured();
}

/**
 * 邮件通道是否可用。
 *
 * 有 SMTP 连接串，或（非生产环境）允许打日志。生产环境只认前者。
 */
export function mailConfigured(): boolean {
  return Boolean(runtime.smtpUrl) || runtime.logToConsole;
}

function getTransporter(): Transporter {
  // 懒建：没配邮件的部署不该在启动时去连一个不存在的 SMTP。
  if (!transporter) {
    if (!runtime.smtpUrl) throw new Error("没有配置 SMTP 连接串");
    transporter = createTransport(runtime.smtpUrl);
    transporterUrl = runtime.smtpUrl;
  }
  return transporter;
}

/**
 * 发一封纯文本邮件，返回是否真的发出去了。
 *
 * 失败只记日志、不抛错：注册与找回密码的主流程不该因为 SMTP 抽风而报 500 ——
 * 用户看到的会是一个「注册失败」，而账号其实已经建好了。
 */
export async function sendMail(input: { to: string; subject: string; text: string }): Promise<boolean> {
  if (!mailConfigured()) return false;

  if (!runtime.smtpUrl) {
    outbox.push({ ...input, sentAt: new Date() });
    console.info("[mail] to=" + input.to + " subject=" + input.subject + "\n" + input.text);
    return true;
  }

  try {
    await getTransporter().sendMail({
      from: runtime.from,
      to: input.to,
      subject: input.subject,
      text: input.text,
    });
    return true;
  } catch (error) {
    console.error("发送邮件失败（收件人 " + input.to + "）：", error);
    return false;
  }
}
