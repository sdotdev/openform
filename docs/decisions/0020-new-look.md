# 0020: The new look, from the user's mockup

**Date:** 27 December 2026. **Status:** decided. The user sent the mockup and said yes to the screenshots.

## Decision

- **A start box.** The first screen asks what to make. The project's name and folder are filled in from the answer and can be changed.
- **Chat on the left, the product on the right.** The chat takes 36% and can be dragged. In a window narrower than 640 px it sits under the product.
- **Tabs instead of the four stages.** Every panel is a tab of one group. Panels can still be moved and split.
- **Dark charcoal with orange, and a light theme.** Instrument Sans and IBM Plex Mono, shipped with the app (`@fontsource-variable/instrument-sans` and `@fontsource/ibm-plex-mono`, both OFL-1.1). They replace Geist.
- **Nothing is made up.** Where openform cannot do a thing yet, the screen says so.

This replaces the layout and colour parts of the design in `docs/design.md`. Its rules on true values, words and movement stay.

## Why

The user found the old screens confusing. The mockup gives one place to say what is wanted and one place to look at it.

## What was not chosen

- **The mockup's own code.** It was a reference only: its replies and data are samples, and its 3D view draws all the time.

## What it costs

The blueprint grid, the frosted sheets, the question count on the Agents stage and the arm drawing are gone.

## What stays open

The Wiring and Code tabs, Settings as one dialog, and the other screens of the mockup follow in later changes.
