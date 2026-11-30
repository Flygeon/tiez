import { expect, test } from "@playwright/test";

/**
 * 主流程端到端：注册 → 发主题 → 回复 → 主页能看到 → 排行榜与动态页能打开。
 * 依赖 db:migrate + db:seed（至少一个板块），注册模式为开放。
 */

const stamp = Date.now().toString(36);
const handle = `e2e_${stamp}`;
const password = "e2e-password-12345";
const title = `端到端测试主题 ${stamp}`;

test("注册、发帖、回复、查看主页", async ({ page }) => {
  await page.goto("/register");
  await page.locator("#handle").fill(handle);
  await page.locator("#displayName").fill(handle);
  await page.locator("#email").fill(`${handle}@test.invalid`);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "创建账号" }).click();
  await expect(page).not.toHaveURL(/\/register/);

  await page.goto("/new");
  await page.getByRole("combobox", { name: "板块" }).click();
  await page.getByRole("option").first().click();
  await page.locator("#title").fill(title);
  await page.getByRole("textbox", { name: "正文" }).fill("这是端到端测试写的正文，足够长。");
  await page.getByRole("button", { name: "发布" }).click();
  await expect(page).toHaveURL(/\/t\/\d+/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();

  const reply = page.locator("[data-reply-box]").getByRole("textbox");
  await reply.fill("端到端测试的第一条回复。");
  await page.locator("[data-reply-box]").getByRole("button", { name: "发布回复" }).click();
  await expect(page.locator("#floor-2")).toBeVisible();

  await page.goto(`/u/${handle}`);
  await expect(page.getByRole("heading", { name: handle })).toBeVisible();
  await expect(page.getByText(title)).toBeVisible();

  await page.goto("/leaderboard");
  await expect(page.getByRole("heading", { name: "排行榜" })).toBeVisible();

  await page.goto("/activity");
  await expect(page.getByRole("heading", { name: "动态" })).toBeVisible();
});

test("未登录访问首页与搜索", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "全部主题" })).toBeVisible();
  await page.keyboard.press("/");
  await page.keyboard.type("测试");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=/);
});
