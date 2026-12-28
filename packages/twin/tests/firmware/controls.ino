// For the tests of the simulated ESP32-S3. See NOTICE.md.
// A light follows a button, a second one is dimmed by a dial, a servo stands where a digit says.
#include <Arduino.h>

const int BUTTON = 4, LIGHT = 5, DIMMED = 6, SERVO = 7, DIAL = 1, ROW = 10, COLUMN = 11;

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LIGHT, OUTPUT);
  pinMode(ROW, OUTPUT);
  digitalWrite(ROW, HIGH);
  pinMode(COLUMN, INPUT_PULLUP);
  ledcAttach(SERVO, 50, 14);
  Serial.println("ready");
}

void loop() {
  static bool was = false, key = false;
  bool down = digitalRead(BUTTON) == LOW;
  digitalWrite(LIGHT, down);
  if (down != was) Serial.println(down ? "pressed" : "let go");
  was = down;

  // A key of a grid: the column is read right after its row goes low.
  digitalWrite(ROW, LOW);
  bool pressed = digitalRead(COLUMN) == LOW;
  digitalWrite(ROW, HIGH);
  if (pressed != key) Serial.println(pressed ? "key down" : "key up");
  key = pressed;

  analogWrite(DIMMED, analogRead(DIAL) / 16);
  while (Serial.available()) {
    char c = Serial.read();
    if (c < '0' || c > '9') continue;
    int micros = 1000 + (c - '0') * 1000 / 9;
    ledcWrite(SERVO, 16384 * micros / 20000);
    Serial.printf("servo %d\n", micros);
  }
  delay(2);
}
