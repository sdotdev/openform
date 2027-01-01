// The car of "Surprise me": two gear motors on an L298N, two front wheels that roll
// freely, and a distance sensor
// that turns it away from walls. z is up, x is ahead. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";

const HALF_TURN_X: [number, number, number, number] = [1, 0, 0, 0];
const WHEEL_Y = 61;

export const car: Definition = {
  key: "car",
  name: "Car",
  tagline: "Drives around and keeps clear of walls",
  summary:
    "A four-wheel car that drives its back wheels. Press its button and an Arduino Uno drives two gear motors through an L298N, and a distance sensor turns it away from walls.",
  brand: { tagline: "Finds its own way", shape: "hexagon", letters: "CA", ink: "#14406e", paper: "#f4f1ea" },
  brief: `# Car

A small car that drives itself. Two motors turn the back wheels, and the front wheels roll freely on their axle. Press the button and it sets off. When the sensor on its nose sees something closer than 25 cm, it beeps, backs up and turns away.

1. Open **Model** and press **Start**. openform runs the firmware on a simulated Uno and the car drives on a walled floor.
2. Ask for a change, such as a faster speed or a different turn.

## How you work it

- **The button on the car:** press it to set off, press again to stop. It then drives by itself.
- On a computer: open \`app/index.html\` in Chrome or Edge, plug the Uno in by USB and press **Connect**. In openform, start the preview, open its window and choose **Simulated board** to try the page with no hardware. The cable holds a real car back, so do that with its wheels off the table.

## How it is powered

No cable is needed to drive. A 9 V battery feeds the Uno through its VIN pin, and the four AA cells feed the motors through the driver.

The **Guide** under Build shows how to put it together.

This is an example that came with openform.`,
  use: "Snap in the 9 V battery and four AA cells, unplug the USB cable, set the car on the floor and press the go button.",
  chassis: {
    name: "Chassis",
    code: `// A flat chassis with two blocks under its nose that hold the front axle. All sizes are in mm, z is up, x is ahead.
function main(cad) {
  const plate = cad.makeBox([-80, -45, 43], [128, 45, 46]);
  const block = (y) => cad.makeBox([89, y, 26], [101, y + 7, 43]);
  const axle = cad.makeCylinder(2.4, 156, [95, -78, 31.5], [0, 1, 0]);
  // A cap at each end keeps the wheel on, and a washer closes the gap over the right motor.
  const cap = (y) => cad.makeCylinder(4, 3, [95, y, 31.5], [0, 1, 0]);
  const washer = cad.makeBox([-52, -40, 42.5], [-38, -30, 43]);
  return plate.fuse(block(38)).fuse(block(-45)).fuse(axle).fuse(cap(76)).fuse(cap(-79)).fuse(washer);
}
`,
  },
  // id, library entry, name, where, turn
  pieces: [
    ["board", "arduino-uno-r3", "Uno", [42, -26.5, 46]],
    ["battery-uno", "battery-9v", "Battery for the Uno", [12, 34, 46]],
    ["driver", "driver-l298n", "Motor driver", [12, 0, 46]],
    ["battery", "battery-4aa-nimh", "Batteries", [-43, 0, 46]],
    ["motor-left", "motor-tt", "Left motor", [-45, 35, 20.5]],
    ["motor-right", "motor-tt", "Right motor", [-45, -35, 42.5], HALF_TURN_X],
    ["wheel-left", "wheel-tt", "Left wheel", [-45, WHEEL_Y, 31.5]],
    ["wheel-right", "wheel-tt", "Right wheel", [-45, -WHEEL_Y, 31.5]],
    ["wheel-front-left", "wheel-tt", "Front left wheel", [95, WHEEL_Y, 31.5]],
    ["wheel-front-right", "wheel-tt", "Front right wheel", [95, -WHEEL_Y, 31.5]],
    ["sensor", "distance-hc-sr04", "Distance sensor", [114.6, 0, 46]],
    ["button", "push-button", "Go button", [60, 36, 49.5]],
    ["buzzer", "buzzer-passive", "Buzzer", [82, 36, 50]],
  ],
  wheels: [
    { id: "left", motor: "motor-left", wheel: "wheel-left", about: [-45, WHEEL_Y, 31.5] },
    { id: "right", motor: "motor-right", wheel: "wheel-right", about: [-45, -WHEEL_Y, 31.5], mirrored: true },
  ],
  // The front wheels have no motor: the floor turns them as the car rolls.
  turns: [1, -1].map((side) => {
    const id = side > 0 ? "front-left" : "front-right";
    return {
      id: `${id}-axle`,
      name: `${side > 0 ? "Front left" : "Front right"} axle`,
      child: `wheel-${id}`,
      about: [95, side * WHEEL_Y, 31.5],
      axis: [0, 1, 0],
    };
  }),
  // Pins that the library does not place, in the space of each part's shape.
  places: {
    motor: { a: [50, 9, 12], b: [50, -9, 12] },
    driver: {
      enable_a: [18, -15, 4],
      in_1: [18, -9, 4],
      in_2: [18, -3, 4],
      in_3: [18, 3, 4],
      in_4: [18, 9, 4],
      enable_b: [18, 15, 4],
      out_1: [-8, 21, 6],
      out_2: [-2, 21, 6],
      out_3: [-2, -21, 6],
      out_4: [-8, -21, 6],
      motor_power: [-19, -8, 6],
      ground: [-19, 0, 6],
      power: [-19, 8, 6],
    },
    battery: { plus: [31.5, 8, 8], minus: [31.5, -8, 8] },
    sensor: { vcc: [-1.6, 4, 2], trig: [-1.6, 1.3, 2], echo: [-1.6, -1.3, 2], ground: [-1.6, -4, 2] },
  },
  // from, to, colour
  wires: [
    ["battery.plus", "driver.motor_power", "red"],
    ["battery.minus", "driver.ground", "black"],
    ["driver.ground", "board.gnd-1", "black"],
    ["battery-uno.plus", "board.vin", "red"],
    ["battery-uno.minus", "board.gnd-1", "black"],
    ["board.5v", "driver.power", "red"],
    ["board.5v", "sensor.vcc", "red"],
    ["sensor.ground", "board.gnd-2", "black"],
    ["board.d11", "sensor.trig", "yellow"],
    ["sensor.echo", "board.d12", "green"],
    ["board.d5", "driver.enable_a", "orange"],
    ["board.d7", "driver.in_1", "blue"],
    ["board.d8", "driver.in_2", "blue"],
    ["board.d9", "driver.in_3", "white"],
    ["board.d10", "driver.in_4", "white"],
    ["board.d6", "driver.enable_b", "orange"],
    ["driver.out_1", "motor-left.a", "red"],
    ["driver.out_2", "motor-left.b", "black"],
    // The right motor faces the other way, so its leads are swapped for both to drive ahead.
    ["driver.out_3", "motor-right.b", "black"],
    ["driver.out_4", "motor-right.a", "red"],
    ["board.d2", "button.a1", "green"],
    ["button.b1", "board.gnd-3", "black"],
    ["board.d4", "buzzer.plus", "yellow"],
    ["buzzer.minus", "board.gnd-3", "black"],
  ],
  sketch: `// Press the button to set off or to stop. It drives ahead until the sensor sees
// something close, then beeps, backs up and turns away.
const int BUTTON = 2, BUZZER = 4, TRIG = 11, ECHO = 12;
const int ENA = 5, IN1 = 7, IN2 = 8, IN3 = 9, IN4 = 10, ENB = 6;
const int SPEED = 200;
const int CLOSE_CM = 25;

int leftWay = 0, rightWay = 0;
bool going = false;
bool wasDown = false;

// 1 is ahead, -1 is back, 0 stops.
void wheels(int left, int right) {
  // A motor that is turned round while it still spins pulls far more than the driver can
  // take, so let it run down first.
  if (left * leftWay < 0 || right * rightWay < 0) {
    analogWrite(ENA, 0);
    analogWrite(ENB, 0);
    delay(200);
  }
  leftWay = left;
  rightWay = right;
  digitalWrite(IN1, left > 0);
  digitalWrite(IN2, left < 0);
  digitalWrite(IN3, right > 0);
  digitalWrite(IN4, right < 0);
  analogWrite(ENA, left ? SPEED : 0);
  analogWrite(ENB, right ? SPEED : 0);
}

long distance() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  unsigned long echo = pulseIn(ECHO, HIGH, 30000UL);
  return echo ? echo / 58 : 400;
}

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  int outputs[] = {BUZZER, TRIG, ENA, IN1, IN2, IN3, IN4, ENB};
  for (int pin : outputs) pinMode(pin, OUTPUT);
  pinMode(ECHO, INPUT);
  Serial.begin(9600);
}

void loop() {
  bool down = digitalRead(BUTTON) == LOW;
  bool was = going;
  if (down && !wasDown) going = !going;
  wasDown = down;
  // The app on the computer sends 1 to set off and 0 to stop.
  int command = Serial.read();
  if (command == '1') going = true;
  if (command == '0') going = false;
  if (going != was) Serial.println(going ? F("Driving") : F("Stopped"));
  if (!going) {
    wheels(0, 0);
  } else if (distance() < CLOSE_CM) {
    tone(BUZZER, 880, 150);
    wheels(-1, -1);
    delay(400);
    wheels(1, -1);
    delay(350);
  } else {
    wheels(1, 1);
  }
  delay(30);
}
`,
  run: { name: "Press the button and let it drive", press: "button", seconds: 8 },
  app: [
    ["Go", "1"],
    ["Stop", "0"],
  ],
};
