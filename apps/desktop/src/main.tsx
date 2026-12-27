import { ThemeProvider } from "@openform/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./app.css";
import { App } from "./App";
import { Session } from "./session";
import { pickFolder, send } from "./transport";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has lost its root element");

const session = new Session(send);

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <App session={session} ask={send} pickFolder={pickFolder} />
    </ThemeProvider>
  </StrictMode>,
);
