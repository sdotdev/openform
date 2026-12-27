#include <Arduino.h>
#include <Servo.h>
#include <Wire.h>
#include <EEPROM.h>

Servo arm;
volatile bool pressed = false;

void onButton() {
  pressed = true;
}

void setup() {
  Serial.begin(9600);
  Wire.begin();
  pinMode(2, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(2), onButton, FALLING);
  arm.attach(9, 544, 2400);
  arm.write(EEPROM.read(0) % 181);
}

void loop() {
  if (!pressed) return;
  pressed = false;
  int angle = map(analogRead(A0), 0, 1023, 0, 180);
  arm.write(angle);
  EEPROM.update(0, angle);
  Wire.beginTransmission(0x3C);
  Wire.write((uint8_t)angle);
  Wire.endTransmission();
  Serial.println(angle);
}
