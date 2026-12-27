// The parts of a technical drawing, for use inside an <svg>. Every one of them
// says something about what it is beside, so none is used as decoration.

const head = (x: number, y: number, angle: number) => {
  const wing = (by: number) => `${x - 7 * Math.cos(angle + by)},${y - 7 * Math.sin(angle + by)}`;
  return `M${x},${y} L${wing(0.35)} L${wing(-0.35)} Z`;
};

type Point = readonly [number, number];

/** An arrow from one point to another, such as a force, named at its tip. */
export function Vector({ from, to, label }: { from: Point; to: Point; label: string }) {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  return (
    <g className="text-line">
      <line x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke="currentColor" />
      <path d={head(to[0], to[1], angle)} fill="currentColor" />
      <text x={to[0] + 8} y={to[1]} className="fill-muted-foreground font-serif text-[15px] italic">
        {label}
      </text>
    </g>
  );
}

/** A level length with arrows at both ends, and its name above it. */
export function Dimension({ x1, x2, y, label }: { x1: number; x2: number; y: number; label: string }) {
  return (
    <g className="text-line">
      <path d={`M${x1},${y - 7}V${y + 7}M${x2},${y - 7}V${y + 7}M${x1},${y}H${x2}`} stroke="currentColor" />
      <path d={`${head(x1, y, Math.PI)} ${head(x2, y, 0)}`} fill="currentColor" />
      <text
        x={(x1 + x2) / 2}
        y={y - 8}
        textAnchor="middle"
        className="fill-muted-foreground font-serif text-[15px] italic"
      >
        {label}
      </text>
    </g>
  );
}

/** The ground: a line with hatching under it. */
export function Ground({ x1, x2, y }: { x1: number; x2: number; y: number }) {
  const strokes = [];
  for (let x = x1 + 10; x <= x2; x += 14) strokes.push(`M${x},${y}l-9,10`);
  return (
    <g stroke="currentColor" fill="none">
      <path d={`M${x1},${y}H${x2}`} className="text-ink" />
      <path d={strokes.join("")} className="text-line" />
    </g>
  );
}
