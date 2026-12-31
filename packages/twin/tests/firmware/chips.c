// Reads a DS1307 and an MPU-6050 on I2C and a DHT11 on D2, and prints nothing: it shows what it read
// on PORTB as a light each when the value is the one a run starts with.
// D8: the clock says 12 o'clock. D9: the chip is upright on its Z axis. D10: the DHT11 says 25 degrees.
#define F_CPU 16000000UL
#include <avr/io.h>
#include <util/delay.h>

static void twi_wait(void) {
  while (!(TWCR & _BV(TWINT))) {}
}

static void twi(unsigned char control) {
  TWCR = _BV(TWINT) | _BV(TWEN) | control;
}

static void twi_send(unsigned char byte) {
  TWDR = byte;
  twi(0);
  twi_wait();
}

static void begin(unsigned char address) {
  twi(_BV(TWSTA));
  twi_wait();
  twi_send(address);
}

static void end(void) {
  twi(_BV(TWSTO));
  _delay_us(20);
}

static void set(unsigned char device, unsigned char reg, unsigned char value) {
  begin(device << 1);
  twi_send(reg);
  twi_send(value);
  end();
}

static unsigned char get(unsigned char device, unsigned char reg) {
  begin(device << 1);
  twi_send(reg);
  begin((device << 1) | 1);
  twi(0);
  twi_wait();
  unsigned char value = TWDR;
  end();
  return value;
}

/** Microseconds that D2 stays at this level, up to 200. */
static unsigned char pulse(unsigned char level) {
  unsigned char us = 0;
  while (((PIND >> 2) & 1) == level && us < 200) {
    _delay_us(2);
    us += 2;
  }
  return us;
}

static unsigned char temperature(void) {
  unsigned char bytes[5] = {0};
  DDRD |= _BV(2);
  PORTD &= ~_BV(2);
  _delay_ms(20);
  DDRD &= ~_BV(2);
  PORTD |= _BV(2);
  pulse(1);
  pulse(0);
  pulse(1);
  for (unsigned char bit = 0; bit < 40; bit++) {
    pulse(0);
    if (pulse(1) > 45) bytes[bit / 8] |= 0x80 >> (bit % 8);
  }
  if ((unsigned char)(bytes[0] + bytes[1] + bytes[2] + bytes[3]) != bytes[4]) return 0xff;
  return bytes[2];
}

int main(void) {
  DDRB = 0x07;
  PORTC = _BV(4) | _BV(5); // As Wire does, for the bus to rest high.
  TWBR = 72;
  set(0x68, 0x6b, 0);
  for (;;) {
    _delay_ms(100);
    PORTB = 0;
    // The two chips share an address, so a run has one of them: the clock's hours, or the motion chip.
    if (get(0x68, 0x75) == 0x68) {
      if (get(0x68, 0x3f) == 0x40) PORTB |= _BV(1);
    } else if (get(0x68, 0x02) == 0x12) {
      PORTB |= _BV(0);
    }
    if (temperature() == 25) PORTB |= _BV(2);
  }
}
