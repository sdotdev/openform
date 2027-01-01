// What openform says of things in general. A person wrote each text, and checked
// it against the page beside it on the day in docs/findings/3.5.md. They hold no
// figures: those come from the project, where each has its own source.
import type { Motion, PinAbility, PinRole } from "@openform/contracts";
import type { ProblemKind } from "@openform/twin";

const ARDUINO = "https://docs.arduino.cc/learn";
const SPARKFUN = "https://learn.sparkfun.com/tutorials";

/** Where a text was checked. */
export const PAGES = {
  uno: "https://docs.arduino.cc/hardware/uno-rev3/",
  esp32_s3: "https://documentation.espressif.com/esp32-s3_datasheet_en.pdf",
  esp32_c3: "https://documentation.espressif.com/esp32-c3_datasheet_en.pdf",
  pico: "https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf",
  digital: `${ARDUINO}/microcontrollers/digital-pins/`,
  analog_out: `${ARDUINO}/microcontrollers/analog-output/`,
  spi: `${ARDUINO}/communication/spi/`,
  interrupts: "https://docs.arduino.cc/language-reference/en/functions/external-interrupts/attachInterrupt/",
  dac: "https://docs.arduino.cc/tutorials/uno-r4-minima/dac/",
  analog_in: `${SPARKFUN}/analog-to-digital-conversion/all`,
  voltage: `${SPARKFUN}/voltage-current-resistance-and-ohms-law/all`,
  circuit: `${SPARKFUN}/what-is-a-circuit/all`,
  resistor: `${SPARKFUN}/resistors/all`,
  led: `${SPARKFUN}/light-emitting-diodes-leds/all`,
  switch: `${SPARKFUN}/button-and-switch-basics/all`,
  encoder: "https://learn.adafruit.com/rotary-encoder/overview",
  transistor: `${SPARKFUN}/transistors/all`,
  divider: `${SPARKFUN}/voltage-dividers/all`,
  servo: `${SPARKFUN}/hobby-servo-tutorial/all`,
  motor: `${SPARKFUN}/motors-and-selecting-the-right-one/all`,
  driver: `${SPARKFUN}/tb6612fng-hookup-guide/all`,
  pull_up: `${SPARKFUN}/pull-up-resistors/all`,
  levels: `${SPARKFUN}/logic-levels/all`,
  serial: `${SPARKFUN}/serial-communication/all`,
  i2c: `${SPARKFUN}/i2c/all`,
  i2c_addresses: "https://learn.adafruit.com/i2c-addresses/overview",
  polarity: `${SPARKFUN}/polarity/all`,
  character_screen: `${SPARKFUN}/basic-character-lcd-hookup-guide/all`,
  letter_controller: "https://cdn.sparkfun.com/assets/9/5/f/7/b/HD44780.pdf",
  tft: "https://learn.adafruit.com/adafruit-1-3-and-1-54-240-x-240-wide-angle-tft-lcd-displays/overview",
  oled: "https://learn.adafruit.com/monochrome-oled-breakouts/overview",
  stall: "https://docs.revrobotics.com/duo-build/motion/motors",
} as const;

export interface Text {
  text: string;
  /** "openform" when it is about openform itself. */
  checked: keyof typeof PAGES | "openform";
}

export const ROLE: Record<PinRole, Text> = {
  ground: {
    text: "The way back for the current, and the point that voltages are counted from. Parts that are wired to each other share one ground.",
    checked: "servo",
  },
  source: { text: "Gives power to other parts. It can only give so much current.", checked: "circuit" },
  supply: { text: "Takes the power that the part works on.", checked: "servo" },
  output: { text: "Sends a signal to other parts.", checked: "digital" },
  input: { text: "Listens to a signal from another part.", checked: "digital" },
  input_or_output: {
    text: "The program decides whether this pin listens or sends. It can feed a small light, and not a motor.",
    checked: "digital",
  },
  passive: { text: "Only passes current on. It gives no power and no signal of its own.", checked: "resistor" },
};

export const ABILITY: Record<PinAbility, Text> = {
  analog_in: { text: "Can measure a voltage, and not only tell on from off.", checked: "analog_in" },
  analog_out: { text: "Can give a steady voltage in between, and not only off and full.", checked: "dac" },
  pwm: {
    text: "Can switch on and off very fast. The share of the time that it is on works like a voltage in between, such as for dimming a light. This is called PWM.",
    checked: "analog_out",
  },
  i2c_data: {
    text: "Can carry the data of I2C, where many parts share two wires and each has an address.",
    checked: "i2c",
  },
  i2c_clock: { text: "Can carry the clock of I2C, which keeps both sides in step.", checked: "i2c" },
  spi_data: { text: "Can carry the data of SPI, a way for parts to send data.", checked: "spi" },
  spi_clock: { text: "Can carry the clock of SPI, which keeps both sides in step.", checked: "spi" },
  spi_select: { text: "Can choose which part on SPI is spoken to.", checked: "spi" },
  serial_send: { text: "Can send serial data. It goes to the pin that receives on the other part.", checked: "serial" },
  serial_receive: {
    text: "Can receive serial data. It comes from the pin that sends on the other part.",
    checked: "serial",
  },
  interrupt: {
    text: "Can interrupt the program when the signal changes, so that it misses nothing.",
    checked: "interrupts",
  },
};

