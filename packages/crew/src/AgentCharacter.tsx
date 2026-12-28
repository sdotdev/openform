import type { Tier } from "@openform/contracts";
import { memo, useId, useRef } from "react";
import type { AgentStatus, Trade } from "./crew";
import { useLife } from "./life";
import { useReducedMotion, useSpring } from "./motion";
import { PIXEL, pixelate } from "./pixels";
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
        {shape.behind && <Body path={shape.behind} dim />}
        <Body path={shape.body} />
        <g clipPath={`url(#${clip})`}>
          {shape.mark && <Mark path={shape.mark} />}
          {/* The eyes move together, apart from where each one sits. */}
          <g className="crew-eyes">
            {eyes.map((side) => {
              const a = yaw + side * spread;
              const ex = cx + Math.sin(a) * (34 * (face.slide / 14));
              const squash = Math.max(0.25, Math.cos(a));
              return (
                <Eye
                  key={side}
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

function Body({ path, dim }: { path: string; dim?: boolean }) {
  const pixels = pixelate(path);
  if (!pixels) return <path className={dim ? "crew-shade" : "crew-fill"} d={path} />;
  return (
    <g shapeRendering="crispEdges">
      {pixels.parts.map((d, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: always the same four parts, in order.
        <path key={i} className={`crew-arrives ${dim ? "crew-shade" : "crew-fill"}`} d={d} />
      ))}
      <path className="crew-arrives crew-dark" d={pixels.shade} />
      <path className="crew-arrives crew-light" d={pixels.light} />
    </g>
  );
}

function Mark({ path }: { path: string }) {
  const pixels = pixelate(path);
  return (
    <path
      className="crew-mark"
      d={pixels ? pixels.parts.join("") : path}
      fillRule="evenodd"
      shapeRendering="crispEdges"
    />
  );
}

/** Whole pixels from rows of marks, centred on 0, 0. */
function dots(rows: string[], mark: string, size: number) {
  let d = "";
  rows.forEach((row, j) => {
    [...row].forEach((c, i) => {
      if (c !== mark) return;
      const x = (i - row.length / 2) * size;
      const y = (j - rows.length / 2) * size;
      d += `M${x} ${y}h${size}v${size}h${-size}z`;
    });
  });
  return d;
}

// "o" is the white of the eye and "x" what is in it.
const OPEN = ["oo", "xx", "xx"];
const EYES: Partial<Record<AgentStatus, string[]>> = {
  // Closed.
  queued: ["ooo"],
  failed: ["o.o", ".o.", "o.o"],
  blocked: ["ooo", "xxx"],
  interrupted: ["ooo", "xxx"],
  // Wide open: it wants an answer.
  waiting: [".oo.", "oxxo", "oxxo", ".oo."],
};

function Eye({ status, big, transform }: { status: AgentStatus; big: boolean; transform: string }) {
  const size = PIXEL * (big ? 1.5 : 1);
  const rows = EYES[status] ?? OPEN;
  return (
    <g transform={transform} shapeRendering="crispEdges">
      <path className="crew-eye" d={dots(rows, "o", size)} />
      <path className="crew-pupil" d={dots(rows, "x", size)} />
    </g>
  );
}
