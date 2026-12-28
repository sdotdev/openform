# Phase 0 audit

No app code was changed. Read at the head of PR 147 (`546907e`), which is due on `main` before any phase of this work. PR 152 (wiring) and PR 151 (interview) are due after it and before phase 1 is merged. Package and registry facts were checked on 28 December 2026.

## The app today

| What | Now |
| --- | --- |
| Build | Vite 8.4, React 19.3, TypeScript, Tauri 2.13, pnpm 10.28 workspace |
| Styling | Tailwind 4.3 already, through `@tailwindcss/vite` |
| Path aliases | None. The shadcn CLI needs `@/`, so phase 1 adds it |
| components.json | None in the app. One in `trials/0.6-look/app` (`base-nova`), which the app does not use |
| Components | `packages/ui`: button, command (cmdk), dialog, input, input-group, label, status, textarea, drawing marks, theme. Already on Base UI |
| Theme files | `packages/ui/src/tokens.css`, `styles.css`, `variants.css`; agents' colours in `packages/crew`. Contrast is tested |
| Fonts | Instrument Sans and IBM Plex Mono, bundled. Geist is `@fontsource-variable/geist` 6.0.1 (OFL-1.1) |
| Layout | Dockview panels: Brief, Parts, Materials, Buy, Team, Model, beside the chat |
| 3D | Own Three.js view (`apps/desktop/src/twin`), with explode and cut |
| Window | 1280 x 800, smallest 720 x 480. The design has no small layout |

### Content security policy

    default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' ipc: http://ipc.localhost

There is no `style-src`, `img-src` or `font-src`, so all three are `'self'`. This blocks:

- `<style>` tags added while running. `ai-composer`, `ai-plan`, `ai-tool-approval` and `empty-state` use motion's `popLayout`, which adds one.
- `data:` and `blob:` images. `ai-composer` draws a mask with a `data:` image and previews attached pictures.
- Anything from a CDN.

Styles that React or motion set on an element are allowed.

## Libraries

| Item | Finding |
| --- | --- |
| KokonutUI, five items | They declare only `lucide-react`, `motion`, `@base-ui/react`. No Radix. They use `zinc-*` and other palette classes (50 to 90 each), to be replaced with tokens |
| `ai-tool-approval` | Has a "Don't ask again" box. It has to be removed (UI rules) |
| assistant-ui | **Use `https://r.assistant-ui.com/base/thread.json`, not `@assistant-ui/thread`** if that alias resolves to the plain URL: the plain one adds `radix-ui`. The `base/` one does not |
| assistant-ui packages | `@assistant-ui/react`, `@assistant-ui/react-markdown`, `remark-gfm`, `tw-shimmer` |
| `@/lib/utils` | The project already uses the `cn` package. Point the alias at it rather than add `clsx` and `tailwind-merge`, if the registry files allow |
| Reduced motion | The KokonutUI files do not ask about it. One `MotionConfig reducedMotion="user"` at the root covers motion |
| ElevenLabs UI | No screen needs it |

## Each screenshot: what exists

"Yes" means a command or event already gives the data.

| Screenshot | Exists | Does not exist |
| --- | --- | --- |
| 01 Connect AI | `read_connections`, `sign_in`, `check_connection`, `choose_connection` | A "done once" flag (small, in the screen) |
| 02 Home, empty | `create_project`, `open_project`, `pick_folder`, the desk arm example (147) | Opening a CAD file from here, `+` a file and `@` in the composer, choosing the agent before there is a project |
| 03 Home | Up to 5 recent folders and names | Status line, picture and time for each project |
| 04 Questions | Brief as free text, requirements, the interview's logic (151) | Brief rows (keys, extra, connects by), the drawing with sizes |
| 05 Plan | Tasks of a run, `start_run` | A plan event from a chat turn |
| 06 Agents working | Tool events, `agent.joined`, `cursor.pointed`, explode, part sizes | Nothing major |
| 07 Approval | `approval.requested` with command, folder, reason, hosts, files, extra access; `answer` | "Internet: not needed". An absent answer means "not stated" and must say so |
| 08 Test | Simulated run, fit check, saved results | Pressing a key on the model to see what Windows gets |
| 09, 10 Clash and fix | Clash check, measured sizes, try and compare a fix | Nothing major |
| 11 Shortcuts | Nothing | All of it |
| 12 Build | Parts, weight, offers and prices, STEP, STL, 3MF and GLB export, wiring (152) | Flashing, "board plugged in", the numbered exploded drawing |
| 13 Agent crash | `connection.closed`, session trouble, `resume_session` | Carrying a conversation to another program. "Nothing was half-changed" cannot be promised |
| Circuit | Wiring on PR 152 | The drawing in this exact form, until 152 is read |
| Code and files | Reading saved results | Listing and reading project files |
| Mention a part | The list of parts | Sending a part as context |
| Light theme | Both themes | See question 2 |
| Project tabs | One open project | Several open at once in the screen |

## Where the features without a picture would live (proposal)

| Feature | Place |
| --- | --- |
| Parts, Buy, export | Build |
| Materials, learning mode, clash and fix | 3D model |
| Team and runs | Behind the three characters at the top right |
| Saved results and history | Beside the run |
| Requirements | Brief |
| Engines, licences, storage, connections | Settings |
| Changes set aside, read only, save problems | A notice above the view, as now |

## Questions before phase 1 and 2

1. **Where do components go?** The rules name `components/ui/`, `kokonutui/`, `assistant-ui/`, `openform/` and `features/<name>/`. Proposal: shadcn primitives stay in `packages/ui`, the rest and `features/` go in `apps/desktop/src`.
2. **Orange in the light theme.** `#f2914a` on white is about 2.3 to 1. Text needs 4.5 and focus rings need 3, and the app's tests check this. Proposal: keep `#f2914a` for fills with dark text, and add a darker orange for orange text and rings in light.
3. **Content security policy.** Proposal: add `img-src 'self' data: blob:`, and remove `popLayout` from the registry files rather than allow inline styles. The second is an edit the rules do not list.
4. **"Ask before every command."** A crew run already asks once for a named set of commands for that run. Proposal: keep that, because it is how the crew works today.
5. **Docked panels.** The design has fixed tabs. Proposal: remove Dockview, which means panels can no longer be moved or split.
6. **The features without a picture.** Is the table above right?
7. **Missing data.** Proposal: the screen shows an empty state for what the second column lists, and Shortcuts, flashing and project tabs wait until the feature exists.
