# Calculator

A scientific calculator. Press the keys on the model, or in the list of parts, and read the screen. It needs no app: the sketch on the Uno does all of it.

## Keys

The words under a key are what it does. The yellow words over it are what it does after **SHIFT**. Angles are in degrees.

Brackets that are left open are closed at `=`. A sign typed after an answer goes on from that answer. `Ans` is the last answer.

Answers have up to seven figures. The Uno's numbers are no finer than that. Very large and very small ones are written as `1.235e+07`.

## How it is wired

The 30 keys are a matrix: six rows on D2 to D7 and five columns on D8 to D12. The sketch pulls one column low at a time and reads the rows. There are no diodes, so hold one key at a time.

The screen is a 2.42 inch OLED on A4 and A5, with its reset on A0, and takes 5 V from the Uno. The calculator takes its power from the USB socket.

This is an example that came with openform.
