#include <Arduino.h>
#include <SPI.h>
#include <SoftwareSerial.h>

SoftwareSerial link(7, 8);

void setup() {
  SPI.begin();
  link.begin(9600);
  pinMode(10, OUTPUT);
}

void loop() {
  if (link.available()) {
    digitalWrite(10, LOW);
    uint8_t reply = SPI.transfer(link.read());
    digitalWrite(10, HIGH);
    link.write(reply);
  }
}
