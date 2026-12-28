# Wiring from a script

A few wires are simplest as records (skill "records"). A script in SKiDL, which is Python, is for wiring that repeats or is calculated, such as a grid of keys.

`Part("project", "Key 1")` is a piece that is in the project, by its name. It has only the pins the project gives it, found by exactly what is printed beside them, or by their id where two have the same label.

```python
from skidl import *

uno = Part("project", "Uno")
gnd = Net("GND")
gnd += uno["gnd-1"]
for number, name in enumerate(["Key 1", "Key 2"], start=2):
    key = Part("project", name)
    key["A"] += uno[str(number)]
    gnd += key["B"]
```

A new common part has its KiCad name and gets a name of its own: `Part("Device", "R", value="330", ref="R1")`. There are R, C, L, D, LED, Q_NPN_CBE and Q_NMOS_GDS in "Device", SW_Push in "Switch" and Conn_01x06 in "Connector_Generic". Describe any other with `Part(name="BME280 board", tool=SKIDL, ref="U1", pins=[Pin(num=1, name="VIN", func=Pin.types.PASSIVE)])`. There is no electrical rule check or netlist in the script itself.

## Try it, then hand it over

The tool "wiring" with `code` says what the script would change and checks the wiring with that in it. It changes nothing.

In openform's chat, hand the script over in a fenced `openform` block, `{"kind": "circuit", "summary": "…", "code": "…"}`. The user sees what would change and presses. A wire that the user has and the script does not stays, unless they tick that it goes. Do not use a design block to join something to a board that is there: it brings new parts, and would add a second board. As a member of a crew, write the wires as records instead.
