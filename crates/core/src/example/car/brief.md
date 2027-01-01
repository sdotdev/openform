# Car

A four-wheel car that you drive yourself. Only its plate is printed. Four gear motors hang under it on metal brackets and turn bought wheels. It steers by turning the two sides at different speeds, so it can also spin on the spot.

1. Open **Model** and press **Start**.
2. Hold **W A S D** or the arrow keys, or the buttons of its app. **Drive itself** lets it find its own way.
3. Or use its remote: 2 is ahead, 8 back, 4 left, 6 right and 5 stops. It moves while you hold a key. Play lets it drive itself.
4. The switch cuts all power.

Driving itself, it goes ahead until the distance sensor or an obstacle sensor sees something close, looks left and right, and turns to the side with more room.

## How you work it

- In openform: hold a button or a key, and let go to stop.
- On a computer: open `app/index.html` in Chrome or Edge, plug the Uno in by USB and press **Connect**. The cable holds a real car back, so do that with its wheels off the table.

## How it is powered

Two 18650 cells feed the motor driver through the switch, and the driver's own 5 V feeds the Uno and the sensors. A small converter gives the servo a 5 V of its own. Charge the cells in a charger, not in the car.

The **Guide** under Build shows how to put it together, as in Lee Curiosity's video "Remote Control Car Using Arduino for Beginners" (https://www.youtube.com/watch?v=Cw3SF7lulDo). Nothing is soldered, and there is no breadboard.

This is an example that came with openform.
