// Mede até que fluxo manual de carros a cidade continua andando, nos dois semáforos.
// Critério definido antes de medir, em flui(). Uso: node src/tools/limite_fluxo.js [sementes]
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { buildNetwork, createSim, planFromGenome } = require('../sim.js');

const dir = path.join(__dirname, '..', '..', 'data');
const ler = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const DT = 0.25, WARM = 1800, RUN = 3600;
const FLUXOS = [1000, 3000, 5000, 8000, 10800, 13000, 15000, 17000, 19000, 22000, 26000, 32000, 50000];
const RELOGIO = { pico: 18, livre: 3 };

function rodar({ scenario, controle, seed, carFlow, det }) {
  const net = buildNetwork(ler('map.json'));
  const op = { scenario, seed, plans: ler('plans.json'), startClock: RELOGIO[scenario] * 3600 - WARM, carFlow, ...det };
  if (controle === 'fixo') { op.mode = 'fixed'; op.fixedPlan = planFromGenome(net, ler('plan_ga.json')); } else op.mode = 'ia';
  const sim = createSim(net, op);
  for (let t = 0; t < WARM; t += DT) sim.tick(DT);
  sim.resetMetrics();
  const t0 = process.hrtime.bigint();
  for (let t = 0; t < RUN; t += DT) sim.tick(DT);
  const r = sim.summary();
  return { requested: r.requested, tripsDone: r.tripsDone, gaveUp: r.gaveUp, pending: r.pending, carsNow: r.carsNow, maxCars: r.maxCars, avgStopped: r.avgStopped, avgTravel: r.avgTravel, msTick: Number(process.hrtime.bigint() - t0) / 1e6 / (RUN / DT) };
}

// Flui: atende quase toda a demanda, quase ninguém desiste e não sobra fila fora da cidade.
const flui = m => m.atendido >= 0.9 && m.desistiu <= 0.01 && m.filaFora <= 0.02;

if (!isMainThread) parentPort.postMessage(rodar(workerData));
else {
  const sementes = Number(process.argv[2] || 3);
  const res = ler('results.json');
  const tarefas = [];
  for (const scenario of Object.keys(RELOGIO)) for (const controle of ['fixo', 'regra']) for (const carFlow of FLUXOS) for (let s = 0; s < sementes; s++) tarefas.push({ scenario, controle, carFlow, seed: 1000 + s * 17, det: res.deteccao || {} });
  const brutos = {};
  let prox = 0, feitas = 0;
  const fim = () => {
    const linhas = [];
    for (const [k, rows] of Object.entries(brutos)) {
      const [scenario, controle, fluxo] = k.split('/');
      const med = c => rows.reduce((a, r) => a + r[c], 0) / rows.length;
      const pedidos = med('requested');
      const m = { scenario, controle, fluxo: +fluxo, atendido: med('tripsDone') / pedidos, desistiu: med('gaveUp') / pedidos, filaFora: med('pending') / pedidos, parado: med('avgStopped'), viagem: med('avgTravel'), carros: med('carsNow'), maxCarros: Math.max(...rows.map(r => r.maxCars)), msTick: med('msTick') };
      m.flui = flui(m) && rows.every(r => r.tripsDone / r.requested >= 0.85);
      linhas.push(m);
    }
    linhas.sort((a, b) => a.scenario.localeCompare(b.scenario) || a.controle.localeCompare(b.controle) || a.fluxo - b.fluxo);
    fs.writeFileSync(path.join(dir, 'limite_fluxo.json'), JSON.stringify({ sementes, deteccao: res.deteccao || {}, linhas }, null, 1));
    for (const l of linhas) console.log(l.scenario.padEnd(6), l.controle.padEnd(6), String(l.fluxo).padStart(6), l.flui ? 'FLUI ' : 'trava', 'atend', (l.atendido * 100).toFixed(0).padStart(4), 'desist', (l.desistiu * 100).toFixed(1).padStart(5), 'fila', (l.filaFora * 100).toFixed(1).padStart(5), 'parado', l.parado.toFixed(1).padStart(6), 'viagem', l.viagem.toFixed(0).padStart(5), 'carros', String(Math.round(l.carros)).padStart(5), 'max', String(l.maxCarros).padStart(5), 'ms', l.msTick.toFixed(2));
    process.exit(0);
  };
  const lancar = () => {
    if (prox >= tarefas.length) return;
    const t = tarefas[prox++];
    new Worker(__filename, { workerData: t }).on('message', r => {
      (brutos[`${t.scenario}/${t.controle}/${t.carFlow}`] ||= []).push(r);
      console.error(`${++feitas}/${tarefas.length}`);
      if (feitas === tarefas.length) fim(); else lancar();
    });
  };
  for (let i = 0; i < Math.max(1, require('os').cpus().length - 2); i++) lancar();
}
