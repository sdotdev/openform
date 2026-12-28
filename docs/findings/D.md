# Phase D: the audit of the look, the words and the movement

27 December 2026, on main at 51bd401 plus the repairs in the pull request that brings this file. Walked in a browser with the test core and the example desk arm, at 1280 × 800 and at the smallest window (720 × 480), dark and light. One reader did it, so the counts are not a test with newcomers. The first pass, on the old look, is [design-D1.md](design-D1.md).

## Where each package stands

| Package | Done? | What is missing |
| --- | --- | --- |
| D.1 audit | **Not fully** | The crew map is pictured with sample data and not recorded. Nothing was looked at in an installed build. |
| D.3 tokens and parts | **Yes** | As the lead set the line on 27 December: colour, line, font and motion tokens with contrast tests, a written [type and spacing scale](../design.md), and no unused drawing part. |
| D.4 fixes | **Not fully** | Finding 26 is App shell's. The demo project (finding 2) and the Team tab's new controls (finding 13) are not on main. |

## Five jobs as a newcomer

| Job | Steps now | Doubts at 1280 | Doubts at 720 × 480 | In the first pass |
| --- | --- | --- | --- | --- |
| Make a project | 2: write one sentence, Start making | 0, the folder is shown | 0 | 3 steps, 1 doubt |
| Add a requirement | 2: write it, Add (the Brief opens by itself) | 0 | 1: it is below the text box | 3 steps, 0 doubts |
| Give a part a material | 2: Materials, choose | 0 | 0 | 4 steps, 1 doubt |
| Run the arm and find the clash | 4: Model, Start, Show (the problems), Show in 3D (5 at 720 × 480, with Go to the run) | 0 after finding 18; before it, 1: where is the problem | 0 after finding 22 | 3 steps, 0 doubts with the four stages |
| Answer an agent | 1: read the card, press Deny or Allow | 0 | 1: the third choice is below Deny and the first two | 1 step, 0 doubts, sample data |

## Findings

**Major** stops or misleads a newcomer; **minor** slows or looks unfinished. Numbers 1 to 17 are from the first pass; those not listed are fixed.

| # | Screen | Finding and reason | Severity | Owner | State |
| --- | --- | --- | --- | --- | --- |
| 2 | First screen | No demo project to try | major | Foundation | Open, package 3.4 |
| 8 | 3D | A long path can leave the picture | minor | Design audit | Closed: Show all takes the whole path in |
| 9 | 3D | "no 3D shape yet" gave no next step | major | Design audit | Fixed: it names Parts |
| 13 | Team | Agents took five lines each in a narrow panel | major | Crew | Not checked again |
| 16 | Project | Reload sits beside Close as an equal action | minor | Design audit | Fixed: it is quieter, and stays in place |
| 18 | Run | After a run, the problems were under the model and out of sight: only a red mark on the timeline showed | major | Design audit | Fixed: "2 problems found" beside the run, with Show |
| 19 | Chat, smallest window | A question's third choice and its explanation were cut off inside a small scrolling card | major | Design audit | Fixed: the card is shown whole and the column scrolls |
| 20 | First screen | Two orange rings round the sentence while typing | minor | Design audit | Fixed: one |
| 21 | Dialogs | 100 ms, under the 120 ms of the motion rules, and the motion tokens were unused | minor | Design audit | Fixed: they use the tokens |
| 22 | Model, smallest window | The run is below the fold; with nothing to draw it was squeezed to a sliver | major | Design audit | Fixed: "Go to the run", and the run keeps its height |
| 23 | Chat, smallest window | With a question open, the request box needs a scroll | minor | Design audit | Left so: the question comes first, and covering part of it to keep the box in view would be worse |
| 24 | Chat | The brief showed its Markdown heading marks ("# Desk arm") | minor | Design audit | Fixed in the chat's bubble. The request box keeps the text as written, because it is what is sent |
| 25 | Chat | "install it first" does not say how | minor | App shell | Fixed: AI connections says how |
| 26 | Chat, a long question | The question to start OpenCode opens scrolled to its buttons, so its title and command are out of sight at 1280 × 800 ([picture](D/app-1280-dark.jpg)). A person can answer without having seen what is asked | major | App shell | Open |
| 27 | Team | After a session has done work, the tab still says "No agent has worked on this project yet" | major | Crew | Fixed: each chat stands there as one agent, with what it was asked and what it changed |
| 28 | Team | Tasks said "openform cannot run agents yet", which is no longer true | major | Design audit | Fixed |
| 29 | Chat | The "AI connections" button stands indented under "Start a session", out of line with the rest of the column | minor | App shell | Open |

## Pictures and movement

Each sheet holds the screens in the order of a first visit, ending with a run, the commands, Settings and an agent's question.

- [1280 × 800, dark](D/screens-1280-dark.jpg), [light](D/screens-1280-light.jpg)
- [720 × 480, dark](D/screens-720-dark.jpg), [light](D/screens-720-light.jpg)
- From the real app, with the tests' stand-in agent: a question to start, a question from the agent, the Team tab after it, the first screen with a recent project, a folder that is not there, Settings, Licences. [1280 dark](D/app-1280-dark.jpg), [light](D/app-1280-light.jpg), [720 dark](D/app-720-dark.jpg), [light](D/app-720-light.jpg)
- From the real app, AI connections: the chat column and Settings. [1280 dark](D/connections-1280-dark.jpg), [light](D/connections-1280-light.jpg), [720 dark](D/connections-720-dark.jpg), [light](D/connections-720-light.jpg)
- From the browser tests, with **sample data**, because the app cannot reach these yet: an engine asking to download, storage, remove everything, and the crew. [1280 dark](D/sample-1280-dark.jpg), [light](D/sample-1280-light.jpg), [720 dark](D/sample-720-dark.jpg), [light](D/sample-720-light.jpg)
- [Movement](D/movement.webm): start, run, show the problems, commands, Settings, theme

| What moves | How | Finding |
| --- | --- | --- |
| Dialogs and commands | 140 ms fade and zoom, from the tokens | Fine |
| Parts in a run, and their path | As the run says; draws only on change (tested) | Fine |
| Theme | At once | Fine |
| Crew characters and map | On events only; still with reduced motion | Not looked at again |

No new movement is proposed: nothing seen here would be explained better by it. Speed and idle use are measured again in D.5; the figures in the first pass are for the old look.

## Contrast

`packages/ui/tests/contrast.test.ts` checks text at 4.5 : 1 and field borders, the focus ring and now the drawing's lines at 3 : 1, in both themes; `packages/crew/tests/contrast.test.ts` checks the agents' colours. The tokens `--grid`, `--glass`, `--bevel` and `--motion-draw`, left unused by the redesign, are gone.

## Out of date in the brief

The brief still says the interface keeps Geist. Decision 0020 replaced it with Instrument Sans and IBM Plex Mono.
