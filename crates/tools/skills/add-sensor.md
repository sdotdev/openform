# Adding a sensor

1. Look in `known_parts` first. `ultrasonic`, `analog-sensor`, `sensor-resistor`, `tilt-switch`, `joystick`, `dial`, `push-button`, `key-switch` and `rotary-encoder` already run.
2. Otherwise read the datasheet and write the part record with its pins, supply range and figures, each with its source.
3. Read the `behaviour` skill. Model what the board sees: the output voltage for an analog sensor, the registers it reads for I2C or SPI, the pulse and its timing for a pulse sensor.
4. Let `input(share)` set what it measures over the datasheet's range, and show it in `read()`. A simulation's `dial` inputs turn it.
5. Test the figures at both ends of the range and one in the middle, and the address or ID byte when it has one.
