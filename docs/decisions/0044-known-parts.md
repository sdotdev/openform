# 0044: Parts that openform knows

28 December 2026. **Status:** proposed. The library and the work by hand are built. It is package 2.14.

## The gap

A design from the chat, or a part that is added by hand, had pins with names of its own, no figures and no model. The simulation then knew neither the board nor the button, so such a design could never run.

## Decision

- **A small library in the app, `packages/library`.** Each entry is a complete part record: pins with the ids that the simulation's model reads, volts and amps, settings, a weight, and the code of a simple shape. It needs no network and no account.
- **Every figure names its document, its address, how it is printed there and the day it was read.** What no document gives stays unknown with the reason. One figure is an estimate because a run needs it: from which voltage the signal of an SG90 counts as high. It says so.
- **One exact product for each entry,** such as "Omron B3F-1000", because "a button" has no datasheet. The SG90 is the exception. Many makers sell one under that name, so its figures are from two datasheets, and it says so.
- **Shapes are drawn by us** from published dimensions, as part code that the user can change. No maker's CAD file is copied. The places of the Uno's pins are from KiCad's footprint (CC-BY-SA 4.0 with KiCad's exception for use in designs), named in the record.
- **A record is a copy.** Once it is in a project it belongs to the user, and a later change to the library does not reach it.
- **Pressing Add again gives more pieces of the same part,** as long as it is unchanged. Another resistance is another part.

## What we leave out on purpose

- **Pins that would mislead.** GPIO 35 to 37 of the ESP32-S3 board are on its header, and the memory of the N16R8 version uses them. The simulation would run a design that wires them, and the real board would not. So the record does not have them.
- **Prices and shops.** That is the Buy tab.

## What it already finds

An SG90 on the 5 V pin of an Uno that is powered over USB gets a warning: the servo can take 600 mA, and the fuse of the board lets 500 mA through. That follows from the makers' figures alone.

## Placing and moving by hand

Under a piece that is picked in the model are "Place and turn it" and "What holds it, and how it moves".

- **The figures are its middle and its underside,** because nobody knows where the zero point of a part is. "Put it on top of" lets it down until it stands on what is under it there, so a servo stands on the board and not at the height of the USB socket. On a slope that is a little too high, and never too low.
- **What hangs on a piece comes along,** with the lines that it turns about.
- **On a motor that openform knows, one choice is enough.** The library says where its shaft is. The rest follows: the line, the ends, and that the servo stands in its middle as drawn. All of it can be changed. No datasheet says which way round an SG90 goes, so the screen says that too and has "The other way round".
- **A slider shows the movement before anything is saved.** The picture says that nothing is changed.
- **Each press is one change to the project,** and the last one can be undone, unless somebody changed the same piece since.

It is not a way to draw an assembly by dragging, and it does not check whether pieces are inside each other. "Check fit" and a run do that.

## In the chat

An agent is told of every entry before the first request of a session: its id, the exact product, how far its shape reaches and the ids of its pins. In a design (decision 0034) a part then says `"known": "push-button"`, and `"chosen": {"resistance": 330}` for a figure that is its to choose. openform takes the pins, figures and shape from the library. A name that is not in the library, a pin that the part does not have or a figure out of reach is refused in words that the agent can act on, and the user sends them back with one press.

A design also says what holds what, under `"joints"`: a piece, what it is held `"on"` (another piece, or `"outside"`), and `"how"`: fixed, turns or slides. On the shaft of a known servo that is all, and otherwise the agent gives the line and the ends. openform makes the records in the same way as the form in the Model tab. The ends that an agent gives are marked as its estimates.

An agent can also ask with the tool `known_parts`, so that one without the briefing, such as a member of the team, finds them too: the list, or the whole record of one part to save. The tool server is Rust, so it takes in a file that a test writes from the library and that fails when the two differ. So it needs no open window.

## Next

1. A colour screen (ST7789), which needs a model first.
