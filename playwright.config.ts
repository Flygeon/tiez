import { defineConfig, devices } from "@playwright/test";

/** 端到端测试：起 dev 环境（API 9179 + Vite 9178），浏览器走 Vite 代理访问同源 /api */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: "http://127.0.0.1:9178",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:9178",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
