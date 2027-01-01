#include <Servo.h>
#include <SPI.h>
#include <Wire.h>

Servo arm;

void show(uint8_t command) {
  Wire.beginTransmission(0x3c);
  Wire.write(0);
  Wire.write(command);
  Wire.endTransmission();
}

void setup() {
  Serial.begin(115200);
  pinMode(15, INPUT_PULLUP);
  pinMode(16, OUTPUT);
  arm.attach(2, 544, 2400);
  Wire.begin();
  show(0x8d);
  show(0x14);
  show(0xaf);
}

void loop() {
  bool pressed = !digitalRead(15);
  digitalWrite(16, pressed);
  analogWrite(17, 128);
  arm.write(pressed ? 150 : 30);
  Wire.beginTransmission(0x3c);
  int missed = Wire.endTransmission();
  if (Serial.available()) Serial.printf("got %c\n", Serial.read());
  Serial.printf("pressed=%d volts=%.1f screen=%d\n", pressed, analogRead(A0) * 3.3f / 1023, missed);
  delay(100);
}
