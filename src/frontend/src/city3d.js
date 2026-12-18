// Centro de SP em 3D: monta a cena uma vez e desenha quantas simulações forem pedidas.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

// Duas aparências. "dataset" é a que gerou as imagens do YOLO (dataset.js) e não muda, para o detector seguir valendo.
// "vitrine" é a da página: chão e prédios escuros e frios, para carros, filas e semáforos acenderem por contraste.
const LOOK = {
  dataset: {
    cls: { trunk: 0x24272b, motorway: 0x24272b, primary: 0x2a2d31, secondary: 0x2d3034, tertiary: 0x313438 }, via: 0x34373b,
    pal: [0x5a5e63, 0x66625c, 0x53595f, 0x6d6960, 0x4f585b, 0x625852, 0x585c66],
    chao: 0x3b3e41, verde: 0x2f5a3a, faixa: 0xc9a32a, disco: 0x2b2e32, destaque: 0xffe900,
  },
  vitrine: {
    cls: { trunk: 0x2e3337, motorway: 0x2e3337, primary: 0x2b3034, secondary: 0x282d31, tertiary: 0x262a2e }, via: 0x23272a,
    pal: [0x3c4247, 0x434950, 0x383e44, 0x474c52, 0x3a4146, 0x41464b, 0x3d4349],
    chao: 0x15181a, verde: 0x1d3a29, faixa: 0x596066, disco: 0x272b2f, destaque: 0x3ee07a,
  },
};
// Na vitrine, poucos marcos: os outros nomes poluíam o mapa.
const MARCOS = ['Paulista · MASP', 'República', 'Praça da Sé', 'Liberdade'];
const RUAS = ['Avenida Vinte e Três de Maio', 'Elevado Presidente João Goulart', 'Rua da Consolação'];
const CAP = { car: 9000, bike: 1200, ped: 5000 };
const CAR_COL = [0xf4f1e6, 0xd8dade, 0xbfc5ca, 0xf0e6c8, 0xc6d3df, 0xa9b4bd, 0x3a4a5e, 0x7a2f2a].map(h => new THREE.Color(h));
const C = {
  stop: new THREE.Color(0xff3b30), red: new THREE.Color(0xff3b30), amb: new THREE.Color(0xffc400), grn: new THREE.Color(0x30d158),
  bike: new THREE.Color(0x57e1c8), bikeS: new THREE.Color(0xff8a68), ped: new THREE.Color(0xe7e0cf), pedW: new THREE.Color(0xffc93c),
  bus: new THREE.Color(0xe8b923), ambA: new THREE.Color(0xffffff), ambB: new THREE.Color(0xff1f1f),
};
const hA = new THREE.Color(0xffd34a), hB = new THREE.Color(0xff2a1f);

export const shortName = t => t.replace('Avenida ', 'Av. ').replace('Doutor ', 'Dr. ').replace('Brigadeiro Luís Antônio', 'Brigadeiro')
  .replace('Vinte e Três de Maio', '23 de Maio').replace('Nove de Julho', '9 de Julho').replace('Elevado Presidente João Goulart', 'Minhocão');

function flatPlane() { const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); return g; }
function unitBox() { const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, 0.5, 0); return g; }
function inst(geo, mat, count, order) {
  const m = new THREE.InstancedMesh(geo, mat, count);
  m.frustumCulled = false; if (order) m.renderOrder = order;
  return m;
}
function meshFrom(positions, colors, mat) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false;
  return m;
}
function polygon(flat) {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push(new THREE.Vector2(flat[i], flat[i + 1]));
  return out;
}
function writeMatrix(arr, i, x, y, z, hx, hz, sl, sh, sw) {
  const o = i * 16;
  arr[o] = hx * sl; arr[o + 1] = 0; arr[o + 2] = hz * sl; arr[o + 3] = 0;
  arr[o + 4] = 0; arr[o + 5] = sh; arr[o + 6] = 0; arr[o + 7] = 0;
  arr[o + 8] = -hz * sw; arr[o + 9] = 0; arr[o + 10] = hx * sw; arr[o + 11] = 0;
  arr[o + 12] = x; arr[o + 13] = y; arr[o + 14] = z; arr[o + 15] = 1;
}

