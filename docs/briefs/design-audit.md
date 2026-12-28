# Design phase briefs: look, feel and motion

The owner asked for this phase on 27 December 2026: a full audit of the interface, the experience and the animation, so that openform looks remarkable, stays simple and is easy to understand.

It is **Phase D**, outside the 0 to 6 order. It started the same day, runs beside the other phases, and is repeated after any phase that adds screens. Release (Phase 6) needs one full pass on the release build. It blocks no other work: a screen is audited as it stands on main.

The [Phase 1 rules](phase-1.md#rules-for-every-agent) apply.

## Who does what

The design lead audits, sets the drawing language and changes the look: `packages/ui/`, the screens in `apps/desktop/` and, until package 2.5 starts, `packages/crew/`. What a screen does stays with its owner. App shell keeps the approval, session, engine and storage screens of package 1.9, and applies the audit’s findings there itself. The design lead never approves its own work: the lead or a separate reviewer does. A new colour, type, spacing or motion value goes into the shared tokens first.

## The direction: a drawing that runs

The owner's reference is an animated mechanics diagram (a disc and a double pendulum on a sprung cart), to be taken into dark mode. The picture is someone else's work and is not stored here. What to take from it:

| In the reference | In openform |
| --- | --- |
| Thin, even lines on a plain ground | Hairlines and space separate things, with fewer boxes and filled cards |
| Flat grey bodies, solid black joints | Flat shaded parts with clear edges; pivots and pins drawn as marks |
| Dimension lines with arrowheads | Select a part and see its sizes, gaps and travel drawn on it |
| Short maths-style labels beside what they name | Mass, torque, angle and current sit on the part they belong to, with units |
| Gravity arrow, hatched ground, axes | A floor, a gravity arrow and axes, so the 3D view has a sense of place |
| A faint trail behind the moving bob | Trails that show where a part has just been |

On a dark ground the lines are light and the fills are dim greys. Colour still belongs only to the agents and to status. The light theme follows the same rules.

Limits:

- A label or a trail shows a real value from the project or the run. An unknown value says unknown. Nothing is drawn for decoration.
- Plain words come first. A symbol never stands alone: "Shoulder torque", not only a letter.
- The drawing style belongs to the product views. Forms, lists and settings stay ordinary and quiet.
- The interface is set in Instrument Sans, and sizes in IBM Plex Mono ([0020](../decisions/0020-new-look.md)). A maths style is only for symbols on the drawing, if D.2 shows it helps.

## Simple and understandable

Every screen must pass these:

1. A newcomer can say what the screen is for and what to do next within five seconds.
2. It has one main action.
3. Words are plain, and a term such as PWM or inertia is explained where it appears.
4. Detail appears on selection or on request, not all at once.
5. Empty, loading, error and unavailable states say what to do.

## Motion rules

- Movement explains something: what changed, where it went, or what is running now.
- Simulated parts move as the run says. Characters move only when an agent does something.
- Interface movement is 120 to 240 ms, eased, and can be interrupted. Durations and curves are shared tokens.
- Nothing loops while idle, and idle processor use stays under 1%.
- With reduced motion on, every movement has a still form that says the same, and trails become a drawn path.
- 60 frames a second on a mid-range laptop. Hidden panels do not draw.

## Order

| ID | Package | Done when |
| --- | --- | --- |
| D.1 | Audit every screen and movement | Five newcomer jobs are walked through with their steps and moments of doubt counted: make a project, add a requirement, give a part a material, run the arm and find the clash, answer an agent. Each screen and state is captured from the real app, in both themes, at 1280×800 and at the smallest window size, with a recording of each movement. Each finding has a picture, a reason, a severity and an owner. |
| D.2 | The direction, shown | Mock-ups of first launch, the workspace, the 3D and run view and the agent map, and a moving sketch of one run. The lead picks unless the owner has replied. |
| D.3 | Shared tokens and parts | Colour, line, font and motion tokens are in `packages/ui` with contrast tests, one written type and spacing scale in [design.md](../design.md) is what screens keep to, and no drawing part is left unused. Parts that only the 3D view draws live there. A joint mark comes when a screen needs one |
| D.4 | Fix the screens | Every blocker and major finding is fixed, in small pull requests that start with the 3D and run view and first launch |
| D.5 | Check it with fresh eyes | A separate reviewer passes new captures, the five jobs take fewer steps and doubts than in D.1, journeys 1 to 3 work by keyboard and with reduced motion, and the speed and idle limits are measured |
| D.6 | The owner's new design | Each screen of the [handoff](../openform-ui-handoff/) is held beside the app in both themes, with real data or an honest empty state. Its rules are met, every feature, warning and check of before can still be reached, and D.1's five jobs take fewer steps |
| D.7 | Simple, after the owner's own try on 28 December | Dark blue is the accent, and red, orange and green only mean danger, warning and good. Half the words, no raw text of a tool or skill in the chat, no scroll box in another, scrollbars that show on hover, rows that belong together stand together. The window has a title bar and menus of its own, and the command menu works. A project opens with the chat ready to type in. Any view can fill the space or stand in its own window. Boards, parts and materials are seen as pictures. The desk arm looks like a real product, and the characters move when they wait |

Whether the app looks good and makes sense is for a person to say. D.5 ends with a short list for the owner to try, and that item stays pending until they record it.

## Seen so far

From the builders' own screenshots on 27 December 2026. D.1 confirms these on the current build.

- The 3D view shows plain blocks with no floor, axes or sizes, above seven text buttons.
- The run panel is a column of text, with its problems separate from the parts they concern.
- First launch is two forms of equal weight, with no demo to try.
- Empty panels hold one grey sentence and offer no next step.
- On the agent map, long crossing lines and small labels hide who is doing what.
- Filled input boxes can read as disabled.
