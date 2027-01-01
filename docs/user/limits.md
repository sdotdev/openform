# What openform can't do yet

Read this before you spend money or rely on a result.

## Nothing is proven in the real world

- No one has reported a working product built from its output.
- Writing a program to a real Uno or Pico has not been tried on a real board.
- Simulated results differ from real ones. Arduino Nano and Mega can be wired and built for, but not simulated.
- Voice has not been tried with a real microphone.

## Making and selling

- No circuit board (PCB) design or board files. You get a wiring plan.
- No tolerances, and print settings are only a place to start.
- No way to send a design to a manufacturer or to share a project from the app. You export files yourself.
- A test print updates one size at a time: on a printed part's card, "I printed it". It needs a part whose code names its sizes. A whole built unit is not measured, and "I made one" only starts a chat message.
- The safety and legal check reads the parts and words of the design, with UK and EU rules in mind. It finds what applies and what is plainly missing. It cannot pass a product as safe or legal.

## Design tools

- Sizes are not shared across parts, and you cannot click a dimension to edit it.
- Closed linkages are not supported.
- Gear teeth and the torque passed through gears are not checked.
- The fastening check compares boxes, not the exact solids.
- A shape is held to the concept sketch only where the sketch names its round forms (cylinder, cone, ball, curve), which the AI is told to do. openform then refuses a design or shape without that kind of surface. It does not compare proportions, and a rounded edge counts as a cylinder.
- When the last reply says a program compiled and openform has no build of it as it is now, openform says so under the reply. It reads only plain English claims.
