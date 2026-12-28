# Build plan

One phase per session. Commit after each, and do not start the next until I have looked.

0. **Audit, no code changes.** Read the app. Report the build tool, path aliases, components.json, existing components, theme files and what the Tauri content security policy allows. For each screenshot, say which data and commands already exist and which do not. Then wait.
1. **Foundation.** Theme tokens, font, components.json with the `@kokonutui` registry, shadcn primitives. Add a `/ui` dev page showing every component in both themes.
2. **Shell.** Project tabs, header, chat on the left, project views on the right.
3. **Home.** Composer, recent projects, empty state.
4. **Chat.** assistant-ui thread connected to the existing agent events through its external store runtime. Composer, plan, approval, mention a part.
5. **Views.** Brief, 3D model (keep the existing viewer), code and files.
6. **Later, only if the features exist.** Circuit, shortcuts, build and flash.

A phase is done when: it type-checks and builds, it runs in `tauri dev`, both themes work, and you have shown me screenshots beside the reference ones with any differences listed.

## KokonutUI

In components.json:

    "registries": { "@kokonutui": "https://kokonutui.com/r/{name}.json" }

Then:

    npx shadcn@latest add @kokonutui/ai-composer @kokonutui/ai-plan @kokonutui/ai-tool-approval @kokonutui/ai-file-tree @kokonutui/empty-state

## assistant-ui

    npx shadcn@latest add @assistant-ui/thread

## ElevenLabs UI (only when a screen needs one)

    npx @elevenlabs/cli@latest components add <name>

Use the package manager the project already uses. Check each library's current docs before running these.
