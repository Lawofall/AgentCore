import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ZOOM_DEFAULT, applyFontSize, applyZoom } from "./lib/appearance";
import { isNativeRuntime } from "./lib/capabilities";
import { initScrollReveal } from "./lib/scrollReveal";
import { applyTheme } from "./lib/theme";
import { readNarrowViewport } from "./lib/useNarrowLayout";
import { useUIStore } from "./stores/ui";
import "./styles/globals.css";

initScrollReveal();
// Apply persisted theme / type scale / zoom before the first paint
// (the store reads the saved choice from localStorage on creation).
applyTheme(
  isNativeRuntime() || readNarrowViewport()
    ? "light"
    : useUIStore.getState().theme,
);
applyFontSize(useUIStore.getState().fontSize);
applyZoom(
  isNativeRuntime() || readNarrowViewport()
    ? ZOOM_DEFAULT
    : useUIStore.getState().zoom,
);

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Root element #root not found");

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
