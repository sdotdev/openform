// The breadboard, the parts and the boards as solid things, one unit for one hole's pitch.
import type { Part } from "@openform/contracts";
import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  CubicBezierCurve3,
  CylinderGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from "three";
import { bandsOf, lookOf } from "../../wiring/looks";
import type { Hole } from "./breadboard";
import { isUno } from "./PartShape";
import { colour, drawn, tag } from "./stage3d";

export const PITCH_MM = 2.54;
/** How far down the board a row is: the gap between e and f is one row more. */
export const rowZ = (row: number) => row + (row > 4 ? 1 : 0);
export const holeAt = ({ column, row }: Hole, height = 0) => new Vector3(column, height, rowZ(row));

const solid = (geometry: BufferGeometry, paint: Color | MeshLambertMaterial[], at?: Vector3) => {
  const mesh = new Mesh(geometry, Array.isArray(paint) ? paint : new MeshLambertMaterial({ color: paint }));
  if (at) mesh.position.copy(at);
  return mesh;
};
const box = (x: number, y: number, z: number, paint: Color, at: Vector3) => solid(new BoxGeometry(x, y, z), paint, at);
const post = (radius: number, height: number, paint: Color, at: Vector3) =>
  solid(new CylinderGeometry(radius, radius, height, 24), paint, at);
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** The breadboard, with its holes, row letters and column numbers printed on it. Its top is at 0. */
export function breadboard(columns: number) {
  const [left, right, back, front] = [-1.6, columns + 0.6, -1.6, 11.6];
  const [width, depth, dots] = [right - left, front - back, 40];
  const top = drawn(width * dots, depth * dots, (paint) => {
    const x = (column: number) => (column - left) * dots;
    const y = (z: number) => (z - back) * dots;
    paint.fillStyle = `#${colour("board").getHexString()}`;
    paint.fillRect(0, 0, width * dots, depth * dots);
    paint.fillStyle = `#${colour("grey").getHexString()}`;
    paint.fillRect(x(-0.5), y(4.85), x(columns) - x(0), dots * 0.3);
    paint.fillStyle = `#${colour("hole").getHexString()}`;
    paint.font = `600 ${dots * 0.55}px Geist, sans-serif`;
    paint.textAlign = "center";
    paint.textBaseline = "middle";
    for (let column = 0; column < columns; column++) {
      for (let row = 0; row < 10; row++) paint.fillRect(x(column) - 7, y(rowZ(row)) - 7, 14, 14);
      if (column === 0 || (column + 1) % 5 === 0) {
        paint.fillText(String(column + 1), x(column), y(-1));
        paint.fillText(String(column + 1), x(column), y(11));
      }
    }
    for (let row = 0; row < 10; row++) paint.fillText("abcdefghij"[row] as string, x(-1), y(rowZ(row)));
  });
  const sides = () => new MeshLambertMaterial({ color: colour("board") });
  const face = new MeshLambertMaterial({ map: top });
  return solid(
    new BoxGeometry(width, 0.9, depth),
    [sides(), sides(), face, sides(), sides(), sides()],
    v((left + right) / 2, -0.45, (back + front) / 2),
  );
}

