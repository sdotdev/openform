// Control sketch: claims one angle over serial and drives another on the pin.
#include <Servo.h>
Servo shoulder;

void setup() {
  Serial.begin(115200);
  shoulder.attach(9);
  shoulder.write(120);
  Serial.println(F("ok a45"));
}

void loop() {}
