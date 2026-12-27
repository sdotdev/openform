import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadPhysics } from './clash.ts';
import { Twin } from './twin.ts';

const HEX = import.meta.glob<string>('../build/*.hex', { query: '?raw', import: 'default', eager: true });
const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const view = element('view');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
view.append(renderer.domElement);

const camera = new THREE.PerspectiveCamera(38, 1, 1, 3000);
camera.position.set(110, 170, 460);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(60, 95, 0);
controls.update();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x14171c);
scene.add(new THREE.HemisphereLight(0xffffff, 0x2a3038, 2));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(120, 300, 260);
scene.add(sun, new THREE.GridHelper(600, 30, 0x343c47, 0x232931));
const marker = new THREE.Mesh(
  new THREE.SphereGeometry(4),
  new THREE.MeshBasicMaterial({ color: 0xff5a5a, depthTest: false }),
);
marker.renderOrder = 1;
scene.add(marker);

const lid = element<HTMLInputElement>('lid');
const firmware = element<HTMLSelectElement>('firmware');
const command = element<HTMLInputElement>('command');

await loadPhysics();
let twin: Twin;

function load() {
  if (twin) scene.remove(twin.model.root);
  twin = new Twin(HEX[`../build/${firmware.value}.hex`]!);
  twin.setLid(+lid.value / 100);
  scene.add(twin.model.root);
  Object.assign(window, { twin }); // for the browser test
}

firmware.addEventListener('change', load);
lid.addEventListener('input', () => twin.setLid(+lid.value / 100));
element('send').addEventListener('submit', (event) => {
  event.preventDefault();
  twin.uno.sendSerial(`${command.value}\n`);
  command.value = '';
});
new ResizeObserver(() => {
  renderer.setSize(view.clientWidth, view.clientHeight);
  camera.aspect = view.clientWidth / view.clientHeight;
  camera.updateProjectionMatrix();
}).observe(view);

/** Writes only on change, so the status line is announced once per change. */
function show(id: string, text: string) {
  const target = element(id);
  if (target.textContent !== text) target.textContent = text;
}

let last = performance.now();
let recent = { wall: 0, simulated: 0, busy: 0 };

function frame(now: number) {
  // After a stall, skip ahead instead of trying to catch up. The speed readout shows it.
  const wall = (now - last) / 1000;
  const seconds = Math.min(wall, 0.05);
  last = now;
  const started = performance.now();
  twin.run(seconds);
  recent.busy += performance.now() - started;
  recent.wall += wall;
  recent.simulated += seconds;

  const { servo, clash, model } = twin;
  model.arm.material.color.set(clash ? 0xff6b6b : 0xd9dee5);
  marker.visible = clash !== null;
  if (clash) marker.position.copy(clash.point);
  renderer.render(scene, camera);

  show('clash', clash ? `Clash: the arm is ${clash.depth.toFixed(1)} mm into the lid` : 'No clash');
  element('clash').classList.toggle('hit', clash !== null);
  show('pulse', servo.hasSignal ? `${servo.pulseUs!.toFixed(1)} µs` : 'no signal');
  show('angle', `${servo.angle.toFixed(1)}°`);
  show('time', `${twin.uno.seconds.toFixed(1)} s`);
  show('lid-value', lid.value === '0' ? 'closed' : lid.value === '100' ? 'open' : `${lid.value}% open`);
  show('serial', twin.uno.serialOutput.slice(-600));
  show('log', twin.clashStarts.slice(-5).reverse()
    .map((c) => `${c.seconds.toFixed(2)} s at ${c.servoAngle.toFixed(1)}°`).join('\n'));
  if (recent.wall > 1) {
    const speed = recent.simulated / recent.wall;
    const load = recent.busy / (recent.wall * 1000);
    show('speed', `${speed.toFixed(2)}×, ${(load * 100).toFixed(0)}% busy`);
    recent = { wall: 0, simulated: 0, busy: 0 };
  }
  requestAnimationFrame(frame);
}

load();
requestAnimationFrame(frame);
