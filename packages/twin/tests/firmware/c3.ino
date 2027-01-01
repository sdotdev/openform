// For the tests of the simulated ESP32-C3. See NOTICE.md.
// A light follows a button, a second one is dimmed by a dial, a servo stands where a digit says,
// a shift register gets a byte over SPI and a screen is told to light up over I2C.
#include <Arduino.h>
#include <SPI.h>
#include <Wire.h>

const int BUTTON = 10, LIGHT = 4, DIMMED = 5, SERVO = 6, DIAL = 1, LATCH = 3;

void screen(uint8_t byte) {
  Wire.beginTransmission(0x3C);
  Wire.write(0x00);
  Wire.write(byte);
  Wire.endTransmission();
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LIGHT, OUTPUT);
  pinMode(LATCH, OUTPUT);
  ledcAttach(SERVO, 50, 14);
  SPI.begin(2, -1, 7, -1);
  SPI.transfer(0xA5);
  digitalWrite(LATCH, HIGH);
  digitalWrite(LATCH, LOW);
  Wire.begin(8, 9);
  // Its charge pump, all pixels on, and then the screen itself.
  screen(0x8D);
  screen(0x14);
  screen(0xA5);
  screen(0xAF);
  Serial.println("ready");
}

void loop() {
  static bool was = false;
  bool down = digitalRead(BUTTON) == LOW;
  digitalWrite(LIGHT, down);
  if (down != was) Serial.println(down ? "pressed" : "let go");
  was = down;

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
