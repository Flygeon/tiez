import type { ShopEffect } from "@tiez/shared";

/** 商品效果的人话名称与适用对象；加新效果时与后端购买分支一起改 */
export const SHOP_EFFECT_LABELS: Record<ShopEffect, string> = {
  thread_highlight: "主题高亮",
  redemption_code: "兑换码",
  invitation_code: "邀请码",
};

/** 需要选一个主题才能买的效果 */
export const THREAD_EFFECTS: ReadonlySet<ShopEffect> = new Set(["thread_highlight"]);
