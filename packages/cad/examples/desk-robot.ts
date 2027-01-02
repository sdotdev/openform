// An AI desk robot, after casey.aicreates' "Rocky" (https://vm.tiktok.com/YN337Mw4T/): it turns and
// tips its head, shows its eyes on a small screen and sees with a camera. Its thinking runs on the
// computer, in desk-robot.html. z is up, the face looks towards x. Sizes are in mm.
import { readFileSync } from "node:fs";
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

const read = (file: string) => readFileSync(new URL(`desk-robot-parts/${file}`, import.meta.url), "utf8");
const made = (part: string) => ({ record: JSON.parse(read(`${part}.json`)), shape: read(`${part}.js`) });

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

1. Build it with the **Guide** under Build. Plug the Uno and the XIAO board into the computer by USB.
2. Make the XIAO a webcam, once: flash Espressif's [usb_webcam example](https://components.espressif.com/components/espressif/usb_device_uvc/examples/usb_webcam) onto it with ESP-IDF, with the camera pins in **The camera** below. In an ESP-IDF terminal: \`idf.py create-project-from-example "espressif/usb_device_uvc=*:usb_webcam"\`, then in its folder \`idf.py set-target esp32s3\`, \`idf.py menuconfig\` (**USB WebCam config**, **Camera Pin Configuration**, **Custom Camera Pinout**) and \`idf.py build flash\`. If the board is not found, hold its BOOT button while you plug it in. This has not been tried on a real board.
3. Open \`app/index.html\` in Chrome or Edge. Press **Connect** for the Uno and **Turn on camera**, and pick the robot's camera.
4. With no API key, the robot gives random test replies, so you can try it straight away. For real replies, press **Add your Claude API key** above **Talk** and paste a key from console.anthropic.com (it goes in the box under **Brain**), or choose a local model. The key stays in that browser. It is not saved in the project.
5. Press **Talk**, or the button on the robot.

In openform's own preview there is no microphone, so you type. With **Simulated board**, **Turn on camera** shows a simulated camera: a pretend room that moves as the robot's head does.

The microphone and speaker are the computer's. The robot cannot think or talk without the computer.

## The camera

A XIAO ESP32-S3 Sense board runs the small OV2640 camera on a ribbon above the screen. Nothing is wired from it to the Uno. Its camera pins, for the webcam program: XCLK 10, SIOD 40, SIOC 39, Y9 48, Y8 11, Y7 12, Y6 14, Y5 16, Y4 18, Y3 17, Y2 15, VSYNC 38, HREF 47, PCLK 13. PWDN and RESET are not used.

The screen takes 3.3 to 5 V. If it does not answer on the Uno's 5 V I2C lines, put a level shifter between them.

## How it is powered

The Uno takes its power from its USB socket. The four AA cells in the base power the two servos.

This is an example that came with openform.`,
  use: "Put four AA cells in the holder and plug both boards into your computer. Open app/index.html, the robot's app under Code and files, in Chrome or Edge. Press Connect and Turn on camera, then Talk.",
  upload: "Plug the Uno into your computer by USB and upload the sketch, which is the Uno's program, from openform.",
  needs: { screen: ["Screwdriver", "Four M2 x 3 screws"] },
  before: {
    camera: {
      slug: "webcam",
      title: "Make the XIAO a webcam",
      instruction:
        "Before it goes in, plug the XIAO, the small camera board, into your computer and load Espressif's usb_webcam program with ESP-IDF. The brief gives the commands and pins. This is not tried on a real board.",
      action: { do: "plug", into: "xiao" },
    },
  },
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
      code: `// The head: a rounded box, open at the back, with a window for the 2.42 inch screen, the camera
// above it, and rails for the XIAO board behind them. All sizes are in mm.
const sizes = {
  width: { label: "Width", value: 88, min: 88, max: 100 },
  top: { label: "Height of the top", value: 124, min: 124, max: 135 },
};
function main(cad, { width, top }) {
  const box = (x1, x2, y1, y2, z1, z2) => cad.makeBox([x1, y1, z1], [x2, y2, z2]);
  const along = (r, x1, x2, y, z) => cad.makeCylinder(r, x2 - x1, [x1, y, z], [1, 0, 0]);
  // The leg that goes down to the tipping servo's shaft.
  const leg = box(-5, 5, 13.5, 22, 44, 67)
    .cut(cad.makeCylinder(2.5, 2, [0, 13.5, 50], [0, 1, 0]))
    .cut(cad.drawPolysides(1.84, 8).sketchOnPlane("XY").extrude(4).rotate(90, [0, 0, 0], [1, 0, 0]).translate([0, 22.5, 50]));
  const height = top - 66;
  const outside = cad.drawRoundedRectangle(width, height, 6).sketchOnPlane("YZ", -16).extrude(32).translateZ(66 + height / 2);
  const inside = cad.drawRoundedRectangle(width - 4, height - 4, 4).sketchOnPlane("YZ", -20).extrude(33).translateZ(66 + height / 2);
  let head = outside.cut(inside)
    // The screen's metal frame sits in the window, 0.3 all round.
    .cut(box(12, 18, -31.35, 31.35, 70.8, 110.2))
    // The camera's barrel and lens. The lens housing rests on the wall behind it.
    .cut(along(3.75, 12, 17, 0, 117))
    // The antenna's peg goes in the top.
    .cut(cad.makeCylinder(2, 4, [0, 0, top - 3]))
    .fuse(leg);
  // Pilot holes for four M2 x 3 screws through the screen's board, 68 by 39 apart.
  for (const y of [-34, 34]) for (const z of [71, 110]) head = head.cut(along(0.85, 12, 14.8, y, z));
  // A collar round the camera, open below for its ribbon.
  const collar = box(11, 13.1, -5.85, 5.85, 112.6, top - 1.8).cut(box(10, 13.1, -4.35, 4.35, 112, 121.35));
  head = head.fuse(collar);
  // Two rails from the top. The XIAO slides in from the back: its board lies on the lips,
  // and a stop at the front takes the push of the USB plug.
  for (const s of [-1, 1]) {
    const side = (a, b, x1, x2, z1, z2) => box(x1, x2, Math.min(s * a, s * b), Math.max(s * a, s * b), z1, z2);
    head = head
      .fuse(side(9, 10.5, -12, 9.4, 99.5, top - 1.8))
      .fuse(side(7.9, 9.2, -12, 9.4, 99.5, 101))
      .fuse(side(8.2, 9.2, -12, 9.4, 102.3, 103.7))
      .fuse(side(7.9, 9.2, 9, 10.4, 107.8, 109.4))
      // A solid bridge over the screen, so the rails hold to the front wall and the camera's
      // collar as well as to the roof.
      .fuse(side(5.6, 10.5, 9, 13.1, 112.6, top - 1.8));
  }
  return head;
}
`,
    },
    {
      id: "antenna",
      name: "Antenna",
      code: `// A green antenna, pegged into the top of the head. All sizes are in mm.
function main(cad) {
  const rod = cad.makeCylinder(2, 23, [0, 0, 122]).fuse(cad.makeSphere(6).translate([0, 0, 149]));
  return [{ shape: rod, name: "Antenna", colour: "#35c46a" }];
}
`,
    },
  ],
  // The camera, the screen and the XIAO board are parts that openform's own AI made from their
  // datasheets: each is its record and its shape, as the AI wrote them.
  fit: {
    screen:
      "From the open back of the head, set the screen in the window and drive four M2 x 3 screws through its corner holes. Turn only until snug. Leave RES unconnected: this screen resets itself.",
    camera:
      "This camera takes the place of any on the XIAO. Lift the socket's latch, slide its ribbon in the same way up as the old one, and shut the latch. Push the lens into the front hole and fix it with a drop of glue.",
    xiao: "Slide the XIAO, the camera's board, into the two rails from the back of the head, USB socket towards you, and fix it with a drop of glue. Do not pull the ribbon.",
  },
  own: Object.fromEntries(["screen", "camera", "xiao"].map((part) => [`own:${part}`, made(part)])),
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [-28, -64, 3]],
    ["pan-servo", "servo-sg90", "Turning servo", [0, 0, 3]],
    ["battery", "battery-4aa-nimh", "Batteries for the servos", [0, 40, 3]],
    ["button", "push-button", "Talk button", [66, 0, 31.5]],
    ["tilt-servo", "servo-sg90", "Tipping servo", [0, -14, 50], SHAFT_ALONG_Y],
    ["screen", "own:screen", "Screen for the eyes", [13, 0, 90.5], FACING_X],
    ["camera", "own:camera", "Camera", [10.35, 0, 117], FACING_X],
    ["xiao", "own:xiao", "XIAO ESP32-S3 Sense", [-1.5, 0, 101]],
  ],
  on: { "tilt-servo": "turntable", screen: "head", camera: "head", xiao: "head", antenna: "head" },
  last: {
    head: "Press the hub on the head's leg onto the tipping servo's shaft. Then bend the turntable's post back a little and let its pin click into the hole in the head's other side.",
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
