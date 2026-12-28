// The faces of a cut through the pieces, filled with the colour of each piece.
//
// Taking away one side leaves pieces that look hollow. So each piece is drawn
// twice more without being seen: its far sides count up, its near sides count
// down. Where the count is not zero, the cut goes through the piece, and a flat
// sheet is drawn there. That needs surfaces without gaps, and a part with a gap
// is refused before it gets into a project.
import {
  AlwaysStencilFunc,
  BackSide,
  DecrementWrapStencilOp,
  DoubleSide,
  FrontSide,
  Group,
  IncrementWrapStencilOp,
  type Material,
  Mesh,
  MeshBasicMaterial,
  NotEqualStencilFunc,
  Plane,
  PlaneGeometry,
  type Ray,
  ReplaceStencilOp,
  Vector3,
} from "three";

interface Cap {
  counts: Group;
  sheet: Mesh<PlaneGeometry, MeshBasicMaterial>;
}

export class Cut {
  /** What fills the cut. It belongs in the scene. */
  readonly caps = new Group();
  readonly #plane = new Plane(new Vector3(0, -1, 0), 0);
  /** Drawing it sets every count under it back to zero, for the next piece. */
  readonly #sheet = new PlaneGeometry(1, 1);
  readonly #count: MeshBasicMaterial[];
  readonly #caps = new Map<string, Cap>();
  #on = false;

  constructor() {
    this.#count = [BackSide, FrontSide].map((side) => {
      const op = side === BackSide ? IncrementWrapStencilOp : DecrementWrapStencilOp;
      return new MeshBasicMaterial({
        side,
        clippingPlanes: [this.#plane],
        colorWrite: false,
        depthWrite: false,
        depthTest: false,
        stencilWrite: true,
        stencilFunc: AlwaysStencilFunc,
        stencilFail: op,
        stencilZFail: op,
        stencilZPass: op,
      });
    });
  }

  /** For the materials of all that is cut. */
  get planes(): Plane[] | null {
    return this.#on ? [this.#plane] : null;
  }

  /** Whether the cut takes this point away. */
  takes(point: Vector3) {
    return this.#on && this.#plane.distanceToPoint(point) < 0;
  }

  /** How far along a ray the cut lies, when the ray comes from the side that was taken away. */
  crossed(ray: Ray): number | undefined {
    return this.takes(ray.origin) ? (ray.distanceToPlane(this.#plane) ?? undefined) : undefined;
  }

  show(on: boolean, pieces: ReadonlyMap<string, Group>) {
    this.#clear();
    this.#on = on;
    if (!on) return;
    let order = 1;
    for (const [id, group] of pieces) {
      const counts = new Group();
      for (const child of group.children) {
        if (!(child instanceof Mesh)) continue;
        for (const material of this.#count) {
          const count = new Mesh(child.geometry, material);
          count.renderOrder = order;
          counts.add(count);
        }
      }
      const sheet = new Mesh(
        this.#sheet,
        new MeshBasicMaterial({
          // Seen from behind too, when the view is turned.
          side: DoubleSide,
          stencilWrite: true,
          stencilRef: 0,
          stencilFunc: NotEqualStencilFunc,
          stencilFail: ReplaceStencilOp,
          stencilZFail: ReplaceStencilOp,
          stencilZPass: ReplaceStencilOp,
        }),
      );
      sheet.renderOrder = order + 0.5;
      this.caps.add(counts, sheet);
      this.#caps.set(id, { counts, sheet });
      order += 1;
    }
  }

  /** Puts the cut through `point`, and keeps the side that `way` points to. */
  aim(point: Vector3, way: Vector3, size: number) {
    this.#plane.setFromNormalAndCoplanarPoint(way, point);
    for (const { sheet } of this.#caps.values()) {
      sheet.position.copy(point);
      sheet.lookAt(point.clone().add(way));
      // A run can move a piece out of where the product was.
      sheet.scale.setScalar(10 * size);
    }
  }

  /** Follows the pieces to where they are now. */
  follow(pieces: ReadonlyMap<string, Group>) {
    for (const [id, { counts, sheet }] of this.#caps) {
      const group = pieces.get(id);
      if (!group) continue;
      counts.position.copy(group.position);
      counts.quaternion.copy(group.quaternion);
      counts.visible = group.visible;
      sheet.visible = group.visible;
    }
  }

  /** Gives the cut through a piece the colour that the piece has now. */
  colour(id: string, material: Material) {
    const cap = this.#caps.get(id);
    if (cap && "color" in material) cap.sheet.material.color.copy(material.color as MeshBasicMaterial["color"]);
  }

  #clear() {
    this.caps.clear();
    for (const { sheet } of this.#caps.values()) sheet.material.dispose();
    this.#caps.clear();
  }

  dispose() {
    this.#clear();
    this.#sheet.dispose();
    for (const material of this.#count) material.dispose();
  }
}
