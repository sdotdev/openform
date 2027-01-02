// The drawings that fall out of the box, drawn here as a child would with crayons:
// shaky lines gone over twice, colouring that misses the edges, and wax grain.

export type Colour = (name: string) => string;
export type Doodle = "arm" | "lamp" | "rocket" | "car" | "cat" | "plant" | "clock" | "robot" | "pen";
/** The first one is in the picked place. "Surprise me" can swap another into it. */
export const DOODLES: Doodle[] = ["arm", "lamp", "rocket", "car", "cat", "plant", "clock", "robot"];

type Point = [number, number];
type Line = { colour: string; points: Point[]; width?: number };
type Shape = { colour: string; fill?: string; points: Point[] };

/** Capital letters as strokes on a 4 by 6 grid. Only the ones the words need. */
const LETTERS: Record<string, string[]> = {
  A: ["06 20 46", "14 34"],
  B: ["06 00 30 41 32 03 34 45 36 06"],
  C: ["41 20 01 05 26 45"],
  E: ["40 00 06 46", "03 33"],
  K: ["00 06", "40 03 46"],
  L: ["00 06 46"],
  M: ["06 00 23 40 46"],
  O: ["20 01 05 26 45 41 20"],
  P: ["06 00 30 41 32 03"],
  R: ["06 00 30 41 32 03", "23 46"],
  T: ["00 40", "20 26"],
  N: ["06 00 46 40"],
};

const around = (x: number, y: number, rx: number, ry = rx, steps = 14): Point[] =>
  Array.from({ length: steps + 2 }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    return [x + Math.cos(a) * rx, y + Math.sin(a) * ry];
  });
const box = (x: number, y: number, w: number, h: number): Point[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
  [x, y],
];

