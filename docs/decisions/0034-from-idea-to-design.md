# 0034: From an idea to a design

**Date:** 28 December 2026. **Status:** decided.

An agent in a chat was told nothing about openform, so it could only answer with text.

## Decision

- **openform's own words go ahead of a session's first request**, and again after "Resume this session". They say what openform is, ask for questions first, and give the two blocks below. The chat shows the user's words, with all of openform's words folded under them. Nothing is sent out of sight.
- **An agent hands over data in a fenced `openform` block**: questions (at most 7, drawn one at a time, always with "I don't know, choose for me") or a first design (requirements, parts with pins, wires, part code).
- **A block is untrusted.** It is checked whole, with limits. One that is not exactly right is shown as the text that it is.
- **Only the user's press writes a design**: all records in one change, then the shapes through the CAD worker (0018), then a note at the end of the brief. "Take it all out again" removes them. Words added to the brief since are kept.
- **What a sketch does not know stays unknown.** Weights, volts, currents and places carry "in a first sketch by ..., nobody has checked it". No price is taken.

This needs no change to the contracts, the core or the adapters.

## Limits

- The records are signed as the user's, because the user pressed the button. Requirements have no field for who proposed them. The brief's note and the reasons on unknown figures say it.
- "Take it all out again" also removes what the user changed in those records since.
- openform can draw wiring records only once it has a wiring tab.
- Tried with a stand-in core and a made-up reply. Not yet with a real agent.
