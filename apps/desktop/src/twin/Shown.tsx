// What a simulated board shows and types: what a small screen shows, and what a computer got over USB.
import { type Reading, USB_WARNING, type UsbNow } from "@openform/twin";
import { useEffect, useRef } from "react";
import { Device } from "../components/openform/Device";
import { visible } from "../sessions/visible";

type Screen = Extract<Reading, { kind: "pixels" | "colours" }>;

/** What each dot is, in red, green, blue and how much one sees of it. */
export function picture(screen: Screen): ImageData {
  return new ImageData(drawn(screen), screen.width, screen.height);
}

function drawn(screen: Screen): ImageDataArray {
  const { width, height } = screen;
  if (screen.kind === "colours") return new Uint8ClampedArray(screen.rgba);
  const image = new Uint8ClampedArray(4 * width * height);
  const stride = Math.ceil(width / 8);
  for (let i = 0; i < width * height; i++) {
    const x = i % width;
    const y = (i - x) / width;
    // The dots are light and the rest is dark on the real ones too.
    const lit = ((screen.bits[y * stride + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
    image.fill(lit ? 255 : 0, 4 * i, 4 * i + 3);
    image[4 * i + 3] = 255;
  }
  return image;
}

/** What a screen shows, as a picture. */
export function Shown({ name, screen }: { name: string; screen: Screen }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height } = screen;
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context || width === 0 || height === 0) return;
    context.putImageData(picture(screen), 0, 0);
  }, [width, height, screen]);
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
      <p className="text-status-warn">{USB_WARNING}</p>
      <p className="text-muted-foreground">
        {connected
          ? `The computer sees ${name ? `"${visible(name)}"` : "a device without a name"}.`
          : "The computer sees no device now."}
        {trouble && ` ${trouble}`}
        {connected && sent.length === 0 && " Nothing was typed yet."}
      </p>
      <Device kind="computer">
        {sent.length > 0 && (
          <ol className="flex max-h-32 flex-wrap gap-1 overflow-auto">
            {dropped > 0 && <li className="text-muted-foreground">{dropped} before these</li>}
            {sent.map((one, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the list only grows at its end, and has no names.
              <li key={dropped + i} className="rounded-md bg-muted px-2 font-mono text-xs whitespace-pre-wrap">
                {"text" in one ? `"${visible(one.text)}"` : one.keys}
              </li>
            ))}
          </ol>
        )}
      </Device>
    </section>
  );
}
