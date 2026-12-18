// Primeira pessoa dentro da página: a câmera anda com a ambulância da cidade da direita. A cor de cada
// sinal vem do estado real do cruzamento; a mesma viagem corre sem aparecer na cidade do tempo fixo.
import * as THREE from 'three';
import { shortName } from './city3d.js';

const ALCANCE = 300; // pouco acima da distância em que a câmera pede passagem (260 m)
const LUZ = [new THREE.Color(0xff3b30), new THREE.Color(0xffc400), new THREE.Color(0x30d158)];
const APAGADA = new THREE.Color(0x1b1d1f);
const relogio = s => [s / 60, s % 60].map(v => String(Math.floor(v)).padStart(2, '0')).join(':');
const $ = id => document.getElementById(id);

// Sorteia um trajeto de 1,5 a 4 km com pelo menos 5 semáforos, para a viagem ter o que mostrar.
export function sortearRota(net) {
  const { inner, nodes, links, index } = net;
  let reserva = null;
  for (let k = 0; k < 300; k++) {
    const o = inner[Math.floor(Math.random() * inner.length)], d = inner[Math.floor(Math.random() * inner.length)];
    const r = net.route(o, d);
    if (!r || r.length < 4) continue;
    let metros = 0, sinais = 0;
    const nomes = [];
    for (let i = 1; i < r.length; i++) {
      const l = links[index.get(r[i - 1] * 100000 + r[i])];
      metros += l.L;
      if (nodes[r[i]].sig) sinais++;
      if (l.name && nomes[nomes.length - 1] !== l.name) nomes.push(l.name);
    }
    const rota = { origem: o, destino: d, metros, sinais, de: nomes[0] ? shortName(nomes[0]) : 'Via local', para: nomes.length ? shortName(nomes[nomes.length - 1]) : 'Via local' };
    if (metros >= 1500 && metros <= 4000 && sinais >= 5) return rota;
    if (!reserva || sinais > reserva.sinais) reserva = rota;
  }
  return reserva;
}

