import assert from "node:assert/strict";
import { test } from "node:test";

/** 邮件通道选择：两条通道的凭据互不干扰，选中哪条就只看哪条的凭据。 */

process.env.MAIL_LOG = "true";

const { configureMail, mailConfigured, sendMail, sentMails } = await import(
  "../apps/api/src/modules/mail/transport.ts"
);

test("选 Resend 时，没配 API Key 就不算可发信", () => {
  const available = configureMail({
    provider: "resend",
    smtpUrl: "smtp://user:pass@localhost:2525",
    resendApiKey: "",
    from: "",
    logToConsole: false,
  });

  assert.equal(available, false, "选了 Resend 就不能拿 SMTP 凭据顶替");
  assert.equal(mailConfigured(), false);
});

test("选 SMTP 时，只有 Resend Key 也不算可发信", () => {
  const available = configureMail({
    provider: "smtp",
    smtpUrl: "",
    resendApiKey: "re_placeholder_key",
    from: "",
    logToConsole: false,
  });

  assert.equal(available, false, "选了 SMTP 就不能拿 Resend Key 顶替");
});

test("没配凭据时落到进程内信箱，不抛错也不真发信", async () => {
  configureMail({
    provider: "resend",
    smtpUrl: "",
    resendApiKey: "",
    from: "",
    logToConsole: true,
  });

  const before = sentMails().length;
  const sent = await sendMail({
    to: "provider@test.invalid",
    subject: "通道测试",
    text: "只进信箱",
  });

  assert.equal(sent, true, "开发期没有凭据时应走信箱并算成功");
  assert.equal(sentMails().length, before + 1);
  assert.equal(sentMails().at(-1).to, "provider@test.invalid");
});

test("换通道不用清另一条通道的凭据", () => {
  const withSmtp = configureMail({
    provider: "smtp",
    smtpUrl: "smtp://user:pass@localhost:2525",
    resendApiKey: "re_placeholder_key",
    from: "",
    logToConsole: false,
  });
  assert.equal(withSmtp, true);

  const withResend = configureMail({
    provider: "resend",
    smtpUrl: "smtp://user:pass@localhost:2525",
    resendApiKey: "re_placeholder_key",
    from: "",
    logToConsole: false,
  });
  assert.equal(withResend, true, "两套凭据都在时，切换通道应立即生效");
});
