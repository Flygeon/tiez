import { useState } from "react";
import { Shell, type ScreenKey } from "./shell";
import { CapabilitiesScreen } from "./screens/capabilities";
import { ComposeScreen } from "./screens/compose";
import { HomeRail, HomeScreen } from "./screens/home";
import { TopicRail, TopicScreen } from "./screens/topic";

export default function App() {
  const [screen] = useState<ScreenKey>(() => {
    const key = new URLSearchParams(window.location.search).get("screen");
    if (key === "topic" || key === "compose" || key === "capabilities") return key;
    return "home";
  });

  const navKey = screen === "capabilities" ? "capabilities" : "all";
  const rail = screen === "home" ? <HomeRail /> : screen === "topic" ? <TopicRail /> : undefined;

  return (
    <Shell screen={screen} activeNav={navKey} rail={rail}>
      {screen === "home" ? <HomeScreen /> : null}
      {screen === "topic" ? <TopicScreen /> : null}
      {screen === "compose" ? <ComposeScreen /> : null}
      {screen === "capabilities" ? <CapabilitiesScreen /> : null}
    </Shell>
  );
}
