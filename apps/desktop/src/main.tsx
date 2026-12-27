import { ThemeProvider } from "@openform/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/instrument-sans";
import "@fontsource/ibm-plex-mono";
import "./app.css";
import { App } from "./App";
import { Boundary } from "./Boundary";
import { Session } from "./session";
import { listen, onBatch, onWindowClosing, pickFolder, projectsFolder, send } from "./transport";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has lost its root element");

const session = new Session(send);
void onWindowClosing(() => session.mayClose());
// Before anything can be opened, so that no event comes too early to be heard.
void listen();

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <Boundary session={session}>
        <App session={session} ask={send} onBatch={onBatch} pickFolder={pickFolder} projectsFolder={projectsFolder} />
      </Boundary>
    </ThemeProvider>
  </StrictMode>,
);

// Set by smoke.mjs alone, so every other build leaves this out.
const folder: string | undefined = import.meta.env.VITE_SMOKE_FOLDER;
if (folder) void import("./smoke").then(({ showLiveEvents }) => showLiveEvents(folder));
