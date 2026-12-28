import { ThemeProvider } from "@openform/ui";
import { TooltipProvider } from "@openform/ui/components/tooltip";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource/ibm-plex-mono";
import "./app.css";
import { App } from "./App";
import { Boundary } from "./Boundary";
import { Projects } from "./projects";
import { Session } from "./session";
import { desk, listen, onBatch, onWindowClosing, pickFolder, projectsFolder, send } from "./transport";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has lost its root element");

const projects = new Projects(() => new Session(send));
void onWindowClosing(() => projects.mayClose());
// Before anything can be opened, so that no event comes too early to be heard.
void listen();
// Loaded on its own, because it brings the engines' code.
void import("./checks/serve").then(({ serveQuestions, windowChecks }) => serveQuestions(desk, send, windowChecks()));

// The component page is for development and the browser tests. Release builds
// leave it out.
const UiPage =
  (import.meta.env.DEV || import.meta.env.MODE === "e2e") && location.hash === "#ui"
    ? lazy(async () => ({ default: (await import("./features/ui-page/UiPage")).UiPage }))
    : undefined;

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <TooltipProvider>
        {UiPage ? (
          <Suspense fallback={null}>
            <UiPage />
          </Suspense>
        ) : (
          <Boundary projects={projects}>
            <App
              projects={projects}
              ask={send}
              onBatch={onBatch}
              pickFolder={pickFolder}
              projectsFolder={projectsFolder}
            />
          </Boundary>
        )}
      </TooltipProvider>
    </ThemeProvider>
  </StrictMode>,
);

// Set by smoke.mjs alone, so every other build leaves this out.
const folder: string | undefined = import.meta.env.VITE_SMOKE_FOLDER;
if (folder) void import("./smoke").then(({ showLiveEvents }) => showLiveEvents(folder));
