// Turns the arm while the button is held.
#include <Servo.h>

Servo shoulder;

void setup() {
  pinMode(2, INPUT_PULLUP);
  pinMode(13, OUTPUT);
  shoulder.attach(9);
}

void loop() {
  digitalWrite(13, digitalRead(2) == LOW);
  shoulder.write(digitalRead(2) == LOW ? 135 : 0);
}