/** On a sheet of 240 by 180. */
const ART: Record<Doodle, { word: string; shapes: Shape[]; lines: Line[] }> = {
  arm: {
    word: "ARM",
    shapes: [
      { colour: "blue", fill: "blue", points: box(52, 132, 76, 20) },
      {
        colour: "red",
        fill: "red",
        points: [
          [80, 132],
          [60, 76],
          [76, 70],
          [98, 132],
          [80, 132],
        ],
      },
      {
        colour: "orange",
        fill: "orange",
        points: [
          [66, 68],
          [146, 42],
          [152, 58],
          [72, 84],
          [66, 68],
        ],
      },
      { colour: "black", fill: "yellow", points: around(70, 75, 11) },
      { colour: "black", fill: "yellow", points: around(148, 50, 9) },
    ],
    lines: [
      {
        colour: "black",
        points: [
          [156, 52],
          [176, 40],
          [190, 46],
        ],
      },
      {
        colour: "black",
        points: [
          [156, 56],
          [174, 66],
          [188, 62],
        ],
      },
      { colour: "green", points: box(178, 118, 34, 34) },
      {
        colour: "green",
        points: [
          [176, 112],
          [216, 104],
        ],
      },
    ],
  },
  lamp: {
    word: "LAMP",
    shapes: [
      {
        colour: "purple",
        fill: "yellow",
        points: [
          [86, 40],
          [146, 40],
          [172, 92],
          [60, 92],
          [86, 40],
        ],
      },
      { colour: "purple", fill: "purple", points: box(82, 142, 68, 12) },
    ],
    lines: [
      {
        colour: "purple",
        points: [
          [116, 92],
          [116, 142],
        ],
        width: 7,
      },
      ...[-2, -1, 0, 1, 2].map(
        (i): Line => ({
          colour: "orange",
          points: [
            [116 + i * 22, 102],
            [116 + i * 36, 124],
          ],
        }),
      ),
    ],
  },
  rocket: {
    word: "ROCKET",
    shapes: [
      {
        colour: "blue",
        fill: "blue",
        points: [
          [120, 18],
          [146, 56],
          [146, 112],
          [94, 112],
          [94, 56],
          [120, 18],
        ],
      },
      {
        colour: "red",
        fill: "red",
        points: [
          [94, 86],
          [70, 124],
          [94, 112],
          [94, 86],
        ],
      },
      {
        colour: "red",
        fill: "red",
        points: [
          [146, 86],
          [170, 124],
          [146, 112],
          [146, 86],
        ],
      },
      { colour: "black", fill: "yellow", points: around(120, 66, 13) },
      {
        colour: "orange",
        fill: "orange",
        points: [
          [102, 114],
          [112, 148],
          [120, 126],
          [130, 150],
          [138, 114],
          [102, 114],
        ],
      },
    ],
    lines: [
      {
        colour: "yellow",
        points: [
          [40, 40],
          [52, 40],
        ],
      },
      {
        colour: "yellow",
        points: [
          [46, 34],
          [46, 46],
        ],
      },
      {
        colour: "yellow",
        points: [
          [188, 62],
          [200, 62],
        ],
      },
      {
        colour: "yellow",
        points: [
          [194, 56],
          [194, 68],
        ],
      },
    ],
  },
  car: {
    word: "CAR",
    shapes: [
      {
        colour: "red",
        fill: "red",
        points: [
          [38, 118],
          [42, 86],
          [76, 82],
          [96, 56],
          [152, 58],
          [168, 84],
          [202, 90],
          [204, 118],
          [38, 118],
        ],
      },
      { colour: "black", fill: "blue", points: box(102, 64, 40, 20) },
      { colour: "black", fill: "black", points: around(76, 122, 17) },
      { colour: "black", fill: "black", points: around(170, 122, 17) },
    ],
    lines: [
      {
        colour: "green",
        points: [
          [20, 144],
          [220, 140],
        ],
      },
      { colour: "yellow", points: around(204, 34, 15) },
    ],
  },
  cat: {
    word: "CAT",
    shapes: [
      { colour: "orange", fill: "orange", points: around(118, 98, 46, 40) },
      {
        colour: "orange",
        fill: "orange",
        points: [
          [78, 78],
          [78, 34],
          [106, 62],
          [78, 78],
        ],
      },
      {
        colour: "orange",
        fill: "orange",
        points: [
          [158, 78],
          [160, 34],
          [130, 62],
          [158, 78],
        ],
      },
    ],
    lines: [
      { colour: "black", points: around(100, 90, 5), width: 7 },
      { colour: "black", points: around(138, 90, 5), width: 7 },
      {
        colour: "black",
        points: [
          [106, 112],
          [118, 118],
          [132, 110],
        ],
      },
      ...[-1, 1].flatMap((s): Line[] =>
        [0, 12].map((d) => ({
          colour: "black",
          points: [
            [118 + s * 26, 102 + d / 2],
            [118 + s * 70, 94 + d],
          ],
        })),
      ),
    ],
  },
  plant: {
    word: "PLANT",
    shapes: [
      {
        colour: "orange",
        fill: "orange",
        points: [
          [90, 112],
          [150, 112],
          [140, 154],
          [100, 154],
          [90, 112],
        ],
      },
      { colour: "green", fill: "green", points: around(96, 66, 22, 12) },
      { colour: "green", fill: "green", points: around(144, 54, 22, 12) },
      { colour: "red", fill: "red", points: around(120, 34, 14) },
    ],
    lines: [
      {
        colour: "green",
        points: [
          [120, 112],
          [118, 48],
        ],
        width: 7,
      },
      {
        colour: "blue",
        points: [
          [182, 70],
          [176, 86],
          [184, 90],
          [182, 70],
        ],
      },
    ],
  },
  pen: {
    word: "DRAW",
    shapes: [
      {
        colour: "orange",
        fill: "orange",
        points: [
          [150, 60],
          [172, 74],
          [128, 140],
          [106, 126],
          [150, 60],
        ],
      },
      {
        colour: "black",
        points: [
          [106, 126],
          [102, 154],
          [128, 140],
        ],
      },
    ],
    lines: [
      {
        colour: "blue",
        points: [
          [102, 154],
          [84, 146],
          [70, 156],
          [54, 146],
          [40, 154],
        ],
      },
    ],
  },
  clock: {
    word: "CLOCK",
    shapes: [
      { colour: "red", fill: "yellow", points: around(120, 100, 52) },
      { colour: "red", fill: "red", points: around(80, 52, 14) },
      { colour: "red", fill: "red", points: around(160, 52, 14) },
    ],
    lines: [
      {
        colour: "black",
        points: [
          [120, 66],
          [120, 100],
          [146, 112],
        ],
        width: 6,
      },
      {
        colour: "black",
        points: [
          [88, 142],
          [76, 164],
        ],
      },
      {
        colour: "black",
        points: [
          [152, 142],
          [164, 164],
        ],
      },
    ],
  },
  robot: {
    word: "ROBOT",
    shapes: [
      // The base, the neck and the head.
      {
        colour: "black",
        fill: "black",
        points: [
          [82, 134],
          [158, 134],
          [174, 164],
          [66, 164],
          [82, 134],
        ],
      },
      { colour: "blue", fill: "blue", points: box(108, 106, 24, 28) },
      { colour: "black", points: box(62, 36, 116, 70) },
      // Its two eyes.
      { colour: "black", fill: "black", points: box(86, 56, 20, 30) },
      { colour: "black", fill: "black", points: box(134, 56, 20, 30) },
    ],
    lines: [
      {
        colour: "green",
        points: [
          [120, 36],
          [120, 16],
        ],
        width: 5,
      },
      { colour: "green", points: around(120, 14, 6), width: 6 },
    ],
  },
};