export function createCity({ canvas, map, net, stopBack = 4, cities = 2, preserve = false }) {
  const { nodes, links } = net;
  const vitrine = !preserve, L = vitrine ? LOOK.vitrine : LOOK.dataset;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: preserve });
  renderer.setPixelRatio(preserve ? 1 : Math.min(devicePixelRatio, 1.5));
  renderer.setScissorTest(true);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 5, 20000);
  const xs = nodes.map(n => n.x), zs = nodes.map(n => n.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const CX = (minX + maxX) / 2, CZ = (minZ + maxZ) / 2, SPAN = Math.max(maxX - minX, maxZ - minZ);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x303030, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.position.set(-1, 2, 0.6);
  scene.add(hemi, sun);
  const dummy = new THREE.Object3D(), col = new THREE.Color();

  const ground = new THREE.Mesh(flatPlane(), new THREE.MeshLambertMaterial({ color: L.chao }));
  ground.scale.set(40000, 1, 40000); ground.position.set(CX, -0.5, CZ);
  scene.add(ground);
  {
    const pos = [];
    for (const flat of map.greens) {
      const p = polygon(flat);
      let tris; try { tris = THREE.ShapeUtils.triangulateShape(p, []); } catch (e) { continue; }
      for (const t of tris) for (const i of [t[0], t[2], t[1]]) pos.push(p[i].x, 0, p[i].y);
    }
    const gm = meshFrom(pos, null, new THREE.MeshLambertMaterial({ color: L.verde, side: THREE.DoubleSide }));
    gm.position.y = -0.2;
    scene.add(gm);
  }
  {
    const pos = [], colr = [], paint = [];
    for (const l of links) {
      const a = l.two ? 0 : -l.width / 2, b = l.two ? l.width : l.width / 2;
      col.set(L.cls[l.cls] || L.via);
      for (let i = 0; i < l.dirs.length; i++) {
        const [dx, dz] = l.dirs[i], p = l.pts[i], q = l.pts[i + 1];
        const v = [
          [p[0] - dz * a, p[1] + dx * a], [p[0] - dz * b, p[1] + dx * b],
          [q[0] - dz * b, q[1] + dx * b], [q[0] - dz * a, q[1] + dx * a],
        ];
        for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(v[k][0], 0, v[k][1]); colr.push(col.r, col.g, col.b); }
        if (l.two && l.a < l.b && (l.cls === 'primary' || l.cls === 'secondary')) {
          const w = 0.25;
          const m = [[p[0] + dz * w, p[1] - dx * w], [p[0] - dz * w, p[1] + dx * w], [q[0] - dz * w, q[1] + dx * w], [q[0] + dz * w, q[1] - dx * w]];
          for (const k of [0, 1, 2, 0, 2, 3]) paint.push(m[k][0], 0, m[k][1]);
        }
      }
    }
    const rm = meshFrom(pos, colr, new THREE.MeshLambertMaterial({ vertexColors: true }));
    const pm = meshFrom(paint, null, new THREE.MeshBasicMaterial({ color: L.faixa }));
    rm.position.y = 0.05; pm.position.y = 0.16;
    const disc = new THREE.CircleGeometry(1, 16); disc.rotateX(-Math.PI / 2);
    const dm = inst(disc, new THREE.MeshLambertMaterial({ color: L.disco }), nodes.length);
    nodes.forEach((n, i) => { dummy.position.set(n.x, 0.08, n.z); dummy.scale.set(n.r + 3, 1, n.r + 3); dummy.updateMatrix(); dm.setMatrixAt(i, dummy.matrix); });
    scene.add(rm, pm, dm);
  }
  const buildingMesh = (function () {
    const pos = [], colr = [];
    let seed = 7;
    for (const b of map.buildings) {
      const p = polygon(b.p);
      let tris; try { tris = THREE.ShapeUtils.triangulateShape(p, []); } catch (e) { continue; }
      seed = (seed * 16807) % 2147483647;
      col.set(L.pal[seed % L.pal.length]);
      const lift = Math.min(1.35, 0.85 + b.h / 170);
      const r = col.r * lift, g = col.g * lift, bl = col.b * lift;
      const put = (x, y, z) => { pos.push(x, y, z); colr.push(r, g, bl); };
      for (const t of tris) for (const i of [t[0], t[2], t[1]]) put(p[i].x, b.h, p[i].y);
      const area = THREE.ShapeUtils.area(p);
      for (let i = 0; i < p.length; i++) {
        const a = p[i], c = p[(i + 1) % p.length];
        const [u, v] = area > 0 ? [a, c] : [c, a];
        put(u.x, 0, u.y); put(v.x, 0, v.y); put(v.x, b.h, v.y);
        put(u.x, 0, u.y); put(v.x, b.h, v.y); put(u.x, b.h, u.y);
      }
    }
    return meshFrom(pos, colr, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  })();
  scene.add(buildingMesh);

  const labelSprites = [];
  function addLabel(text, x, z, strong) {
    // Marco: pílula escura com ponto verde. Rua: só o texto, com sombra, sem caixa.
    const size = strong ? 32 : 24, pad = strong ? 16 : 8, dot = strong ? 22 : 0;
    const cv = document.createElement('canvas'), cx = cv.getContext('2d');
    const font = `${strong ? 500 : 400} ${size}px "Archivo", "Inter", sans-serif`;
    cx.font = font;
    cv.width = Math.ceil(cx.measureText(text).width) + pad * 2 + dot; cv.height = size + pad + (strong ? 4 : 6);
    cx.font = font;
    cx.textBaseline = 'middle';
    if (strong) {
      cx.fillStyle = 'rgba(11,13,14,.82)';
      cx.beginPath(); cx.roundRect(0, 0, cv.width, cv.height, cv.height / 2); cx.fill();
      cx.strokeStyle = 'rgba(255,255,255,.18)'; cx.lineWidth = 2; cx.stroke();
      cx.fillStyle = '#3ee07a';
      cx.beginPath(); cx.arc(pad + 5, cv.height / 2, 6, 0, Math.PI * 2); cx.fill();
      cx.fillStyle = '#f4f5f5';
    } else {
      cx.shadowColor = 'rgba(0,0,0,.9)'; cx.shadowBlur = 6;
      cx.fillStyle = 'rgba(217,220,221,.8)';
    }
    cx.fillText(text, pad + dot, cv.height / 2 + 1);
    const tx = new THREE.CanvasTexture(cv); tx.minFilter = THREE.LinearFilter;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, depthTest: false, transparent: true }));
    sp.position.set(x, 70, z); sp.renderOrder = 20;
    sp.userData = { w: cv.width, h: cv.height, strong };
    scene.add(sp); labelSprites.push(sp);
  }
  for (const p of map.polos) if (!vitrine || MARCOS.includes(p.t)) addLabel(p.t, p.x, p.z, true);
  const ruas = vitrine ? RUAS : ['Avenida Paulista', 'Avenida Vinte e Três de Maio', 'Rua da Consolação', 'Avenida Nove de Julho', 'Elevado Presidente João Goulart', 'Avenida da Liberdade', 'Rua Augusta'];
  for (const l of map.labels) if (ruas.includes(l.t)) addLabel(shortName(l.t), l.x, l.z, false);

  // Chuva: traços que caem em volta do centro da câmera.
  const rainGeo = new THREE.BufferGeometry();
  const RAIN = 2500, rainPos = new Float32Array(RAIN * 6), rainSeed = [];
  for (let i = 0; i < RAIN; i++) rainSeed.push([Math.random(), Math.random(), Math.random()]);
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainLines = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0x9fb4cc, transparent: true, opacity: 0.35 }));
  rainLines.frustumCulled = false; rainLines.visible = false;
  scene.add(rainLines);

  const carGeo = unitBox();
  const cabGeo = new THREE.BoxGeometry(0.5, 0.75, 0.86); cabGeo.translate(-0.06, 1.3, 0);
  const pedGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 6); pedGeo.translate(0, 0.5, 0);
  const sigLinks = links.filter(l => nodes[l.b].sig);
  const heatSegs = [];
  links.forEach(l => l.dirs.forEach((d, i) => heatSegs.push({ l, i, d })));
  function makeCity() {
    const g = new THREE.Group();
    const car = inst(carGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), CAP.car);
    const cab = inst(cabGeo, new THREE.MeshLambertMaterial({ color: 0x20262b }), CAP.car);
    cab.instanceMatrix = car.instanceMatrix;
    const bike = inst(unitBox(), new THREE.MeshBasicMaterial({ color: 0xffffff }), CAP.bike);
    const ped = inst(pedGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), CAP.ped);
    car.setColorAt(0, col.set(0xffffff)); bike.setColorAt(0, col); ped.setColorAt(0, col);
    const bar = inst(unitBox(), new THREE.MeshBasicMaterial({ color: 0xffffff }), sigLinks.length, 2);
    sigLinks.forEach((l, i) => {
      const d = l.dirs[l.dirs.length - 1], p = l.pts[l.pts.length - 1];
      const mid = (l.carOff[0] + l.carOff[l.carOff.length - 1]) / 2;
      const back = Math.min(stopBack, l.L * 0.3);
      dummy.position.set(p[0] - d[0] * back - d[1] * mid, 0.15, p[1] - d[1] * back + d[0] * mid);
      dummy.rotation.y = -Math.atan2(d[1], d[0]);
      dummy.scale.set(2.2, 1, l.lanes * 3.3); dummy.updateMatrix();
      bar.setMatrixAt(i, dummy.matrix); bar.setColorAt(i, col.set(0xffffff));
    });
    dummy.rotation.set(0, 0, 0);
    const heat = inst(flatPlane(), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false }), heatSegs.length, 3);
    heat.setColorAt(0, col.set(0xff0000));
    g.add(heat, car, cab, bike, ped, bar);
    scene.add(g);
    return { g, car, cab, bike, ped, bar, heat };
  }
  const gfx = Array.from({ length: cities }, makeCity);
  const camLayer = gfx[gfx.length - 1];
  {
    const list = net.signals;
    const pole = inst(new THREE.CylinderGeometry(0.28, 0.28, 8, 5).translate(0, 4, 0), new THREE.MeshLambertMaterial({ color: 0x565c62 }), list.length);
    const camB = inst(new THREE.BoxGeometry(1.8, 0.8, 0.8).translate(0, 8.4, 0), new THREE.MeshBasicMaterial({ color: L.destaque }), list.length);
    list.forEach((n, i) => {
      dummy.position.set(n.x + n.r * 0.7, 0, n.z + n.r * 0.7); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      pole.setMatrixAt(i, dummy.matrix); camB.setMatrixAt(i, dummy.matrix);
    });
    camLayer.g.add(pole, camB);
  }
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: L.destaque, side: THREE.DoubleSide }));
  scene.add(ring);
  const rangeDisc = new THREE.Mesh(new THREE.CircleGeometry(58, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: L.destaque, transparent: true, opacity: 0.1, depthWrite: false }));
  camLayer.g.add(rangeDisc);

  // Anéis nos pontos com mais carros parados, por cima dos prédios, nas duas cidades.
  const hot = Array.from({ length: 5 }, () => {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff3b30, side: THREE.DoubleSide, transparent: true, depthTest: false }));
    m.renderOrder = 15; m.visible = false; scene.add(m);
    return m;
  });
  const pose = { x: 0, z: 0, hx: 1, hz: 0 };
  let scenario = 'pico', showHeat = true, camGoal = null, frameNo = 0, realColors = false, overview = null, controls = null, viewW = 1, viewH = 1, vertical = false, solo = null;

  const api = { scene, camera, renderer, gfx, ring, rangeDisc, buildingMesh, labelSprites, rainLines };
  api.fit = function (w, h) {
    viewW = w; viewH = h; vertical = w <= 760;
    renderer.setSize(w, h, false);
    const asp = vertical ? w / (h / 2) : cities > 1 ? (w / 2) / h : w / h;
    const dist = (SPAN * 1.04) / (2 * Math.tan((19 * Math.PI) / 180) * Math.min(asp, 1.15));
    overview = { p: new THREE.Vector3(CX, dist * Math.sin(1.05), CZ + 30 + dist * Math.cos(1.05)), t: new THREE.Vector3(CX, 0, CZ + 30) };
    if (!controls) camera.position.copy(overview.p);
  };
  api.enableControls = function () {
    controls = new OrbitControls(camera, canvas);
    controls.target.copy(overview.t);
    controls.enableDamping = true; controls.dampingFactor = 0.1;
    controls.maxPolarAngle = 1.38; controls.minDistance = 40; controls.maxDistance = 11000;
    controls.update();
    canvas.addEventListener('pointerdown', () => { camGoal = null; });
    canvas.addEventListener('wheel', () => { camGoal = null; }, { passive: true });
  };
  api.setRealColors = v => { realColors = v; };
  api.setHot = lista => hot.forEach((m, i) => {
    const p = lista[i];
    m.visible = !!p;
    if (p) m.position.set(nodes[p.id].x, 1, nodes[p.id].z);
  });
  api.controls = () => controls;
  api.stopFlight = () => { camGoal = null; };
  api.setSolo = i => { solo = i; }; // desenha uma cidade só, na tela inteira
  api.setHeat = v => { showHeat = v; };
  api.setScenarioLook = function (sc, rain) {
    scenario = sc;
    const night = sc === 'livre';
    // Fundo por cenário: fim de tarde no pico, escuro às 03h, acinzentado com chuva.
    if (vitrine) {
      // Mesmo fundo da página, para o palco não parecer uma janela com outra cor.
      scene.background = new THREE.Color(night ? 0x07090b : rain ? 0x14181b : 0x101315);
      hemi.color.set(night ? 0x8fa3d0 : rain ? 0xd5dce6 : 0xfff1e6); hemi.groundColor.set(night ? 0x10141e : 0x2e3236); hemi.intensity = night ? 0.72 : 1;
      sun.color.set(night ? 0x8aa4e0 : rain ? 0xc5cfdb : 0xffd9b8); sun.intensity = night ? 0.3 : rain ? 0.4 : 0.8;
    } else {
      scene.background = new THREE.Color(rain ? (night ? 0x0e0e0a : 0x2a2a24) : night ? 0x12110a : 0x2c2912);
      hemi.color.set(night ? 0x8fa3d0 : rain ? 0xd5dce6 : 0xffe3cc); hemi.groundColor.set(night ? 0x10141e : 0x4a4038); hemi.intensity = night ? 0.72 : 0.95;
      sun.color.set(night ? 0x8aa4e0 : rain ? 0xc5cfdb : 0xffc398); sun.intensity = night ? 0.3 : rain ? 0.35 : 0.65;
    }
    sun.position.set(night ? 0.4 : -1.2, night ? 2 : 1.1, night ? -0.5 : 0.5);
    rainLines.visible = !!rain;
  };
  api.select = function (id) {
    const n = nodes[id], r = n.r + 8;
    ring.position.set(n.x, 0.3, n.z); ring.scale.set(r, 1, r);
    rangeDisc.position.set(n.x, 0.25, n.z);
  };
  api.flyCity = () => { camGoal = { p: overview.p.clone(), t: overview.t.clone() }; };
  api.flyTo = function (id) {
    const n = nodes[id];
    const main = links[n.inL[n.w[0] >= n.w[1] ? 0 : 1][0]];
    const d = main.dirs[main.dirs.length - 1];
    camGoal = { p: new THREE.Vector3(n.x - d[0] * 250 - d[1] * 14, 270, n.z - d[1] * 250 + d[0] * 14), t: new THREE.Vector3(n.x, 0, n.z) }; // alto o bastante para ver a fila que transborda
  };
  api.camK = () => (controls ? Math.max(1, Math.min(7, camera.position.distanceTo(controls.target) / 420)) : 1);

  api.drawCity = function (sim, g, k) {
    const cm = g.car.instanceMatrix.array, cc = g.car.instanceColor.array;
    const bm = g.bike.instanceMatrix.array, bc = g.bike.instanceColor.array;
    let nc = 0, nb = 0;
    const boost = scenario === 'livre' && k > 3 ? 1.6 : 1;
    const cl = 4.4 * Math.min(k, 2.8) * boost, cw = 2 * Math.min(k, 4.4) * boost, ch = 1.2 * Math.min(k, 2.4);
    const bl = 1.9 * Math.min(k, 2.4), bw = 0.7 * Math.min(k, 3.2), bh = 1.5 * Math.min(k, 2);
    const blink = Math.floor(performance.now() / 180) % 2 === 0;
    for (const v of sim.vehicles) {
      if (v === api.hideVehicle) continue; // na cena em primeira pessoa, a câmera está dentro dela
      sim.pose(v, pose);
      if (v.kind === 1) {
        if (nb >= CAP.bike) continue;
        writeMatrix(bm, nb, pose.x, 0.2, pose.z, pose.hx, pose.hz, bl, bh, bw);
        const c = v.v < 0.5 && !realColors ? C.bikeS : C.bike;
        bc[nb * 3] = c.r; bc[nb * 3 + 1] = c.g; bc[nb * 3 + 2] = c.b;
        nb++;
      } else if (nc < CAP.car) {
        const big = v.kind === 2, ambu = v.kind === 3;
        const m = ambu ? Math.max(1.3, Math.min(k, 3)) : 1;
        writeMatrix(cm, nc, pose.x, 0.2, pose.z, pose.hx, pose.hz, (big ? 12 * Math.min(k, 1.8) : cl) * m, big ? 2.8 * Math.min(k, 2) : ch * m, (big ? 2.6 * Math.min(k, 3.4) : cw) * m);
        const c = ambu ? (blink ? C.ambA : C.ambB) : big ? C.bus : v.v < 0.5 && !realColors ? C.stop : CAR_COL[v.id % CAR_COL.length];
        cc[nc * 3] = c.r; cc[nc * 3 + 1] = c.g; cc[nc * 3 + 2] = c.b;
        nc++;
      }
    }
    g.car.count = nc; g.cab.count = nc; g.bike.count = nb;
    // Envia à GPU só a parte usada dos buffers.
    const up = (mesh, n) => {
      mesh.instanceMatrix.updateRange.count = n * 16; mesh.instanceColor.updateRange.count = n * 3;
      mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
    };
    up(g.car, nc); up(g.bike, nb);
    g.cab.visible = k < 1.7;
    const pm = g.ped.instanceMatrix.array, pc = g.ped.instanceColor.array;
    let np = 0;
    const pr = 0.75 * Math.min(k, 3.4), ph = 1.75 * Math.min(k, 1.8);
    for (const p of sim.peds) {
      if (np >= CAP.ped) break;
      sim.pedPose(p, pose);
      writeMatrix(pm, np, pose.x, 0.2, pose.z, 1, 0, pr, ph, pr);
      const c = p.state === 1 && !realColors ? C.pedW : C.ped;
      pc[np * 3] = c.r; pc[np * 3 + 1] = c.g; pc[np * 3 + 2] = c.b;
      np++;
    }
    g.ped.count = np;
    up(g.ped, np);
  };
  api.drawLamps = function (sim, g) {
    const a = g.bar.instanceColor.array;
    sigLinks.forEach((l, i) => {
      const lamp = sim.nodeSt[l.b].lamp[l.ax];
      const c = lamp === 2 ? C.grn : lamp === 1 ? C.amb : C.red;
      a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b;
    });
    g.bar.instanceColor.needsUpdate = true;
  };
  api.drawHeat = function (sim, g) {
    g.heat.visible = showHeat;
    if (!showHeat) return;
    const arr = g.heat.instanceMatrix.array, c = new THREE.Color(), wideK = Math.max(1, Math.min(3.4, api.camK() / 1.5));
    const min = scenario === 'livre' ? 0.04 : 0.12, loads = links.map(l => sim.linkLoad(l.id));
    heatSegs.forEach((sg, i) => {
      const load = loads[sg.l.id];
      if (load < min) { writeMatrix(arr, i, 0, -5, 0, 1, 0, 0, 0, 0); return; }
      const [dx, dz] = sg.d, p = sg.l.pts[sg.i], q = sg.l.pts[sg.i + 1];
      const w = sg.l.width * (sg.l.two ? 1 : 0.8) * wideK, off = sg.l.two ? w / 2 : 0;
      writeMatrix(arr, i, (p[0] + q[0]) / 2 - dz * off, 0.2, (p[1] + q[1]) / 2 + dx * off, dx, dz, Math.hypot(q[0] - p[0], q[1] - p[1]), 1, w);
      c.copy(hA).lerp(hB, Math.min(1, load * 1.3));
      g.heat.setColorAt(i, c);
    });
    g.heat.instanceMatrix.needsUpdate = true; if (g.heat.instanceColor) g.heat.instanceColor.needsUpdate = true;
  };
  function updateRain(dtw, centro) {
    if (!rainLines.visible) return;
    const t = centro || (controls ? controls.target : overview.t);
    const dist = camera.position.distanceTo(t), box = Math.min(dist * 0.9, 1800), h = Math.min(dist * 0.5, 500);
    const now = performance.now() / 1000;
    for (let i = 0; i < RAIN; i++) {
      const s = rainSeed[i], y = h * (1 - ((s[2] + now * 0.9) % 1));
      const x = t.x + (s[0] - 0.5) * box, z = t.z + (s[1] - 0.5) * box, len = h * 0.03;
      rainPos.set([x, y, z, x, y + len, z], i * 6);
    }
    rainGeo.attributes.position.needsUpdate = true;
  }
  api.updateRain = updateRain;
  api.panes = function () {
    if (cities === 1 || solo != null) return [[0, 0, viewW, viewH]];
    if (vertical) { const hh = Math.floor(viewH / 2); return [[0, hh, viewW, viewH - hh], [0, 0, viewW, hh]]; }
    const ww = Math.floor(viewW / 2); return [[0, 0, ww, viewH], [ww, 0, viewW - ww, viewH]];
  };
  api.render = function () {
    api.panes().forEach((p, i) => {
      gfx.forEach((g, j) => { g.g.visible = j === (solo != null ? solo : i); });
      renderer.setViewport(p[0], p[1], p[2], p[3]);
      renderer.setScissor(p[0], p[1], p[2], p[3]);
      camera.aspect = p[2] / p[3]; camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    });
  };
  api.frame = function (sims, dtw) {
    frameNo++;
    if (camGoal) {
      const f = Math.min(1, dtw * 3.5);
      camera.position.lerp(camGoal.p, f); controls.target.lerp(camGoal.t, f);
      if (camera.position.distanceTo(camGoal.p) < 2) camGoal = null;
    }
    controls.update();
    const dist = camera.position.distanceTo(controls.target);
    camera.near = Math.max(3, Math.min(40, dist * 0.02));
    const k = api.camK();
    buildingMesh.scale.y = 1 - 0.6 * Math.max(0, Math.min(1, (k - 1.5) / 3));
    for (const sp of labelSprites) {
      const s = dist * (sp.userData.strong ? 0.00042 : 0.00036);
      sp.scale.set(sp.userData.w * s, sp.userData.h * s, 1);
    }
    const pulso = 1 + 0.14 * Math.sin(performance.now() / 260), raio = 11 * Math.max(1, k) * pulso;
    hot.forEach(m => { m.scale.set(raio, 1, raio); m.material.opacity = k < 1.6 ? 0 : 1; }); // de perto, a própria fila já aparece
    updateRain(dtw);
    sims.forEach((s, i) => {
      api.drawCity(s, gfx[i], k);
      if (frameNo % 3 === 0) api.drawLamps(s, gfx[i]);
      if (frameNo % 24 === 0) api.drawHeat(s, gfx[i]);
    });
    api.render();
  };
  api.drawNow = function (sims) {
    const k = api.camK();
    sims.forEach((s, i) => { api.drawCity(s, gfx[i], k); api.drawLamps(s, gfx[i]); api.drawHeat(s, gfx[i]); });
    api.render();
  };
  api.pick = function (clientX, clientY) {
    const r = canvas.getBoundingClientRect(), px = clientX - r.left, py = r.height - (clientY - r.top);
    const p = api.panes().find(q => px >= q[0] && px < q[0] + q[2] && py >= q[1] && py < q[1] + q[3]);
    if (!p) return null;
    camera.aspect = p[2] / p[3]; camera.updateProjectionMatrix();
    const ray = new THREE.Raycaster();
    ray.setFromCamera({ x: ((px - p[0]) / p[2]) * 2 - 1, y: ((py - p[1]) / p[3]) * 2 - 1 }, camera);
    const hit = new THREE.Vector3();
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit) ? hit : null;
  };
  return api;
}
