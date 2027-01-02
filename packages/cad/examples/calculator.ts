// A scientific calculator that is all in its Arduino: 30 push buttons wired as a matrix of six
// rows and five columns, and a 0.96 inch screen. z is up, the screen is towards +y. Sizes are in mm.
import type { Definition } from "../tests/make-examples.test.ts";

// Each key: its name in the app, the words under it, and the words over it for after SHIFT.
const KEYS: [name: string, label: string, shifted?: string][][] = [
  [
    ["SHIFT", "SHIFT"],
    ["sin", "sin", "asin"],
    ["cos", "cos", "acos"],
    ["tan", "tan", "atan"],
    ["Power", "^", "x!"],
  ],
  [
    ["Open bracket", "(", "π"],
    ["Close bracket", ")", "e"],
    ["Square root", "√", "x²"],
    ["ln", "ln", "e^x"],
    ["log", "log", "10^x"],
  ],
  [
    ["7", "7"],
    ["8", "8"],
    ["9", "9"],
    ["Delete", "DEL"],
    ["Clear", "AC"],
  ],
  [
    ["4", "4"],
    ["5", "5"],
    ["6", "6"],
    ["Times", "×"],
    ["Divide", "÷"],
  ],
  [
    ["1", "1"],
    ["2", "2"],
    ["3", "3"],
    ["Plus", "+"],
    ["Minus", "-"],
  ],
  [
    ["0", "0"],
    ["Point", "."],
    ["Negative", "(-)"],
    ["Ans", "Ans"],
    ["Equals", "="],
  ],
];
const ACROSS = [-30, -15, 0, 15, 30];
const DOWN = [22, 9, -4, -17, -30, -43];
const LID = 28;
// A button's legs lie here: its body fills a square hole in the lid, and its cap stands 1.6 out.
const BUTTON_Z = LID - 2.7;
// The middle of the screen's board.
const SCREEN_Y = 52;
const CORNERS: [number, number][] = [
  [-38, 79],
  [38, 79],
  [-38, -52],
  [38, -52],
];

// The letters on the lid, 3 dots wide and 5 high, one number for each row from the top.
const DOTS: Record<string, string> = {
  "0": "75557",
  "1": "26227",
  "2": "71747",
  "3": "71717",
  "4": "55711",
  "5": "74717",
  "6": "74757",
  "7": "71111",
  "8": "75757",
  "9": "75717",
  A: "75755",
  C: "74447",
  D: "65556",
  E: "74747",
  F: "74744",
  H: "55755",
  I: "72227",
  L: "44447",
  S: "74717",
  T: "72222",
  a: "03553",
  c: "03443",
  e: "02743",
  g: "03571",
  i: "20222",
  l: "62227",
  n: "06555",
  o: "02552",
  s: "03637",
  t: "27221",
  x: "05225",
  "^": "25000",
  "!": "22202",
  "²": "62470",
  "(": "12221",
  ")": "42224",
  "-": "00700",
  "+": "02720",
  "=": "07070",
  ".": "00002",
  "×": "05250",
  "÷": "20702",
  "√": "11562",
  π: "07555",
};

// The boxes of some words with their middle at x, y: one box for each run of dots in a row.
function letters(text: string, x: number, y: number, dot = 0.6): string[] {
  const chars = [...text];
  const left = x - ((chars.length * 4 - 1) * dot) / 2;
  return chars.flatMap((char, n) =>
    [...DOTS[char]!].flatMap((digit, row) => {
      const bits = Number(digit).toString(2).padStart(3, "0");
      return [...bits.matchAll(/1+/g)].map((run) => {
        const x1 = left + (n * 4 + run.index) * dot;
        const y1 = y + (2.5 - row - 1) * dot;
        const at = (v: number) => v.toFixed(2);
        return `[${at(x1)}, ${at(y1)}, ${at(x1 + run[0].length * dot)}, ${at(y1 + dot)}]`;
      });
    }),
  );
}

// The looks were drawn by openform's agent from photos of real calculators: a dark body, a black
// surround for the screen, white number keys, dark pills for functions, orange DEL and AC.
const outline = `// The calculator's outline, with its corners rounded more at the bottom.
function outline(cad, inset) {
  const L = -43 + inset, R = 43 - inset, B = -57 + inset, T = 84 - inset;
  const t = 8 - inset, b = 10 - inset, k = Math.SQRT1_2;
  return cad.draw([L + t, T])
    .lineTo([R - t, T]).threePointsArcTo([R, T - t], [R - t + t * k, T - t + t * k])
    .lineTo([R, B + b]).threePointsArcTo([R - b, B], [R - b + b * k, B + b - b * k])
    .lineTo([L + b, B]).threePointsArcTo([L, B + b], [L + b - b * k, B + b - b * k])
    .lineTo([L, T - t]).threePointsArcTo([L + t, T], [L + t - t * k, T - t + t * k])
    .close();
}
const prism = (cad, inset, z0, z1) => outline(cad, inset).sketchOnPlane("XY").extrude(z1 - z0).translateZ(z0);
`;

