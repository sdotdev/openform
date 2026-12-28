import type { Tier } from "@openform/contracts";
import { memo, useId, useRef } from "react";
import type { AgentStatus, Trade } from "./crew";
import { useLife } from "./life";
import { useReducedMotion, useSpring } from "./motion";
import { faceX, shapes } from "./shapes";

export interface AgentCharacterProps {
  discipline: Trade;
  tier?: Tier;
  status?: AgentStatus;
  /** Where it looks: -1 to 1 each way. Zero is straight at the reader. */
  look?: { x: number; y: number } | undefined;
  size?: number;
  /** Leave out when a name sits beside it. */
  label?: string;
}

/**
 * A flat character that turns. The face slides across the body and narrows as it
 * nears the edge, while a darker copy of the body slides the other way. It turns
 * only when `look` changes. Its small movements are those of its status.
 */
export const AgentCharacter = memo(function AgentCharacter({
  discipline,
  tier = "discipline",
  status = "ready",
  look = { x: 0, y: 0 },
  size = 64,
  label,
}: AgentCharacterProps) {
  const still = useReducedMotion();
  const shape = shapes[discipline];
  const clip = useId();
  const self = useRef<SVGSVGElement>(null);
  useLife(self, status);
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  const [x = 0, y = 0] = useSpring([clamp(look.x), clamp(look.y)], { stiffness: 90, instant: still, precision: 0.002 });

  const yaw = x * 0.85;
  const { face } = shape;
  const cy = face.y + y * 7;
  const cx = faceX(discipline);
  // Helpers have a single, larger eye. It reads at any size and needs no extra badge.
  const eyes = tier === "helper" ? [0] : [-1, 1];
  const spread = Math.asin(Math.min(0.95, face.gap / 34));

  return (
    <svg
      ref={self}
      className="crew-character"
      data-discipline={discipline}
      data-status={status}
      data-tier={tier}
      viewBox="-54 -54 108 108"
      width={size}
      height={size}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <clipPath id={clip}>
          <path d={shape.body} />
        </clipPath>
      </defs>
      <g className="crew-body">
        <path className="crew-shade" d={shape.body} transform={`translate(${-6 * x} ${5 - 2 * y})`} />
        {shape.behind && <path className="crew-shade" d={shape.behind} transform={`translate(${-3 * x} ${1.5 - y})`} />}
        <path className="crew-fill" d={shape.body} />
        <g clipPath={`url(#${clip})`}>
          {shape.mark && <path className="crew-mark" d={shape.mark} fillRule="evenodd" />}
          {/* The eyes move together, apart from where each one sits. */}
          <g className="crew-eyes">
            {eyes.map((side) => {
              const a = yaw + side * spread;
              const ex = cx + Math.sin(a) * (34 * (face.slide / 14));
              const squash = Math.max(0.25, Math.cos(a));
              return (
                <Eye
                  key={side}
                  style={shape.eye}
                  status={status}
                  big={tier === "helper"}
                  transform={`translate(${ex} ${cy}) scale(${squash} 1)`}
                />
              );
            })}
          </g>
        </g>
      </g>
    </svg>
  );
});

const eyeSize = {
  round: [6.2, 6.2, 6.2],
  square: [5.4, 6.2, 2.2],
  bar: [3.7, 8.2, 1.4],
  tall: [5, 8.2, 5],
  wide: [7.2, 5.2, 4.8],
} as const;

function Eye({
  style,
  status,
  big,
  transform,
}: {
  style: keyof typeof eyeSize;
  status: AgentStatus;
  big: boolean;
  transform: string;
}) {
  const k = big ? 1.55 : 1;
  const [w, h, r] = eyeSize[style].map((v) => v * k) as [number, number, number];
  const line = (d: string) => (
    <path className="crew-eye-line" d={d} transform={transform} strokeWidth={4.4 * (big ? 1.25 : 1)} />
  );
  switch (status) {
    // Happy arcs.
    case "done":
      return line(`M${-w - 1} 2.5Q0 ${-h - 1} ${w + 1} 2.5`);
    // Closed.
    case "queued":
      return line(`M${-w - 1} 0Q0 ${h * 0.7} ${w + 1} 0`);
    case "failed":
      return line(`M${-w} ${-w}L${w} ${w}M${w} ${-w}L${-w} ${w}`);
    // Half shut under a flat lid.
    case "blocked":
    case "interrupted":
      return (
        <g transform={transform}>
          <path
            className="crew-eye"
            d={`M${-w - 1.5} -1H${w + 1.5}V1.5Q${w} ${h} 0 ${h}Q${-w} ${h} ${-w - 1.5} 1.5Z`}
          />
        </g>
      );
    // Wide open, with a glint: it wants an answer.
    case "waiting":
      return (
        <g transform={transform}>
          <rect className="crew-eye" x={-w * 1.25} y={-h * 1.25} width={w * 2.5} height={h * 2.5} rx={r * 1.25} />
          <circle className="crew-glint" cx={w * 0.35} cy={-h * 0.5} r={Math.min(w, h) * 0.42} />
        </g>
      );
    default:
      return <rect className="crew-eye" transform={transform} x={-w} y={-h} width={w * 2} height={h * 2} rx={r} />;
  }
}