// Janelas desenhadas no shader, pela posição no mundo, para não mexer na malha dos prédios.
function janelas(mesh, aceso, forca) {
  mesh.material.onBeforeCompile = sh => {
    sh.uniforms.uAceso = aceso; sh.uniforms.uForca = forca;
    sh.vertexShader = 'varying vec3 vMundo;\nvarying float vLonge;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vMundo = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vLonge = length((modelViewMatrix * vec4(transformed, 1.0)).xyz);`);
    sh.fragmentShader = 'varying vec3 vMundo;\nvarying float vLonge;\nuniform float uAceso;\nuniform float uForca;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec3 faceN = normalize(cross(dFdx(vMundo), dFdy(vMundo)));
      if (uForca > 0.5 && abs(faceN.y) < 0.5) {
        vec2 cel = vec2((abs(faceN.x) > abs(faceN.z) ? vMundo.z : vMundo.x) / 3.2, vMundo.y / 3.4);
        vec2 f = fract(cel);
        float jan = step(0.18, f.x) * step(f.x, 0.82) * step(0.28, f.y) * step(f.y, 0.78) * step(3.4, vMundo.y);
        jan *= 1.0 - smoothstep(180.0, 560.0, vLonge);
        float sorteio = fract(sin(dot(floor(cel), vec2(12.9898, 78.233))) * 43758.5453);
        diffuseColor.rgb *= 1.0 - 0.62 * jan;
        totalEmissiveRadiance += jan * step(0.74, sorteio) * vec3(1.0, 0.8, 0.5) * uAceso;
      }`);
  };
  mesh.material.extensions = { derivatives: true };
}

function faixasPintadas(net) {
  const pos = [];
  const quad = (x0, z0, x1, z1, nx, nz) => {
    const w = 0.07, v = [[x0 - nx * w, z0 - nz * w], [x0 + nx * w, z0 + nz * w], [x1 + nx * w, z1 + nz * w], [x1 - nx * w, z1 - nz * w]];
    for (const k of [0, 1, 2, 0, 2, 3]) pos.push(v[k][0], 0.14, v[k][1]);
  };
  for (const l of net.links) {
    const offs = l.carOff.map(o => o + 1.65); // divisas entre as pistas e a faixa junto à calçada
    for (const off of offs) {
      for (let s = 14; s < l.L - 14; s += 9) {
        let i = 0;
        while (i < l.dirs.length - 1 && l.cum[i + 1] < s) i++;
        const d = l.dirs[i], k = s - l.cum[i];
        if (k + 3 > l.cum[i + 1] - l.cum[i]) continue;
        const nx = -d[1], nz = d[0], x = l.pts[i][0] + d[0] * k + nx * off, z = l.pts[i][1] + d[1] * k + nz * off;
        quad(x, z, x + d[0] * 3, z + d[1] * 3, nx, nz);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xbdbdb4, side: THREE.DoubleSide }));
  m.frustumCulled = false;
  return m;
}

function texturaBrilho() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d'), g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, '#ffffff80'); g.addColorStop(1, '#ffffff00');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}

// Um semáforo em cada aproximação: poste, braço e três lâmpadas voltadas para quem chega.
function criarSemaforos(net, stopBack) {
  const grupo = new THREE.Group();
  const lista = net.links.filter(l => net.nodes[l.b].sig), n = lista.length;
  const inst = (geo, mat, count) => { const m = new THREE.InstancedMesh(geo, mat, count); m.frustumCulled = false; return m; };
  const metal = new THREE.MeshLambertMaterial({ color: 0x3a4046 });
  const poste = inst(new THREE.CylinderGeometry(0.13, 0.17, 6.4, 6).translate(0, 3.2, 0), metal, n);
  const braco = inst(new THREE.BoxGeometry(1, 0.12, 0.12), metal, n);
  const caixa = inst(new THREE.BoxGeometry(1.05, 3, 0.5), new THREE.MeshLambertMaterial({ color: 0x0c0e10 }), n);
  const lampada = inst(new THREE.CircleGeometry(0.4, 18), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), n * 3);
  const matBrilho = new THREE.MeshBasicMaterial({ color: 0xffffff, map: texturaBrilho(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const brilho = inst(new THREE.PlaneGeometry(1, 1), matBrilho, n);
  brilho.renderOrder = 5;
  const d0 = new THREE.Object3D(), mat = new THREE.Matrix4(), desl = new THREE.Matrix4(), cor = new THREE.Color();
  const cabeca = [], indice = new Map();
  lista.forEach((l, i) => {
    indice.set(l.id, i);
    const d = l.dirs[l.dirs.length - 1], p = l.pts[l.pts.length - 1];
    const nx = -d[1], nz = d[0], back = Math.min(stopBack, l.L * 0.3);
    const mid = (l.carOff[0] + l.carOff[l.carOff.length - 1]) / 2, guia = (l.two ? l.width : l.width / 2) + 2.2; // longe da faixa da ambulância, que corre junto à calçada
    const bx = p[0] - d[0] * back, bz = p[1] - d[1] * back;
    d0.rotation.set(0, 0, 0); d0.scale.set(1, 1, 1);
    d0.position.set(bx + nx * guia, 0, bz + nz * guia); d0.updateMatrix();
    poste.setMatrixAt(i, d0.matrix);
    d0.position.set(bx + nx * (guia + mid) / 2, 6.2, bz + nz * (guia + mid) / 2);
    d0.rotation.y = -Math.atan2(nz, nx); d0.scale.set(Math.abs(guia - mid), 1, 1); d0.updateMatrix();
    braco.setMatrixAt(i, d0.matrix);
    d0.rotation.set(0, 0, 0); d0.scale.set(1, 1, 1);
    d0.position.set(bx + nx * mid, 5.2, bz + nz * mid);
    d0.lookAt(bx + nx * mid - d[0], 5.2, bz + nz * mid - d[1]); d0.updateMatrix();
    caixa.setMatrixAt(i, d0.matrix);
    mat.copy(d0.matrix);
    [0.95, 0, -0.95].forEach((y, k) => {
      desl.makeTranslation(0, y, 0.27);
      lampada.setMatrixAt(i * 3 + k, new THREE.Matrix4().multiplyMatrices(mat, desl));
      lampada.setColorAt(i * 3 + k, APAGADA);
    });
    desl.makeTranslation(0, 0, 0.3).scale(new THREE.Vector3(4.2, 4.2, 1));
    brilho.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(mat, desl));
    brilho.setColorAt(i, cor.set(0xff3b30));
    cabeca.push(mat.clone());
  });
  grupo.add(poste, braco, caixa, lampada, brilho);
  const destaque = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), matBrilho.clone());
  destaque.frustumCulled = false; destaque.renderOrder = 6; destaque.visible = false; destaque.matrixAutoUpdate = false;
  grupo.add(destaque);
  const alturaLuz = [0.95, 0, -0.95];
  return {
    grupo,
    pintar(sim) {
      const a = lampada.instanceColor.array, b = brilho.instanceColor.array;
      lista.forEach((l, i) => {
        const luz = sim.nodeSt[l.b].lamp[l.ax];
        for (let k = 0; k < 3; k++) {
          const c = k === luz ? LUZ[luz] : APAGADA, o = (i * 3 + k) * 3;
          a[o] = c.r; a[o + 1] = c.g; a[o + 2] = c.b;
        }
        const c = LUZ[luz];
        b[i * 3] = c.r; b[i * 3 + 1] = c.g; b[i * 3 + 2] = c.b;
      });
      lampada.instanceColor.needsUpdate = true; brilho.instanceColor.needsUpdate = true;
    },
    // Reforça o sinal que a ambulância vai cruzar, para ele aparecer de longe.
    destacar(linkId, luz, pulso) {
      const i = indice.get(linkId);
      destaque.visible = i != null;
      if (i == null) return;
      desl.makeTranslation(0, alturaLuz[luz], 0.32).scale(new THREE.Vector3(pulso, pulso, 1));
      destaque.matrix.multiplyMatrices(cabeca[i], desl);
      destaque.material.color.copy(LUZ[luz]);
    },
  };
}

export function criarCabine({ city, net, stopBack, aoChegar }) {
  const camera = city.camera, gfx = city.gfx[1], aceso = { value: 1 }, forca = { value: 0 };
  janelas(city.buildingMesh, aceso, forca);
  const faixas = faixasPintadas(net), semaforos = criarSemaforos(net, stopBack);
  faixas.visible = false; semaforos.grupo.visible = false;
  city.scene.add(faixas, semaforos.grupo);

  // Capô da ambulância, preso à câmera.
  const capo = new THREE.Group();
  const capoCor = new THREE.Mesh(new THREE.BoxGeometry(2, 0.5, 2.4), new THREE.MeshLambertMaterial({ color: 0xe9e8e2, fog: false }));
  capoCor.position.set(0, -1.55, -2);
  const listra = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.02, 0.22), new THREE.MeshBasicMaterial({ color: 0xd2231f, fog: false }));
  listra.position.set(0, -1.29, -3.05);
  capo.add(capoCor, listra); capo.visible = false;
  camera.add(capo); city.scene.add(camera);

  const pose = { x: 0, z: 0, hx: 1, hz: 0 }, alvoChuva = new THREE.Vector3();
  let sim = null, fixo = null, amb = null, ambFixo = null, rodando = true, velocidade = 2, chegou = false, salvo = null;
  let alvoNo = null, viuFechado = false, abertos = 0, cruzados = 0, proximo = null, avisoAte = 0, hudEm = 0, quadroN = 0;
  let cx = 0, cz = 0, ox = 1, oz = 0, avisouFixo = false;

  const pintarBarras = y => { const m = gfx.bar.instanceMatrix; for (let i = 0; i < gfx.bar.count; i++) m.array[i * 16 + 5] = y; m.needsUpdate = true; };

  function proximoSinal() {
    let dist = amb.link.L - Math.max(amb.s, 0);
    for (let i = amb.ri; i < amb.route.length; i++) {
      const no = net.nodes[amb.route[i]];
      const lid = i === amb.ri ? amb.link.id : net.index.get(amb.route[i - 1] * 100000 + amb.route[i]);
      if (i > amb.ri) dist += net.links[lid].L;
      if (no.sig) return { no: no.id, link: lid, dist, luz: sim.nodeSt[no.id].lamp[net.links[lid].ax] };
    }
    return null;
  }

  function acompanharSinais() {
    proximo = proximoSinal();
    if (!proximo) { if (alvoNo != null) { cruzados++; alvoNo = null; } return; }
    if (proximo.no !== alvoNo) {
      if (alvoNo != null) cruzados++;
      alvoNo = proximo.no; viuFechado = false;
    }
    if (proximo.luz !== 2 && proximo.dist <= ALCANCE) viuFechado = true;
    if (proximo.luz === 2 && viuFechado) {
      viuFechado = false; abertos++;
      $('cab-aviso').textContent = `Vermelho → verde a ${Math.round(proximo.dist)} m`;
      avisoAte = performance.now() + 2600;
      $('cab-luz').classList.add('abriu');
    }
  }

  function atualizarHud(agora) {
    if (avisoAte && agora > avisoAte) { avisoAte = 0; $('cab-luz').classList.remove('abriu'); }
    $('cab-aviso').classList.toggle('ver', avisoAte > 0);
    $('cab-luz').classList.toggle('ligado', rodando && !chegou && Math.floor(agora / 260) % 2 === 0);
    if (agora - hudEm < 120) return;
    hudEm = agora;
    $('cab-via').textContent = amb.link.name ? shortName(amb.link.name) : 'Via local';
    $('cab-kmh').textContent = Math.round(chegou ? 0 : amb.v * 3.6);
    $('cab-abertos').textContent = abertos;
    $('cab-cruzados').textContent = cruzados;
    $('cab-paradas').textContent = amb.stops;
    $('cab-tempo').textContent = relogio((amb.t1 ?? sim.t) - amb.t0);
    $('cab-distancia').textContent = proximo ? `${Math.round(proximo.dist)} m` : 'sem sinal à frente';
    if (proximo) $('cab-lampadas').dataset.luz = proximo.luz; else delete $('cab-lampadas').dataset.luz;
  }

  function resumo() {
    const fim = v => (v.t1 == null ? null : { tempo: Math.round(v.t1 - v.t0), parado: Math.round(v.stopT) });
    return { proposta: fim(amb), fixo: fim(ambFixo) };
  }

  function verificarChegada() {
    if (!chegou && amb.t1 != null) { chegou = true; proximo = null; aoChegar(resumo()); }
    if (chegou && !avisouFixo && ambFixo.t1 != null) { avisouFixo = true; aoChegar(resumo()); }
  }

  function moverCamera(dtSim) {
    if (!chegou) {
      sim.pose(amb, pose);
      cx = pose.x + pose.hx * 1.5; cz = pose.z + pose.hz * 1.5;
      const f = 1 - Math.exp(-dtSim * 3.2);
      ox += (pose.hx - ox) * f; oz += (pose.hz - oz) * f;
    }
    camera.position.set(cx, 2.3, cz);
    camera.lookAt(cx + ox * 60, 1.9, cz + oz * 60);
  }

  const api = {
    ativa: false,
    // Despacha a mesma viagem nas duas cidades e leva a câmera para a da direita.
    nova() {
      const rota = sortearRota(net);
      amb = sim.dispatchAmbulance(rota.origem, rota.destino);
      ambFixo = fixo.dispatchAmbulance(rota.origem, rota.destino);
      city.hideVehicle = amb;
      chegou = false; avisouFixo = false; alvoNo = null; viuFechado = false; abertos = 0; cruzados = 0; proximo = null; rodando = true;
      sim.pose(amb, pose); ox = pose.hx; oz = pose.hz;
      $('cab-rota').textContent = `${rota.de} → ${rota.para} · ${(rota.metros / 1000).toFixed(1).replace('.', ',')} km · ${rota.sinais} semáforos`;
      aoChegar(null);
      api.marcar();
    },
    entrar(sims, chuva, noite) {
      [fixo, sim] = sims;
      const ctl = city.controls();
      salvo = { p: camera.position.clone(), t: ctl.target.clone(), fov: camera.fov, near: camera.near, far: camera.far, escala: city.buildingMesh.scale.y, labels: city.labelSprites.map(s => s.visible) };
      city.stopFlight(); ctl.enabled = false;
      city.setSolo(1); city.setRealColors(true);
      city.labelSprites.forEach(s => { s.visible = false; });
      city.ring.visible = false; city.rangeDisc.visible = false; gfx.heat.visible = false;
      city.buildingMesh.scale.y = 1;
      pintarBarras(0.04);
      faixas.visible = true; semaforos.grupo.visible = true; capo.visible = true;
      camera.fov = 68; camera.near = 0.5; camera.far = 4000;
      city.scene.fog = new THREE.Fog(city.scene.background.getHex(), 120, 1300);
      forca.value = 1; aceso.value = noite ? 1.1 : 0.75;
      api.chuva = chuva; api.ativa = true;
      api.nova();
    },
    sair() {
      if (!api.ativa) return;
      api.ativa = false;
      city.hideVehicle = null;
      city.setSolo(null); city.setRealColors(false);
      city.labelSprites.forEach((s, i) => { s.visible = salvo.labels[i]; });
      city.ring.visible = true; city.rangeDisc.visible = true;
      pintarBarras(1);
      faixas.visible = false; semaforos.grupo.visible = false; capo.visible = false;
      city.scene.fog = null; forca.value = 0;
      camera.fov = salvo.fov; camera.near = salvo.near; camera.far = salvo.far; camera.position.copy(salvo.p);
      city.buildingMesh.scale.y = salvo.escala;
      const ctl = city.controls();
      ctl.target.copy(salvo.t); ctl.enabled = true; ctl.update();
      camera.updateProjectionMatrix();
    },
    pausar() { rodando = !rodando; api.marcar(); },
    velocidade(v) { velocidade = v; rodando = true; api.marcar(); },
    marcar() {
      $('cab-pausar').textContent = rodando ? 'Pausar' : 'Continuar';
      document.querySelectorAll('[data-vel]').forEach(b => b.setAttribute('aria-pressed', String(rodando && Number(b.dataset.vel) === velocidade)));
    },
    quadro(dtw, agora) {
      quadroN++;
      const dt = Math.min(0.1, dtw);
      let dtSim = 0;
      if (rodando) {
        dtSim = dt * velocidade;
        const n = Math.max(1, Math.ceil(dtSim / 0.1));
        for (let i = 0; i < n; i++) { sim.tick(dtSim / n); fixo.tick(dtSim / n); }
      }
      verificarChegada();
      if (!chegou) acompanharSinais();
      moverCamera(dtSim);
      city.drawCity(sim, gfx, 1);
      if (quadroN % 3 === 0 || quadroN < 3) { city.drawLamps(sim, gfx); semaforos.pintar(sim); }
      semaforos.destacar(proximo && proximo.dist < 500 ? proximo.link : null, proximo ? proximo.luz : 0, 8 + 2 * Math.sin(agora / 170));
      atualizarHud(agora);
      alvoChuva.set(cx + ox * 30, 0, cz + oz * 30);
      city.updateRain(dtw, alvoChuva);
      city.render();
      return dtSim;
    },
  };
  return api;
}