// Boxes of dots, raised 0.4 from z, joined in pairs, which is much quicker than one at a time.
const raised = (boxes: string[], z: number) => `const dots = [
    ${boxes.join(",\n    ")},
  ];
  const shapes = dots.map(([x1, y1, x2, y2]) => cad.makeBox([x1, y1, ${z}], [x2, y2, ${z + 0.4}]));
  while (shapes.length > 1) shapes.splice(0, 2, shapes[0].fuse(shapes[1])), shapes.push(shapes.shift());`;

// What SHIFT does is printed on the lid, above its key.
const PRINTS = [0, 1].map((r) => ({
  id: `shifts-${r + 1}`,
  name: `Shift names, row ${r + 1}`,
  boxes: KEYS[r]!.flatMap(([, , text], c) => (text ? letters(text, ACROSS[c]!, DOWN[r]! + 5) : [])),
}));

const printed = ({ name, boxes }: (typeof PRINTS)[number]) => `// ${name}, raised 0.4 on the lid.
function main(cad) {
  ${raised(boxes, LID)}
  return [{ shape: shapes[0], name: "${name}", colour: "#f0a030" }];
}
`;

// One cap for each key: width, depth, corner, top, colour, its letters' colour and dot size.
const KINDS = {
  number: [12, 9.4, 3.4, 31.6, "#f1f1ec", "#17181c", 0.8],
  delete: [12, 9.4, 3.4, 31.6, "#e8731c", "#17181c", 0.7],
  function: [10.8, 6.4, 3.1, 31, "#121317", "#f1f1ec", 0.6],
  shift: [11.4, 6.8, 3.3, 31.2, "#e6c43a", "#17181c", 0.5],
} as const;
const kind = (r: number, c: number): keyof typeof KINDS =>
  r === 0 && c === 0 ? "shift" : r < 2 ? "function" : r === 2 && c > 2 ? "delete" : "number";
const CAPS = KEYS.flatMap((row, r) =>
  row.map(([name, text], c) => {
    const [width, depth, corner, top, colour, ink, dot] = KINDS[kind(r, c)];
    const [x, y] = [ACROSS[c]!, DOWN[r]!];
    return {
      id: `cap-${r + 1}-${c + 1}`,
      key: `key-${r + 1}-${c + 1}`,
      name: `${name} cap`,
      code: `// The cap of the ${name} key, with a socket for its button's plunger.
function main(cad) {
  const cap = cad.drawRoundedRectangle(${width}, ${depth}, ${corner}).translate(${x}, ${y}).sketchOnPlane("XY")
    .extrude(${top} - 28.5).translateZ(28.5).fillet(0.7, (e) => e.inPlane("XY", ${top}))
    .cut(cad.makeCylinder(1.85, 1.6, [${x}, ${y}, 28]));
  ${raised(letters(text, x, y, dot), top)}
  return [
    { shape: cap, name: "Cap", colour: "${colour}" },
    { shape: shapes[0], name: "Letters", colour: "${ink}" },
  ];
}
`,
    };
  }),
);

