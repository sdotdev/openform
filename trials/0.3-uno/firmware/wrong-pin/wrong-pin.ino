// Control sketch: a correct servo signal, but on pin 10 instead of pin 9.
#include <Servo.h>
Servo shoulder;

void setup() {
  Serial.begin(115200);
  shoulder.attach(10);
  shoulder.write(90);
  Serial.println(F("driving pin 10"));
}

void loop() {}
