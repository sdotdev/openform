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