const BEZEL = `// The dark surround of the screen, with the brand above it. All sizes are in mm.
const FONT = {
  o: ["....", "....", ".##.", "#..#", "#..#", "#..#", ".##.", "....", "...."],
  p: ["....", "....", "###.", "#..#", "#..#", "#..#", "###.", "#...", "#..."],
  e: ["....", "....", ".##.", "#..#", "####", "#...", ".###", "....", "...."],
  n: ["....", "....", "###.", "#..#", "#..#", "#..#", "#..#", "....", "...."],
  f: [".##", "#..", "###", "#..", "#..", "#..", "#..", "...", "..."],
  r: ["...", "...", "#.#", "##.", "#..", "#..", "#..", "...", "..."],
  m: [".....", ".....", "##.#.", "#.#.#", "#.#.#", "#.#.#", "#.#.#", ".....", "....."],
};
function main(cad) {
  const rounded = (w, h, r, y, z0, z1) =>
    cad.drawRoundedRectangle(w, h, r).translate(0, y).sketchOnPlane("XY").extrude(z1 - z0).translateZ(z0);
  // Rounded widely at the top, which keeps it clear of the lid's screws at (±38, 79).
  const W = 39, B = 33, T = 82, t = 14, b = 4, k = Math.SQRT1_2;
  let frame = cad.draw([-W + t, T])
    .lineTo([W - t, T]).threePointsArcTo([W, T - t], [W - t + t * k, T - t + t * k])
    .lineTo([W, B + b]).threePointsArcTo([W - b, B], [W - b + b * k, B + b - b * k])
    .lineTo([-W + b, B]).threePointsArcTo([-W, B + b], [-W + b - b * k, B + b - b * k])
    .lineTo([-W, T - t]).threePointsArcTo([-W + t, T], [-W + t - t * k, T - t + t * k])
    .close().sketchOnPlane("XY").extrude(1.2).translateZ(${LID}).fillet(0.6, (e) => e.inPlane("XY", ${LID + 1.2}));
  frame = frame.cut(rounded(60.4, 32.7, 2.2, 54.75, ${LID - 1}, ${LID + 3}));
  // The window inside the trim is x ±29, y 39.6 to 69.9, a little larger than the lid's.
  const trim = rounded(60.4, 32.7, 2.2, 54.75, ${LID}, ${LID + 1.4}).cut(rounded(58, 30.3, 1, 54.75, ${LID - 1}, ${LID + 3}));
  const word = "openform", px = 0.9, top = 80.6;
  let x = -([...word].reduce((n, c) => n + FONT[c][0].length + 1, -1) * px) / 2;
  let brand = null;
  for (const c of word) {
    // One box for each run of dots in a row, which keeps the file small.
    FONT[c].forEach((row, j) => {
      for (const run of row.matchAll(/#+/g)) {
        const [a, e] = [x + run.index * px, x + (run.index + run[0].length) * px];
        const d = cad.makeBox([a - 0.03, top - (j + 1) * px - 0.03, ${LID + 1}], [e + 0.03, top - j * px + 0.03, ${LID + 1.6}]);
        brand = brand ? brand.fuse(d) : d;
      }
    });
    x += (FONT[c][0].length + 1) * px;
  }
  return [
    { shape: frame.cut(brand), name: "Surround", colour: "#0e0f12" },
    { shape: trim, name: "Trim", colour: "#8a909a" },
    { shape: brand, name: "Brand", colour: "#e4e7ec" },
  ];
}
`;

