// What a simulated board shows and types: the dots of a small screen, and what a computer got over USB.
import type { Reading, UsbNow } from "@openform/twin";
import { useEffect, useRef } from "react";

/** A screen of dots, as a picture. The dots are light and the rest is dark on the real ones too. */
export function Dots({ name, screen }: { name: string; screen: Extract<Reading, { kind: "pixels" }> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height, bits } = screen;
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context || width === 0 || height === 0) return;
    const image = context.createImageData(width, height);
    const stride = Math.ceil(width / 8);
    for (let i = 0; i < width * height; i++) {
      const x = i % width;
      const y = (i - x) / width;
      const lit = ((bits[y * stride + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
      image.data.fill(lit ? 255 : 0, 4 * i, 4 * i + 3);
      image.data[4 * i + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  }, [width, height, bits]);
  return (
    <canvas
      ref={canvas}
      width={width}
      height={height}
      role="img"
      aria-label={`What ${name} shows in the simulation`}
      className="mt-1 w-full max-w-64 rounded-sm border [image-rendering:pixelated]"
    />
  );
}

/** Never without its warning: openform wrote both ends of this cable. */
export function UsbSent({ usb }: { usb: UsbNow }) {
  const { connected, name, sent, dropped, trouble } = usb;
  return (
    <section aria-labelledby="usb">
      <h2 id="usb" className="font-medium">
        Typed over USB, in the simulation
      </h2>
      <p className="text-status-warn">
        This is openform's own model of USB, not compared with a real board. A real computer may refuse the device.
      </p>
      <p className="text-muted-foreground">
        {connected
          ? `The computer sees ${name ? `"${name}"` : "a device without a name"}.`
          : "The computer sees no device now."}
        {trouble && ` ${trouble}`}
        {connected && sent.length === 0 && " Nothing was typed yet."}
      </p>
      {sent.length > 0 && (
        <ol className="flex max-h-32 flex-wrap gap-1 overflow-auto">
          {dropped > 0 && <li className="text-muted-foreground">{dropped} before these</li>}
          {sent.map((one, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the list only grows at its end, and has no names.
            <li key={dropped + i} className="rounded-md bg-muted px-2 font-mono text-xs whitespace-pre-wrap">
              {"text" in one ? `"${one.text}"` : one.keys}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
