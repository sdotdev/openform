// Counts the clicks of a knob that turns without end, and says when it is pressed.
// Its contacts join the pins to ground, so the board's own resistors pull them up.
const int A_PIN = 2, B_PIN = 3, PRESS_PIN = 4;

void setup() {
  pinMode(A_PIN, INPUT_PULLUP);
  pinMode(B_PIN, INPUT_PULLUP);
  pinMode(PRESS_PIN, INPUT_PULLUP);
  Serial.begin(115200);
  Serial.println("ready");
}

void loop() {
  // From the last two readings to a quarter forward, a quarter back, or neither.
  static const signed char QUARTER[16] = {0, -1, 1, 0, 1, 0, 0, -1, -1, 0, 0, 1, 0, 1, -1, 0};
  static int was = 3, quarters = 0, clicks = 0;
  static bool pressed = false;

  int now = digitalRead(A_PIN) << 1 | digitalRead(B_PIN);
  quarters += QUARTER[was << 2 | now];
  was = now;
  if (now == 3 && quarters != 0) {
    clicks += quarters / 4;
    quarters = 0;
    Serial.println(clicks);
  }

  bool down = digitalRead(PRESS_PIN) == LOW;
  if (down != pressed) Serial.println(down ? "pressed" : "let go");
  pressed = down;
}
