# Drawing robot

A small arm with a shoulder, an elbow and a pen that lifts, drawing on an A7 card (105 × 74 mm). Nearly all of it is software: the app does the drawing tools and works out how the arm must bend for every point, and the Uno only moves the three servos where it is told.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno.
2. Start the preview, open its window and choose **Simulated board**. Draw, write or pick a pattern, then press **Draw it**. The arm draws it over the model.
3. Ask for a change, such as a bigger card or a new pattern.

## The app

- **Draw** with a mouse or a finger. **Write** sets your words in single pen strokes. **Patterns** makes spirals, stars and flower curves. **Open SVG** takes the lines of a drawing file.
- It smooths your strokes, draws them in the order that moves the pen least, and shows how long it will take.
- **Pause** and **Stop** lift the pen. If the board goes away, the drawing waits and goes on once it is back.
- Drawings are saved in this browser.
- On a computer: open `app/index.html` in Chrome or Edge, plug the Uno in by USB and press **Connect**.

## What holds the arm up

A ring on the base carries the upper arm's disc, and a foot under the forearm slides on the card. Between them they take the arm's weight, so the servos only turn it: a small servo's own bearing would sag and wear under the whole arm hung from it. The servos are MG90S, with metal gears, which last longer than an SG90's plastic ones. A drop of grease or a wipe of candle wax on the ring lets the disc slide easily.

## How it is powered

The Uno takes its power from its USB socket. The four AA cells in the holder power the servos.

## Making it real

Tape an A7 card inside the marked rectangle and push a fine felt pen into the holder. No two MG90S servos are quite alike, so if a square comes out skewed, change the three numbers under **Fit to your robot** in the app.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.
