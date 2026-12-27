// Prints on, and answers, both of the S3's serial routes.
// Serial is the built-in USB Serial/JTAG port. Serial0 is UART0.
void answer(Stream &port, const char *name) {
  static String lines[2];
  String &line = lines[&port == &Serial0];
  while (port.available()) {
    char c = port.read();
    if (c != '\n') { line += c; continue; }
    port.printf("%s heard: %s\n", name, line.c_str());
    line = "";
  }
}

void setup() {
  Serial.begin(115200);
  Serial0.begin(115200);
}

void loop() {
  static int count = 0;
  static unsigned long last = 0;
  if (millis() - last >= 500) {
    last = millis();
    Serial.printf("usb count %d\n", count);
    Serial0.printf("uart count %d, %s, %u MHz, %u cores\n", count, ESP.getChipModel(), getCpuFrequencyMhz(), ESP.getChipCores());
    count++;
  }
  answer(Serial, "usb");
  answer(Serial0, "uart");
}
