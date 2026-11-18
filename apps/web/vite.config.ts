import { fileURLToPath, URL } from "node:url";
import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

/**
 * 设计系统的别名必须排在包根别名之前：styles.css 是子路径，包根别名先匹配的话
 * 会把它解析到 src/styles.css（不存在）。顺序错了只会得到一个看起来很像的报错。
 *
 * react / react-dom 不需要手写别名 —— @preact/preset-vite 默认 reactAliasesEnabled: true，
 * 已经把两者指向 preact/compat。手写一遍反而会在解析顺序上和它打架。
 */
export default defineConfig({
  plugins: [preact(), tailwindcss()],
  resolve: {
    alias: [
      {
        find: "@flygeon/design-system/styles.css",
        replacement: fileURLToPath(
          new URL("../../packages/design-system/src/styles/fds.css", import.meta.url),
        ),
      },
      {
        find: "@flygeon/design-system",
        replacement: fileURLToPath(
          new URL("../../packages/design-system/src", import.meta.url),
        ),
      },
      { find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) },
    ],
  },
  server: {
    port: 9178,
    host: "0.0.0.0",
    strictPort: false,
    // 反代部署时浏览器发来的 Host 是域名而不是 localhost，Vite 默认会拦掉这类请求。
    allowedHosts: ["dsh.flygeon.top", "dev.flygeon.top", ".flygeon.top"],
    watch: { usePolling: true, interval: 300 },
    /**
     * /api 转发到 API 进程，前端只写同源相对路径。
     * 走代理而不是写死 http://localhost:9179：浏览器发的是同源请求，
     * 不触发 CORS 预检，cookie 也是同站，域名叫 dev.flygeon.top 时同样成立。
     */
    proxy: {
      "/api": { target: "http://127.0.0.1:9179", changeOrigin: false },
    },
  },
});