const SKETCH = `// A scientific calculator. 30 keys are a matrix: 6 rows on pins 2 to 7 and 5 columns on pins
// 8 to 12. The screen is 128 by 64, on the I2C pins. Angles are in degrees.

const byte ROWS[6] = {2, 3, 4, 5, 6, 7};
const byte COLS[5] = {8, 9, 10, 11, 12};
const byte SCREEN = 0x3C;

// What the keys put in the sum. Digits and signs are themselves; the rest are the letters below.
// s c t: sin cos tan, S C T: their inverses, q: root, l g: ln log, E X: e^ 10^,
// p e: pi and e, A: Ans, Q: squared, n: a minus sign.
const char PLAIN[6][5] = {
  {'H', 's', 'c', 't', '^'}, {'(', ')', 'q', 'l', 'g'}, {'7', '8', '9', 'D', 'K'},
  {'4', '5', '6', '*', '/'}, {'1', '2', '3', '+', '-'}, {'0', '.', 'n', 'A', '='}};
const char SHIFTED[6][5] = {
  {'H', 'S', 'C', 'T', '!'}, {'p', 'e', 'Q', 'E', 'X'}, {'7', '8', '9', 'D', 'K'},
  {'4', '5', '6', '*', '/'}, {'1', '2', '3', '+', '-'}, {'0', '.', 'n', 'A', '='}};

// The screen's letters, 5 dots wide: one byte for each column, the top dot in the low bit.
const char HAVE[] PROGMEM = " 0123456789+-*/().^!=ABDEGHIMNRSabcdeghilmnoprstuxy_";
const byte FONT[][5] PROGMEM = {
  {0x00,0x00,0x00,0x00,0x00}, {0x3E,0x51,0x49,0x45,0x3E}, {0x00,0x42,0x7F,0x40,0x00},
  {0x42,0x61,0x51,0x49,0x46}, {0x21,0x41,0x45,0x4B,0x31}, {0x18,0x14,0x12,0x7F,0x10},
  {0x27,0x45,0x45,0x45,0x39}, {0x3C,0x4A,0x49,0x49,0x30}, {0x01,0x71,0x09,0x05,0x03},
  {0x36,0x49,0x49,0x49,0x36}, {0x06,0x49,0x49,0x29,0x1E}, {0x08,0x08,0x3E,0x08,0x08},
  {0x08,0x08,0x08,0x08,0x08}, {0x22,0x14,0x08,0x14,0x22}, {0x08,0x08,0x2A,0x08,0x08},
  {0x00,0x1C,0x22,0x41,0x00}, {0x00,0x41,0x22,0x1C,0x00}, {0x00,0x60,0x60,0x00,0x00},
  {0x04,0x02,0x01,0x02,0x04}, {0x00,0x00,0x5F,0x00,0x00}, {0x14,0x14,0x14,0x14,0x14},
  {0x7E,0x11,0x11,0x11,0x7E}, {0x7F,0x49,0x49,0x49,0x36}, {0x7F,0x41,0x41,0x22,0x1C},
  {0x7F,0x49,0x49,0x49,0x41}, {0x3E,0x41,0x49,0x49,0x7A}, {0x7F,0x08,0x08,0x08,0x7F},
  {0x00,0x41,0x7F,0x41,0x00}, {0x7F,0x02,0x0C,0x02,0x7F}, {0x7F,0x04,0x08,0x10,0x7F},
  {0x7F,0x09,0x19,0x29,0x46}, {0x46,0x49,0x49,0x49,0x31}, {0x20,0x54,0x54,0x54,0x78},
  {0x7F,0x48,0x44,0x44,0x38}, {0x38,0x44,0x44,0x44,0x20}, {0x38,0x44,0x44,0x48,0x7F},
  {0x38,0x54,0x54,0x54,0x18}, {0x0C,0x52,0x52,0x52,0x3E}, {0x7F,0x08,0x04,0x04,0x78},
  {0x00,0x44,0x7D,0x40,0x00}, {0x00,0x41,0x7F,0x40,0x00}, {0x7C,0x04,0x18,0x04,0x78},
  {0x7C,0x08,0x04,0x04,0x78}, {0x38,0x44,0x44,0x44,0x38}, {0x7C,0x14,0x14,0x14,0x08},
  {0x7C,0x08,0x04,0x04,0x08}, {0x48,0x54,0x54,0x54,0x20}, {0x04,0x3F,0x44,0x40,0x20},
  {0x3C,0x40,0x40,0x20,0x7C}, {0x44,0x28,0x10,0x28,0x44}, {0x0C,0x50,0x50,0x50,0x3C},
  {0x40,0x40,0x40,0x40,0x40}};
// Signs that are not in plain text, by the codes 1 to 5: root, pi, times, divide, squared.
const byte SIGNS[][5] PROGMEM = {
  {0x10,0x20,0x7F,0x01,0x01}, {0x44,0x3C,0x04,0x7C,0x44}, {0x22,0x14,0x08,0x14,0x22},
  {0x08,0x08,0x2A,0x08,0x08}, {0x00,0x19,0x15,0x12,0x00}};

char sum[49];        // the keys of the sum, one letter each
byte length = 0;
char result[17] = "";
float ans = 0;
bool shift = false, done = false;
char screen[8][22];  // what each band of the screen says
char held = 0, seen = 0;

void twi(byte control) {
  TWCR = control | _BV(TWINT) | _BV(TWEN);
  while (!(TWCR & _BV(TWINT))) {}
}
void send(byte value) {
  TWDR = value;
  twi(0);
}
void begin(byte kind) {
  twi(_BV(TWSTA));
  send(SCREEN << 1);
  send(kind);  // 0x00 for commands, 0x40 for dots
}
void end() {
  TWCR = _BV(TWINT) | _BV(TWEN) | _BV(TWSTO);
  while (TWCR & _BV(TWSTO)) {}
}

byte dots(char c, byte column) {
  if (c >= 1 && c <= 5) return pgm_read_byte(&SIGNS[c - 1][column]);
  const char *at = strchr_P(HAVE, c);
  return at ? pgm_read_byte(&FONT[at - HAVE][column]) : 0;
}

// Bands 0 and 5 are small. The sum (two lines) and the answer are twice as large, 10 letters
// to a line, each on two bands: its top half on the first and its bottom half on the second.
void draw() {
  begin(0x00);
  send(0x21); send(0); send(127);
  send(0x22); send(0); send(7);
  end();
  begin(0x40);
  for (byte band = 0; band < 8; band++) {
    bool large = band != 0 && band != 5;
    byte row = !large ? band : band < 3 ? 1 : band < 5 ? 3 : 6;
    const char *text = screen[row];
    for (byte x = 0; x < 128; x++) {
      byte cell = large ? 12 : 6;
      byte n = x / cell, column = (x % cell) / (large ? 2 : 1);
      byte bits = 0;
      if (n < strlen(text) && column < 5) bits = dots(text[n], column);
      if (large) {
        byte half = band == row ? bits : bits >> 4;
        bits = 0;
        for (byte i = 0; i < 4; i++)
          if (half & (1 << i)) bits |= 3 << (i * 2);
      }
      send(bits);
    }
  }
  end();
}

// How a letter of the sum is shown.
const __FlashStringHelper *shown(char k) {
  switch (k) {
    case 's': return F("sin(");
    case 'c': return F("cos(");
    case 't': return F("tan(");
    case 'S': return F("asin(");
    case 'C': return F("acos(");
    case 'T': return F("atan(");
    case 'q': return F("\\1(");
    case 'l': return F("ln(");
    case 'g': return F("log(");
    case 'E': return F("e^(");
    case 'X': return F("10^(");
    case 'p': return F("\\2");
    case 'A': return F("Ans");
    case 'Q': return F("\\5");
    case '*': return F("\\3");
    case '/': return F("\\4");
    case 'n': return F("-");
    default: return 0;
  }
}

// The two lines of the sum: the last 19 letters of it, with the cursor after them.
void show() {
  // 48 keys of five letters each at most, the cursor and the end.
  char line[48 * 5 + 2];
  byte n = 0;
  for (byte i = 0; i < length; i++) {
    const __FlashStringHelper *word = shown(sum[i]);
    if (word) {
      strcpy_P(line + n, (PGM_P)word);
      n += strlen(line + n);
    } else {
      line[n++] = sum[i];
    }
  }
  if (!done) line[n++] = '_';
  line[n] = 0;
  const char *from = line + (n > 20 ? n - 20 : 0);
  memset(screen, 0, sizeof screen);
  strcpy(screen[0], "DEG");
  if (shift) strcpy(screen[0], "DEG     SHIFT");
  strncpy(screen[1], from, 10);
  if (strlen(from) > 10) strncpy(screen[3], from + 10, 10);
  // The answer stands at the right.
  byte pad = 10 - min((size_t)10, strlen(result));
  memset(screen[6], ' ', pad);
  strncpy(screen[6] + pad, result, 10);
  draw();
}

// The sum is read from left to right, and binds as a pocket calculator does:
// brackets and functions, then ^ ! and squared, then a minus sign, then times and divide.
const char *p;
bool bad;

float total();

float number() {
  float v = 0, place = 0;
  bool any = false;
  for (; isdigit(*p) || *p == '.'; p++) {
    if (*p == '.') {
      if (place) bad = true;
      place = 1;
      continue;
    }
    any = true;
    if (place) {
      place *= 10;
      v += (*p - '0') / place;
    } else {
      v = v * 10 + (*p - '0');
    }
  }
  if (!any) bad = true;
  return v;
}

// Brackets held open. Each one takes stack, and an Uno has 2 KB of RAM.
byte depth;

float one() {
  char k = *p;
  if (isdigit(k) || k == '.') return number();
  if (!k) {
    bad = true;
    return 0;
  }
  p++;
  if (k == 'p') return PI;
  if (k == 'e') return 2.7182818;
  if (k == 'A') return ans;
  if (!strchr("(sctSCTqlgEX", k)) {
    bad = true;
    return 0;
  }
  if (++depth > 12) {
    bad = true;
    depth--;
    return 0;
  }
  float v = total();
  depth--;
  if (*p == ')') p++;  // a bracket left open is closed at the end
  switch (k) {
    // A sine of 180 degrees is 0, not what is left over from rounding.
    case 's': return fmod(v, 180) == 0 ? 0 : sin(v * DEG_TO_RAD);
    case 'c': return fabs(fmod(v, 180)) == 90 ? 0 : cos(v * DEG_TO_RAD);
    case 't':
      if (fabs(fmod(v, 180)) == 90) return INFINITY;
      return fmod(v, 180) == 0 ? 0 : tan(v * DEG_TO_RAD);
    case 'S': return asin(v) * RAD_TO_DEG;
    case 'C': return acos(v) * RAD_TO_DEG;
    case 'T': return atan(v) * RAD_TO_DEG;
    case 'q': return sqrt(v);
    case 'l': return log(v);
    case 'g': return log10(v);
    case 'E': return exp(v);
    case 'X': return pow(10, v);
    default: return v;
  }
}

float factorial(float v) {
  if (v < 0 || v > 33 || v != floor(v)) return NAN;
  float f = 1;
  for (byte i = 2; i <= v; i++) f *= i;
  return f;
}

float signedValue();

float power() {
  float v = one();
  while (*p == '!' || *p == 'Q') v = *p++ == '!' ? factorial(v) : v * v;
  if (*p == '^') {
    p++;
    v = pow(v, signedValue());
  }
  return v;
}

float signedValue() {
  if (*p == 'n' || *p == '-') {
    p++;
    return -signedValue();
  }
  return power();
}

float product() {
  float v = signedValue();
  for (;;) {
    char k = *p;
    if (k == '*') { p++; v *= signedValue(); }
    else if (k == '/') { p++; v /= signedValue(); }
    else if (k && strchr("(sctSCTqlgEXpeA", k)) v *= power();  // 2pi, 3(4+1)
    else return v;
  }
}

float total() {
  float v = product();
  while (*p == '+' || *p == '-') {
    char k = *p++;
    float w = product();
    v = k == '+' ? v + w : v - w;
  }
  return v;
}

// Seven figures at most, and ten letters, which is what fits on the screen.
void write(float v) {
  float size = fabs(v);
  if (size >= 1e7 || (size < 1e-4 && size > 0)) {
    dtostre(v, result, 3, 0);
    return;
  }
  int places = size == 0 ? 0 : 6 - (int)floor(log10(size));
  dtostrf(v, 1, constrain(places, 0, 7), result);
  if (strchr(result, '.')) {
    char *last = result + strlen(result) - 1;
    while (*last == '0') *last-- = 0;
    if (*last == '.') *last = 0;
  }
}

void solve() {
  if (!length) return;
  sum[length] = 0;
  p = sum;
  bad = false;
  float v = total();
  done = true;
  if (bad || *p) strcpy(result, "Bad input");
  else if (isnan(v) || isinf(v)) strcpy(result, "Math error");
  else {
    ans = v;
    write(v);
  }
  Serial.println(result);
}

void press(char k) {
  if (k == 'H') {
    shift = !shift;
  } else {
    shift = false;
    if (k == 'K') {
      length = 0;
      result[0] = 0;
      done = false;
    } else if (k == '=') {
      solve();
    } else if (k == 'D') {
      if (length && !done) length--;
      done = false;
      result[0] = 0;
    } else {
      // After an answer, a sign goes on from it and anything else starts a new sum.
      if (done) {
        length = 0;
        if (strchr("+-*/^!Q", k)) sum[length++] = 'A';
        done = false;
        result[0] = 0;
      }
      if (length < 48) sum[length++] = k;
    }
  }
  show();
}

// Which key is down: one column at a time is pulled low, and the rows are read.
char scan() {
  char found = 0;
  for (byte c = 0; c < 5; c++) {
    pinMode(COLS[c], OUTPUT);
    digitalWrite(COLS[c], LOW);
    delayMicroseconds(5);
    for (byte r = 0; r < 6; r++)
      if (digitalRead(ROWS[r]) == LOW) found = r * 5 + c + 1;
    pinMode(COLS[c], INPUT);
  }
  return found;
}

void setup() {
  for (byte r = 0; r < 6; r++) pinMode(ROWS[r], INPUT_PULLUP);
  pinMode(SDA, INPUT_PULLUP);
  pinMode(SCL, INPUT_PULLUP);
  Serial.begin(9600);
  TWBR = 12;  // 400 kHz
  pinMode(A0, OUTPUT);  // the screen's reset
  digitalWrite(A0, LOW); delay(10);
  digitalWrite(A0, HIGH); delay(10);
  begin(0x00);
  send(0x20); send(0x00);  // dots go across, then down
  send(0xA1); send(0xC8);  // the right way up
  send(0x8D); send(0x14);  // make the voltage for the screen
  send(0xAF);              // on
  end();
  show();
}

void loop() {
  // A key counts once it reads the same twice, 10 ms apart, and once for each press.
  char now = scan();
  if (now == seen && now != held) {
    held = now;
    if (now) {
      byte r = (now - 1) / 5, c = (now - 1) % 5;
      press(shift ? SHIFTED[r][c] : PLAIN[r][c]);
    }
  }
  seen = now;
  delay(10);
}
`;

