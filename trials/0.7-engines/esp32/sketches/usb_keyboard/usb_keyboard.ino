// Serial, I2C, SPI and a USB HID keyboard. Needs USBMode=default (USB-OTG).
#include <SPI.h>
#include <Wire.h>
#include "USB.h"
#include "USBHIDKeyboard.h"

USBHIDKeyboard keyboard;
const int buttonPin = 0;

void setup() {
  Serial.begin(115200);
  pinMode(buttonPin, INPUT_PULLUP);
  Wire.begin(8, 9);
  SPI.begin(12, 13, 11, 10);
  keyboard.begin();
  USB.begin();
}

void loop() {
  Wire.beginTransmission(0x3C);
  Wire.write(0x00);
  uint8_t status = Wire.endTransmission();

  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  uint8_t reply = SPI.transfer(0x9F);
  SPI.endTransaction();

  if (digitalRead(buttonPin) == LOW) {
    keyboard.print("openform");
  }
  Serial.printf("i2c=%u spi=%u\n", status, reply);
  delay(100);
}
