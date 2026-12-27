import { Dimension, Ground, Vector } from "@openform/ui";

/**
 * A desk arm, drawn as a mechanics figure. It swings once when the first screen
 * appears and then rests, with the path of its tip left behind it.
 */
export function ArmDrawing() {
  return (
    <svg
      viewBox="0 0 520 334"
      role="img"
      aria-label="Drawing of a desk arm: a base on the ground, an arm that turns about a servo, and the path of its tip."
      className="w-full max-w-xl select-none"
    >
      <Ground x1={30} x2={490} y={270} />
      <rect x={96} y={206} width={96} height={64} className="fill-muted stroke-ink" />
      {/* The path of the tip, from where the arm started to where it rests. */}
      <path
        d="M384,206 A240,240 0 0 0 351.8,86"
        fill="none"
        pathLength={1}
        className="arm-trail stroke-line"
        strokeDasharray="1"
      />
      <path d="M144,206H384" className="stroke-line" strokeDasharray="3 6" />
      <g className="arm-swing">
        <path d="M144,197 L384,200 L384,212 L144,215 Z" className="fill-accent stroke-ink" />
        <circle cx={384} cy={206} r={13} className="fill-ink" />
        <circle cx={384} cy={206} r={3} className="fill-background" />
      </g>
      <circle cx={144} cy={206} r={11} className="fill-background stroke-ink" />
      <circle cx={144} cy={206} r={3} className="fill-ink" />
      <path d="M214,206 A70,70 0 0 0 204.6,171" fill="none" className="stroke-line" />
      <text x={222} y={188} className="fill-muted-foreground font-serif text-[15px] italic">
        θ
      </text>
      <Dimension x1={144} x2={384} y={314} label="L" />
      <Vector from={[462, 60]} to={[462, 108]} label="g" />
    </svg>
  );
}
