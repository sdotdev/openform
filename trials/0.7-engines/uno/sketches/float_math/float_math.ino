#include <Arduino.h>
#include <math.h>
#include <avr/pgmspace.h>

const char label[] PROGMEM = "reach";

void setup() {
  Serial.begin(9600);
}

void loop() {
  static float t = 0;
  float x = 120.0f * cos(t) + 80.0f * cos(2 * t);
  float y = 120.0f * sin(t) + 80.0f * sin(2 * t);
  float reach = sqrt(x * x + y * y);
  char name[8];
  strcpy_P(name, label);
  String line = String(name) + "=" + String(reach, 2) + " at " + String(atan2(y, x) * RAD_TO_DEG, 1);
  Serial.println(line);
  t += 0.05f;
  delay(50);
}
