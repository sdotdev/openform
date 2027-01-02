// Keys of the 3D view, following Blender (1, 3, 7 for sides, X-ray), Fusion (M to move)
// and AutoCAD (middle button pans). Ctrl and Cmd stay with the app.

const TURN = 0.2;
const PAN = 40;
const SIDE = Math.PI / 2;

export type ViewKey =
  | { do: "turn" | "look"; angle: number; height: number }
  | { do: "pan"; x: number; y: number }
  | { do: "zoom"; by: number }
  | { do: "frame" | "all" | "through" | "move" | "rotate" | "drop" };

const turn = (angle: number, height: number): ViewKey => ({ do: "turn", angle, height });
const look = (angle: number, height: number): ViewKey => ({ do: "look", angle, height });
const pan = (x: number, y: number): ViewKey => ({ do: "pan", x, y });

export function viewKey(e: {
  key: string;
  code?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}): ViewKey | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const back = e.shiftKey === true;
  // By the place of the key, as Shift turns a number into another sign.
  switch (e.code?.replace(/^(Digit|Numpad)(?=\d$)/, "")) {
    case "1":
      return look(back ? Math.PI : 0, 0);
    case "3":
      return look(back ? -SIDE : SIDE, 0);
    case "7":
      return look(0, back ? -SIDE : SIDE);
    case "0":
      return look(0.7, 0.5);
  }
  switch (e.key.length === 1 ? e.key.toLowerCase() : e.key) {
    case "ArrowLeft":
      return back ? pan(PAN, 0) : turn(-TURN, 0);
    case "ArrowRight":
      return back ? pan(-PAN, 0) : turn(TURN, 0);
    case "ArrowUp":
      return back ? pan(0, PAN) : turn(0, TURN);
    case "ArrowDown":
      return back ? pan(0, -PAN) : turn(0, -TURN);
    case "+":
    case "=":
      return { do: "zoom", by: 0.8 };
    case "-":
      return { do: "zoom", by: 1.25 };
    case "f":
    case ".":
      return { do: "frame" };
    case "Home":
      return { do: "all" };
    case "x":
      return { do: "through" };
    case "m":
      return { do: "move" };
    case "r":
      return { do: "rotate" };
    case "Escape":
      return { do: "drop" };
  }
}
