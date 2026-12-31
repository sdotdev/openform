// A keypad on D4 to D7 (rows) and A0 to A3 (columns), an infrared receiver on D2 and an RC522 on SPI (D10 SDA).
// It prints at 115200: "K5" for a key, "I0C" for a remote's command, "Cdeadbeef" for a card.
#define F_CPU 16000000UL
#include <avr/io.h>
#include <util/delay.h>

static void say(char c) {
  while (!(UCSR0A & _BV(UDRE0))) {}
  UDR0 = c;
}
static void hex(unsigned char b) {
  say("0123456789ABCDEF"[b >> 4]);
  say("0123456789ABCDEF"[b & 15]);
}

static void keys(void) {
  static const char names[4][4] = {"123A", "456B", "789C", "*0#D"};
  static char last;
  char now = 0;
  for (unsigned char r = 0; r < 4; r++) {
    DDRD |= _BV(4 + r);
    PORTD &= ~_BV(4 + r);
    _delay_us(10);
    for (unsigned char c = 0; c < 4; c++)
      if (!(PINC & _BV(c))) now = names[r][c];
    DDRD &= ~_BV(4 + r);
  }
  if (now && now != last) {
    say('K');
    say(now);
    say('\n');
  }
  last = now;
}

// How long D2 stays at a level, in steps of 16 µs, up to about 12 ms.
static unsigned int lasts(unsigned char level) {
  unsigned int n = 0;
  while ((PIND & _BV(2) ? 1 : 0) == level && n < 750) {
    _delay_us(16);
    n++;
  }
  return n;
}

static void remote(void) {
  if (PIND & _BV(2)) return;
  if (lasts(0) < 400) return;  // not the 9 ms that starts a code
  if (lasts(1) < 200) return;  // a repeat
  unsigned char bytes[4] = {0};
  for (unsigned char i = 0; i < 32; i++) {
    lasts(0);
    if (lasts(1) > 60) bytes[i / 8] |= 1 << (i % 8);
  }
  if ((unsigned char)~bytes[2] != bytes[3]) return;
  say('I');
  hex(bytes[2]);
  say('\n');
}

static unsigned char spi(unsigned char b) {
  SPDR = b;
  while (!(SPSR & _BV(SPIF))) {}
  return SPDR;
}
static void put(unsigned char reg, unsigned char value) {
  PORTB &= ~_BV(2);
  spi(reg << 1);
  spi(value);
  PORTB |= _BV(2);
}
static unsigned char get(unsigned char reg) {
  PORTB &= ~_BV(2);
  spi(0x80 | (reg << 1));
  unsigned char value = spi(0);
  PORTB |= _BV(2);
  return value;
}

// Sends and hears back, as PCD_TransceiveData does.
static unsigned char ask(const unsigned char *send, unsigned char count, unsigned char bits, unsigned char *back) {
  put(0x01, 0x00);
  put(0x04, 0x7F);
  put(0x0A, 0x80);
  for (unsigned char i = 0; i < count; i++) put(0x09, send[i]);
  put(0x0D, bits);
  put(0x01, 0x0C);
  put(0x0D, 0x80 | bits);
  for (unsigned int tries = 0; tries < 200; tries++) {
    unsigned char irq = get(0x04);
    if (irq & 0x30) {
      unsigned char n = get(0x0A);
      for (unsigned char i = 0; i < n; i++) back[i] = get(0x09);
      return n;
    }
    if (irq & 0x01) break;
  }
  return 0;
}

static void card(void) {
  static unsigned char seen;
  unsigned char back[8];
  const unsigned char request = 0x52, pick[] = {0x93, 0x20};
  unsigned char here = ask(&request, 1, 7, back) == 2 && ask(pick, 2, 0, back) == 5;
  if (here && !seen) {
    say('C');
    for (unsigned char i = 0; i < 4; i++) hex(back[i]);
    say(' ');
    hex(get(0x37));
    say('\n');
  }
  seen = here;
}

int main(void) {
  UBRR0 = 8;
  UCSR0B = _BV(TXEN0);
  PORTC = 0x0F;
  DDRB = _BV(1) | _BV(2) | _BV(3) | _BV(5);
  PORTB = _BV(1) | _BV(2);
  SPCR = _BV(SPE) | _BV(MSTR);
  put(0x14, 0x83);
  while (1) {
    keys();
    remote();
    card();
    _delay_us(200);
  }
}
