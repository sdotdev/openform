# 0050: The build guide

Date: 2026-12-28

## What

Under Build, "Guide" shows how to put the product together, one step at a time: a picture of the product up to that step with the new pieces lit, one sentence, and the rest folded (parts and tools, more words, the user's note and photo).

A step is `steps/<id>.json` in the project folder. An agent writes it with its own file tools, with the skill "guide", or the user does. openform only reads it. It is not a project record: nothing else refers to it, and a bad file costs only that step.

## What openform says itself

- **Gaps.** Ids that are not in the product, a circle in the order, pieces, wires and counted parts that no step puts in, and more of a part than the product has. The `check` tool gives the same to an agent.
- **Cautions** for hot tools, blades, lithium cells and mains voltage, from the names of tools and parts and the volts of pins. They stand whatever the writer wrote. They are words alone, so they can miss one.
- That **nobody has checked** that the steps are right or safe.

## What is the user's

Ticks, notes and photos are kept in openform's own folder, outside the project, so that no agent can tick a step by writing a file in the project. A tick holds the step's fingerprint, and a step that changed after it says so. The price: they do not travel with a copy of the project.

A photo is drawn anew by the screen, at most 1,200 pixels, and the core drops EXIF, XMP and Photoshop data before it keeps it, as Safari's canvas adds EXIF to its own JPEGs. The guide says only that a step has a photo, and the screen reads it when that step is shown.

## Not in it

Editing a step's words in the view, drawn diagrams, video, and steps written by openform without an agent. A crew agent that works in its own copy does not bring steps back; an agent in the chat does.

## What it is modelled on

The step of iFixit and Dozuki guides (one action, its parts and tools, a caution, a check before going on) and the picture of building kits (what is there, with what is new lit).
