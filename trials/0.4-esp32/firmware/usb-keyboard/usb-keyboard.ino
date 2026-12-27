// Acts as a USB keyboard. Pressing the button on GPIO 4 types "hi" and then Cmd+C.
// Needs the board option "USB Mode: USB-OTG (TinyUSB)".
#include <USB.h>
#include <USBHIDKeyboard.h>

const int BUTTON = 4;
USBHIDKeyboard keyboard;

void onUsb(void *, esp_event_base_t base, int32_t id, void *) {
  if (base == ARDUINO_USB_EVENTS) Serial0.printf("usb event %ld\n", (long)id);
}

void setup() {
  Serial0.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
  USB.onEvent(onUsb);
  keyboard.begin();
  Serial0.printf("USB.begin: %s\n", USB.begin() ? "ok" : "failed");
}

void loop() {
  static bool wasDown = false;
  static unsigned long last = 0;
  bool down = digitalRead(BUTTON) == LOW;
  if (down && !wasDown) {
    size_t typed = keyboard.print("hi");
    keyboard.press(KEY_LEFT_GUI);
    keyboard.press('c');
    keyboard.releaseAll();
    Serial0.printf("typed %u keys\n", (unsigned)typed);
  }
  wasDown = down;
  if (millis() - last >= 1000) {
    last = millis();
    Serial0.printf("host connected: %s\n", (bool)USB ? "yes" : "no");
  }
  delay(5);
}
