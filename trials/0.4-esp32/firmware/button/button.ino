// A button from GPIO 4 to ground, read both by polling and by interrupt, and an LED on GPIO 5.
const int BUTTON = 4;
const int LED = 5;
volatile unsigned edges = 0;

void IRAM_ATTR onEdge() { edges++; }

void setup() {
  Serial0.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED, OUTPUT);
  attachInterrupt(digitalPinToInterrupt(BUTTON), onEdge, CHANGE);
  Serial0.println("ready");
}

void loop() {
  static bool wasDown = false;
  bool down = digitalRead(BUTTON) == LOW;
  digitalWrite(LED, down);
  if (down != wasDown) {
    wasDown = down;
    Serial0.printf("%lu ms: %s, %u edges\n", millis(), down ? "pressed" : "released", edges);
  }
  delay(5);
}