/** A part over the holes its pins are in: its legs, and its body as it looks. */
export function partModel(part: Part, pins: readonly { id: string; at: Vector3 }[]) {
  const group = new Group();
  const middle = pins.reduce((sum, p) => sum.add(p.at), v(0, 0, 0)).divideScalar(pins.length || 1);
  const look = lookOf(part)?.drawn;
  const metal = colour("solder");
  const rod = (from: Vector3, to: Vector3, radius = 0.09) =>
    solid(
      new TubeGeometry(
        new CubicBezierCurve3(from, from.clone().lerp(to, 1 / 3), from.clone().lerp(to, 2 / 3), to),
        8,
        radius,
        8,
      ),
      metal,
    );
  const xs = pins.map((p) => p.at.x);
  const zs = pins.map((p) => p.at.z);
  const [wide, deep] = [Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)];
  if (look === "led") {
    const word = part.settings.colour;
    const paint = colour(word?.kind === "word" ? word.value : "red");
    for (const pin of pins) {
      const neck = v(middle.x + (pin.at.x - middle.x) * 0.5, 2.2, middle.z);
      group.add(rod(pin.at, neck));
      if (pin.id === "plus") {
        const plus = tag("+", 0.9);
        plus.position.set(pin.at.x + Math.sign(pin.at.x - middle.x) * 0.8, 1.2, pin.at.z);
        group.add(plus);
      }
    }
    group.add(post(0.95, 0.3, paint, v(middle.x, 2.3, middle.z)), post(0.8, 1.3, paint, v(middle.x, 3, middle.z)));
    group.add(
      solid(new SphereGeometry(0.8, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2), paint, v(middle.x, 3.65, middle.z)),
    );
  } else if (look === "resistor") {
    for (const pin of pins)
      group.add(rod(pin.at, v(pin.at.x, 0.8, pin.at.z)), rod(v(pin.at.x, 0.8, pin.at.z), v(middle.x, 0.8, middle.z)));
    const long = Math.min(2.6, wide * 0.7);
    const ring = (radius: number, thick: number, paint: Color, x: number) => {
      const made = post(radius, thick, paint, v(x, 0.8, middle.z));
      made.rotation.z = Math.PI / 2;
      return made;
    };
    group.add(ring(0.45, long, colour("resistor"), middle.x));
    for (const [at, band] of bandsOf(part).entries()) {
      if (band !== "none")
        group.add(ring(0.47, long * 0.09, new Color(band), middle.x - long * 0.33 + at * long * 0.2));
    }
  } else {
    for (const pin of pins) group.add(rod(pin.at, v(pin.at.x, 0.7, pin.at.z), 0.12));
    const dark = colour("black");
    group.add(box(Math.max(wide, 1) + 0.5, 1.2, Math.max(deep, 1) + 0.3, dark, v(middle.x, 1.2, middle.z)));
    if (look === "button")
      group.add(post(Math.min(wide, deep) * 0.38 + 0.25, 0.7, colour("grey"), v(middle.x, 2.1, middle.z)));
    // The legs that are joined inside, marked on top.
    for (const joined of part.joined_pins) {
      const [one, two] = pins.filter((p) => joined.includes(p.id));
      if (!one || !two) continue;
      const line = box(
        one.at.distanceTo(two.at),
        0.06,
        0.14,
        metal,
        v((one.at.x + two.at.x) / 2, 1.83, (one.at.z + two.at.z) / 2),
      );
      line.rotation.y = -Math.atan2(two.at.z - one.at.z, two.at.x - one.at.x);
      group.add(line);
    }
  }
  return group;
}

export interface Board {
  group: Group;
  /** Where a wire goes into each pin. */
  pin: Map<string, Vector3>;
}

/**
 * A board that stands behind the breadboard, its pins where the records place them. The Uno gets
 * its outline, USB and power sockets and printed names. Figures in mm are from its KiCad footprint.
 */
