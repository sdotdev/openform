// Asks Rapier how two box-shaped Three.js parts meet, using their current world positions.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export const loadPhysics = () => RAPIER.init();

export interface Contact {
  /** How far the parts overlap, in millimetres. */
  depth: number;
  point: THREE.Vector3;
}

export class ClashPair {
  private readonly shapes: [RAPIER.Cuboid, RAPIER.Cuboid];
  private readonly parts: [THREE.Mesh, THREE.Mesh];
  private readonly positions = [new THREE.Vector3(), new THREE.Vector3()] as const;
  private readonly rotations = [new THREE.Quaternion(), new THREE.Quaternion()] as const;

  constructor(a: THREE.Mesh<THREE.BoxGeometry>, b: THREE.Mesh<THREE.BoxGeometry>) {
    this.parts = [a, b];
    const cuboid = ({ geometry: { parameters: p } }: THREE.Mesh<THREE.BoxGeometry>) =>
      new RAPIER.Cuboid(p.width / 2, p.height / 2, p.depth / 2);
    this.shapes = [cuboid(a), cuboid(b)];
  }

  check(): Contact | null {
    for (const i of [0, 1] as const) {
      this.parts[i].getWorldPosition(this.positions[i]);
      this.parts[i].getWorldQuaternion(this.rotations[i]);
    }
    const contact = this.shapes[0].contactShape(
      this.positions[0], this.rotations[0], this.shapes[1], this.positions[1], this.rotations[1], 0,
    );
    if (!contact || contact.distance >= 0) return null;
    return { depth: -contact.distance, point: new THREE.Vector3().copy(contact.point1 as THREE.Vector3) };
  }
}
