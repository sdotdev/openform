#include <Arduino.h>
#include <avr/interrupt.h>
#include <avr/sleep.h>
#include <avr/wdt.h>
#include <util/atomic.h>
#include <util/delay.h>

volatile uint32_t ticks = 0;

ISR(TIMER1_COMPA_vect) {
  ticks++;
  PINB = _BV(PB5);
}

void setup() {
  wdt_disable();
  DDRB |= _BV(PB5);
  TCCR1A = 0;
  TCCR1B = _BV(WGM12) | _BV(CS12);
  OCR1A = 31250;
  TIMSK1 = _BV(OCIE1A);
  Serial.begin(9600);
}

void loop() {
  uint32_t now;
  ATOMIC_BLOCK(ATOMIC_RESTORESTATE) {
    now = ticks;
  }
  Serial.println(now);
  _delay_ms(100);
  set_sleep_mode(SLEEP_MODE_IDLE);
  sleep_mode();
}
