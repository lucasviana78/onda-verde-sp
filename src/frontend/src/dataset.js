// Gera imagens rotuladas para o YOLO: posição da câmera do poste e caixas vindas da própria simulação.
import * as THREE from 'three';
import '../../sim.js';
import { createCity } from './city3d.js';

const { buildNetwork, createSim, STOP_BACK } = window.OndaSim;
const SIZE = 640, MAX_DIST = 75;
const CLASS_OF = { 0: 0, 2: 1, 1: 2, 3: 0 }; // car, bus, bike; ped entra à parte (classe 3)
const DIMS = { 0: [4.4, 2.0, 1.9], 1: [1.9, 0.7, 1.5], 2: [12, 2.6, 2.8], 3: [4.4, 2.0, 1.9] };

(async () => {
  const map = await fetch('data/map.json').then(r => r.json());
  const net = buildNetwork(map);
  const canvas = document.getElementById('c');
  canvas.width = canvas.height = SIZE;
  const city = createCity({ canvas, map, net, stopBack: STOP_BACK, cities: 1, preserve: true });
  city.fit(SIZE, SIZE);
  city.setRealColors(true);
  city.setHeat(false);
  city.labelSprites.forEach(s => { s.visible = false; });
  city.ring.visible = false; city.rangeDisc.visible = false;
  city.camera.fov = 62; city.camera.near = 1; city.camera.far = 2000;

  let sim = null, seed = 5000;
  const rnd = () => Math.random();
  const vec = new THREE.Vector3(), pose = { x: 0, z: 0, hx: 1, hz: 0 };

  function newSim() {
    // Mistura de horários e clima, para o detector não aprender uma luz só.
    const hours = [3, 8, 12, 17.5, 18, 19, 22];
    const hour = hours[Math.floor(rnd() * hours.length)];
    const rain = rnd() < 0.2;
    sim = createSim(net, { scenario: 'pico', mode: 'ia', seed: seed++, startClock: hour * 3600, peak: 4 + rnd() * 5, buses: true, busRate: 0.25, rain }); // trânsito denso rende mais exemplos por imagem
    for (let t = 0; t < 400; t += 0.5) sim.tick(0.5);
    city.setScenarioLook(hour < 5 || hour > 20 ? 'livre' : 'pico', rain);
  }

  function boxOf(cx, cz, hx, hz, L, W, H, y0) {
    let x0 = 1, y1 = 1, x1 = -1, y2 = -1, behind = false;
    for (const a of [-0.5, 0.5]) for (const b of [-0.5, 0.5]) for (const h of [y0, y0 + H]) {
      vec.set(cx + hx * L * a - hz * W * b, h, cz + hz * L * a + hx * W * b).project(city.camera);
      if (vec.z > 1) behind = true;
      x0 = Math.min(x0, vec.x); x1 = Math.max(x1, vec.x); y1 = Math.min(y1, vec.y); y2 = Math.max(y2, vec.y);
    }
    if (behind) return null;
    const fullA = (x1 - x0) * (y2 - y1);
    const cl = [Math.max(x0, -1), Math.max(y1, -1), Math.min(x1, 1), Math.min(y2, 1)];
    const w = cl[2] - cl[0], h = cl[3] - cl[1];
    if (w <= 0 || h <= 0 || (w * h) / fullA < 0.5) return null; // mais da metade fora do quadro
    const px = (w * SIZE) / 2, py = (h * SIZE) / 2;
    if (px < 5 || py < 5) return null;
    return [(cl[0] + cl[2]) / 4 + 0.5, 0.5 - (cl[1] + cl[3]) / 4, w / 2, h / 2];
  }

  // Devolve uma imagem e os rótulos no formato YOLO: classe, x, y, largura, altura (0 a 1).
  window.nextFrame = function () {
    if (!sim || rnd() < 0.05) newSim();
    for (let i = 0; i < 40; i++) sim.tick(0.5);
    // Entre alguns semáforos sorteados, olha a aproximação com mais gente.
    let n = null, main = null, melhor = -1;
    for (let i = 0; i < 6; i++) {
      const c = net.signals[Math.floor(rnd() * net.signals.length)];
      const l = net.links[c.inL[rnd() < 0.5 ? 0 : 1][0]];
      const qtd = sim.lanes[l.id].cars.reduce((a, x) => a + x.veh.length, 0);
      if (qtd > melhor) { melhor = qtd; n = c; main = l; }
    }
    const d = main.dirs[main.dirs.length - 1];
    const dist = 8 + rnd() * 10, h = 7 + rnd() * 6;
    const cam = city.camera;
    cam.position.set(n.x + d[0] * dist + (rnd() - 0.5) * 8, h, n.z + d[1] * dist + (rnd() - 0.5) * 8);
    cam.lookAt(n.x - d[0] * (18 + rnd() * 25) + (rnd() - 0.5) * 10, 0, n.z - d[1] * (18 + rnd() * 25) + (rnd() - 0.5) * 10);
    cam.aspect = 1; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    city.buildingMesh.scale.y = 1;
    city.drawCity(sim, city.gfx[0], 1);
    city.drawLamps(sim, city.gfx[0]);
    city.render();
    const labels = [];
    for (const v of sim.vehicles) {
      sim.pose(v, pose);
      if (Math.hypot(pose.x - cam.position.x, pose.z - cam.position.z) > MAX_DIST) continue;
      const [L, W, H] = DIMS[v.kind];
      const b = boxOf(pose.x, pose.z, pose.hx, pose.hz, L, W, H, 0.2);
      if (b) labels.push([CLASS_OF[v.kind], ...b]);
    }
    for (const p of sim.peds) {
      sim.pedPose(p, pose);
      if (Math.hypot(pose.x - cam.position.x, pose.z - cam.position.z) > MAX_DIST * 0.8) continue;
      const b = boxOf(pose.x, pose.z, 1, 0, 0.75, 0.75, 1.75, 0.2);
      if (b) labels.push([3, ...b]);
    }
    // A chuva depende do tempo; o resto é estático neste quadro.
    return { png: canvas.toDataURL('image/jpeg', 0.92), labels };
  };
  window.datasetReady = true;
})();
