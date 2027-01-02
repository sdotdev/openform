// An AI desk robot, after casey.aicreates' "Rocky" (https://vm.tiktok.com/YN337Mw4T/): it turns and
// tips its head, shows its eyes on a small screen and sees with a camera. Its thinking runs on the
// computer, in desk-robot.html. z is up, the face looks towards x. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";
import { type Tie, tied } from "./tied.ts";

// A servo's shaft, which its shape has along z, turned to point along y.
const SHAFT_ALONG_Y: [number, number, number, number] = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
// A part that lies flat and faces up, stood up so that it faces x.
const FACING_X: [number, number, number, number] = [0.5, 0.5, 0.5, 0.5];

// An eight-sided outline with its flats to the front and the sides, r from its middle to each flat.
const eight = (r: number, z: number) =>
  `cad.drawPolysides(${(r / Math.cos(Math.PI / 8)).toFixed(2)}, 8).rotate(22.5).sketchOnPlane("XY", ${z})`;

// Where the wires run: across the waist through the turntable's slot, and out of the back of the head.
const acrossWaist = (y: number): Tie[] => [[[-27, y, 40], "turntable"], [[-27, y, 22]]];
const fromHead = (y: number): Tie[] => [[[-18, y + 8, 80], "head"], [[-27, y, 52], "turntable"], ...acrossWaist(y)];

const SKETCH = `// A desk robot. Its screen is its eyes, two servos turn and tip its head, and the app on
// the computer tells it what to show, one letter at a time. Press its button to talk to it.
#include <Servo.h>

const int BUTTON = 2, PAN = 9, TILT = 10;
const byte SCREEN = 0x3C;

Servo pan, tilt;
int panAt = 90, panWant = 90, tiltAt = 90, tiltWant = 90;
char face = 'n';
bool talking = false, wasDown = false;
int nods = 0, shakes = 0;
unsigned long lastMove = 0, lastBlink = 0, lastMouth = 0;
bool blinking = false, mouth = false;

// The screen is on the I2C pins, A4 and A5. These lines work the Uno's own I2C hardware.
void twi(byte control) {
  TWCR = control | _BV(TWINT) | _BV(TWEN);
  while (!(TWCR & _BV(TWINT))) {}
}
void send(byte value) {
  TWDR = value;
  twi(0);
}
void begin(byte kind) {
  twi(_BV(TWSTA));
  send(SCREEN << 1);
  send(kind);  // 0x00 for commands, 0x40 for dots
}
void end() {
  TWCR = _BV(TWINT) | _BV(TWEN) | _BV(TWSTO);
  while (TWCR & _BV(TWSTO)) {}
}

// Whether the dot at x, y is part of an eye that has its middle at cx.
bool eye(int x, int y, int cx) {
  int w = 12, h = 14, cy = 32;
  if (face == 't') { cy -= 8; cx += 6; }
  if (face == 'u') { w = 15; h = 18; }
  if (face == 'l') h = 18;
  if (face == 'z') h = 2;
  if (talking && mouth) h -= 5;
  if (blinking) h = 2;
  int dx = abs(x - cx), dy = abs(y - cy);
  if (dx > w || dy > h) return false;
  int round = min(6, h);
  int a = dx - (w - round), b = dy - (h - round);
  if (a > 0 && b > 0 && a * a + b * b > round * round) return false;
  // Happy eyes are arcs, and sad eyes droop at their outer corners.
  if (face == 'h' && !blinking) {
    int low = y - (cy + 14);
    if (dx * dx + low * low < 18 * 18) return false;
  }
  if (face == 's' && !blinking) {
    int out = cx < 64 ? cx + w - x : x - (cx - w);
    if (y < cy - h + 14 - out / 2) return false;
  }
  return true;
}

void draw() {
  begin(0x00);
  send(0x21); send(0); send(127);
  send(0x22); send(0); send(7);
  end();
  begin(0x40);
  for (int band = 0; band < 8; band++) {
    for (int x = 0; x < 128; x++) {
      byte bits = 0;
      if (abs(x - 38) < 24 || abs(x - 90) < 24) {
        for (int n = 0; n < 8; n++) {
          if (eye(x, band * 8 + n, x < 64 ? 38 : 90)) bits |= 1 << n;
        }
      }
      send(bits);
    }
  }
  end();
}

void obey(char c) {
  if (strchr("nhsutlz", c)) { face = c; talking = false; draw(); }
  else if (c == 'm') talking = true;
  else if (c == 'q') { talking = false; draw(); }
  else if (c == 'y') nods = 4;
  else if (c == 'o') shakes = 4;
  else if (c == 'a') panWant = 60;
  else if (c == 'd') panWant = 120;
  else if (c == 'w') tiltWant = 75;
  else if (c == 'x') tiltWant = 105;
  else if (c == 'c') { panWant = 90; tiltWant = 90; }
}

void setup() {
  pan.write(panAt);
  tilt.write(tiltAt);
  pan.attach(PAN, 500, 2400);
  tilt.attach(TILT, 500, 2400);
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(SDA, INPUT_PULLUP);
  pinMode(SCL, INPUT_PULLUP);
  Serial.begin(9600);
  TWBR = 12;  // 400 kHz
  begin(0x00);
  send(0x20); send(0x00);  // dots go across, then down
  send(0xA1); send(0xC8);  // the right way up
  send(0x8D); send(0x14);  // make the voltage for the screen
  send(0xAF);              // on
  end();
  draw();
}

void loop() {
  while (Serial.available()) obey(Serial.read());

  bool down = digitalRead(BUTTON) == LOW;
  if (down && !wasDown) {
    Serial.println(F("TALK"));
    obey('l');
    nods = 2;
  }
  wasDown = down;

  unsigned long now = millis();
  if (now - lastMove >= 15) {
    lastMove = now;
    // A nod and a shake go there and back, and then the head returns to where it was.
    int panGo = panWant, tiltGo = tiltWant;
    if (shakes) panGo += shakes % 2 ? 18 : -18;
    if (nods) tiltGo += nods % 2 ? -10 : 10;
    if (panAt < panGo) panAt++;
    else if (panAt > panGo) panAt--;
    else if (shakes) shakes--;
    if (tiltAt < tiltGo) tiltAt++;
    else if (tiltAt > tiltGo) tiltAt--;
    else if (nods) nods--;
    pan.write(panAt);
    tilt.write(tiltAt);
  }

  if (face != 'z' && now - lastBlink >= (blinking ? 150 : 3500)) {
    lastBlink = now;
    blinking = !blinking;
    draw();
  }
  if (talking && now - lastMouth >= 180) {
    lastMouth = now;
    mouth = !mouth;
    draw();
  }
}
`;

