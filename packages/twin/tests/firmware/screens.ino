// Writes on a character screen (HD44780 behind a PCF8574, at 0x27) and draws on an SSD1306 (at 0x3C).
// Both start-up sequences follow the makers' datasheets, with no screen library.
#include <Wire.h>

const byte TEXT = 0x27, PIXELS = 0x3C;
const byte RS = 1, EN = 4, LIGHT = 8;

void half(byte bits) {
  Wire.beginTransmission(TEXT);
  Wire.write(bits | LIGHT | EN);
  Wire.write(bits | LIGHT);
  Wire.endTransmission();
  delayMicroseconds(50);
}

void text(byte value, byte rs) {
  half((value & 0xF0) | rs);
  half((value << 4) | rs);
}

void say(const char *words) {
  while (*words) text(*words++, RS);
}

void order(byte value) {
  Wire.beginTransmission(PIXELS);
  Wire.write(0x00);
  Wire.write(value);
  Wire.endTransmission();
}

const byte START[] = {0xAE, 0xD5, 0x80, 0xA8, 0x3F, 0xD3, 0x00, 0x40, 0x8D, 0x14, 0x20, 0x00,
                      0xA1, 0xC8, 0xDA, 0x12, 0x81, 0xCF, 0xD9, 0xF1, 0xDB, 0x40, 0xA4, 0xA6, 0xAF};

void setup() {
  Serial.begin(115200);
  Wire.begin();
  Wire.setClock(400000);
  for (byte address = 1; address < 127; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      Serial.print("found ");
      Serial.println(address);
    }
  }

  delay(50);
  half(0x30);
  delay(5);
  half(0x30);
  delayMicroseconds(150);
  half(0x30);
  half(0x20);
  text(0x28, 0);  // Two lines
  text(0x0C, 0);  // On, no cursor
  text(0x01, 0);  // Clear
  delay(2);
  text(0x06, 0);  // Move right after each letter
  say("Desk arm");
  text(0x80 | 0x40, 0);
  say("135 degrees");

  for (byte value : START) order(value);
  // A frame, one pixel thick, on 128 by 64.
  for (int at = 0; at < 1024; at += 16) {
    Wire.beginTransmission(PIXELS);
    Wire.write(0x40);
    for (int i = at; i < at + 16; i++) {
      byte page = i / 128, column = i % 128;
      byte bits = (page == 0 ? 0x01 : 0) | (page == 7 ? 0x80 : 0);
      if (column == 0 || column == 127) bits = 0xFF;
      Wire.write(bits);
    }
    Wire.endTransmission();
  }
  Serial.println("done");
}

void loop() {}
