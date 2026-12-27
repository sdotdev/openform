# Brainstorm, 27 December 2026

## The idea in one line
Your product runs before it exists.

## Decided by the owner
- The focus is the whole loop: idea or import, design, simulate, fix, build.
- Full desktop app, built in large runs that are actually tested, not tiny steps.
- Inspiration: Claude Code and its artifacts, T3 Code for the look and agent handling.
- Very good onboarding with demo products to explore at the start.
- In-app CAD viewing and electronics simulation where parts really move (a motor moves the physical thing).
- Visual cursor agents like HeyClicky and Grok Bot, with Grok Bot's flat 3D effect. They show where they work, talk to each other, and form a team with a hierarchy.
- Agents can use any connected AI, chosen by usage limits and what each model is good at.
- People can use their own skills.
- A CAD designer can import their work, get the electronics done, learn a little, and end with the whole thing made.
- Personal projects are fine. Packaging and store boxes are optional.
- Integrations are wanted, probably later.

The owner agreed the headline matches their vision and that electronics-focused tools such as Velxio do not cover the whole loop they want.

## What makes it different (proposed)
A list of features is not enough: Claude 3D Builds covers CAD, Flux covers hardware agents, HeyClicky and Grok Bot cover cursor and team agents. The difference to aim for is one living twin: firmware, circuit and the user's own 3D parts running together, agents fixing what breaks, and later a comparison with the real board. Shareable, remixable twins could build a community.

A correction made during the discussion: Velxio says it already runs firmware against circuits and 3D robots with an AI agent. We saw no design of the user's own enclosure, clash finding against it, or real-versus-twin comparison. These are its own claims, not tested by us.

## Still open
- Whether the sketched characters and movement feel right.
- The owner has not said "go" on the first build run.
- Assumed unless changed: macOS first for hands-on testing, Apache-2.0 licence.
- How Claude may be connected (see the stack document).

## Proposed first build run
1. Desktop app with onboarding and a demo desk arm.
2. A live twin: firmware on a simulated board moves the arm in 3D and catches a clash.
3. Import your own CAD file (STL first, then STEP).
4. Claude as the first real agent with crew cursors, then Codex.

Built and tested in a Linux cloud container, with macOS and Windows builds through CI. Live Claude and Codex connections need checking on the owner's computer. Physical fit needs real parts.
