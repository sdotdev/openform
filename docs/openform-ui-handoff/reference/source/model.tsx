// A tiny orbitable box renderer in SVG, standing in for the app's Three.js view.
import React, { useRef, useState } from "react";

export type Solid = { id: string; x: number; y: number; z: number; w: number; d: number; h: number; color: string; round?: number; label?: string; hot?: boolean; ghost?: boolean; lift?: number };

const shade = (hex: string, f: number) => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
};

export function Model({ solids, selected, onPick, explode = 0, children, scale = 3.4, cy = 0, floor, fixedView }: any) {
  const [yaw, setYaw] = useState(-0.55);
  const [pitch, setPitch] = useState(0.62);
  const drag = useRef<any>(null);
  const P = (x: number, y: number, z: number) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const X = x * c - y * s, Y = x * s + y * c;
    return { x: 400 + X * scale, y: 300 + cy + (Y * Math.sin(pitch) - z * Math.cos(pitch)) * scale, k: Y * Math.cos(pitch) + z * Math.sin(pitch) };
  };
  // footprint polygon: rectangle, or circle when round
  const foot = (s: Solid) => {
    if (s.round) return Array.from({ length: s.round }, (_, i) => { const a = (i / s.round!) * Math.PI * 2; return [s.x + (Math.cos(a) * s.w) / 2, s.y + (Math.sin(a) * s.d) / 2]; });
    const a = s.w / 2, b = s.d / 2;
    return [[s.x - a, s.y - b], [s.x + a, s.y - b], [s.x + a, s.y + b], [s.x - a, s.y + b]];
  };
  const ordered = [...(solids as Solid[])].sort((a, b) => {
    const za = a.z + (a.lift ?? 0) * explode, zb = b.z + (b.lift ?? 0) * explode;
    if (Math.abs(za - zb) > 1) return za - zb;
    return P(a.x, a.y, 0).y - P(b.x, b.y, 0).y;
  });
  return (
    <svg viewBox="0 0 800 560" className={fixedView ? "h-full w-full select-none" : "h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"}
      onPointerDown={(e) => !fixedView && (drag.current = { x: e.clientX, y: e.clientY, yaw, pitch })}
      onPointerMove={(e) => { const d = drag.current; if (!d || !e.buttons) return; setYaw(d.yaw + (e.clientX - d.x) * 0.008); setPitch(Math.max(0.25, Math.min(1.35, d.pitch + (e.clientY - d.y) * 0.006))); }}
      onPointerUp={() => (drag.current = null)}>
      {floor && (
        <g stroke="var(--line)" strokeWidth="0.8">
          {Array.from({ length: 21 }, (_, i) => (i - 10) * 10).map((v) => {
            const a = P(v, -100, 0), b = P(v, 100, 0), c = P(-100, v, 0), d = P(100, v, 0);
            return <g key={v} opacity={v % 50 === 0 ? 1 : 0.5}><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} /><line x1={c.x} y1={c.y} x2={d.x} y2={d.y} /></g>;
          })}
        </g>
      )}
      {ordered.map((s) => {
        const z = s.z + (s.lift ?? 0) * explode;
        const f = foot(s);
        const top = f.map(([x, y]) => P(x, y, z + s.h));
        const bot = f.map(([x, y]) => P(x, y, z));
        const sel = selected === s.id || (selected === "key" && s.id.startsWith("key"));
        const col = s.hot ? "#e5484d" : s.color;
        const pts = (q: any[]) => q.map((p) => `${p.x},${p.y}`).join(" ");
        const stroke = sel ? "#f2914a" : s.hot ? "#ff8b8e" : shade(col, 1.35);
        return (
          <g key={s.id} className="part" style={{ opacity: s.ghost ? 0.35 : 1 }} onClick={() => onPick?.(s.id)}>
            {f.map((_, i) => {
              const j = (i + 1) % f.length;
              const a = bot[i], b = bot[j];
              if (b.x - a.x >= 0) return null; // back-facing
              const light = 0.55 + 0.25 * Math.abs((a.x - b.x) / Math.hypot(a.x - b.x, a.y - b.y || 1));
              return <polygon key={i} points={pts([bot[i], bot[j], top[j], top[i]])} fill={shade(col, light)} stroke={shade(col, light)} strokeWidth={0.6} />;
            })}
            <polygon points={pts(top)} fill={col} stroke={stroke} strokeWidth={sel ? 2.5 : 0.8} />
            {s.label && (() => { const c = P(s.x, s.y, z + s.h); return <text x={c.x} y={c.y + 4} textAnchor="middle" fontSize={11} fontWeight={600} fill="#e9e9ea" style={{ pointerEvents: "none" }}>{s.label}</text>; })()}
          </g>
        );
      })}
      {children?.(P)}
    </svg>
  );
}
