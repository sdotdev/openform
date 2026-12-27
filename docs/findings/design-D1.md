# Design audit, D.1 first pass

27 December 2026, on main at 624826d. This is a first pass, not all of D.1: recordings and the smallest window size are still to do. Looked at in a browser with the test core at 1280 by 800, in dark. Light was compared after the first changes. Not yet covered: full screen, the installed app, and screens not on main (sessions, engine consent, storage).

Severity: **major** stops or misleads a newcomer; **minor** slows or looks unfinished.

| # | Screen | Finding | Severity | State |
| --- | --- | --- | --- | --- |
| 1 | First screen | Two forms of equal weight and nothing that shows what openform does | major | Fixed: a drawing beside the forms, and Create leads |
| 2 | First screen | No demo project to try | major | Open, package 3.4 |
| 3 | All | Filled fields look disabled | minor | Fixed |
| 4 | All | The open tab is told apart by shade alone | minor | Fixed: underlined |
| 5 | 3D | No sizes and no sense of up | major | Fixed: overall sizes and gravity |
| 6 | 3D, Run | Where a part moved cannot be seen after it moves | major | Fixed: its path stays until Reset or a change to the records, which ends the run |
| 7 | 3D | Seven text buttons compete with the view | minor | Fixed: icons with names |
| 8 | 3D | A long path can leave the picture | minor | Open |
| 9 | 3D | "no shape yet" on most pieces gives no next step | major | Open, with the CAD import |
| 10 | 3D | A clash is a tint and a sentence, with no size of the overlap | major | Open, package 3.2 |
| 11 | Run | A column of text; a problem is not linked to its part | major | Fixed: a timeline, and each problem names its parts |
| 12 | Run | "What this simulation leaves out" pushes readings off screen | minor | Fixed: it comes last |
| 13 | Agents | In a narrow panel, each agent takes five lines and the list hides who is waiting | major | Open |
| 14 | Materials | Weight, list, assignment, weighing and library in one long scroll | major | Open |
| 15 | Tasks, Parts | Empty states say openform cannot run agents, with no other step | minor | Open |
| 16 | Project | Reload sits beside Close as an equal action | minor | Open: move to the palette |
| 17 | Project | Eight tabs in three groups, with no order to the work; the owner found it confusing | major | Fixed: four stages |

## Movement

| What moves | Now | Finding |
| --- | --- | --- |
| Dialogs and palette | 100 ms fade and zoom | Fine |
| Parts in a run | As the run says | Fine; draws only on change (tested) |
| Crew characters and handovers | On events only; still with reduced motion | Fine; check again with real agents |
| Crew map pan and zoom | 180 ms | Should use the shared tokens |
| Theme change | Instant | Fine |
| First screen drawing | New: once, 900 ms | Still with reduced motion |

## Five jobs as a newcomer

| Job | Steps | Doubts |
| --- | --- | --- |
| Make a project | Name, folder, Create | What folder to choose, if typing a path |
| Add a requirement | Type, priority, Add | None |
| Give a part a material | Open Materials, scroll to "What the parts are made of", choose | Finding it below the list |
| Run the arm and find a clash | Open Run, Start, open 3D | Fixed by the Test stage, which shows both, and by naming the parts |
| Answer an agent | Not possible on main | Comes with 1.9 |

## Five jobs again, after the four stages

27 December 2026, on main at bce840c. Counted by walking the screens in a browser with the test core. This is one reader's count, not a test with newcomers.

| Job | Steps | Doubts before | Doubts now |
| --- | --- | --- | --- |
| Make a project | Name, folder, Create | 1: which folder | 1: unchanged |
| Add a requirement | Type, priority, Add | 0 | 0 |
| Give a part a material | Build, Materials, scroll to "What the parts are made of", choose | 1: it is below the list | 1: unchanged |
| Run the arm and find a clash | Test, Start, "Show in 3D" | 2: where is 3D, which part | 0 |
| Answer an agent | "Agents, 1 question", read, Deny or Allow | not possible on main | 0, with sample data |

What was left, the folder question and Materials as one long scroll, is changed with this note: the folder is filled in from the name (`openform` in the home folder, because the documents folder is often copied to a cloud while programs work in it), "What the parts are made of" comes right after the weight, and weighing and datasheets are folded away until asked for.

## At rest and scrolling, on Linux

A release build of the app from main, on a 4-core virtual machine under `xvfb`, so without a graphics card. CPU is all of the app's processes over 30 seconds, as a share of one core.

| Screen at rest | CPU |
| --- | --- |
| First screen | 0.03% or less |
| Plan | 0.03% |
| Build | 0.03% or less |

Scrolling the Materials panel for 240 frames: 95 of 100 frames took 11 ms or less, and none over 17 ms, with the frosted sheets as they are. Without a graphics card there is no screen refresh to hold to, so this shows that nothing is slow, not how it looks on a real screen. The blur can stay.

Not measured: a packaged install, a real graphics card, macOS and Windows.
