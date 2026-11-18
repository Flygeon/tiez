import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@flygeon/design-system";
import "@flygeon/design-system/styles.css";
import { App } from "./App";
import "./styles/app.css";

const host = document.getElementById("root");
if (!host) throw new Error("缺少挂载点 #root");

createRoot(host).render(
  <StrictMode>
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </StrictMode>,
);
