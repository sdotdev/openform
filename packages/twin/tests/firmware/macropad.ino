// For the tests of the simulated ESP32-S3. See NOTICE.md.
// A macropad: four keys in a grid, a small screen on pins of its own choice, and a USB keyboard.
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <USB.h>
#include <USBHIDConsumerControl.h>
#include <USBHIDKeyboard.h>
#include <Wire.h>

const int ROWS[] = {10, 11}, COLUMNS[] = {12, 13};
const char *const NAMES[] = {"hello", "Copy", "Volume up", "Shift F13"};

Adafruit_SSD1306 screen(128, 64, &Wire, -1);
USBHIDKeyboard keyboard;
USBHIDConsumerControl media;

void show(const char *text) {
  screen.clearDisplay();
  screen.setCursor(0, 0);
  screen.setTextSize(2);
  screen.setTextColor(SSD1306_WHITE);
  screen.println(text);
  screen.display();
}

void act(int key) {
  switch (key) {
    case 0: keyboard.print("Hi!"); break;
    case 1:
      keyboard.press(KEY_LEFT_GUI);
      keyboard.press('c');
      keyboard.releaseAll();
      break;
    case 2:
      media.press(CONSUMER_CONTROL_VOLUME_INCREMENT);
      media.release();
      break;
    case 3:
      keyboard.press(KEY_LEFT_SHIFT);
      keyboard.press(KEY_F13);
      keyboard.releaseAll();
      break;
  }
}

void setup() {
  Serial0.begin(115200);
  for (int row : ROWS) pinMode(row, INPUT);
  for (int column : COLUMNS) pinMode(column, INPUT_PULLUP);
  Wire.begin(17, 18);
  Serial0.println(screen.begin(SSD1306_SWITCHCAPVCC, 0x3C) ? "screen ready" : "no screen");
  show("Ready");
  keyboard.begin();
  media.begin();
  USB.productName("Test macropad");
  USB.begin();
}

void loop() {
  static bool was[4];
  for (int row = 0; row < 2; row++) {
    pinMode(ROWS[row], OUTPUT);
    digitalWrite(ROWS[row], LOW);
    for (int column = 0; column < 2; column++) {
      int key = row * 2 + column;
      bool down = digitalRead(COLUMNS[column]) == LOW;
      if (down && !was[key]) {
        show(NAMES[key]);
        act(key);
      }
      was[key] = down;
    }
    pinMode(ROWS[row], INPUT);
  }
  delay(5);
}
