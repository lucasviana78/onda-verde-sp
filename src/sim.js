// Onda Verde: microssimulação de tráfego sobre a malha real do centro de SP (data/map.json).
// Sem dependências: roda no navegador e no Node (ver bench.js).
(function (root) {
  const STOP_BACK = 4; // recuo da linha de retenção onde há semáforo
  const CYCLE = 80, AMBER = 3, ALLRED = 1;
  const CAM_RANGE = 50, MIN_GREEN = 7, MAX_GREEN = 50, HYST = 0.5, JUNTO = 15;
  const STUCK_LIMIT = 240; // parado sem andar nenhum metro por tanto tempo: desiste da viagem

  // Fração do pico em cada hora do dia.
  const CURVE = [.08, .06, .05, .05, .06, .15, .4, .8, 1, .85, .6, .6, .65, .6, .6, .65, .75, .95, 1, .9, .6, .4, .25, .15];
  const SCENARIOS = {
    livre: { clock: 3 * 3600, label: 'Horário livre' },
    pico: { clock: 18 * 3600, label: 'Horário de pico' },
  };
  const PEAK_CARS = 3; // carros por segundo no pico, calibrado por bench.js
  const MAX_CAR_FLOW = 9000; // até aqui a rede flui por horas, medido por tools/limite_fluxo_longo.js
  const CAOS_FLOW = 18000; // botão Caos: a rede satura e os dois controles sofrem
  const TETO_FLOW = 24000; // maior valor do campo manual: a rede trava de vez, medido por tools/caos.js

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function curveAt(sec) {
    const h = ((sec % 86400) + 86400) % 86400 / 3600, i = Math.floor(h), k = h - i;
    return CURVE[i] * (1 - k) + CURVE[(i + 1) % 24] * k;
  }

  function buildNetwork(map) {
    const nodes = map.nodes.map((n, id) => ({ ...n, id, inL: [[], []], allIn: [], outL: [], nb: [] }));
    const index = new Map();
    const links = map.links.map((m, id) => {
      const pts = m.pts, cum = [0], dirs = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1], d = Math.hypot(dx, dz) || 0.01;
        cum.push(cum[i] + d); dirs.push([dx / d, dz / d]);
      }
      // Mão dupla: pistas à direita do eixo. Mão única: pistas centradas no eixo.
      const width = m.lanes * 3.3 + 1.5;
      const start = m.two ? 0.3 : -width / 2;
      const carOff = [];
      for (let i = 0; i < m.lanes; i++) carOff.push(start + 1.65 + i * 3.3);
      const l = {
        id, a: m.a, b: m.b, ax: m.ph, lanes: m.lanes, v0: m.v0, cls: m.cls, name: m.name, two: m.two,
        pts, cum, dirs, L: cum[cum.length - 1], carOff, bikeOff: start + m.lanes * 3.3 + 0.75, width, straight: -1,
      };
      index.set(m.a * 100000 + m.b, id);
      nodes[m.b].inL[m.ph].push(id); nodes[m.b].allIn.push(id);
      nodes[m.a].outL.push(id);
      return l;
    });
    // Saída mais reta de cada link, usada para checar se a continuação está cheia.
    for (const l of links) {
      const d0 = l.dirs[l.dirs.length - 1];
      let best = -2;
      for (const o of nodes[l.b].outL) {
        const nl = links[o];
        if (nl.b === l.a) continue;
        const dot = d0[0] * nl.dirs[0][0] + d0[1] * nl.dirs[0][1];
        if (dot > best) { best = dot; l.straight = o; }
      }
    }
    // A câmera enxerga 50 m da via, mesmo quando o trecho até o cruzamento é bem mais curto que isso.
    // Avenida de pista dupla vira dois semáforos a poucos metros um do outro: o segundo enxerga a fila do primeiro.
    for (const l of links) {
      l.visao = []; l.saida = [];
      let base = l.L, atual = l;
      for (let i = 0; i < 8 && base < CAM_RANGE && (!nodes[atual.a].sig || atual.L < JUNTO); i++) {
        const up = nodes[atual.a].allIn.map(u => links[u]).find(u => u.straight === atual.id && u.a !== atual.b);
        if (!up) break;
        l.visao.push({ id: up.id, base });
        base += up.L; atual = up;
      }
      let dist = 0, seg = l.straight;
      for (let i = 0; i < 8 && seg >= 0 && dist < CAM_RANGE; i++) {
        l.saida.push(seg);
        dist += links[seg].L;
        if (nodes[links[seg].b].sig) break;
        seg = links[seg].straight;
      }
    }
    // Pedestre anda nas duas direções, menos em via expressa.
    for (const l of links) {
      if (l.cls === 'trunk' || l.cls === 'motorway') continue;
      nodes[l.a].nb.push({ m: l.b, link: l.id, rev: false });
      nodes[l.b].nb.push({ m: l.a, link: l.id, rev: true });
    }
    const signals = nodes.filter(n => n.sig);
    const gatesIn = nodes.filter(n => n.gate && n.outL.length).map(n => n.id);
    const gatesOut = nodes.filter(n => n.gate && n.allIn.length).map(n => n.id);
    const inner = nodes.filter(n => !n.gate && n.outL.length && n.allIn.length).map(n => n.id);
    const walkable = nodes.filter(n => n.nb.length && !n.gate).map(n => n.id);

    // Rota mais rápida em fluxo livre, com árvore por destino calculada sob demanda.
    const trees = new Map();
    function treeTo(dest) {
      let nx = trees.get(dest);
      if (nx) return nx;
      const n = nodes.length, dist = new Float64Array(n).fill(Infinity);
      nx = new Int32Array(n).fill(-1);
      dist[dest] = 0;
      const heap = [[0, dest]];
      const push = it => {
        heap.push(it);
        let i = heap.length - 1;
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (heap[p][0] <= heap[i][0]) break;
          [heap[p], heap[i]] = [heap[i], heap[p]]; i = p;
        }
      };
      const pop = () => {
        const top = heap[0], last = heap.pop();
        if (heap.length) {
          heap[0] = last;
          let i = 0;
          for (;;) {
            let m = i; const a = 2 * i + 1, b = a + 1;
            if (a < heap.length && heap[a][0] < heap[m][0]) m = a;
            if (b < heap.length && heap[b][0] < heap[m][0]) m = b;
            if (m === i) break;
            [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
          }
        }
        return top;
      };
      while (heap.length) {
        const [d, u] = pop();
        if (d > dist[u]) continue;
        for (const lid of nodes[u].allIn) {
          const l = links[lid];
          const c = l.L / l.v0 + (nodes[u].sig ? 18 : 3) + (l.lanes === 1 ? 4 : 0);
          if (d + c < dist[l.a]) { dist[l.a] = d + c; nx[l.a] = u; push([d + c, l.a]); }
        }
      }
      trees.set(dest, nx);
      return nx;
    }
    function route(o, t) {
      if (o === t) return null;
      const nx = treeTo(t), out = [o];
      let u = o;
      while (u !== t) { u = nx[u]; if (u < 0) return null; out.push(u); }
      return out;
    }
    return { map, nodes, links, index, signals, gatesIn, gatesOut, inner, walkable, polos: map.polos, route };
  }

  // Rede neural treinada em tools/train_rl.py: devolve true quando o agente quer trocar a fase.
  function policyFromModel(model) {
    const policy = x => {
      let v = x;
      for (let l = 0; l < model.layers.length; l++) {
        const { w, b } = model.layers[l], out = new Array(w.length);
        for (let i = 0; i < w.length; i++) {
          let t = b[i];
          for (let j = 0; j < v.length; j++) t += w[i][j] * v[j];
          out[i] = l < model.layers.length - 1 ? Math.max(0, t) : t;
        }
        v = out;
      }
      return v[1] > v[0];
    };
    policy.every = model.every || 5;
    policy.cru = model.entradas === 'cru';
    return policy;
  }

  // Converte o genoma do algoritmo genético (tools/ga.js) em plano por nó.
  function planFromGenome(net, genome) {
    const usable = genome.cycle - 2 * (AMBER + ALLRED), plan = {};
    const ids = genome.signals || net.signals.map(s => s.id);
    ids.forEach((id, i) => {
      const g0 = Math.max(12, Math.min(usable - 12, Math.round(usable * genome.share[i])));
      plan[id] = { cycle: genome.cycle, g0, g1: usable - g0, offset: genome.off[i] };
    });
    return plan;
  }

  function createSim(net, opts) {
    const { nodes, links, signals, gatesIn, gatesOut, inner, polos, walkable } = net;
    const mode = opts.mode, peak = opts.peak || PEAK_CARS;
    const rD = rng(opts.seed), rP = rng(opts.seed + 77), rN = rng(opts.seed + 991);
    const detCar0 = opts.detCar == null ? 0.92 : opts.detCar;
    const detPed0 = opts.detPed == null ? 0.85 : opts.detPed;
    const isAi = mode !== 'fixed';
    const clock0 = opts.startClock == null ? SCENARIOS[opts.scenario].clock : opts.startClock;
    const poloWeight = polos.reduce((a, p) => a + p.w, 0);
    const REGRA = { folga: 2, soma: 4, visao: true, ...(opts.regra || {}) };
    const longe = isAi && REGRA.visao; // regra e agente enxergam além do primeiro trecho; ver tools/comparar_regras.js

    const lanes = links.map(l => ({
      cars: l.carOff.map(off => ({ veh: [], off, bike: false })),
      bike: [{ veh: [], off: l.bikeOff, bike: true }],
      pendC: [], pendB: [],
    }));
    const nodeSt = nodes.map((n, i) => {
      const usable = CYCLE - 2 * (AMBER + ALLRED);
      // Plano calibrado: verde proporcional ao fluxo contado no pico (data/plans.json).
      const counted = opts.plans && opts.plans[i];
      const w = counted || n.w;
      const share = w[0] + w[1] > 0 ? w[0] / (w[0] + w[1]) : 0.5;
      const floor = counted ? 15 : 20;
      const g0 = Math.max(floor, Math.min(usable - floor, Math.round(usable * share)));
      return {
        count: [0, 0],
        plan: (opts.fixedPlan && opts.fixedPlan[i]) || { cycle: CYCLE, g0, g1: usable - g0, offset: ((n.x + 2000) / 11) % CYCLE },
        phase: n.w[0] >= n.w[1] ? 0 : 1, st: 0, t: 0, next: 0, hold: 0,
        lamp: n.sig ? [0, 0] : [2, 2], remain: [0, 0],
        pedWait: [0, 0], pedAge: [0, 0], pedCross: 0, busyUntil: 0, busyAx: 0, caixa: [],
        obs: { cars: [0, 0], peds: [0, 0], bikes: [0, 0], press: [0, 0], flow: [0, 0], action: '' },
      };
    });
    const sim = {
      net, lanes, nodeSt, mode, scenario: opts.scenario, clock0,
      t: 0, step: 0, vehicles: [], peds: [], nextVid: 1, pendCount: 0,
      m: null, series: [], stoppedNow: 0, carsNow: 0, carsStopped: 0, maxCars: 0,
      rain: !!opts.rain, buses: !!opts.buses, ambulances: [], policy: opts.policy || null,
      carFlow: opts.carFlow == null ? null : opts.carFlow, // carros por hora, constante; null segue a curva do dia
      visto: 0,
    };
    let accC = 0, accB = 0, accP = 0, accBus = 0, acc1s = 0, acc5s = 0, accSeries = 0;
    const pendLinks = new Set();

    sim.clockNow = () => (clock0 + sim.t) % 86400;
    sim.resetMetrics = function () {
      sim.m = {
        t0: sim.t, requested: 0, tripsDone: 0, travel: 0, stopped: 0, stopSum: 0, carStopSec: 0, carSec: 0,
        pedWaitSum: 0, pedCross: 0, bikeWait: 0, bikeDone: 0, wasteSec: 0, nodeSec: 0, switches: 0, gaveUp: 0,
        busDone: 0, busTravel: 0, ambDone: 0, ambTravel: 0, ambStopped: 0, paradoHist: new Array(120).fill(0),
      };
      sim.series = [];
      sim.maxCars = 0;
      accSeries = 0;
    };
    sim.resetMetrics();

    function pick(arr, r) { return arr[Math.floor(r() * arr.length)]; }
    function pickPolo() {
      let x = rD() * poloWeight;
      for (const p of polos) { x -= p.w; if (x <= 0) return pick(p.nodes, rD); }
      return pick(polos[0].nodes, rD);
    }

    // De manhã o centro recebe; no fim da tarde o centro esvazia; o resto do dia é misto.
    function pickTrip() {
      const h = sim.clockNow() / 3600, roll = rD();
      const morning = h >= 6 && h < 11, evening = h >= 16 && h < 21;
      if (roll < 0.3) return [pick(gatesIn, rD), pick(gatesOut, rD)]; // só atravessa o centro
      if (roll < 0.85) {
        if (morning) return [pick(gatesIn, rD), pickPolo()];
        if (evening) return [pickPolo(), pick(gatesOut, rD)];
        return rD() < 0.5 ? [pickPolo(), pick(gatesOut, rD)] : [pick(gatesIn, rD), pickPolo()];
      }
      return [pick(inner, rD), pick(inner, rD)];
    }

    function spawnTrip(kind) {
      // Ônibus só atravessa: entra por um portão e sai por outro.
      const [o, t] = kind === 2 ? [pick(gatesIn, rD), pick(gatesOut, rD)] : pickTrip();
      const r = net.route(o, t);
      if (!r || r.length < 3) return;
      if (kind === 0) sim.m.requested++;
      const lid = net.index.get(r[0] * 100000 + r[1]);
      if (lid == null) return;
      const v = {
        id: sim.nextVid++, kind, route: r, ri: 1, s: 0, v: 0, len: kind === 0 ? 4.5 : kind === 2 ? 12 : 1.8,
        lane: null, link: null, cross: 0, px: 0, pz: 0, pdx: 0, pdz: 0,
        t0: sim.t, stopT: 0, stops: 0, wasStopped: true, stepId: 0, redWait: 0, gate: nodes[t].gate,
      };
      (kind === 1 ? lanes[lid].pendB : lanes[lid].pendC).push(v);
      pendLinks.add(lid);
      sim.pendCount++;
    }

    // Despacha uma ambulância pela faixa junto à calçada. Ela respeita o sinal: nos dois lados
    // só anda no verde, para a comparação medir o efeito do semáforo e nada mais.
    sim.dispatchAmbulance = function (o, t) {
      const r = net.route(o, t);
      if (!r || r.length < 2) return null;
      const lid = net.index.get(r[0] * 100000 + r[1]);
      const v = {
        id: sim.nextVid++, kind: 3, route: r, ri: 1, s: 0, v: 8, len: 5,
        lane: lanes[lid].bike[0], link: links[lid], cross: 0, px: 0, pz: 0, pdx: 0, pdz: 0,
        t0: sim.t, stopT: 0, stops: 0, wasStopped: false, stepId: 0, redWait: 0, gate: nodes[t].gate,
      };
      lanes[lid].bike[0].veh.push(v);
      sim.vehicles.push(v);
      sim.ambulances.push(v);
      return v;
    };

    // O que a ambulância tem à frente, no caminho que vai fazer. Bicicleta na faixa dela sai para o lado;
    // carro que a segura por 3 s abre passagem, porque na fila ele não teria outra saída. Pedestre sempre passa antes.
    const OLHO = { x: 0, z: 0, hx: 1, hz: 0 }, OUTRO = { x: 0, z: 0, hx: 1, hz: 0 }, caminho = [];
    function pontosAFrente(v, alcance) {
      caminho.length = 0;
      sim.pose(v, OLHO);
      caminho.push(OLHO.x, OLHO.z, 0);
      let l = v.link, ri = v.ri, s = Math.max(v.s, 0), off = v.lane.off, d = Math.max(0, -v.s);
      for (; d <= alcance; d += 2, s += 2) {
        while (s > l.L && ri < v.route.length - 1) {
          s -= l.L;
          l = links[net.index.get(v.route[ri] * 100000 + v.route[ri + 1])];
          off = lanes[l.id].bike[0].off; ri++;
        }
        if (s > l.L) break;
        linePoint(l, s, OUTRO);
        caminho.push(OUTRO.x - OUTRO.hz * off, OUTRO.z + OUTRO.hx * off, d);
      }
    }
    function obstaculoAFrente(v, dt) {
      if (v.s < 0) nodeSt[v.link.a].ambAte = sim.t + 1.5;
      if (v.link.L - v.s < 30) nodeSt[v.link.b].ambAte = sim.t + 1.5; // quem vai entrar no cruzamento espera ela passar
      const alcance = Math.min(42, 8 + v.v * 1.6 + (v.v * v.v) / 7);
      pontosAFrente(v, alcance);
      const x0 = caminho[0], z0 = caminho[1], perto2 = (alcance + 8) * (alcance + 8);
      let gap = Infinity, vel = 0, quem = null;
      const medir = (x, z, raio, meio) => {
        for (let k = 0; k < caminho.length; k += 3) {
          const dx = caminho[k] - x, dz = caminho[k + 1] - z;
          if (dx * dx + dz * dz < raio * raio) return Math.max(0, caminho[k + 2] - 2.5 - meio);
        }
        return Infinity;
      };
      for (const o of sim.vehicles) {
        if (o === v || o.cede > sim.t) continue;
        sim.pose(o, OUTRO);
        const ax = OUTRO.x - x0, az = OUTRO.z - z0;
        if (ax * ax + az * az > perto2) continue;
        const bike = o.kind === 1;
        const g = medir(OUTRO.x, OUTRO.z, bike ? 1.4 : o.kind === 2 ? 2.3 : 2.05, o.len / 2);
        if (g === Infinity) continue;
        if (bike && o.lane === v.lane) { o.cede = sim.t + 2; o.ladoCede = 1.7; continue; }
        if (g < gap) { gap = g; vel = o.v; quem = o; }
      }
      for (const p of sim.peds) {
        if (p.state !== 2) continue; // só quem está na travessia: quem espera na calçada aguarda o sinal que ela mantém aberto
        sim.pedPose(p, OUTRO);
        const ax = OUTRO.x - x0, az = OUTRO.z - z0;
        if (ax * ax + az * az > perto2) continue;
        const g = medir(OUTRO.x, OUTRO.z, 1.35, 0.3);
        if (g < gap) { gap = g; vel = 0; quem = null; }
      }
      v.segura = v.v < 0.5 && quem ? (v.segura || 0) + dt : 0;
      if (v.segura > 3 && quem) {
        sim.pose(quem, OUTRO);
        const lado = (x0 - OUTRO.x) * -OUTRO.hz + (z0 - OUTRO.z) * OUTRO.hx;
        quem.cede = sim.t + 6; quem.ladoCede = lado > 0 ? -1.8 : 1.8;
        v.segura = 0;
      }
      return [gap, vel];
    }

    function bestLane(list) {
      let best = null, bestGap = -Infinity;
      for (const ln of list) {
        const tail = ln.veh[ln.veh.length - 1];
        const g = tail ? tail.s - tail.len : 1e9;
        if (g > bestGap) { bestGap = g; best = ln; }
      }
      return [best, bestGap];
    }

    function tryInject() {
      for (const lid of pendLinks) {
        const L = lanes[lid];
        for (const [q, ls] of [[L.pendC, L.cars], [L.pendB, L.bike]]) {
          if (!q.length) continue;
          const [ln, gap] = bestLane(ls);
          if (gap > 6) {
            const v = q.shift();
            v.lane = ln; v.link = links[lid]; v.s = 0; v.v = Math.min(4, v.link.v0);
            ln.veh.push(v);
            sim.vehicles.push(v);
            sim.pendCount--;
          }
        }
        if (!L.pendC.length && !L.pendB.length) pendLinks.delete(lid);
      }
    }

    // Pedestres: andam na calçada e, em semáforo, atravessam junto da fase da via que vão seguir.
    function spawnPed() {
      const p = {
        id: sim.nextVid++, n: pick(walkable, rP), hop: null, state: 3, t: 0, dur: 0, axis: 0, wait: 0,
        side: rP() < 0.5 ? -1 : 1, legs: 3 + Math.floor(rP() * 7), j: rP(), x0: 0, z0: 0, x1: 0, z1: 0,
      };
      // Peso nos polos: mais gente nasce perto deles.
      if (rP() < 0.65) {
        let x = rP() * poloWeight;
        for (const q of polos) { x -= q.w; if (x <= 0) { const c = pick(q.nodes, rP); if (nodes[c].nb.length) p.n = c; break; } }
      }
      sim.peds.push(p);
    }
    function pedPoint(link, rev, side, s, out) {
      const l = links[link], d = rev ? l.L - s : s;
      linePoint(l, d, out);
      const off = (l.two ? l.width : l.width / 2) + 2;
      const sgn = (rev ? -1 : 1) * side;
      out.x += -out.hz * off * sgn; out.z += out.hx * off * sgn;
    }
    const tmp = { x: 0, z: 0, hx: 1, hz: 0 };
    function nextHop(p) {
      const nb = nodes[p.n].nb;
      if (!nb.length) return null;
      let h = pick(nb, rP);
      if (p.hop && h.m === p.prev && nb.length > 1) h = pick(nb, rP);
      return h;
    }
    function updatePeds(dt) {
      const m = sim.m;
      for (let i = sim.peds.length - 1; i >= 0; i--) {
        const p = sim.peds[i];
        if (p.state === 0) {
          p.t += dt;
          if (p.t >= p.dur) { p.prev = p.n; p.n = p.hop.m; p.state = 3; }
        } else if (p.state === 2) {
          p.t += dt;
          if (p.t >= p.dur) { nodeSt[p.n].pedCross--; startWalk(p); }
        } else if (p.state === 1) {
          p.wait += dt;
          const st = nodeSt[p.n];
          st.pedWait[p.axis]++;
          st.pedAge[p.axis] = Math.max(st.pedAge[p.axis], p.wait);
          if (canCross(p, st)) {
            m.pedWaitSum += p.wait; m.pedCross++;
            st.pedWait[p.axis]--;
            startCross(p, st);
          }
        }
        if (p.state === 3) {
          if (p.legs-- <= 0) { sim.peds[i] = sim.peds[sim.peds.length - 1]; sim.peds.pop(); continue; }
          p.hop = nextHop(p);
          if (!p.hop) { sim.peds[i] = sim.peds[sim.peds.length - 1]; sim.peds.pop(); continue; }
          if (nodes[p.n].sig) { p.axis = links[p.hop.link].ax; p.state = 1; p.wait = 0; }
          else startWalk(p);
        }
      }
    }
    function crossSpan(p) {
      const n = nodes[p.n];
      return Math.max(5, Math.min(16, 2 * n.r + 2)) / 1.3;
    }
    function canCross(p, st) {
      if (st.lamp[p.axis] !== 2) return false;
      const need = crossSpan(p);
      if (mode === 'fixed') return st.remain[p.axis] >= need;
      return st.t < MAX_GREEN - need || st.obs.press[1 - p.axis] < 1;
    }
    function startCross(p, st) {
      p.dur = crossSpan(p); p.t = 0; p.state = 2; p.wait = 0;
      pedPoint(p.hop.link, p.hop.rev, p.side, 0, tmp);
      p.x1 = tmp.x; p.z1 = tmp.z;
      const n = nodes[p.n];
      const ao = (tmp.x - n.x) * tmp.hx + (tmp.z - n.z) * tmp.hz; // na faixa, paralelo à via: não corta o meio do cruzamento
      p.x0 = tmp.x - 2 * ao * tmp.hx; p.z0 = tmp.z - 2 * ao * tmp.hz;
      st.pedCross++;
      st.hold = Math.max(st.hold, sim.t + p.dur);
    }
    function startWalk(p) {
      p.state = 0; p.t = 0; p.dur = links[p.hop.link].L / 1.3;
    }

    function setLamps(nd, st) {
      if (!nd.sig) return;
      if (mode === 'fixed') {
        const pl = st.plan;
        const tc = (sim.t + pl.offset) % pl.cycle;
        const a0 = pl.g0 + AMBER + ALLRED;
        if (tc < pl.g0) { st.lamp = [2, 0]; st.remain = [pl.g0 - tc, 0]; st.phase = 0; }
        else if (tc < pl.g0 + AMBER) { st.lamp = [1, 0]; st.remain = [0, 0]; st.phase = 0; }
        else if (tc < a0) { st.lamp = [0, 0]; st.remain = [0, 0]; }
        else if (tc < a0 + pl.g1) { st.lamp = [0, 2]; st.remain = [0, a0 + pl.g1 - tc]; st.phase = 1; }
        else if (tc < a0 + pl.g1 + AMBER) { st.lamp = [0, 1]; st.remain = [0, 0]; st.phase = 1; }
        else { st.lamp = [0, 0]; st.remain = [0, 0]; }
      } else {
        const l = [0, 0];
        if (st.st === 0) l[st.phase] = 2;
        else if (st.st === 1) l[st.phase] = 1;
        st.lamp = l;
      }
    }
    function stepAiSignals(dt) {
      for (const nd of signals) {
        const st = nodeSt[nd.id];
        st.t += dt;
        if (st.st === 1 && st.t >= AMBER) { st.st = 2; st.t = 0; }
        else if (st.st === 2 && st.t >= ALLRED) { st.st = 0; st.t = 0; st.phase = st.next; }
      }
    }

    // Lê o que a câmera de cada semáforo veria e, no modo IA, decide a fase.
    function markAmbulancePriority() {
      for (const v of sim.ambulances) {
        let dist = v.link.L - v.s;
        for (let i = v.ri; i < v.route.length && dist < 260; i++) {
          const nd = nodes[v.route[i]];
          if (nd.sig) {
            const l = net.index.get(v.route[i - 1] * 100000 + v.route[i]);
            nodeSt[nd.id].preAx = links[l].ax; nodeSt[nd.id].preUntil = sim.t + 3;
          }
          if (i + 1 < v.route.length) dist += links[net.index.get(v.route[i] * 100000 + v.route[i + 1])].L;
        }
      }
    }
    function perceive() {
      const m = sim.m;
      const detCar = detCar0 * (sim.rain ? 0.82 : 1), detPed = detPed0 * (sim.rain ? 0.75 : 1);
      if (isAi) markAmbulancePriority();
      let visto = 0;
      for (const nd of signals) {
        const st = nodeSt[nd.id], ob = st.obs;
        const trueDemand = [0, 0], trueStopped = [0, 0];
        for (let ax = 0; ax < 2; ax++) {
          let c = 0, b = 0, age = 0, weight = 0, flowing = 0, far = 0, buses = 0;
          for (const lid of nd.inL[ax]) {
            const l = links[lid], L = lanes[lid];
            let cnt = 0;
            for (const ln of L.cars) for (const v of ln.veh) {
              if (l.L - v.s > CAM_RANGE) { far++; continue; }
              trueDemand[ax]++;
              if (v.v < 0.5) { trueStopped[ax]++; age = Math.max(age, v.redWait); }
              else if (l.L - v.s < 30 && v.v > 3) flowing++;
              if (isAi && rN() < detCar) { cnt++; if (v.kind === 2) buses++; }
            }
            for (const v of L.bike[0].veh) {
              if (l.L - v.s > CAM_RANGE) break;
              trueDemand[ax]++;
              if (v.v < 0.5) trueStopped[ax]++;
              if (isAi && rN() < detCar) b++;
            }
            if (longe) for (const { id, base } of l.visao) {
              const u = links[id];
              for (const ln of lanes[id].cars) for (const v of ln.veh) {
                const d = base + u.L - v.s;
                if (d > CAM_RANGE) continue;
                if (v.v < 0.5) age = Math.max(age, v.redWait);
                else if (d < 30 && v.v > 3) flowing++;
                if (rN() < detCar) { cnt++; if (v.kind === 2) buses++; }
              }
            }
            c += cnt;
            // Saída cheia: dar verde aqui não escoa ninguém (ideia do max-pressure).
            let f = 1;
            if (longe) {
              let occ = 0, space = 0;
              for (const id of l.saida) { const o = lanes[id].cars; space += (links[id].L * o.length) / 7; for (const ln of o) occ += ln.veh.length; }
              if (l.saida.length && occ / Math.max(1, space) > 0.85) f = 0.3;
            } else if (l.straight >= 0) {
              const o = lanes[l.straight].cars;
              const space = Math.max(1, (links[l.straight].L * o.length) / 7);
              let occ = 0;
              for (const ln of o) occ += ln.veh.length;
              if (occ / space > 0.85) f = 0.3;
            }
            weight += cnt * f;
          }
          let seen = 0;
          if (isAi) for (let i = 0; i < st.pedWait[ax]; i++) if (rN() < detPed) seen++;
          ob.flow[ax] = flowing;
          ob.cars[ax] = c; ob.bikes[ax] = b; ob.peds[ax] = seen;
          ob.press[ax] = weight + 0.6 * b + 1.2 * seen + 0.08 * Math.max(age, st.pedAge[ax]) + 6 * buses;
          ob.far = ob.far || [0, 0]; ob.far[ax] = far;
          ob.age = ob.age || [0, 0]; ob.age[ax] = Math.max(age, st.pedAge[ax]);
          trueDemand[ax] += st.pedWait[ax];
          trueStopped[ax] += st.pedWait[ax];
        }
        // "Verde vazio": sinal aberto sem ninguém enquanto alguém espera no vermelho.
        m.nodeSec++;
        const g = st.lamp[0] === 2 ? 0 : st.lamp[1] === 2 ? 1 : -1;
        if (g >= 0 && trueDemand[g] === 0 && st.pedCross === 0 && trueStopped[1 - g] > 0) m.wasteSec++;
        ob.stopped = trueStopped[0] + trueStopped[1];
        // Ambulância chegando: troca sem esperar o verde mínimo e segura até ela passar.
        const prio = isAi && st.preUntil > sim.t;
        if (prio && st.st === 0 && st.phase !== st.preAx) {
          st.st = 1; st.t = 0; st.next = st.preAx; ob.action = 'ambulância'; m.switches++;
        } else if (mode === 'ia' && st.st === 0 && !prio) {
          const cur = st.phase, oth = 1 - cur;
          const pc = ob.press[cur], po = ob.press[oth];
          let action = 'mantém';
          const minG = Math.min(MIN_GREEN + 1.5 * ob.cars[cur], 30);
          if (st.t >= minG && sim.t >= st.hold) {
            // Fila bem maior do outro lado troca mesmo com um carro ainda passando: um carro não segura o verde.
            if ((po > pc * 1.25 + HYST && (ob.flow[cur] === 0 || po >= pc * REGRA.folga + REGRA.soma)) || (st.t >= MAX_GREEN && po > 0)) {
              st.st = 1; st.t = 0; st.next = oth; action = 'troca';
              m.switches++;
            }
          }
          ob.action = action;
        }
        st.pedWait[0] = st.pedWait[1] = 0;
        st.pedAge[0] = st.pedAge[1] = 0;
        visto += ob.cars[0] + ob.cars[1];
      }
      sim.visto = visto;
    }

    function updateLane(ln, l, dt) {
      const arr = ln.veh, n = arr.length;
      if (!n) return;
      const isBike = ln.bike;
      const wet = sim.rain ? 1.3 : 1;
      const T = (isBike ? 1.0 : 1.3) * wet, s0 = isBike ? 1.0 : 2.0, b = 2.5;
      const amaxBase = (isBike ? 1.0 : 1.6) / (sim.rain ? 1.2 : 1);
      const nd = nodes[l.b], st = nodeSt[l.b], lamp = st.lamp[l.ax];
      const back = nd.sig ? Math.min(STOP_BACK, l.L * 0.3) : 0.5;
      for (let i = 0; i < n; i++) {
        const v = arr[i];
        if (v.stepId === sim.step) continue;
        v.stepId = sim.step;
        const amb = v.kind === 3, bus = v.kind === 2;
        let v0 = amb ? l.v0 + 5 : isBike ? 5 : bus ? Math.min(l.v0, 11) : l.v0;
        if (sim.rain) v0 *= 0.78;
        const amax = amb ? 2.6 : bus ? 1.0 : amaxBase;
        let gap = Infinity, dv = 0;
        // Ponto de ônibus: a cada três vias, nas de duas ou mais pistas, para 15 s.
        if (bus && v.ri % 3 === 0 && l.lanes > 1 && v.stopRi !== v.ri && v.s > l.L / 2) { v.stopRi = v.ri; v.dwell = 15; }
        if (bus && v.dwell > 0) { v.dwell -= dt; gap = 0.05; dv = v.v; }
        else if (i > 0 && !amb) {
          const f = arr[i - 1];
          gap = f.s - f.len - v.s; dv = v.v - f.v;
        } else if (v.ri < v.route.length - 1) {
          const stop = l.L - back - v.s - 0.6;
          let block = false;
          if (nd.sig && lamp === 0) block = true;
          else if (nd.sig && lamp === 1) block = stop > (v.v * v.v) / 5;
          else {
            const nid = net.index.get(v.route[v.ri] * 100000 + v.route[v.ri + 1]);
            const [, tailGap] = bestLane(isBike ? lanes[nid].bike : lanes[nid].cars);
            if (tailGap < v.len + 3 && !amb) block = true;
            if (st.ambAte > sim.t && !amb) block = true;
            // Sem semáforo: cede a quem já está cruzando pelo outro eixo.
            if (!nd.sig && st.busyUntil > sim.t && st.busyAx !== l.ax && v.redWait < 12 && !amb) block = true;
            const nl = links[nid], d0 = l.dirs[l.dirs.length - 1], d1 = nl.dirs[0];
            if (d0[0] * d1[0] + d0[1] * d1[1] < 0.7 && stop < 24) v0 = Math.min(v0, isBike ? 3.5 : 7);
          }
          if (block && stop > -0.5) { gap = Math.max(0.05, stop); dv = v.v; }
        }
        if (amb) {
          const [g, vel] = obstaculoAFrente(v, dt);
          if (g < gap) { gap = Math.max(0.05, g); dv = v.v - vel; }
        }
        if (v.cede !== undefined) { // desvio só de desenho: não muda a posição do veículo na via
          const alvo = v.cede > sim.t ? v.ladoCede : 0, atual = v.aside || 0;
          v.aside = atual + Math.max(-2 * dt, Math.min(2 * dt, alvo - atual));
        }
        const ratio = v.v / v0;
        const freeTerm = 1 - ratio * ratio * ratio * ratio;
        let a;
        if (gap === Infinity) a = amax * freeTerm;
        else {
          const star = s0 + Math.max(0, v.v * T + (v.v * dv) / (2 * Math.sqrt(amax * b)));
          const g = Math.max(0.1, gap);
          a = amax * (freeTerm - (star / g) * (star / g));
        }
        a = Math.max(-6, a);
        v.v = Math.max(0, v.v + a * dt);
        let ds = v.v * dt;
        if (i > 0 && !amb) ds = Math.min(ds, Math.max(0, arr[i - 1].s - arr[i - 1].len - 0.5 - v.s));
        else if (gap !== Infinity) ds = Math.min(ds, Math.max(0, gap));
        v.s += ds;

        const stopped = v.v < 0.5;
        if (stopped) {
          v.stopT += dt; v.redWait += dt;
          if (!v.wasStopped) v.stops++;
          if (!isBike) { sim.m.carStopSec += dt; sim.carsStoppedTick++; }
        } else v.redWait = 0;
        v.wasStopped = stopped;
        if (!isBike) { sim.carsTick++; sim.m.carSec += dt; }
      }
      // A ambulância ultrapassa quem está na faixa dela.
      for (let i = arr.length - 1; i > 0; i--) {
        if (arr[i].kind === 3 && arr[i].s > arr[i - 1].s) { const t = arr[i - 1]; arr[i - 1] = arr[i]; arr[i] = t; }
      }
      // Fim da viagem ou desistência depois de muito tempo travado.
      for (let i = arr.length - 1; i >= 0; i--) {
        const v = arr[i];
        const last = v.ri === v.route.length - 1;
        if (last && v.s >= (v.gate ? l.L - 1 : l.L * 0.5)) { arr.splice(i, 1); finish(v, false); }
        else if (v.redWait > STUCK_LIMIT && v.kind !== 3) { arr.splice(i, 1); finish(v, true); }
      }
      // Cruzamento: a cabeça da fila passa para a próxima via.
      if (arr.length) {
        const v = arr[0];
        if (v.s >= l.L - 0.05 && v.ri < v.route.length - 1) {
          const nid = net.index.get(v.route[v.ri] * 100000 + v.route[v.ri + 1]);
          const nl = links[nid];
          const [tln, tailGap] = bestLane(isBike ? lanes[nid].bike : lanes[nid].cars);
          let livre = tailGap >= v.len + 3 || v.kind === 3, cam = null;
          if (livre) {
            cam = trajeto(l, ln, nl, tln);
            // Só entra no cruzamento se o caminho não corta o de quem ainda está passando por ele.
            if (v.kind !== 3) {
              st.caixa = st.caixa.filter(w => !w.fim && w.s < 0 && w.link.a === l.b);
              for (const w of st.caixa) if (w.prevLane !== ln && conflito(cam, w.cam)) { livre = false; break; }
            }
          }
          if (livre) {
            arr.shift();
            st.count[l.ax]++;
            v.px = cam.px; v.pz = cam.pz; v.pdx = cam.pdx; v.pdz = cam.pdz;
            const cr = Math.max(4, Math.hypot(cam.ex - v.px, cam.ez - v.pz));
            v.cross = cr; v.s = -cr; v.lane = tln; v.link = nl; v.ri++;
            v.cam = cam; v.prevLink = l.id; v.prevLane = ln; st.caixa.push(v);
            tln.veh.push(v);
            if (!nd.sig) { st.busyUntil = sim.t + (isBike ? 1 : 1.8); st.busyAx = l.ax; }
          } else { v.s = l.L; v.v = 0; }
        }
      }
    }

    // Caminho no cruzamento: da linha de retenção até o começo da próxima via, aproximado por dois segmentos da curva.
    function trajeto(l, ln, nl, tln) {
      linePoint(l, l.L, tmp);
      const px = tmp.x - tmp.hz * ln.off, pz = tmp.z + tmp.hx * ln.off, pdx = tmp.hx, pdz = tmp.hz;
      linePoint(nl, 0, tmp);
      const ex = tmp.x - tmp.hz * tln.off, ez = tmp.z + tmp.hx * tln.off;
      const proj = (ex - px) * pdx + (ez - pz) * pdz, cx = px + pdx * proj, cz = pz + pdz * proj;
      return { px, pz, pdx, pdz, ex, ez, mx: 0.25 * px + 0.5 * cx + 0.25 * ex, mz: 0.25 * pz + 0.5 * cz + 0.25 * ez, hx: ex - px, hz: ez - pz };
    }
    function distSeg(ax, az, bx, bz, cx, cz, dx, dz) {
      const pt = (x, z, x1, z1, x2, z2) => {
        const vx = x2 - x1, vz = z2 - z1, q = vx * vx + vz * vz;
        const t = q ? Math.max(0, Math.min(1, ((x - x1) * vx + (z - z1) * vz) / q)) : 0;
        return Math.hypot(x - x1 - t * vx, z - z1 - t * vz);
      };
      const o = (x1, z1, x2, z2, x3, z3) => Math.sign((x2 - x1) * (z3 - z1) - (z2 - z1) * (x3 - x1));
      if (o(ax, az, bx, bz, cx, cz) * o(ax, az, bx, bz, dx, dz) < 0 && o(cx, cz, dx, dz, ax, az) * o(cx, cz, dx, dz, bx, bz) < 0) return 0;
      return Math.min(pt(ax, az, cx, cz, dx, dz), pt(bx, bz, cx, cz, dx, dz), pt(cx, cz, ax, az, bx, bz), pt(dx, dz, ax, az, bx, bz));
    }
    // Dois caminhos se cruzam ou passam a menos de 1,8 m, inclusive dois carros lado a lado que trocam de faixa no cruzamento.
    function conflito(a, b) {
      const A = [[a.px, a.pz, a.mx, a.mz], [a.mx, a.mz, a.ex, a.ez]], B = [[b.px, b.pz, b.mx, b.mz], [b.mx, b.mz, b.ex, b.ez]];
      for (const s of A) for (const t of B) if (distSeg(...s, ...t) < 1.8) return true;
      return false;
    }

    function finish(v, gaveUp) {
      v.fim = true;
      const m = sim.m;
      const idx = sim.vehicles.indexOf(v);
      if (idx >= 0) { sim.vehicles[idx] = sim.vehicles[sim.vehicles.length - 1]; sim.vehicles.pop(); }
      if (v.kind === 3) {
        v.t1 = sim.t;
        sim.ambulances.splice(sim.ambulances.indexOf(v), 1);
        m.ambDone++; m.ambTravel += sim.t - v.t0; m.ambStopped += v.stopT;
        return;
      }
      if (gaveUp) { if (v.kind === 0) m.gaveUp++; return; }
      if (v.t0 < m.t0) return;
      if (v.kind === 2) { m.busDone++; m.busTravel += sim.t - v.t0; return; }
      if (v.kind === 0) {
        m.tripsDone++; m.travel += sim.t - v.t0; m.stopped += v.stopT; m.stopSum += v.stops;
        m.paradoHist[Math.min(119, Math.floor(v.stopT / 10))]++;
      } else { m.bikeDone++; m.bikeWait += v.stopT; }
    }

    sim.tick = function (dt) {
      sim.t += dt; sim.step++;
      const f = curveAt(clock0 + sim.t) * peak;
      accC += (sim.carFlow == null ? f : sim.carFlow / 3600) * dt; accB += f * 0.1 * dt; accP += f * 0.9 * (sim.rain ? 0.5 : 1) * dt;
      if (sim.buses) { accBus += f * (opts.busRate || 0.03) * dt; while (accBus >= 1) { accBus--; spawnTrip(2); } }
      while (accC >= 1) { accC--; spawnTrip(0); }
      while (accB >= 1) { accB--; spawnTrip(1); }
      while (accP >= 1) { accP--; spawnPed(); }
      tryInject();
      if (isAi) stepAiSignals(dt);
      for (const nd of signals) setLamps(nd, nodeSt[nd.id]);
      updatePeds(dt);
      sim.carsStoppedTick = 0; sim.carsTick = 0;
      for (let i = 0; i < lanes.length; i++) {
        const L = lanes[i], l = links[i];
        for (const ln of L.cars) updateLane(ln, l, dt);
        updateLane(L.bike[0], l, dt);
      }
      sim.carsNow = sim.carsTick;
      sim.carsStopped = sim.carsStoppedTick;
      if (sim.carsNow > sim.maxCars) sim.maxCars = sim.carsNow;
      acc1s += dt;
      if (acc1s >= 1) {
        acc1s -= 1; perceive();
        // Política treinada (modo rl): decide no mesmo intervalo do treino.
        acc5s += 1;
        if (mode === 'rl' && sim.policy && acc5s >= (sim.policy.every || 5)) {
          acc5s = 0;
          sim.applyActions(signals.map(nd => (sim.policy(sim.features(nd, sim.policy.cru)) ? 1 : 0)));
        }
      }
      accSeries += dt;
      if (accSeries >= 5) { accSeries -= 5; sim.series.push(sim.carsStopped); if (sim.series.length > 240) sim.series.shift(); }
    };

    // Interface do agente de reforço: o que ele vê e o que pode fazer em cada semáforo.
    // Com cru, o agente vê só as contagens da câmera, sem a pressão: os pesos dela foram escolhidos à mão.
    sim.features = function (nd, cru) {
      const st = nodeSt[nd.id], ob = st.obs, c = st.st === 0 ? st.phase : st.next, o = 1 - c;
      const far = ob.far || [0, 0], age = ob.age || [0, 0], flow = ob.flow;
      const base = [
        ob.cars[c] / 10, ob.cars[o] / 10, flow[c] / 5, flow[o] / 5, far[c] / 15, far[o] / 15,
        ob.peds[c] / 5, ob.peds[o] / 5, ob.bikes[c] / 3, ob.bikes[o] / 3,
        age[c] / 60, age[o] / 60,
      ];
      const tempo = [Math.min(st.t, 90) / 90, st.st === 0 ? 1 : 0, sim.t < st.hold ? 1 : 0];
      return cru ? base.concat(tempo) : base.concat([ob.press[c] / 15, ob.press[o] / 15], tempo);
    };
    sim.observe = cru => signals.map(nd => sim.features(nd, cru));
    sim.rewards = () => signals.map(nd => -(nodeSt[nd.id].obs.stopped || 0) / 10);
    sim.applyActions = function (actions) {
      signals.forEach((nd, i) => {
        const st = nodeSt[nd.id];
        if (st.preUntil > sim.t) return;
        if (st.st === 0 && actions[i] === 1 && st.t >= 5 && sim.t >= st.hold) {
          st.st = 1; st.t = 0; st.next = 1 - st.phase; st.obs.action = 'troca'; sim.m.switches++;
        } else if (st.st === 0) st.obs.action = 'mantém';
      });
    };
    // O que a regra de pressão faria: serve de professor no treino. Mesma condição do modo 'ia' acima.
    sim.ruleActions = () => signals.map(nd => {
      const st = nodeSt[nd.id], ob = st.obs, c = st.phase, o = 1 - c;
      if (st.st !== 0) return 0;
      const minG = Math.min(MIN_GREEN + 1.5 * ob.cars[c], 30);
      if (st.t < minG) return 0;
      const pc = ob.press[c], po = ob.press[o];
      return (po > pc * 1.25 + HYST && (ob.flow[c] === 0 || po >= pc * REGRA.folga + REGRA.soma)) || (st.t >= MAX_GREEN && po > 0) ? 1 : 0;
    });

    // Resumo comparável entre as duas cidades.
    sim.summary = function () {
      const m = sim.m, dur = Math.max(1, sim.t - m.t0);
      let p95 = 0;
      for (let i = 0, soma = 0; i < 120; i++) { soma += m.paradoHist[i]; if (soma >= 0.95 * m.tripsDone) { p95 = (i + 1) * 10; break; } }
      return {
        dur, requested: m.requested,
        tripsDone: m.tripsDone,
        avgTravel: m.tripsDone ? m.travel / m.tripsDone : 0,
        avgStopped: m.tripsDone ? m.stopped / m.tripsDone : 0,
        avgStops: m.tripsDone ? m.stopSum / m.tripsDone : 0,
        pedWait: m.pedCross ? m.pedWaitSum / m.pedCross : 0,
        bikeWait: m.bikeDone ? m.bikeWait / m.bikeDone : 0,
        wastePct: m.nodeSec ? (100 * m.wasteSec) / m.nodeSec : 0,
        fuelL: (m.carStopSec * 0.6) / 3600,
        co2kg: ((m.carStopSec * 0.6) / 3600) * 2.3,
        switchesPerNodeHour: (m.switches * 3600) / (signals.length * dur),
        busTravel: m.busDone ? m.busTravel / m.busDone : 0, ambTravel: m.ambDone ? m.ambTravel / m.ambDone : 0, ambStopped: m.ambDone ? m.ambStopped / m.ambDone : 0, ambDone: m.ambDone,
        p95Stopped: p95, gaveUp: m.gaveUp, pending: sim.pendCount, carsNow: sim.carsNow, maxCars: sim.maxCars,
      };
    };

    function linePoint(l, s, out) {
      const c = l.cum, last = c.length - 2;
      let i = 0;
      while (i < last && c[i + 1] < s) i++;
      const d = l.dirs[i], k = s - c[i];
      out.x = l.pts[i][0] + d[0] * k; out.z = l.pts[i][1] + d[1] * k;
      out.hx = d[0]; out.hz = d[1];
    }
    // Posição de desenho: segue o traçado da via; no cruzamento, curva de Bézier.
    sim.pose = function (v, out) {
      const l = v.link, off = v.lane.off + (v.aside || 0);
      if (v.s >= 0) {
        linePoint(l, Math.min(v.s, l.L), out);
        out.x += -out.hz * off; out.z += out.hx * off;
      } else {
        linePoint(l, 0, out);
        const ex = out.x - out.hz * off, ez = out.z + out.hx * off;
        const t = Math.max(0, 1 + v.s / v.cross), u = 1 - t;
        const proj = (ex - v.px) * v.pdx + (ez - v.pz) * v.pdz;
        const cx = v.px + v.pdx * proj, cz = v.pz + v.pdz * proj;
        out.x = u * u * v.px + 2 * u * t * cx + t * t * ex;
        out.z = u * u * v.pz + 2 * u * t * cz + t * t * ez;
        const tx = 2 * u * (cx - v.px) + 2 * t * (ex - cx), tz = 2 * u * (cz - v.pz) + 2 * t * (ez - cz);
        const m = Math.hypot(tx, tz) || 1;
        out.hx = tx / m; out.hz = tz / m;
      }
    };
    sim.pedPose = function (p, out) {
      const jx = (p.j - 0.5) * 2.2, jz = (((p.j * 97) % 1) - 0.5) * 2.2;
      if (p.state === 0) {
        pedPoint(p.hop.link, p.hop.rev, p.side, (p.t / p.dur) * links[p.hop.link].L, out);
        out.x += jx * 0.4; out.z += jz * 0.4;
      } else if (p.state === 2) {
        const k = Math.min(1, p.t / p.dur);
        out.x = p.x0 + (p.x1 - p.x0) * k; out.z = p.z0 + (p.z1 - p.z0) * k;
      } else if (p.hop) {
        pedPoint(p.hop.link, p.hop.rev, p.side, 0, out);
        out.x += jx; out.z += jz;
      } else {
        out.x = nodes[p.n].x + jx; out.z = nodes[p.n].z + jz;
      }
    };
    sim.linkLoad = function (lid) {
      const o = lanes[lid].cars;
      let st = 0;
      for (const ln of o) for (const v of ln.veh) if (v.v < 0.5) st++;
      return st / Math.max(1, (links[lid].L * o.length) / 7);
    };
    return sim;
  }

  const api = { STOP_BACK, SCENARIOS, PEAK_CARS, MAX_CAR_FLOW, CAOS_FLOW, TETO_FLOW, buildNetwork, createSim, planFromGenome, policyFromModel, CAM_RANGE, MIN_GREEN, MAX_GREEN, curveAt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OndaSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