export const deskRobot: Definition = {
  key: "desk-robot",
  name: "AI desk robot",
  tagline: "Listens, looks and talks back",
  summary:
    "A small robot for your desk that you can talk to. Its camera lets it see, its screen shows its eyes, and two servos turn and tip its head. Claude, or a model on your own computer, does its thinking.",
  brand: {
    tagline: "Someone to talk to at your desk",
    shape: "circle",
    letters: "RO",
    ink: "#064e3b",
    paper: "#ecfdf5",
  },
  brief: `# AI desk robot

A desk robot you can talk to. Press its button, say something, and it looks at you with its camera, thinks, answers out loud and moves its head and eyes with what it says.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno.
2. Ask for a change, such as new eyes, a dance or a different head.

## How it works

Three things happen each time you talk to it.

1. **It hears you.** The browser on your computer turns your speech into text. In Chrome and Edge that is done by Google's or Microsoft's servers. You can type instead.
2. **It thinks.** The page sends your words, its personality and one picture from its camera to a model: Claude, with your own API key, or a model that runs on your computer, such as one in Ollama. Claude charges for what you send. The page counts the tokens.
3. **It talks.** The computer's own voice says the answer, free, while the head and eyes act it out.

## Set it up

1. Build it with the **Guide** under Build. Plug the Uno and the camera into the computer by USB.
2. Open \`app/index.html\` in Chrome or Edge. Press **Connect** for the Uno and **Turn on camera**, and pick the robot's camera.
3. Under **Brain**, paste an API key from console.anthropic.com, or choose a local model. The key stays in that browser. It is not saved in the project.
4. Press **Talk**, or the button on the robot.

openform's own preview window does not allow the camera or microphone, so there you can only type, with **Simulated board**.

The microphone and speaker are the computer's. The robot cannot think or talk without the computer.

## How it is powered

The Uno takes its power from its USB socket. The four AA cells in the base power the two servos.

This is an example that came with openform.`,
  use: "Put four AA cells in the holder, plug the Uno and the camera into the computer, open app/index.html and press Talk.",
  chassis: {
    name: "Base",
    code: `// The base of the robot: an eight-sided tray that holds the Uno, the batteries and the servo
// that turns the head. All sizes are in mm, z is up, and the front is towards x.
function main(cad) {
  const outside = ${eight(85, 0)}.loftWith(${eight(80, 29)});
  const inside = ${eight(82, 3)}.loftWith(${eight(77.6, 29.5)});
  // A window in the back for the Uno's USB cable.
  let base = outside.cut(inside).cut(cad.makeBox([-95, -34, 4], [-70, -18, 18]));
  // Two posts under the ears of the turning servo, with holes for its screws.
  for (const [from, to, screw] of [[-21.2, -16.8, -18.9], [6.4, 10.8, 8.5]]) {
    base = base.fuse(cad.makeBox([from, -6.2, 3], [to, 6.2, 18.6]).cut(cad.makeCylinder(0.8, 10, [screw, 0, 9])));
  }
  // The servo's wires come out through the back post.
  base = base.cut(cad.makeBox([-21.3, -2.2, 5.5], [-16.7, 2.2, 8]));
  // The rib that the talk button stands on, between its legs.
  return base.fuse(cad.makeBox([64.5, -4, 3], [67.5, 4, 31.5]));
}
`,
  },
  custom: [
    {
      id: "turntable",
      name: "Turntable",
      code: `// Turns on the servo in the base and carries the servo that tips the head. All sizes are in mm.
function main(cad) {
  const disc = ${eight(50, 29.8)}
    .extrude(5.2)
    // The servo's shaft is pressed into this, and the wires pass through the slot behind it.
    .cut(cad.makeCylinder(2.5, 2.7, [0, 0, 29.8]))
    .cut(cad.makeBox([-33, -9, 29], [-23, 9, 36]));
  // The cradle under the tipping servo, and the post that holds the head's other side.
  const cradle = cad.makeBox([-21.2, -14, 35], [10.8, 4, 43.8]);
  const post = cad.makeBox([-5, 23, 35], [5, 26, 56]);
  const pin = cad.drawPolysides(1.624, 8).sketchOnPlane("XY").extrude(2.8).rotate(90, [0, 0, 0], [1, 0, 0]).translate([0, 23, 50]);
  return disc.fuse(cradle).fuse(post).fuse(pin);
}
`,
    },
    {
      id: "head",
      name: "Head",
      code: `// The head: a box that is open at the back, with a window for the screen and a hole for the
// camera's lens in its face. All sizes are in mm.
function main(cad) {
  // The leg that goes down to the tipping servo's shaft.
  const leg = cad
    .makeBox([-5, 13.5, 44], [5, 22, 67])
    .cut(cad.makeCylinder(2.5, 2, [0, 13.5, 50], [0, 1, 0]))
    .cut(cad.drawPolysides(1.84, 8).sketchOnPlane("XY").extrude(4).rotate(90, [0, 0, 0], [1, 0, 0]).translate([0, 22.5, 50]));
  let head = cad
    .makeBox([-16, -44, 66], [16, 44, 110])
    .cut(cad.makeBox([-20, -42, 68], [14, 42, 108]))
    .cut(cad.makeCylinder(9, 6, [12, -22, 87], [1, 0, 0]))
    .cut(cad.makeBox([12, 8.8, 83.2], [18, 31.2, 94.8]))
    // The antenna's peg goes in the top.
    .cut(cad.makeCylinder(2, 4, [0, 0, 107]))
    .fuse(leg);
  // Bosses with screw holes: four for the camera and four for the screen.
  const boss = (x, y, z, hole) => cad.makeCylinder(2.3, 14.2 - x, [x, y, z], [1, 0, 0]).cut(cad.makeCylinder(hole, 14 - x, [x, y, z], [1, 0, 0]));
  for (const y of [-39, -5]) for (const z of [70, 104]) head = head.fuse(boss(7.6, y, z, 0.9));
  for (const y of [2.5, 37.5]) for (const z of [77, 97]) head = head.fuse(boss(12.5, y, z, 0.8));
  return head;
}
`,
    },
    {
      id: "antenna",
      name: "Antenna",
      code: `// A green antenna, pegged into the top of the head. All sizes are in mm.
function main(cad) {
  const rod = cad.makeCylinder(2, 23, [0, 0, 108]).fuse(cad.makeSphere(6).translate([0, 0, 135]));
  return [{ shape: rod, name: "Antenna", colour: "#35c46a" }];
}
`,
    },
  ],
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [-28, -64, 3]],
    ["pan-servo", "servo-sg90", "Turning servo", [0, 0, 3]],
    ["battery", "battery-4aa-nimh", "Batteries for the servos", [0, 40, 3]],
    ["button", "push-button", "Talk button", [66, 0, 31.5]],
    ["tilt-servo", "servo-sg90", "Tipping servo", [0, -14, 50], SHAFT_ALONG_Y],
    ["screen", "oled-128x64", "Screen for the eyes", [10.9, 20, 87], FACING_X],
    ["camera", "camera-usb-38", "Camera", [6, -22, 87], FACING_X],
  ],
  on: { "tilt-servo": "turntable", screen: "head", camera: "head", antenna: "head" },
  last: {
    head: "Press the leg's hub onto the tipping servo's shaft, then bend the post back a little and let its pin click into the hole on the other side.",
  },
  turns: [
    {
      id: "pan",
      name: "Turn",
      motor: "pan-servo",
      child: "turntable",
      about: [0, 0, 32],
      axis: [0, 0, 1],
      range: [-45, 45],
      offset: -90,
    },
    {
      id: "tilt",
      name: "Tip",
      motor: "tilt-servo",
      child: "head",
      about: [0, 0, 50],
      axis: [0, 1, 0],
      range: [-25, 25],
      offset: -90,
    },
  ],
  places: {
    battery: { plus: [31.5, 8, 8], minus: [31.5, -8, 8] },
    "pan-servo": { ground: [-21.2, -1.2, 4], power: [-21.2, 0, 4], signal: [-21.2, 1.2, 4] },
    "tilt-servo": { ground: [-21.2, -2, 4], power: [-21.2, 0, 4], signal: [-21.2, 2, 4] },
    screen: { power: [-3.81, 11, 0], ground: [-1.27, 11, 0], clock: [1.27, 11, 0], data: [3.81, 11, 0] },
  },
  wires: [
    ["pan-servo.power", "battery.plus", "red"],
    ["pan-servo.ground", "battery.minus", "black"],
    ["board.d9", "pan-servo.signal", "orange"],
    tied("tilt-servo.power", "battery.plus", "red", acrossWaist(2)),
    tied("tilt-servo.ground", "battery.minus", "black", acrossWaist(4)),
    tied("tilt-servo.signal", "board.d10", "yellow", acrossWaist(-4)),
    ["battery.minus", "board.gnd-1", "black"],
    tied("screen.power", "board.5v", "red", fromHead(-1)),
    tied("screen.ground", "board.gnd-2", "black", fromHead(-3)),
    tied("screen.clock", "board.a5", "green", fromHead(-5)),
    tied("screen.data", "board.a4", "blue", fromHead(-7)),
    ["board.d2", "button.a1", "white"],
    ["button.b1", "board.gnd-3", "black"],
  ],
  sketch: SKETCH,
  run: { name: "Press the button to get its attention", press: "button", seconds: 4 },
  app: [
    ["Happy", "h"],
    ["Sad", "s"],
    ["Surprised", "u"],
    ["Look left", "a"],
    ["Look right", "d"],
    ["Nod", "y"],
    ["Shake", "o"],
    ["Centre", "c"],
  ],
  page: "packages/cad/examples/desk-robot.html",
};
