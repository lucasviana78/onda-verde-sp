// Confirma o limite do fluxo manual em 6 horas seguidas, com chuva, ônibus e agente, hora a hora.
// Uma hora ruim basta para reprovar: a página pode ficar ligada por muito tempo.
// Uso: node src/tools/limite_fluxo_longo.js
// Tempo fixo ao lado da regra: node src/tools/limite_fluxo_longo.js fixo 5000,9000
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { buildNetwork, createSim, planFromGenome, policyFromModel } = require('../sim.js');

const dir = path.join(__dirname, '..', '..', 'data');
const ler = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const DT = 0.25, WARM = 1800, HORAS = 6;
const comFixo = process.argv[2] === 'fixo';
const FLUXOS = comFixo ? process.argv[3].split(',').map(Number) : [7000, 8000, 9000, 9500, 10000, 10800, 11500, 12000];
const VARIANTES = comFixo ? ['fixo', 'normal'] : ['normal', 'chuva', 'onibus', 'agente'];
const RELOGIO = { pico: 18, livre: 3 };

function rodar({ scenario, variante, seed, carFlow, det }) {
  const net = buildNetwork(ler('map.json'));
  const op = { scenario, seed, plans: ler('plans.json'), startClock: RELOGIO[scenario] * 3600 - WARM, carFlow, mode: 'ia', rain: variante === 'chuva', buses: variante === 'onibus', ...det };
  if (variante === 'agente') { op.mode = 'rl'; op.policy = policyFromModel(ler('policy.json')); }
  if (variante === 'fixo') { op.mode = 'fixed'; op.fixedPlan = planFromGenome(net, ler('plan_ga.json')); }
  const sim = createSim(net, op);
  for (let t = 0; t < WARM; t += DT) sim.tick(DT);
  const horas = [];
  for (let h = 0; h < HORAS; h++) {
    sim.resetMetrics();
    for (let t = 0; t < 3600; t += DT) sim.tick(DT);
    const r = sim.summary();
    horas.push({ atendido: r.tripsDone / r.requested, desistiu: r.gaveUp / r.requested, filaFora: r.pending / r.requested, parado: r.avgStopped, carros: r.carsNow });
  }
  return horas;
}

if (!isMainThread) parentPort.postMessage(rodar(workerData));
else {
  const det = ler('results.json').deteccao || {};
  const tarefas = [];
  for (const scenario of Object.keys(RELOGIO)) for (const variante of VARIANTES) for (const carFlow of FLUXOS) for (let s = 0; s < 3; s++) tarefas.push({ scenario, variante, carFlow, seed: 1000 + s * 17, det });
  const brutos = {};
  let prox = 0, feitas = 0;
  const fim = () => {
    const linhas = Object.entries(brutos).map(([k, rows]) => {
      const [scenario, variante, fluxo] = k.split('/');
      const todas = rows.flat();
      const pior = c => (c === 'atendido' ? Math.min : Math.max)(...todas.map(h => h[c]));
      return { scenario, variante, fluxo: +fluxo, piorAtendido: pior('atendido'), piorDesistiu: pior('desistiu'), piorFila: pior('filaFora'), piorParado: pior('parado'), parado: todas.reduce((a, h) => a + h.parado, 0) / todas.length, piorCarros: pior('carros') };
    }).sort((a, b) => a.scenario.localeCompare(b.scenario) || a.variante.localeCompare(b.variante) || a.fluxo - b.fluxo);
    fs.writeFileSync(path.join(dir, comFixo ? 'limite_fluxo_fixo.json' : 'limite_fluxo_longo.json'), JSON.stringify({ horas: HORAS, sementes: 3, deteccao: det, linhas }, null, 1));
    for (const l of linhas) console.log(l.scenario.padEnd(6), l.variante.padEnd(7), String(l.fluxo).padStart(6), 'pior atend', (l.piorAtendido * 100).toFixed(0).padStart(3), 'desist', (l.piorDesistiu * 100).toFixed(1).padStart(5), 'fila', (l.piorFila * 100).toFixed(1).padStart(5), 'parado med', l.parado.toFixed(1).padStart(6), 'pior', l.piorParado.toFixed(1).padStart(6), 'carros', String(l.piorCarros).padStart(5));
    process.exit(0);
  };
  const lancar = () => {
    if (prox >= tarefas.length) return;
    const t = tarefas[prox++];
    new Worker(__filename, { workerData: t }).on('message', r => {
      (brutos[`${t.scenario}/${t.variante}/${t.carFlow}`] ||= []).push(r);
      console.error(`${++feitas}/${tarefas.length}`);
      if (feitas === tarefas.length) fim(); else lancar();
    });
  };
  for (let i = 0; i < 14; i++) lancar();
}
