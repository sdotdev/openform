// Desk arm firmware for the openform Uno twin trial.
// An ordinary Arduino sketch: nothing in it knows it is being simulated.
#include <Servo.h>

#ifndef SWEEP_TOP
#define SWEEP_TOP 80  // Too high for the closed lid: the arm meets it near 33 degrees.
#endif

const int SERVO_PIN = 9;
const int SWEEP_BOTTOM = 10;
const unsigned long STEP_MS = 15;

Servo shoulder;
bool sweeping = true;
int angle = SWEEP_BOTTOM;
int direction = 1;
unsigned long lastStep = 0;
char line[8];
byte length = 0;

// a45 = go to 45 degrees, u1500 = 1500 microsecond pulse, s = sweep, d = detach.
void runCommand() {
  int value = atoi(line + 1);
  switch (line[0]) {
    case 'a': sweeping = false; shoulder.write(value); break;
    case 'u': sweeping = false; shoulder.writeMicroseconds(value); break;
    case 's': sweeping = true; break;
    case 'd': sweeping = false; shoulder.detach(); break;
    default: Serial.println(F("unknown command")); return;
  }
  Serial.print(F("ok "));
  Serial.println(line);
}

void readCommands() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') {
      line[length] = 0;
      if (length > 0) runCommand();
      length = 0;
    } else if (length < sizeof(line) - 1) {
      line[length++] = c;
    }
  }
}

void setup() {
  Serial.begin(115200);
  shoulder.write(SWEEP_BOTTOM);
  shoulder.attach(SERVO_PIN);
  Serial.println(F("desk arm ready"));
}

void loop() {
  readCommands();
  if (!sweeping || millis() - lastStep < STEP_MS) return;
  lastStep = millis();
  angle += direction;
  if (angle >= SWEEP_TOP) {
    direction = -1;
    Serial.println(F("top"));
  } else if (angle <= SWEEP_BOTTOM) {
    direction = 1;
    Serial.println(F("bottom"));
  }
  shoulder.write(angle);
}
