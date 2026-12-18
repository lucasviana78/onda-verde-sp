// Mede ambulância, ônibus e chuva no tempo fixo, na regra e no agente. Uso: node src/tools/events_test.js
const fs = require('fs');
const path = require('path');
const { buildNetwork, createSim, planFromGenome, policyFromModel } = require('../sim.js');
const dir = path.join(__dirname, '..', '..', 'data');
const net = buildNetwork(JSON.parse(fs.readFileSync(path.join(dir, 'map.json'), 'utf8')));
const gaFile = path.join(dir, 'plan_ga.json');
const fixedPlan = fs.existsSync(gaFile) ? planFromGenome(net, JSON.parse(fs.readFileSync(gaFile, 'utf8'))) : null;
const polFile = path.join(dir, 'policy.json');
const policy = fs.existsSync(polFile) ? policyFromModel(JSON.parse(fs.readFileSync(polFile, 'utf8'))) : null;
const plans = JSON.parse(fs.readFileSync(path.join(dir, 'plans.json'), 'utf8'));
const paulista = net.polos.find(p => p.t.startsWith('Paulista')).nodes[0];
const se = net.polos.find(p => p.t.startsWith('Praça')).nodes[0];

function run(mode, rain, buses, seed) {
  const sim = createSim(net, { scenario: 'pico', mode, seed, plans, fixedPlan, policy, startClock: 17.5 * 3600, rain, buses });
  for (let t = 0; t < 900; t += 0.25) sim.tick(0.25);
  sim.resetMetrics();
  let k = 0;
  for (let t = 0; t < 3600; t += 0.25) {
    sim.tick(0.25);
    if (++k % 1200 === 0) sim.dispatchAmbulance(paulista, se); // a cada 5 min simulados
  }
  return sim.summary();
}
for (const [label, rain, buses] of [['normal', false, false], ['ônibus', false, true], ['chuva', true, false]]) {
  for (const mode of policy ? ['fixed', 'ia', 'rl'] : ['fixed', 'ia']) {
    const rows = [1000, 1017, 1034].map(s => run(mode, rain, buses, s));
    const avg = k => rows.reduce((a, r) => a + r[k], 0) / rows.length;
    console.log(label.padEnd(7), mode.padEnd(5),
      `parado ${avg('avgStopped').toFixed(1)}s`, `viagem ${avg('avgTravel').toFixed(0)}s`, `ônibus ${avg('busTravel').toFixed(0)}s`,
      `ambulância ${avg('ambTravel').toFixed(0)}s (parada ${avg('ambStopped').toFixed(1)}s, ${avg('ambDone').toFixed(0)} viagens)`,
      `pedestre ${avg('pedWait').toFixed(1)}s`, `desistiram ${avg('gaveUp').toFixed(0)}`);
  }
}
