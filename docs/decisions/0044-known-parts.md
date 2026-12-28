# 0044: Parts that openform knows

28 December 2026. **Status:** proposed, step 1 is built. It is package 2.14.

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

## Next

1. A part in an agent's design names an entry by its id instead of inventing pins.
2. Placing and turning pieces by hand.
3. Saying what turns on what, and which motor drives it.
4. A rotary encoder and a colour screen (ST7789), which need models first.
