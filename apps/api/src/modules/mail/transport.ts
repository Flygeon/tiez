/** 邮件发送：只把写好的主题与正文交给通道（SMTP 或 Resend），模板与话术都在调用方 */
import { createTransport, type Transporter } from "nodemailer";
import { Resend } from "resend";
import { env } from "../../env.ts";

export interface SentMail {
  to: string;
  subject: string;
  text: string;
  sentAt: Date;
}

/** 通道类型。smtp 走连接串，resend 走官方 HTTPS API。 */
export type MailProvider = "smtp" | "resend";

export interface MailConfig {
  /** 当前通道。两套凭据可以同时留在库里，实际用哪条由这一项决定。 */
  provider: MailProvider;
  /** SMTP 连接串；空表示没有配 SMTP。 */
  smtpUrl: string;
  /** Resend API Key；空表示没有配 Resend。 */
  resendApiKey: string;
  /** 发件人；空则退回 MAIL_FROM。 */
  from: string;
  /** 非生产环境把邮件打进日志与进程内信箱（仅当没有真实通道时）。 */
  logToConsole: boolean;
}

/** 开发期无 SMTP 时的进程内信箱，同时作为测试读取令牌的取信箱 */
const outbox: SentMail[] = [];

export function sentMails(): readonly SentMail[] {
  return outbox;
}

/** 从 "名字 <地址>" 或裸地址里取出邮箱地址；没有地址就返回空串。 */
function addressOf(value: string): string {
  const angle = value.match(/<([^>]+)>/);
  const candidate = (angle ? angle[1] : value).trim();
  return candidate.includes("@") ? candidate : "";
}

/** 设置里只填了显示名（例如「火力大喵」）时补上默认地址，否则通道会把整串当成地址拒收。 */
function withAddress(value: string, fallback: string): string {
  const trimmed = value.trim();
  if (!trimmed) return fallback.trim();
  if (addressOf(trimmed)) return trimmed;
  const fallbackAddress = addressOf(fallback) || "no-reply@localhost";
  return trimmed + " <" + fallbackAddress + ">";
}

/** 环境变量里两套凭据都有时优先 Resend：显式配了 API Key 的人就是要走 API。 */
const envProvider: MailProvider = env.RESEND_API_KEY && !env.MAIL_URL ? "resend" : "smtp";

/** 当前生效的配置。初始值来自环境变量，之后由 configureMail 覆盖。 */
let runtime: MailConfig = {
  provider: envProvider,
  smtpUrl: env.MAIL_URL ?? "",
  resendApiKey: env.RESEND_API_KEY ?? "",
  from: withAddress(env.MAIL_FROM, "no-reply@localhost"),
  logToConsole: env.NODE_ENV !== "production" && env.MAIL_LOG,
};

let transporter: Transporter | null = null;
/** 当前 transporter 对应的连接串，用来判断要不要重建。 */
let transporterUrl = "";

let resendClient: Resend | null = null;
/** 客户端绑着 Key，Key 换了必须重建，否则会拿着旧凭据一直 401。 */
let resendClientKey = "";

/** 接收设置模块的最终配置并返回能否发信；生产环境无视 logToConsole 以免凭据进日志 */
export function configureMail(config: MailConfig): boolean {
  const provider: MailProvider = config.provider === "resend" ? "resend" : "smtp";
  const smtpUrl = config.smtpUrl.trim();
  const resendApiKey = config.resendApiKey.trim();
  const from = withAddress(config.from, env.MAIL_FROM);
  const logToConsole = env.NODE_ENV !== "production" && config.logToConsole;

  runtime = { provider, smtpUrl, resendApiKey, from, logToConsole };

  if (transporterUrl !== smtpUrl) {
    // 连接串变了就丢掉旧连接：池子里那些连接还连着已经不用的服务器。
    transporter = null;
    transporterUrl = "";
  }

  if (resendClientKey !== resendApiKey) {
    resendClient = null;
    resendClientKey = "";
  }

  return mailConfigured();
}

/** 当前通道的凭据是否齐全；另一条通道配没配不影响判定。 */
export function mailConfigured(): boolean {
  const credential = runtime.provider === "resend" ? runtime.resendApiKey : runtime.smtpUrl;
  return Boolean(credential) || runtime.logToConsole;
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

function getResend(): Resend {
  // 同样懒建：只配 SMTP 的部署不该因为引了这个包就去构造客户端。
  if (!resendClient) {
    if (!runtime.resendApiKey) throw new Error("没有配置 Resend API Key");
    resendClient = new Resend(runtime.resendApiKey);
    resendClientKey = runtime.resendApiKey;
  }
  return resendClient;
}

/** 发纯文本邮件返回是否发出；失败只记日志不抛错，避免主流程报 500 */
export async function sendMail(input: { to: string; subject: string; text: string }): Promise<boolean> {
  if (!mailConfigured()) return false;

  const useResend = runtime.provider === "resend";

  if (useResend ? !runtime.resendApiKey : !runtime.smtpUrl) {
    outbox.push({ ...input, sentAt: new Date() });
    console.info("[mail] to=" + input.to + " subject=" + input.subject + "\n" + input.text);
    return true;
  }

  try {
    if (useResend) {
      // SDK 不抛错：校验失败与接口报错都从 error 里出来，不判它等于把发信失败当成功。
      const { error } = await getResend().emails.send({
        from: runtime.from,
        to: input.to,
        subject: input.subject,
        text: input.text,
      });
      if (error) {
        console.error("发送邮件失败（收件人 " + input.to + "）：", error.name + " " + error.message);
        return false;
      }
      return true;
    }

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
