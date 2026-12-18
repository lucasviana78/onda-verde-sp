// Compara variações da regra de pressão com o tempo fixo, do trânsito livre ao caos.
// Uso: node src/tools/comparar_regras.js
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { buildNetwork, createSim, planFromGenome, SCENARIOS } = require('../sim.js');

const dir = path.join(__dirname, '..', '..', 'data');
const ler = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const CENAS = [['livre', 'livre', null], ['pico', 'pico', null], ['12 mil', 'pico', 12000], ['15 mil', 'pico', 15000], ['caos 18 mil', 'pico', 18000]];
const SEMENTES = [501, 502, 503];
const MIN = 40;
const VARIANTES = {
  fixo: null,
  'antes: so troca sem carro passando': { folga: Infinity },
  'agora: um carro nao segura': {},
};

function rodar({ nome, cena, carFlow, seed, regra, det }) {
  const net = buildNetwork(ler('map.json'));
  const op = { scenario: cena, seed, plans: ler('plans.json'), fixedPlan: planFromGenome(net, ler('plan_ga.json')), carFlow, startClock: SCENARIOS[cena].clock - 600, ...det };
  const sim = createSim(net, regra ? { ...op, mode: 'ia', regra } : { ...op, mode: 'fixed' });
  for (let t = 0; t < 600; t += 0.25) sim.tick(0.25);
  sim.resetMetrics();
  let par = 0, n = 0;
  for (let t = 0; t < MIN * 60; t += 0.25) { sim.tick(0.25); if (Math.round(t * 4) % 20 === 0) { par += sim.carsStopped; n++; } }
  const s = sim.summary();
  return { parado: s.avgStopped, viagem: s.avgTravel, feitas: s.tripsDone, desistiu: s.gaveUp, parados: par / n, ped: s.pedWait };
}

if (!isMainThread) parentPort.postMessage(rodar(workerData));
else {
  const det = ler('results.json').deteccao || {};
  const tarefas = [];
  for (const [nome, cena, carFlow] of CENAS) for (const [v, regra] of Object.entries(VARIANTES)) for (const seed of SEMENTES) tarefas.push({ nome, cena, carFlow, seed, regra, det, v });
  const res = {};
  let prox = 0, ok = 0;
  const fim = () => {
    const linhas = [];
    for (const [nome] of CENAS) {
      console.log(`\n${nome}`);
      for (const v of Object.keys(VARIANTES)) {
        const r = res[`${nome}|${v}`], m = c => r.reduce((a, x) => a + x[c], 0) / r.length;
        linhas.push({ cena: nome, variante: v, parado: m('parado'), viagem: m('viagem'), feitas: m('feitas'), desistiu: m('desistiu'), parados: m('parados'), ped: m('ped') });
        console.log(v.padEnd(36), 'parado', m('parado').toFixed(1).padStart(6), 'viagem', m('viagem').toFixed(0).padStart(4), 'feitas', m('feitas').toFixed(0).padStart(5), 'desist', m('desistiu').toFixed(0).padStart(5), 'parados', m('parados').toFixed(0).padStart(5), 'ped', m('ped').toFixed(1).padStart(5));
      }
    }
    fs.writeFileSync(path.join(dir, 'comparar_regras.json'), JSON.stringify({ minutos: MIN, sementes: SEMENTES, variantes: VARIANTES, linhas }, (k, v) => (v === Infinity ? null : v), 1));
    process.exit(0);
  };
  const lancar = () => {
    if (prox >= tarefas.length) return;
    const t = tarefas[prox++];
    new Worker(__filename, { workerData: t }).on('message', r => {
      (res[`${t.nome}|${t.v}`] ||= []).push(r);
      if (++ok === tarefas.length) fim(); else lancar();
    });
  };
  for (let i = 0; i < 4; i++) lancar();
}