export function board(part: Part, name: string, centre: number, front: number): Board {
  const places = part.pins.map((p) => (p.place.state === "known" ? p.place.at_mm : [0, 0, 0]));
  const uno = isUno(part);
  const xs = places.map((p) => p[0] as number);
  const ys = places.map((p) => p[1] as number);
  const [x0, x1, y0, y1] = uno
    ? [-0.1, 68.6, 0, 53.34]
    : [Math.min(...xs) - 4, Math.max(...xs) + 4, Math.min(...ys) - 4, Math.max(...ys) + 4];
  const [width, depth] = [(x1 - x0) / PITCH_MM, (y1 - y0) / PITCH_MM];
  const at = (x: number, y: number, height: number) =>
    v(centre - width / 2 + (x - x0) / PITCH_MM, height, front - (y - y0) / PITCH_MM);
  const group = new Group();
  const [deep, dots] = [0.6, 40];
  const pin = new Map<string, Vector3>();
  const top = drawn(width * dots, depth * dots, (paint) => {
    paint.fillStyle = `#${colour("teal").getHexString()}`;
    paint.fillRect(0, 0, width * dots, depth * dots);
    paint.fillStyle = `#${colour("white").getHexString()}`;
    paint.textAlign = "center";
    paint.textBaseline = "middle";
    paint.font = `700 ${dots * 2}px Geist, sans-serif`;
    paint.fillText(uno ? "UNO" : name, (width * dots) / 2, (depth * dots) / 2);
    paint.font = `600 ${dots * 0.6}px Geist, sans-serif`;
    part.pins.forEach((p, i) => {
      const [x, y] = places[i] as number[] as [number, number];
      paint.save();
      const upper = y > (y0 + y1) / 2;
      paint.translate(((x - x0) / PITCH_MM) * dots, ((y1 - y) / PITCH_MM) * dots + (upper ? 1.3 : -1.3) * dots);
      paint.rotate(-Math.PI / 2);
      paint.textAlign = upper ? "right" : "left";
      paint.fillText(p.label, 0, 0);
      paint.restore();
    });
  });
  const side = () => new MeshLambertMaterial({ color: colour("teal") });
  group.add(
    solid(
      new BoxGeometry(width, deep, depth),
      [side(), side(), new MeshLambertMaterial({ map: top }), side(), side(), side()],
      v(centre, -deep / 2, front - depth / 2),
    ),
  );
  part.pins.forEach((p, i) => {
    const [x, y] = places[i] as number[] as [number, number];
    const where = at(x, y, 0);
    group.add(box(0.95, 1, 0.95, colour("black"), v(where.x, 0.5, where.z)));
    group.add(box(0.35, 0.04, 0.35, colour("solder"), v(where.x, 1.02, where.z)));
    pin.set(p.id, v(where.x, 1.05, where.z));
  });
  if (uno) {
    const block = (mmX: number, mmY: number, w: number, d: number, h: number, paint: Color) => {
      const where = at(mmX + w / 2, mmY + d / 2, h / 2);
      group.add(box(w / PITCH_MM, h / 1, d / PITCH_MM, paint, where));
    };
    block(-6.35, 32, 16, 12, 4, colour("solder"));
    block(-2, 3, 13, 9, 3.6, colour("black"));
    block(27, 16, 36, 9, 1.5, colour("black"));
  }
  return { group, pin };
}

/** A jumper from one hole to another, arched, with its plug at each end. */
export function jumper(from: Vector3, to: Vector3, paint: Color) {
  const lift = Math.max(from.y, to.y) + 2.5 + from.distanceTo(to) * 0.18;
  const curve = new CubicBezierCurve3(
    from.clone().setY(from.y + 1),
    from.clone().setY(lift),
    to.clone().setY(lift),
    to.clone().setY(to.y + 1),
  );
  const line = solid(new TubeGeometry(curve, 64, 0.2, 10), paint);
  const group = new Group();
  group.add(line);
  for (const end of [from, to])
    group.add(
      box(0.6, 1, 0.6, colour("black"), end.clone().setY(end.y + 0.5)),
      post(0.08, 0.5, colour("solder"), end.clone()),
    );
  return {
    group,
    /** How much of the wire is drawn, from 0 to 1, for one that is going in. */
    grow: (share: number) => {
      const all = line.geometry.index?.count ?? 0;
      line.geometry.setDrawRange(0, Math.floor((all / 3) * share) * 3);
    },
  };
}

/** A shadow-like sheet under it all, so that dark things have an edge. */
export function table(width: number, depth: number, centre: Vector3) {
  const sheet = solid(new PlaneGeometry(width, depth), new Color(colour("grey")).multiplyScalar(0.35), centre);
  sheet.rotation.x = -Math.PI / 2;
  return sheet;
}