const id = (r: number, c: number) => `key-${r + 1}-${c + 1}`;
const pieces: Definition["pieces"] = [
  ["board", "arduino-uno-r3", "Uno", [-26.67, 75, 3], [0, 0, -Math.SQRT1_2, Math.SQRT1_2]],
  ["screen", "oled-128x64-242", "Screen", [0, SCREEN_Y, LID - 5]],
  ...KEYS.flatMap((row, r) =>
    row.map(([name], c): Definition["pieces"][number] => [
      id(r, c),
      "push-button",
      `${name} key`,
      [ACROSS[c]!, DOWN[r]!, BUTTON_Z],
    ]),
  ),
];

// Rows run from key to key across the calculator, and columns down it. Every wire stays under
// the keys' pins, clear of the lid just above them.
const UNDER = BUTTON_Z - 4;
const rowWires = KEYS.map((row, r) =>
  row.map((_, c): Definition["wires"][number] => {
    const [x, y] = [ACROSS[c]!, DOWN[r]! + 2.25];
    return c
      ? [`${id(r, c - 1)}.a2`, `${id(r, c)}.a1`, "white", [[x - 7.5, y, UNDER]]]
      : [`board.d${r + 2}`, `${id(r, c)}.a1`, "white", [[x - 3.25, y, UNDER]]];
  }),
);
const columnWires = ACROSS.map((x, c) =>
  DOWN.map((y, r): Definition["wires"][number] =>
    r
      ? [`${id(r - 1, c)}.b2`, `${id(r, c)}.b1`, "yellow", [[x + 4.5, y + 4, UNDER]]]
      : [`board.d${c + 8}`, `${id(0, c)}.b1`, "yellow", [[x - 3.25, y - 2.25, UNDER]]],
  ),
);
// The screen's pins run down its right side. CS and DC go to ground and RST to A0.
const screenWires = (
  [
    ["power", "5v", "red"],
    ["ground", "gnd-1", "black"],
    ["data", "a4", "blue"],
    ["clock", "a5", "green"],
    ["select", "gnd-2", "black"],
    ["command", "gnd-3", "black"],
    ["reset", "a0", "white"],
  ] as const
).map(([from, to, colour], n): Definition["wires"][number] => [
  `screen.${from}`,
  `board.${to}`,
  colour,
  [[20.1, SCREEN_Y + 6.15 - 2.54 * n, UNDER]],
]);
const wires = [...rowWires.flat(), ...columnWires.flat(), ...screenWires];
const named = (list: Definition["wires"]) => list.map(([from, to]) => `${from}>${to}`);

