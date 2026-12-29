// An inner glow of characters round the workspace, while an agent works in it.
import { useEffect, useRef } from "react";

const CELL = 10;
const DEEP = 4;
/** Thin to heavy: the heavier ones stand nearer the edge. */
const INK = ".·:-=+*#";

export function AsciiGlow() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const draw = canvas?.getContext("2d");
    if (!canvas || !draw) return;
    let tick = 0;
    const paint = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      const scale = devicePixelRatio || 1;
      canvas.width = width * scale;
      canvas.height = height * scale;
      draw.scale(scale, scale);
      draw.font = `${CELL}px monospace`;
      draw.textBaseline = "top";
      draw.fillStyle = getComputedStyle(canvas).color;
      const columns = Math.ceil(width / CELL);
      const rows = Math.ceil(height / CELL);
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const deep = Math.min(column, row, columns - 1 - column, rows - 1 - row);
          // Past the edge band, the rest of the row is skipped up to the far side.
          if (deep >= DEEP) {
            column = columns - DEEP - 1;
            continue;
          }
          // A wave that travels round the edge.
          const wave = Math.sin((column + row) / 5 - tick / 3) + Math.sin((column - row) / 9 + tick / 5);
          const strong = (1 - deep / DEEP) * (0.7 + wave * 0.15);
          if (strong < 0.2) continue;
          draw.globalAlpha = Math.min(1, strong * 0.9);
          draw.fillText(
            INK[Math.min(INK.length - 1, Math.floor(strong * INK.length))] as string,
            column * CELL,
            row * CELL,
          );
        }
      }
    };
    paint();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const again = setInterval(() => {
      tick++;
      if (!document.hidden) paint();
    }, 120);
    return () => clearInterval(again);
  }, []);
  return (
    <canvas
      ref={ref}
      aria-hidden
      data-testid="ascii-glow"
      className="pointer-events-none absolute inset-0 z-30 size-full text-primary"
    />
  );
}
