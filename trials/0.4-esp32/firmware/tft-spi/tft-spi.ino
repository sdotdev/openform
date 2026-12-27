// A 240x240 ST7789 colour screen on SPI, driven by Adafruit's library.
// SCK 12, MOSI 11, CS 10, DC 7, RST 6.
#include <Adafruit_ST7789.h>
#include <SPI.h>

Adafruit_ST7789 screen(&SPI, 10, 7, 6);

void setup() {
  Serial0.begin(115200);
  SPI.begin(12, -1, 11, 10);
  screen.init(240, 240);
  unsigned long start = millis();
  screen.fillScreen(ST77XX_BLUE);
  screen.fillRect(20, 20, 80, 60, ST77XX_RED);
  screen.fillCircle(170, 170, 40, ST77XX_GREEN);
  screen.setTextColor(ST77XX_WHITE);
  screen.setTextSize(4);
  screen.setCursor(20, 110);
  screen.print("openform");
  Serial0.printf("screen drawn in %lu ms\n", millis() - start);
}

void loop() { delay(1000); }
