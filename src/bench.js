// Medição final: compara os controles em sementes que nenhum treino viu e grava data/results.json.
// Uso: node src/bench.js [sementes] [real]
// Com "real", a câmera simulada usa o recall medido em imagens reais e o resultado vai para data/medicoes_real.json.
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { buildNetwork, createSim, planFromGenome, policyFromModel } = require('./sim.js');

const dir = path.join(__dirname, '..', 'data');
const lerSe = f => (fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) : null);
const DT = 0.25;
const WINDOWS = {
  livre: { start: 2.75, warm: 0.25, run: 1 },
  pico: { start: 16, warm: 1, run: 3 }, // 17h às 20h: sobe, atinge o pico e desce
};

function rodar({ scenario, controle, seed, detCar, detPed }) {
  const net = buildNetwork(lerSe('map.json'));
  const plans = lerSe('plans.json'), ga = lerSe('plan_ga.json'), modelo = lerSe('policy.json');
  const w = WINDOWS[scenario];
  const op = { scenario, seed, plans, startClock: w.start * 3600, detCar, detPed };
  if (controle === 'calibrado') op.mode = 'fixed';
  if (controle === 'genetico') { op.mode = 'fixed'; op.fixedPlan = planFromGenome(net, ga); }
  if (controle === 'regra') op.mode = 'ia';
  if (controle === 'agente') { op.mode = 'rl'; op.policy = policyFromModel(modelo); }
  const sim = createSim(net, op);
  for (let t = 0; t < w.warm * 3600; t += DT) sim.tick(DT);
  sim.resetMetrics();
  for (let t = 0; t < w.run * 3600; t += DT) sim.tick(DT);
  return sim.summary();
}

if (!isMainThread) {
  parentPort.postMessage(rodar(workerData));
} else {
  const sementes = Number(process.argv[2] || 5);
  const controles = ['calibrado', 'genetico', 'regra', 'agente'].filter(c => (c !== 'genetico' || lerSe('plan_ga.json')) && (c !== 'agente' || lerSe('policy.json')));
  const yolo = lerSe('yolo/metricas.json');
  const real = process.argv[3] === 'real';
  const classes = yolo && (real ? yolo.real_coco && yolo.real_coco.por_classe : yolo.por_classe);
  if (real && !classes) { console.error('Falta real_coco em data/yolo/metricas.json.'); process.exit(1); }
  const det = classes ? { detCar: classes.carro.recall, detPed: classes.pedestre.recall } : {};
  const tarefas = [];
  for (const scenario of Object.keys(WINDOWS)) for (const controle of controles) for (let s = 0; s < sementes; s++) tarefas.push({ scenario, controle, seed: 1000 + s * 17, ...det });
  const brutos = {};
  let proxima = 0, feitas = 0;
  const limite = Math.max(1, Math.min(require('os').cpus().length - 1, Number(process.env.PROCESSOS || 12)));
  const fim = () => {
    const chaves = ['tripsDone', 'avgTravel', 'avgStopped', 'avgStops', 'pedWait', 'bikeWait', 'wastePct', 'fuelL', 'co2kg', 'gaveUp', 'pending'];
    const media = {};
    for (const [k, rows] of Object.entries(brutos)) {
      media[k] = {};
      for (const c of chaves) {
        const v = rows.map(r => r[c]), m = v.reduce((a, b) => a + b, 0) / v.length;
        media[k][c] = +m.toFixed(2);
        media[k][c + '_dp'] = +Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length).toFixed(2);
      }
    }
    fs.writeFileSync(path.join(dir, real ? 'medicoes_real.json' : 'medicoes.json'), JSON.stringify({ sementes, deteccao: det, controles, media }, null, 1));
    for (const k of Object.keys(media)) console.log(k.padEnd(16), JSON.stringify(Object.fromEntries(chaves.map(c => [c, media[k][c]]))));
    process.exit(0);
  };
  const lancar = () => {
    if (proxima >= tarefas.length) return;
    const t = tarefas[proxima++];
    const w = new Worker(__filename, { workerData: t });
    w.on('message', r => {
      (brutos[`${t.scenario}/${t.controle}`] ||= []).push(r);
      console.error(`${++feitas}/${tarefas.length} ${t.scenario}/${t.controle}`);
      if (feitas === tarefas.length) fim(); else lancar();
    });
    w.on('error', e => { console.error(e); process.exit(1); });
  };
  for (let i = 0; i < limite; i++) lancar();
}
