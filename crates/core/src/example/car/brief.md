# Car

A small car that drives itself. Two motors turn the back wheels, and the front wheels roll freely on their axle. Press the button and it sets off. When the sensor on its nose sees something closer than 25 cm, it beeps, backs up and turns away.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno and the car drives on a walled floor.
2. Ask for a change, such as a faster speed or a different turn.

## How you work it

- **The button on the car:** press it to set off, press again to stop. It then drives by itself.
- On a computer: open `app/index.html` in Chrome or Edge, plug the Uno in by USB and press **Connect**. In openform, start the preview, open its window and choose **Simulated board** to try the page with no hardware. The cable holds a real car back, so do that with its wheels off the table.

## How it is powered

No cable is needed to drive. A 9 V battery feeds the Uno through its VIN pin, and the four AA cells feed the motors through the driver.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.
