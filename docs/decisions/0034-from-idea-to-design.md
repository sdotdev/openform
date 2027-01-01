# 0034: From an idea to a design

**Date:** 28 December 2026. **Status:** decided. The press that writes a design is gone: see 0051.

An agent in a chat was told nothing about openform, so it could only answer with text.

## Decision

- **openform's own words go ahead of the first request after every opening of a session**, however it was opened, except that a session that goes on and was already given the same words is not given them again, which would cost their tokens twice. They say what openform is, ask for questions first, and give the two blocks below. The chat shows the user's words, with all of openform's words folded under them. Nothing is sent out of sight.
- **An agent hands over data in a fenced `openform` block**: questions (at most 7, drawn one at a time, always with "I don't know, choose for me") or a first design (requirements, parts with pins, wires, part code).
- **A block is untrusted.** It is checked whole, with limits. One that is not exactly right is not used: the chat says so in one line, keeps the text folded away, and offers to send the agent the place and the reason.
- **Only the user's press writes a design**: all records in one change, then the shapes through the CAD worker (0018), then a note at the end of the brief. The user can leave parts out first. "Take it all out again" removes them, and asks again when something was changed since. Words added to the brief since are kept.
- **What a sketch does not know stays unknown.** Weights, volts, currents and places carry "in a first sketch by ..., nobody has checked it". No price is taken.

This needs no change to the contracts, the core or the adapters.

## Tried on 28 December

Fresh agents that knew only the briefing and "I want to make a macropad" (Claude Haiku and Sonnet, three each):

- **First reply:** 6 of 6 questions blocks were read.
- **Design,** after the same made-up answers: 5 of 6 were read. All 9 shapes in those 5 built in the CAD engine. The one refused had a part name over 60 letters, and the briefing now states the limits. It was not run again.

Codex, which S uses, has not been tried. A block that was read says nothing about whether the design is any good.

## Limits

- The records are signed as the user's, because the user pressed the button. Requirements have no field for who proposed them. The brief's note and the reasons on unknown figures say it.
- openform can draw wiring records only once it has a wiring tab.
- Tried in the app with a stand-in core and a made-up reply.

## Added later: a design that leaves parts out

A real AI wrote no shape for a lamp's head and flag. openform added the design, and the model showed half a lamp without a word.

- **A piece is drawn only with a shape and a place.** The briefing asks for both for everything that can be seen. A bought part gets a plain shape of its usual size, is marked `bought`, and is not printed.
- **An incomplete design goes back to the agent by itself,** at most twice in a row, and not over anything that the user has begun to write. After that the card names what is missing.
- **The model and the tool `check` name what is not drawn,** also for a project that was changed by hand.
- **A design that names a part the project has draws it** and places its pieces that stand nowhere. It changes nothing else.
