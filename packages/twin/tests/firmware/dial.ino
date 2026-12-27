// Dims a light with a dial, and prints what the dial reads.
void setup() {
  Serial.begin(115200);
}

void loop() {
  int reading = analogRead(A0);
  analogWrite(6, reading / 4);
  Serial.println(reading);
  delay(50);
}
