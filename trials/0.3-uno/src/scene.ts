// The desk arm as Three.js parts, in millimetres. The solver reads clash positions from
// these same parts, so what is checked is what is drawn.
import * as THREE from 'three';

export const ARM = { length: 120, height: 12, depth: 16 };
export const PIVOT_Y = 60;
/** The closed lid's underside is this far above the arm's pivot. */
export const LID_CLEARANCE = 70;
export const LID_OPEN_DEGREES = 90;

function box(name: string, size: [number, number, number], at: [number, number, number], colour: number) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(...size),
    new THREE.MeshStandardMaterial({ color: colour, roughness: 0.65, metalness: 0.05 }),
  );
  mesh.name = name;
  mesh.position.set(...at);
  return mesh;
}

export interface DeskArm {
  root: THREE.Group;
  shoulder: THREE.Group;
  lidHinge: THREE.Group;
  arm: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
  lid: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
}

export function createDeskArm(): DeskArm {
  const root = new THREE.Group();
  root.add(box('base', [190, 10, 70], [50, 5, 0], 0x39414d));
  root.add(box('post', [18, 58, 20], [0, 35, -20], 0x39414d));
  root.add(box('servo', [23, 23, 12], [0, 58, -17], 0x2f6fb0));

  const shoulder = new THREE.Group();
  shoulder.name = 'shoulder';
  shoulder.position.set(0, PIVOT_Y, 0);
  const arm = box('arm', [ARM.length, ARM.height, ARM.depth], [ARM.length / 2, 0, 0], 0xd9dee5);
  shoulder.add(arm);
  root.add(shoulder);

  // Hinged at the back edge, so opening it swings the lid clear of the arm's reach.
  const lidHinge = new THREE.Group();
  lidHinge.name = 'lid hinge';
  lidHinge.position.set(140, PIVOT_Y + LID_CLEARANCE, 0);
  const lid = box('lid', [100, 4, 70], [-50, 2, 0], 0x8a93a1);
  lid.material.transparent = true;
  lid.material.opacity = 0.75;
  lidHinge.add(lid);
  root.add(lidHinge);
  root.add(box('lid post', [6, 125, 10], [145, 67, -38], 0x39414d));

  return { root, shoulder, lidHinge, arm, lid };
}
