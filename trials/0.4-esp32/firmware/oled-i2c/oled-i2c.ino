// A 128x64 SSD1306 screen on I2C, driven by Adafruit's library. SDA 8, SCL 9, address 0x3C.
#include <Adafruit_SSD1306.h>
#include <Wire.h>

Adafruit_SSD1306 screen(128, 64, &Wire, -1);

void setup() {
  Serial0.begin(115200);
  Wire.begin(8, 9);
  Wire.beginTransmission(0x3C);
  Serial0.printf("0x3C answers: %s\n", Wire.endTransmission() == 0 ? "yes" : "no");
  Wire.beginTransmission(0x3D);
  Serial0.printf("0x3D answers: %s\n", Wire.endTransmission() == 0 ? "yes" : "no");
  if (!screen.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial0.println("screen failed");
    return;
  }
  screen.clearDisplay();
  screen.setTextColor(SSD1306_WHITE);
  screen.setTextSize(2);
  screen.setCursor(4, 6);
  screen.print("openform");
  screen.drawRect(0, 32, 128, 32, SSD1306_WHITE);
  screen.fillCircle(20, 48, 10, SSD1306_WHITE);
  screen.display();
  Serial0.println("screen drawn");
}

void loop() { delay(1000); }
