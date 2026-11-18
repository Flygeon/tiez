import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@flygeon/design-system";
import "@flygeon/design-system/styles.css";
import App from "./App";

const params = new URLSearchParams(window.location.search);
if (params.get("theme") === "dark") {
  document.documentElement.classList.add("dark");
}
if (params.get("theme") === "light") {
  document.documentElement.classList.remove("dark");
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider delayDuration={400} skipDelayDuration={100}>
      <App />
    </TooltipProvider>
  </StrictMode>,
);
