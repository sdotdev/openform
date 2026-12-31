// Counts movements: a motion sensor on D6 switches a relay on D5, and a 74HC595 on D2 to D4
// shows the count on a seven-segment display.
#include <avr/io.h>

static const unsigned char digits[] = {0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f};

static void show(unsigned char bars) {
  for (signed char bit = 7; bit >= 0; bit--) {
    if (bars & (1 << bit)) PORTD |= _BV(2);
    else PORTD &= ~_BV(2);
    PORTD |= _BV(3);
    PORTD &= ~_BV(3);
  }
  PORTD |= _BV(4);
  PORTD &= ~_BV(4);
}

int main(void) {
  DDRD = _BV(2) | _BV(3) | _BV(4) | _BV(5);
  unsigned char count = 0, was = 0;
  show(digits[0]);
  for (;;) {
    unsigned char moving = (PIND & _BV(6)) != 0;
    if (moving) PORTD |= _BV(5);
    else PORTD &= ~_BV(5);
    if (moving && !was) show(digits[++count % 10]);
    was = moving;
  }
}
