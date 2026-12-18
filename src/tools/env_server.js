// Ponte entre a simulação e o treino em Python: comandos JSON por stdin, respostas por stdout.
// {"cmd":"reset","seed":1,"hora":17.5,"pico":3}  {"cmd":"step","acoes":[0,1,...]}  {"cmd":"resumo"}  {"cmd":"zerar"}
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { buildNetwork, createSim } = require('../sim.js');

const dir = path.join(__dirname, '..', '..', 'data');
const net = buildNetwork(JSON.parse(fs.readFileSync(path.join(dir, 'map.json'), 'utf8')));
const DT = 0.5, PASSO = Number(process.env.PASSO || 2), WARM = 300;
const DET_CAR = process.env.DET_CAR ? +process.env.DET_CAR : undefined;
const DET_PED = process.env.DET_PED ? +process.env.DET_PED : undefined;
const CRU = process.env.CRU === '1'; // só contagens, sem a pressão calculada à mão
let sim = null;
const responder = o => process.stdout.write(JSON.stringify(o) + '\n');
const estado = () => ({ obs: sim.observe(CRU), recompensa: sim.rewards(), regra: sim.ruleActions(), parados: sim.carsStopped });

readline.createInterface({ input: process.stdin }).on('line', linha => {
  const m = JSON.parse(linha);
  if (m.cmd === 'reset') {
    sim = createSim(net, { scenario: 'pico', mode: 'rl', seed: m.seed, startClock: m.hora * 3600 - WARM, peak: m.pico, detCar: DET_CAR, detPed: DET_PED });
    for (let t = 0; t < WARM; t += DT) {
      sim.tick(DT);
      // Aquece com a regra; com aquecer:false a cidade começa vazia e o próprio agente a enche.
      if (m.aquecer === false) break;
      if (Math.round(t / DT) % (PASSO / DT) === 0) sim.applyActions(sim.ruleActions()); // aquece com a regra
    }
    sim.resetMetrics();
    responder(estado());
  } else if (m.cmd === 'step') {
    sim.applyActions(m.acoes);
    for (let t = 0; t < PASSO; t += DT) sim.tick(DT);
    responder(estado());
  } else if (m.cmd === 'regra_real') {
    // A regra como ela roda de verdade: decide a cada segundo, sem o intervalo do agente.
    const r = createSim(net, { scenario: 'pico', mode: 'ia', seed: m.seed, startClock: m.hora * 3600 - WARM, peak: m.pico, detCar: DET_CAR, detPed: DET_PED });
    for (let t = 0; t < WARM; t += DT) r.tick(DT);
    r.resetMetrics();
    for (let t = 0; t < 3600; t += DT) r.tick(DT);
    responder(r.summary());
  } else if (m.cmd === 'zerar') {
    sim.resetMetrics();
    responder(estado());
  } else if (m.cmd === 'resumo') {
    responder(sim.summary());
  }
});
