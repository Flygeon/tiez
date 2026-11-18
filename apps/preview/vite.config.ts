import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
    port: 5199,
    host: "0.0.0.0",
    allowedHosts: ["dsh.flygeon.top", "dev.flygeon.top", ".flygeon.top"],
  },
});