/** Small numbers that are the same each time, so a drawing does not change between looks. */
function dice(seed: number) {
  let n = seed;
  return () => {
    n = (n * 16807) % 2147483647;
    return n / 2147483647;
  };
}

function crayon(at: CanvasRenderingContext2D, points: Point[], width: number, roll: () => number) {
  at.lineWidth = width;
  for (let pass = 0; pass < 2; pass++) {
    const shake = () => (roll() - 0.5) * (pass ? 5 : 3);
    at.beginPath();
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1] as Point;
      const [bx, by] = points[i] as Point;
      const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 14));
      for (let s = i === 1 ? 0 : 1; s <= steps; s++) {
        const x = ax + ((bx - ax) * s) / steps + shake();
        const y = ay + ((by - ay) * s) / steps + shake();
        if (i === 1 && s === 0) at.moveTo(x, y);
        else at.lineTo(x, y);
      }
    }
    at.stroke();
  }
}

/** Back and forth inside a shape, and a little out of it. */
function colourIn(at: CanvasRenderingContext2D, points: Point[], roll: () => number) {
  const ys = points.map((p) => p[1]);
  at.lineWidth = 6;
  at.beginPath();
  let flip = false;
  for (let y = Math.min(...ys) + 3; y < Math.max(...ys); y += 6) {
    const cuts: number[] = [];
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1] as Point;
      const [bx, by] = points[i] as Point;
      if (ay > y !== by > y) cuts.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
    }
    cuts.sort((a, b) => a - b);
    const from = cuts[0];
    const to = cuts.at(-1);
    if (from === undefined || to === undefined) continue;
    const ends = [from + (roll() - 0.4) * 9, to + (roll() - 0.6) * 9];
    if (flip) ends.reverse();
    at.lineTo(ends[0] as number, y + roll() * 4);
    at.lineTo(ends[1] as number, y - roll() * 4);
    flip = !flip;
  }
  at.stroke();
}

export function drawDoodle(doodle: Doodle, colour: Colour): HTMLCanvasElement {
  const roll = dice(DOODLES.indexOf(doodle) + 7);
  const layer = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 360;
    const at = canvas.getContext("2d");
    at?.scale(2, 2);
    return { canvas, at };
  };
  const sheet = layer();
  const wax = layer();
  const at = wax.at;
  if (!sheet.at || !at) return sheet.canvas;
  sheet.at.fillStyle = colour("--paper");
  sheet.at.fillRect(0, 0, 240, 180);
  at.lineCap = "round";
  at.lineJoin = "round";
  const { word, shapes, lines } = ART[doodle];
  for (const shape of shapes) {
    if (shape.fill) {
      at.strokeStyle = colour(`--crayon-${shape.fill}`);
      at.globalAlpha = 0.65;
      colourIn(at, shape.points, roll);
    }
    at.globalAlpha = 1;
    at.strokeStyle = colour(`--crayon-${shape.colour}`);
    crayon(at, shape.points, 4.5, roll);
  }
  for (const line of lines) {
    at.strokeStyle = colour(`--crayon-${line.colour}`);
    crayon(at, line.points, line.width ?? 4.5, roll);
  }
  at.strokeStyle = colour("--crayon-black");
  let x = 14;
  for (const letter of word) {
    const tilt = (roll() - 0.5) * 5;
    for (const stroke of LETTERS[letter] ?? [])
      crayon(
        at,
        stroke.split(" ").map((p): Point => [x + Number(p[0]) * 4.2, 12 + tilt + Number(p[1]) * 4.2]),
        3.8,
        roll,
      );
    x += 25;
  }
  // The grain: paper shows through where the wax did not catch.
  at.globalAlpha = 1;
  at.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 4200; i++) at.fillRect(roll() * 240, roll() * 180, 1.2, 1.2);
  sheet.at.drawImage(wax.canvas, 0, 0, 240, 180);
  return sheet.canvas;
}
