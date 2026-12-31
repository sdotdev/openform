# Adding a motor

A behaviour of its own cannot move a joint. Use a model that openform has:

- A hobby servo: `twin_model` `servo`, with the pulse widths, speed and torque of its datasheet in `actuator` and `settings`.
- A DC or gear motor: `dc-motor`, driven by `motor-driver`, `motor-driver-2`, `mosfet` or `npn`.

Take every figure from the exact motor's datasheet, and leave what it does not give as unknown. A driver chip that fits none of these can have a behaviour (read the `behaviour` skill): it sets its outputs with `part.hold`, and a `dc-motor` on them turns. A stepper or a brushless motor is not simulated; say so to the user.
