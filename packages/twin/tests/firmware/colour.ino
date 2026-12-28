// A colour screen on SPI, with a picture whose place and colours the tests know.
// On the ESP32-S3: SCK 12, MOSI 11, CS 10, DC 7, RST 6. On the Uno: SCK 13, MOSI 11, CS 10, DC 9, RST 8.
#include <Adafruit_ST7789.h>
#include <SPI.h>

#if defined(ESP32)
Adafruit_ST7789 screen(&SPI, 10, 7, 6);
#elif defined(BY_HAND)
// The sketch moves the wires itself.
Adafruit_ST7789 screen(10, 9, 11, 13, 8);
#else
Adafruit_ST7789 screen(&SPI, 10, 9, 8);
#endif

void setup() {
  Serial.begin(115200);
#if defined(ESP32)
  SPI.begin(12, -1, 11, 10);
#endif
  screen.init(240, 240);
  // With the row of pins at the top.
  screen.setRotation(2);
#if !defined(BY_HAND)
  screen.fillScreen(ST77XX_BLUE);
#endif
  screen.fillRect(20, 30, 8, 6, ST77XX_RED);
  screen.fillRect(200, 210, 10, 10, ST77XX_GREEN);
  Serial.println("drawn");
}

void loop() {
  if (Serial.read() == 'o') screen.enableDisplay(false);
}
