// Shows "12.34" on a four-digit display on D0 to D7 and A0 to A3, fills two rows of a MAX7219 on
// D10, D11 and D13, and turns a stepper on D8, D9, A4 and A5 a quarter turn. After 4 s the display goes dark.
#define F_CPU 16000000UL
#include <avr/io.h>
#include <util/delay.h>

static void by_spi(unsigned char reg, unsigned char value) {
  PORTB &= ~_BV(2);
  SPDR = reg;
  while (!(SPSR & _BV(SPIF))) {}
  SPDR = value;
  while (!(SPSR & _BV(SPIF))) {}
  PORTB |= _BV(2);
}

static void by_hand(unsigned char reg, unsigned char value) {
  unsigned int word = (reg << 8) | value;
  PORTB &= ~_BV(2);
  for (signed char bit = 15; bit >= 0; bit--) {
    if (word & (1u << bit)) PORTB |= _BV(3);
    else PORTB &= ~_BV(3);
    PORTB |= _BV(5);
    PORTB &= ~_BV(5);
  }
  PORTB |= _BV(2);
}

/** IN1 to IN4 are PB0, PB1, PC4 and PC5. */
static void coils(unsigned char on) {
  PORTB = (PORTB & ~0x03) | (on & 0x03);
  PORTC = (PORTC & ~0x30) | ((on & 0x0c) << 2);
}

int main(void) {
  static const unsigned char signs[] = {0x06, 0x5b | 0x80, 0x4f, 0x66};
  static const unsigned char halves[] = {0x1, 0x3, 0x2, 0x6, 0x4, 0xc, 0x8, 0x9};
  DDRD = 0xff;
  PORTC = 0x0f;
  DDRC = 0x3f;
  DDRB = _BV(0) | _BV(1) | _BV(2) | _BV(3) | _BV(5);
  PORTB = _BV(2);
  SPCR = _BV(SPE) | _BV(MSTR);
  by_spi(12, 1);
  by_spi(11, 7);
  by_spi(1, 0x81);
  SPCR = 0;
  by_hand(8, 0xf0);
  unsigned int step = 0;
  coils(halves[0]);
  unsigned int rounds = 0;
  for (;;) {
    if (rounds < 500) rounds++;
    for (unsigned char digit = 0; digit < 4; digit++) {
      PORTD = rounds < 500 ? signs[digit] : 0;
      PORTC = (PORTC | 0x0f) & ~_BV(digit);
      _delay_ms(2);
      PORTC |= 0x0f;
      PORTD = 0;
      if (step < 1024) coils(halves[++step % 8]);
    }
  }
}
