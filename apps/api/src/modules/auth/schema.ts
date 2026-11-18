import { z } from "zod";

/**
 * 账号相关的输入契约。
 *
 * 校验规则集中在这里，路由层只管调用。同一个规则出现在两处时，
 * 迟早会出现「注册时通过、改资料时被拒」这种前后不一致。
 */

/**
 * 用户名（handle）。
 *
 * 它出现在 URL（/u/:handle）与 @提及里，所以只允许字母数字下划线：
 * 一旦允许中文或空格，/u/林 知远 这种链接就要到处编码，@提及也会歧义。
 * 长度下限 3 是为了让 @a 这种名字不至于成为骚扰工具。
 */
const handleRule = z
  .string()
  .trim()
  .min(3, "用户名至少 3 个字符")
  .max(32, "用户名最多 32 个字符")
  .regex(/^[a-zA-Z0-9_]+$/, "用户名只能包含字母、数字与下划线");

/**
 * 显示名。
 *
 * 允许中文、空格、emoji——这正是它存在的意义：handle 是标识，displayName 是给人看的。
 * 不允许控制字符与首尾空白，否则排序和搜索都会被看不见的东西影响。
 *
 * 控制字符用转义写法（\u0000-\u001F、\u007F）而不是把它们原样写进字符类：
 * 源码里出现真实的不可见字节会让 grep、diff、编辑器把它们当成二进制，
 * 一次「读一下这个文件」就会变成「这个文件打不开」。
 */
const displayNameRule = z
  .string()
  .trim()
  .min(1, "显示名不能为空")
  .max(64, "显示名最多 64 个字符")
  .regex(/^[^\u0000-\u001F\u007F]+$/, "显示名不能包含控制字符");

/**
 * 密码。
 *
 * 只设下限不设复杂度要求：强制大小写数字符号会把人逼向「Passw0rd!」这种
 * 更容易被字典命中的模式，NIST SP 800-63B 已经明确不建议。长度才是熵。
 * 上限 128 是因为 argon2 对超长输入没有必要，反而给了 DoS 的入口。
 */
const passwordRule = z
  .string()
  .min(10, "密码至少 10 个字符")
  .max(128, "密码最多 128 个字符");

const emailRule = z.string().trim().toLowerCase().email("邮箱格式不正确").max(254);

export const registerSchema = z.object({
  handle: handleRule,
  displayName: displayNameRule,
  email: emailRule,
  password: passwordRule,
  /**
   * 邀请码。只有站点处于「仅邀请」模式时才需要，其它模式忽略这个字段。
   *
   * 这里不设 min(1)：空串与不传要被当成不同的事（没填 vs 填了但填错），
   * 由 register 的流程决定该用哪句话回话。
   */
  inviteCode: z.string().trim().max(40, "邀请码格式不正确").optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;

/**
 * 登录。
 *
 * identifier 可以是 handle 或邮箱——用户不该被要求记住「我当初是用哪个注册的」。
 * 密码这里不套 passwordRule：登录不该因为「你输入的密码太短所以格式不对」
 * 而被拒，那是把注册规则泄漏成了攻击者的探测信号。长度交给哈希校验去判。
 */
export const loginSchema = z.object({
  identifier: z.string().trim().min(1, "请输入用户名或邮箱").max(254),
  password: z.string().min(1, "请输入密码").max(128),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const updateProfileSchema = z
  .object({
    displayName: displayNameRule.optional(),
    bio: z.string().trim().max(500, "简介最多 500 个字符").optional(),
    // 能不能改由站点设置 user.handleChangeEnabled 决定，这里只校验形状：
    // schema 拿不到设置，也不该为了拿设置去读一次库。
    handle: handleRule.optional(),
    // null = 交回自动选择。"没传" 与 "传了 null" 是两件事，所以不能用 default(null)。
    titleId: z.string().uuid("头衔不存在").nullable().optional(),
    // null = 清空头像。站内上传的头像由上传接口直接写库，走到这里的是外链。
    avatarUrl: z.string().trim().max(500, "头像地址最多 500 个字符").nullable().optional(),
  })
  .refine(
    (value) =>
      value.displayName !== undefined ||
      value.bio !== undefined ||
      value.handle !== undefined ||
      value.titleId !== undefined ||
      value.avatarUrl !== undefined,
    { message: "没有要修改的字段" },
  );

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "请输入当前密码"),
  newPassword: passwordRule,
});

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/**
 * 找回密码：第一步只收邮箱。
 *
 * 不校验「这个邮箱有没有注册过」——校验在这里等于给了一个账号枚举接口。
 * 有没有那一步在 service 里做，而且无论结果如何都回同一句话。
 */
export const forgotPasswordSchema = z.object({
  email: emailRule,
});

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

/**
 * 找回密码：第二步用邮件里的令牌换新密码。
 *
 * 密码规则与注册完全一致：找回密码是「重设」，不是「降级」。
 */
export const resetPasswordSchema = z.object({
  token: z.string().trim().min(1, "链接不完整，请重新申请").max(200),
  password: passwordRule,
});

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** 验证邮箱：令牌同样来自邮件。 */
export const verifyEmailSchema = z.object({
  token: z.string().trim().min(1, "链接不完整，请重新发送").max(200),
});

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

/**
 * 改邮箱：第一步，提交新地址。
 *
 * password 是可选的：账号可能根本没有密码（第三方登录建出来的那种），
 * 那种情况下的确认手段是「能收到旧邮箱与新邮箱的信」，不是密码。
 * 有没有密码由 service 判，schema 拿不到那一行。
 */
export const emailChangeSchema = z.object({
  email: emailRule,
  password: z.string().max(128, "密码最多 128 个字符").optional(),
});

export type EmailChangeInput = z.infer<typeof emailChangeSchema>;

/** 改邮箱：第二步，用邮件里的令牌核销。 */
export const confirmEmailChangeSchema = z.object({
  token: z.string().trim().min(1, "链接不完整，请重新申请").max(200),
});

export type ConfirmEmailChangeInput = z.infer<typeof confirmEmailChangeSchema>;

/**
 * 给「还没有密码」的账号设一个密码。
 *
 * 下限 8 而不是注册那边的 10：设密码这一步的对手是「账号闲置」，不是
 * 「用户选了弱口令」——太严会让人卡在设置页里出不去。上限同样是 128。
 */
export const setPasswordSchema = z.object({
  newPassword: z.string().min(8, "密码至少 8 个字符").max(128, "密码最多 128 个字符"),
});

export type SetPasswordInput = z.infer<typeof setPasswordSchema>;
