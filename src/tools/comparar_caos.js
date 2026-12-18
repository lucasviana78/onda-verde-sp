// Compara o tempo fixo com variações da regra na saturação. Conta também quem ficou sem terminar:
// o tempo por viagem sozinho engana aqui, porque só vê quem chegou.
// Uso: node src/tools/comparar_caos.js [fluxos] [sementes] [minutos] [variantes em JSON]
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { buildNetwork, createSim, planFromGenome, SCENARIOS } = require('../sim.js');

const dir = path.join(__dirname, '..', '..', 'data');
const ler = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

function rodar({ flow, seed, regra, det, min }) {
  const net = buildNetwork(ler('map.json'));
  const op = { scenario: 'pico', seed, plans: ler('plans.json'), fixedPlan: planFromGenome(net, ler('plan_ga.json')), carFlow: flow, startClock: SCENARIOS.pico.clock - 600, ...det };
  const sim = createSim(net, regra ? { ...op, mode: 'ia', regra } : { ...op, mode: 'fixed' });
  for (let t = 0; t < 600; t += 0.25) sim.tick(0.25);
  sim.resetMetrics();
  let visto = 0, n = 0, carros = 0;
  for (let t = 0; t < min * 60; t += 0.25) {
    sim.tick(0.25);
    if (Math.round(t * 4) % 20 === 0) { visto += sim.visto; carros += sim.carsNow; n++; }
  }
  const s = sim.summary();
  return { feitas: s.tripsDone, desist: s.gaveUp, parado: s.avgStopped, p95: s.p95Stopped, viagem: s.avgTravel, dentro: sim.carsNow, carrosMedia: carros / n, fora: sim.pendCount, visto: visto / n, ped: s.pedWait };
}

if (!isMainThread) parentPort.postMessage(rodar(workerData));
else {
  const a = process.argv.slice(2);
  const FLUXOS = (a[0] || '18000').split(',').map(Number);
  const SEMENTES = (a[1] || '501,502,503').split(',').map(Number);
  const MIN = +(a[2] || 40);
  const VARIANTES = { fixo: null, ...JSON.parse(a[3] || '{"regra":{}}') };
  const det = ler('results.json').deteccao || {};
  const tarefas = [];
  for (const flow of FLUXOS) for (const [v, regra] of Object.entries(VARIANTES)) for (const seed of SEMENTES) tarefas.push({ flow, seed, regra, det, v, min: MIN });
  const res = {};
  let prox = 0, ok = 0;
  const fim = () => {
    const linhas = [];
    for (const flow of FLUXOS) {
      console.log(`\n${flow} carros/h`);
      for (const v of Object.keys(VARIANTES)) {
        const r = res[`${flow}|${v}`], m = c => r.reduce((x, y) => x + y[c], 0) / r.length;
        const l = { flow, variante: v }; for (const c of Object.keys(r[0])) l[c] = m(c);
        linhas.push(l);
        console.log(v.padEnd(14), 'feitas', l.feitas.toFixed(0).padStart(5), 'desist', l.desist.toFixed(0).padStart(4), 'parado', l.parado.toFixed(1).padStart(6), 'p95', l.p95.toFixed(0).padStart(4), 'viagem', l.viagem.toFixed(0).padStart(4), 'dentro', l.dentro.toFixed(0).padStart(5), 'fora', l.fora.toFixed(0).padStart(5), 'visto', l.visto.toFixed(0).padStart(4), 'ped', l.ped.toFixed(1).padStart(5));
      }
    }
    if (process.env.SALVAR) fs.writeFileSync(path.join(dir, process.env.SALVAR), JSON.stringify({ minutos: MIN, sementes: SEMENTES, variantes: VARIANTES, linhas }, null, 1));
    process.exit(0);
  };
  const lancar = () => {
    if (prox >= tarefas.length) return;
    const t = tarefas[prox++];
    new Worker(__filename, { workerData: t }).on('message', r => {
      (res[`${t.flow}|${t.v}`] ||= []).push(r);
      if (++ok === tarefas.length) fim(); else lancar();
    });
  };
  for (let i = 0; i < 4; i++) lancar();
}
