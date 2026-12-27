void setup() {
  Serial.begin(115200);
  pinMode(2, OUTPUT);
}

// blink() is used before it is defined, which needs Arduino's prototype step.
void loop() {
  blink(500);
}

void blink(int milliseconds) {
  digitalWrite(2, !digitalRead(2));
  Serial.println("tick");
  delay(milliseconds);
}