const steps: NonNullable<Definition["steps"]> = [
  {
    slug: "print",
    title: "Print the case",
    instruction: "Print the case, the lid, the screen surround and the key caps, each in its own colours.",
    pieces: ["chassis"],
  },
  {
    slug: "cut",
    title: "Cut and strip the wires",
    instruction:
      "Cut 67 lengths of thin wire: white for rows, yellow for columns, and seven for the screen. Strip 3 mm at each end.",
    wires: named(wires),
  },
  {
    slug: "lid",
    title: "Lay the lid face down",
    instruction: "Turn the printed lid over. The buttons go into its square holes from this side.",
    pieces: ["frontplate", ...PRINTS.map((p) => p.id)],
  },
  ...rowWires.map((row, r) => ({
    slug: `row-${r + 1}`,
    title: `Fit and solder row ${r + 1}`,
    instruction: `Push the five buttons of row ${r + 1} into their holes, legs pointing left and right, with a dab of glue. Join their upper legs from key to key with white wire. Leave the first wire long, for pin D${r + 2}.`,
    pieces: KEYS[r]!.map((_, c) => id(r, c)),
    wires: named(row),
    action: { do: "solder", at: id(r, 0) },
  })),
  ...columnWires.map((column, c) => ({
    slug: `column-${c + 1}`,
    title: `Solder column ${c + 1}`,
    instruction: `Join the lower legs of column ${c + 1} from key to key with yellow wire. Leave the first wire long, for pin D${c + 8}.`,
    wires: named(column),
    action: { do: "solder", at: id(0, c) },
  })),
  {
    slug: "screen",
    title: "Fit the screen",
    instruction:
      "Move the two resistors on the screen's back to I2C. Stick its glass into the lid's pocket with thin double-sided tape round the window, pins to the right. Solder its seven wires.",
    pieces: ["screen"],
    wires: named(screenWires),
    action: { do: "solder", at: "screen" },
  },
  {
    slug: "board",
    title: "Fit the Uno and plug in",
    instruction:
      "Set the Uno in the case, USB towards the slot, and glue it down. Push each long wire's end into its pin, as shown.",
    pieces: ["board"],
  },
  {
    slug: "sketch",
    title: "Load the sketch",
    instruction: "Plug the Uno into the computer by USB and load the sketch.",
    action: { do: "plug", into: "board" },
  },
  {
    slug: "caps",
    title: "Close up and put on the caps",
    instruction:
      "Set the lid on the case, with no wire under its edge, and drive a screw into each corner. Glue the screen surround round the window, brand at the top. Press each cap onto its button, then press 7 × 6 = and see 42.",
    pieces: ["bezel", ...CAPS.map((cap) => cap.id)],
  },
];

