// Mede o que acontece acima do limite de 9.000 carros/h, com tempo fixo e regra de pressão.
// Uso: node src/tools/caos.js [minutos]
const fs = require('fs');
const path = require('path');
const { buildNetwork, createSim, planFromGenome, SCENARIOS } = require('../sim.js');

const dir = path.join(__dirname, '..', '..', 'data');
const ler = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const net = buildNetwork(ler('map.json')), plans = ler('plans.json'), det = ler('results.json').deteccao || {};
const fixedPlan = planFromGenome(net, ler('plan_ga.json'));
const MIN = Number(process.argv[2] || 40);

for (const carFlow of [9000, 12000, 15000, 18000, 24000]) {
  for (const seed of [11, 12]) {
    const linha = { carFlow, seed };
    for (const mode of ['fixed', 'ia']) {
      const sim = createSim(net, { scenario: 'pico', mode, seed, plans, fixedPlan, carFlow, startClock: SCENARIOS.pico.clock - 300, ...det });
      for (let t = 0; t < 600; t += 0.2) sim.tick(0.2);
      sim.resetMetrics();
      let parados = 0, n = 0;
      for (let t = 0; t < MIN * 60; t += 0.2) {
        sim.tick(0.2);
        if (Math.round(t * 5) % 25 === 0) { parados += sim.carsStopped; n++; }
      }
      const s = sim.summary();
      linha[mode] = { feitas: s.tripsDone, viagem: Math.round(s.avgTravel), parado: Math.round(s.avgStopped), desistiram: s.gaveUp, carros: sim.carsNow, paradosMedia: Math.round(parados / n) };
    }
    console.log(JSON.stringify(linha));
  }
}