/** By the `twin_model` of a part. */
export const PART: Record<string, Text> = {
  "uno-r3": {
    text: "A board with a small computer on it. It runs one program, reads its input pins and sets its output pins.",
    checked: "uno",
  },
  "nano-v3": {
    text: "A small board with the same computer as an Uno. It runs one program, reads its input pins and sets its output pins.",
    checked: "uno",
  },
  "esp32-s3": {
    text: "A small computer with many pins, on a board or on its own. It runs one program, reads its input pins and sets its output pins. Its signals are weaker than those of an Uno, and a wire that gives more can break it.",
    checked: "esp32_s3",
  },
  "esp32-c3": {
    text: "A small computer with fewer pins than the other ESP boards here, on a board or on its own. It runs one program, reads its input pins and sets its output pins. Its signals are weaker than those of an Uno, and a wire that gives more can break it.",
    checked: "esp32_c3",
  },
  pico: {
    text: "A small board with its own small computer. It runs one program, reads its input pins and sets its output pins. Its signals are weaker than those of an Uno, and a wire that gives more can break it.",
    checked: "pico",
  },
  "push-button": { text: "Joins two wires while it is pressed, and parts them when it is let go.", checked: "switch" },
  "key-switch": {
    text: "The switch under a key of a keyboard. It joins its two pins for as long as the key is down.",
    checked: "switch",
  },
  resistor: { text: "Limits the current, for example so that a light does not burn out.", checked: "resistor" },
  light: {
    text: "An LED. Current passes one way only, from the long leg to the short one, and more current makes it brighter. It needs something that limits the current.",
    checked: "led",
  },
  mosfet: {
    text: "A switch that a pin works. While the voltage on its gate is high, current passes from drain to source, so a small pin can switch something that needs more than it can give.",
    checked: "transistor",
  },
  npn: {
    text: "A switch that a small current works. Current into its base lets a larger one pass from collector to emitter, so a small pin can switch something that needs more than it can give.",
    checked: "transistor",
  },
  dial: {
    text: "A knob that divides a voltage. Its middle pin gives a share that follows how far it is turned.",
    checked: "divider",
  },
  "rotary-encoder": {
    text: "A knob that turns without end. It has two contacts that open and close as it turns, one a little before the other, so the program can count and tell which way. Pressing it joins two more pins.",
    checked: "encoder",
  },
  servo: {
    text: "A motor that turns to the position it is told, and tries to stay there. The length of a repeated pulse tells it where.",
    checked: "servo",
  },
  "dc-motor": {
    text: "Turns for as long as it has power. Swap its two wires and it turns the other way.",
    checked: "motor",
  },
  "motor-driver": {
    text: "Lets the weak signals of a board control the strong current of a motor, and sets which way it turns.",
    checked: "driver",
  },
  "motor-driver-2": {
    text: "Switches two motors, each one forward or backward, for a board that cannot feed them itself.",
    checked: "driver",
  },
  ultrasonic: {
    text: "Says how far away something is, by timing the echo of a sound too high to hear.",
    checked: "openform",
  },
  "ir-obstacle": {
    text: "Shines light that you cannot see, and says when it comes back off something close.",
    checked: "openform",
  },
  "power-switch": { text: "Cuts the power when it is off. Nothing runs until it is on again.", checked: "openform" },
  buzzer: { text: "Makes a beep at the note that the board plays on it.", checked: "openform" },
  "analog-sensor": {
    text: "A sensor whose signal is a share of its supply. The more it senses, the higher the voltage.",
    checked: "analog_in",
  },
  "sensor-resistor": {
    text: "A resistor that light or heat changes. In line with a fixed resistor, the voltage between them follows it.",
    checked: "divider",
  },
  "tilt-switch": {
    text: "Joins two wires while it stands upright, and parts them when it is tipped.",
    checked: "switch",
  },
  "slide-switch": { text: "Joins its middle pin to one side or the other, and stays there.", checked: "switch" },
  "rgb-light": {
    text: "Three LEDs in one case, red, green and blue, which share one minus leg. Each needs its own resistor.",
    checked: "led",
  },
  "seven-segment": {
    text: "Seven LEDs shaped as bars, and a dot, which share their minus side. The bars that are lit make a digit.",
    checked: "led",
  },
  "motion-sensor": {
    text: "Notices the warmth of a body as it moves, and raises its output pin.",
    checked: "openform",
  },
  relay: {
    text: "A coil that pulls a switch over, so that a small signal works a circuit that is not joined to it.",
    checked: "switch",
  },
  "shift-register": {
    text: "Takes bits one at a time on one wire and then puts them out on eight pins at once.",
    checked: "openform",
  },
  "four-digits": {
    text: "Four digits that share their bars. A sketch lights them one at a time, too fast for the eye to see.",
    checked: "led",
  },
  "led-matrix": {
    text: "A square of dots behind a chip that keeps them lit, so the board only sends what changes.",
    checked: "openform",
  },
  stepper: {
    text: "A motor with four coils. Switching them on in turn moves it a small step at a time.",
    checked: "openform",
  },
  clock: {
    text: "A chip with its own crystal that counts seconds and days, and is asked for them over two wires.",
    checked: "openform",
  },
  "motion-chip": {
    text: "A chip with tiny weights on springs inside, which shift as it is tilted or turned.",
    checked: "openform",
  },
  keypad: {
    text: "Each key joins one row wire to one column wire, so a board needs far fewer wires than there are keys.",
    checked: "openform",
  },
  "ir-receiver": {
    text: "A remote flashes infrared light in a code, and this turns the flashes into pulses that a board can count.",
    checked: "openform",
  },
  "card-reader": {
    text: "Its aerial powers a card that is held close, and the card answers with its number.",
    checked: "openform",
  },
  dht11: {
    text: "Measures the air and answers on one wire, with short and long pulses for noughts and ones.",
    checked: "openform",
  },
  joystick: {
    text: "A thumb stick with two knobs inside, one for each direction, and a button under it.",
    checked: "divider",
  },
  "character-screen": { text: "A screen that shows letters in rows.", checked: "character_screen" },
  st7789: {
    text: "A small colour screen. It has a light of its own behind the picture.",
    checked: "tft",
  },
  ssd1306: { text: "A screen of small dots that each give light by themselves.", checked: "oled" },
};