const corners = `[${CORNERS.map(([x, y]) => `[${x}, ${y}]`).join(", ")}]`;

export const calculator: Definition = {
  key: "calculator",
  name: "Calculator",
  tagline: "A scientific calculator",
  summary:
    "A pocket scientific calculator with 30 keys and a wide screen: sums with brackets, trigonometry, logarithms, roots and powers. It needs no app. All of it is in the Arduino's sketch.",
  brand: { tagline: "Sums, worked out", shape: "square", letters: "CA", ink: "#1e3a8a", paper: "#eff6ff" },
  brief: `# Calculator

A scientific calculator. Press the keys on the model, or in the list of parts, and read the screen. It needs no app: the sketch on the Uno does all of it.

## Keys

The words under a key are what it does. The yellow words over it are what it does after **SHIFT**. Angles are in degrees.

Brackets that are left open are closed at \`=\`. A sign typed after an answer goes on from that answer. \`Ans\` is the last answer.

Answers have up to seven figures. The Uno's numbers are no finer than that. Very large and very small ones are written as \`1.235e+07\`.

## How it is wired

The 30 keys are a matrix: six rows on D2 to D7 and five columns on D8 to D12. The sketch pulls one column low at a time and reads the rows. There are no diodes, so hold one key at a time.

The screen is a 2.42 inch OLED on A4 and A5, with its reset on A0, and takes 5 V from the Uno. The calculator takes its power from the USB socket.

This is an example that came with openform.`,
  use: "Plug the Uno into USB, press 7 × 6 = and read 42.",
  chassis: {
    name: "Case",
    code: `// A tray that holds the Uno, with a post in each corner for the lid's screws. All sizes are in
// mm, z is up, and the screen is towards +y.
${outline}function main(cad) {
  const box = (x1, x2, y1, y2, z1, z2) => cad.makeBox([x1, y1, z1], [x2, y2, z2]);
  // The slot in the top wall is for the USB cable.
  let tray = prism(cad, 0, 0, ${LID - 2}).fillet(4, (e) => e.inPlane("XY", 0));
  tray = tray.cut(prism(cad, 2.5, 3, ${LID - 1})).cut(box(4, 19, 78, 85, 3, 17));
  for (const [x, y] of ${corners}) {
    const post = cad.makeCylinder(3.5, ${LID - 5}, [x, y, 3]).intersect(prism(cad, 1, 0, ${LID})).cut(cad.makeCylinder(1.1, 10, [x, y, ${LID - 10}]));
    tray = tray.fuse(post);
  }
  return [{ shape: tray, name: "Case", colour: "#23252b" }];
}
`,
  },
  custom: [
    {
      id: "frontplate",
      name: "Lid",
      code: `// The lid: a square hole for each key, and a window for the screen with a pocket for its glass.
${outline}function main(cad) {
  const box = (x1, x2, y1, y2, z1, z2) => cad.makeBox([x1, y1, z1], [x2, y2, z2]);
  let lid = prism(cad, 0, ${LID - 2}, ${LID}).fillet(0.8, (e) => e.inPlane("XY", ${LID}));
  for (const y of [${DOWN.join(", ")}]) {
    for (const x of [${ACROSS.join(", ")}]) lid = lid.cut(box(x - 3.1, x + 3.1, y - 3.1, y + 3.1, ${LID - 3}, ${LID + 1}));
  }
  lid = lid.cut(box(-30.5, 30.5, ${SCREEN_Y - 18.6}, ${SCREEN_Y + 18.8}, ${LID - 3}, ${LID - 1}));
  lid = lid.cut(box(-28.5, 28.5, ${SCREEN_Y - 12}, ${SCREEN_Y + 17.5}, ${LID - 3}, ${LID + 1}));
  for (const [x, y] of ${corners}) lid = lid.cut(cad.makeCylinder(1.6, 4, [x, y, ${LID - 3}]));
  return [{ shape: lid, name: "Lid", colour: "#353941" }];
}
`,
    },
    { id: "bezel", name: "Screen surround", code: BEZEL },
    ...PRINTS.map((p) => ({ id: p.id, name: p.name, code: printed(p) })),
    ...CAPS.map(({ id, name, code }) => ({ id, name, code })),
  ],
  on: Object.fromEntries([
    ...["bezel", ...PRINTS.map((p) => p.id), ...pieces.slice(1).map(([piece]) => piece)].map((p) => [p, "frontplate"]),
    // A cap goes down with its button, and a press on it presses the button.
    ...CAPS.map((cap) => [cap.id, cap.key]),
  ]),
  places: {},
  pieces,
  wires,
  steps,
  sketch: SKETCH,
  run: { name: "Type your own sums", inputs: [], seconds: 4 },
};
