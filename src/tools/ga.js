// Algoritmo genético do tempo fixo: procura ciclo, divisão de verde e defasagem de cada semáforo.
// Grava data/plan_ga.json a cada geração. Uso: node src/tools/ga.js [populacao] [geracoes]
// Com INICIO=data/plan_ga.json, parte de um plano já otimizado em vez do plano calibrado.
// Treina só nas sementes de TRAIN; bench.js mede em sementes que o treino nunca viu.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildNetwork, createSim, planFromGenome } = require('../sim.js');

const dir = path.join(__dirname, '..', '..', 'data');
const DT = 0.5, START = 17.25 * 3600, WARM = 900, RUN = 3600;
const TRAIN = [101, 202, 303];

function loadNet() {
  return buildNetwork(JSON.parse(fs.readFileSync(path.join(dir, 'map.json'), 'utf8')));
}

// Quanto menor, melhor: tempo de todos na rua, com peso extra para parado, pedestre e desistência.
function evaluate(net, genome, seed) {
  const sim = createSim(net, { scenario: 'pico', mode: 'fixed', seed, startClock: START, fixedPlan: planFromGenome(net, genome) });
  for (let t = 0; t < WARM; t += DT) sim.tick(DT);
  sim.resetMetrics();
  for (let t = 0; t < RUN; t += DT) sim.tick(DT);
  const m = sim.m;
  return m.carSec + 0.5 * m.carStopSec + m.pedWaitSum + 240 * m.gaveUp + 60 * sim.pendCount;
}

if (!isMainThread) {
  const net = loadNet();
  parentPort.on('message', ({ i, genome, seed }) => parentPort.postMessage({ i, fit: evaluate(net, genome, seed) }));
  return;
}

const POP = Number(process.argv[2] || 32), GENS = Number(process.argv[3] || 40);
const net = loadNet();
const sig = net.signals;
const n = sig.length;
let seedR = 20261103;
function rnd() { // determinístico, para a evolução poder ser repetida
  seedR = (seedR + 0x6d2b79f5) >>> 0;
  let t = seedR;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function baseGenome() {
  const counted = JSON.parse(fs.readFileSync(path.join(dir, 'plans.json'), 'utf8'));
  return {
    cycle: 80,
    share: sig.map(s => {
      const c = counted[s.id] || s.w;
      return c[0] + c[1] > 0 ? clamp(c[0] / (c[0] + c[1]), 0.2, 0.8) : 0.5;
    }),
    off: sig.map(s => ((s.x + 2000) / 11) % 80),
  };
}
function mutate(g, rate) {
  const c = { cycle: g.cycle, share: g.share.slice(), off: g.off.slice() };
  if (rnd() < 0.15) c.cycle = clamp(Math.round(c.cycle + gauss() * 6), 60, 120);
  for (let i = 0; i < n; i++) {
    if (rnd() < rate) c.share[i] = clamp(c.share[i] + gauss() * 0.08, 0.2, 0.8);
    if (rnd() < rate) c.off[i] = (((c.off[i] + gauss() * 12) % c.cycle) + c.cycle) % c.cycle;
  }
  return c;
}
// Cruzamento geográfico: o filho herda do segundo pai uma região inteira do mapa,
// para não desfazer a coordenação entre semáforos vizinhos.
function crossover(a, b) {
  const c = { cycle: rnd() < 0.5 ? a.cycle : b.cycle, share: a.share.slice(), off: a.off.slice() };
  const center = sig[Math.floor(rnd() * n)], radius = 250 + rnd() * 800;
  for (let i = 0; i < n; i++) {
    if (Math.hypot(sig[i].x - center.x, sig[i].z - center.z) < radius) { c.share[i] = b.share[i]; c.off[i] = b.off[i]; }
  }
  return c;
}

const cores = Math.max(1, os.cpus().length - 2);
const workers = Array.from({ length: cores }, () => new Worker(__filename));
function evalAll(pop, seed) {
  return new Promise(resolve => {
    const fits = new Array(pop.length);
    let next = 0, done = 0;
    const send = w => { if (next < pop.length) { const i = next++; w.postMessage({ i, genome: pop[i], seed }); } };
    for (const w of workers) {
      w.removeAllListeners('message');
      w.on('message', ({ i, fit }) => {
        fits[i] = fit;
        if (++done === pop.length) resolve(fits); else send(w);
      });
      send(w);
    }
  });
}
const save = g => fs.writeFileSync(path.join(dir, 'plan_ga.json'), JSON.stringify({
  cycle: g.cycle, share: g.share.map(v => +v.toFixed(3)), off: g.off.map(v => +v.toFixed(1)), signals: sig.map(s => s.id),
}));

(async () => {
  const base = baseGenome();
  const inicio = process.env.INICIO ? JSON.parse(fs.readFileSync(process.env.INICIO, 'utf8')) : null;
  const semente = inicio ? { cycle: inicio.cycle, share: inicio.share.slice(), off: inicio.off.slice() } : base;
  let pop = [semente];
  while (pop.length < POP) pop.push(mutate(semente, inicio ? 0.05 : 0.2));
  console.log(`população ${POP}, ${GENS} gerações, ${n} semáforos, ${cores} processos`);
  let scored;
  for (let gen = 0; gen < GENS; gen++) {
    const t0 = Date.now(), seed = TRAIN[gen % TRAIN.length];
    const all = await evalAll([base, ...pop], seed);
    const baseFit = all[0];
    scored = pop.map((g, i) => ({ g, fit: all[i + 1] })).sort((x, y) => x.fit - y.fit);
    const gain = ((1 - scored[0].fit / baseFit) * 100).toFixed(1);
    console.log(`geração ${gen + 1}: melhor ${Math.round(scored[0].fit)} · plano calibrado ${Math.round(baseFit)} · ganho ${gain}% · ciclo ${scored[0].g.cycle}s · ${Math.round((Date.now() - t0) / 1000)}s`);
    save(scored[0].g);
    const pick = () => {
      let w = scored[Math.floor(rnd() * POP)];
      for (let k = 0; k < 2; k++) { const o = scored[Math.floor(rnd() * POP)]; if (o.fit < w.fit) w = o; }
      return w.g;
    };
    const next = [scored[0].g, scored[1].g];
    while (next.length < POP) next.push(mutate(crossover(pick(), pick()), 0.05));
    pop = next;
  }
  // Escolha final: os cinco melhores nas três sementes de treino, somadas.
  const finalists = scored.slice(0, 5).map(s => s.g);
  const totals = new Array(finalists.length).fill(0);
  for (const seed of TRAIN) (await evalAll(finalists, seed)).forEach((f, i) => { totals[i] += f; });
  const best = finalists[totals.indexOf(Math.min(...totals))];
  save(best);
  console.log(`fim: ciclo ${best.cycle}s, plano salvo em data/plan_ga.json`);
  for (const w of workers) w.terminate();
})();