export const JOINT: Record<Motion["motion"], Text> = {
  fixed: { text: "The two are held together and do not move against each other.", checked: "openform" },
  turns: { text: "One turns against the other about a line, like a door on its hinges.", checked: "openform" },
  slides: { text: "One slides along the other in a straight line, like a drawer.", checked: "openform" },
};

export const PROBLEM: Record<ProblemKind, Text> = {
  unsupported: {
    text: "Everything has weight. What nothing holds up falls, so each piece needs a way down to what stands on the desk.",
    checked: "openform",
  },
  snapped: {
    text: "Everything that stretches has a pull at which it breaks. A longer one, or a thicker one, takes more.",
    checked: "openform",
  },
  tips: {
    text: "Something stays standing while the centre of its weight is over its foot. Past the edge, gravity turns it over.",
    checked: "openform",
  },
  overloaded: {
    text: "Weight far from where a part is held bends it there. A thicker part takes far more: twice as thick, four times.",
    checked: "openform",
  },
  missing_ground: {
    text: "A voltage is always the difference between two points. Without a shared ground, two parts count from different points.",
    checked: "voltage",
  },
  not_powered: {
    text: "Current only flows round a closed loop, out of the supply and back to it.",
    checked: "circuit",
  },
  wrong_voltage: {
    text: "Each part is made for a range of voltage. Too much can break it, and with too little it does not work well.",
    checked: "levels",
  },
  wrong_pin: { text: "openform's simulation of this part looks for pins with certain names.", checked: "openform" },
  outputs_fight: {
    text: "When one output pulls up and another pulls down on the same wire, they work against each other, which can damage them.",
    checked: "i2c",
  },
  used_twice: {
    text: "Everything on one wire has the same voltage, so two parts on one pin of a board always get the same signal.",
    checked: "voltage",
  },
  short: {
    text: "A short circuit: the current finds a way with almost nothing to limit it. Things can get hot, burn or break.",
    checked: "circuit",
  },
  two_supplies: {
    text: "Two supplies on one wire push current into each other, and can damage both.",
    checked: "circuit",
  },
  too_much_current: { text: "More current than a part is made for heats it, and can burn it out.", checked: "circuit" },
  floating: {
    text: "A pin that is joined to nothing picks up noise, and reads on or off by chance. A pull-up or pull-down resistor gives it a value at rest.",
    checked: "pull_up",
  },
  unclear_level: {
    text: "A pin reads a high voltage as on and a low one as off. In between, nobody can say which it is.",
    checked: "levels",
  },
  backwards: {
    text: "Some parts have a plus and a minus side. Turned round they do not work, and some break.",
    checked: "polarity",
  },
  same_address: {
    text: "Parts that share the two wires of I2C are told apart by their address, so each needs its own.",
    checked: "i2c_addresses",
  },
  too_fast: {
    text: "A letter screen is busy for a moment after each order, and takes no other until it is done.",
    checked: "letter_controller",
  },
  stalled: {
    text: "The load is more than the motor can turn, or something is in its way. It then takes the most current and gets hot.",
    checked: "stall",
  },
  wire_pulled: {
    text: "A loose wire is too short for this movement, so it would pull out or break.",
    checked: "openform",
  },
  wire_twisted: {
    text: "A wire that crosses a joint turning round and round winds up until it breaks.",
    checked: "openform",
  },
  wire_caught: { text: "A moving piece can hook a loose wire and drag it off.", checked: "openform" },
  unknown_value: { text: "openform needs this figure and does not guess it.", checked: "openform" },
  no_model: { text: "openform cannot simulate this part yet, so it does nothing in a run.", checked: "openform" },
  not_simulated: { text: "openform leaves this out of a run, so a run says nothing about it.", checked: "openform" },
};
