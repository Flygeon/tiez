import { z } from "zod";

/** 账号相关的输入契约，校验规则只在此处定义，避免注册与改资料前后不一致 */

/** 用户名出现在 /u/:handle 与 @提及里，只允许字母数字下划线，避免到处编码与歧义 */
const handleRule = z
  .string()
  .trim()
  .min(3, "用户名至少 3 个字符")
  .max(32, "用户名最多 32 个字符")
  .regex(/^[a-zA-Z0-9_]+$/, "用户名只能包含字母、数字与下划线");

/** 显示名允许中文空格 emoji，禁止控制字符，字符类里用转义写法避免源码出现不可见字节 */
const displayNameRule = z
  .string()
  .trim()
  .min(1, "显示名不能为空")
  .max(64, "显示名最多 64 个字符")
  .regex(/^[^\u0000-\u001F\u007F]+$/, "显示名不能包含控制字符");

/** 密码只设长度下限不设复杂度，上限 128 以免 argon2 被超长输入拖垮 */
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
  /** 仅邀请模式需要邀请码；不设 min(1)，空串与不传是两件事 */
  inviteCode: z.string().trim().max(40, "邀请码格式不正确").optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;

/** identifier 可传用户名或邮箱；密码不套注册规则，避免把注册规则泄漏成探测信号 */
export const loginSchema = z.object({
  identifier: z.string().trim().min(1, "请输入用户名或邮箱").max(254),
  password: z.string().min(1, "请输入密码").max(128),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const updateProfileSchema = z
  .object({
    displayName: displayNameRule.optional(),
    bio: z.string().trim().max(500, "简介最多 500 个字符").optional(),
    // 能否改名由 user.handleChangeEnabled 决定，schema 只校验形状，不读库
    handle: handleRule.optional(),
    // null = 清空头像；上传头像直接写库，走到这里的是外链
    avatarUrl: z.string().trim().max(500, "头像地址最多 500 个字符").nullable().optional(),
    emailNotify: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.displayName !== undefined ||
      value.bio !== undefined ||
      value.handle !== undefined ||
      value.avatarUrl !== undefined ||
      value.emailNotify !== undefined,
    { message: "没有要修改的字段" },
  );

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "请输入当前密码"),
  newPassword: passwordRule,
});

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** 找回密码第一步只收邮箱，不校验是否注册过，否则等于账号枚举接口 */
export const forgotPasswordSchema = z.object({
  email: emailRule,
});

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

/** 找回密码第二步用邮件令牌换新密码，密码规则与注册一致 */
export const resetPasswordSchema = z.object({
  token: z.string().trim().min(1, "链接不完整，请重新申请").max(200),
  password: passwordRule,
});

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** 6 位数字验证码：邮箱验证与改邮箱共用同一条规则 */
const emailCodeRule = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "验证码是 6 位数字");

/** 验证邮箱：验证码来自邮件，输码的人必须已登录。 */
export const verifyEmailSchema = z.object({
  code: emailCodeRule,
});

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

/** 改邮箱第一步：只要新地址，验证码会发到那里 */
export const emailChangeSchema = z.object({
  email: emailRule,
});

export type EmailChangeInput = z.infer<typeof emailChangeSchema>;

/** 改邮箱：第二步，用发到新地址的 6 位验证码核销。 */
export const confirmEmailChangeSchema = z.object({
  code: emailCodeRule,
});

export type ConfirmEmailChangeInput = z.infer<typeof confirmEmailChangeSchema>;

/** 给无密码账号设密码，下限 8：这一步防的是账号闲置，不是弱口令 */
export const setPasswordSchema = z.object({
  newPassword: z.string().min(8, "密码至少 8 个字符").max(128, "密码最多 128 个字符"),
});

export type SetPasswordInput = z.infer<typeof setPasswordSchema>;
