// Conta o fluxo por eixo em cada semáforo no pico e grava data/plans.json:
// o melhor plano de tempo fixo que dá para dar ao cenário "hoje", para a comparação ser justa.
const fs = require('fs');
const path = require('path');
const { buildNetwork, createSim } = require('../sim.js');
const dir = path.join(__dirname, '..', '..', 'data');
const net = buildNetwork(JSON.parse(fs.readFileSync(path.join(dir, 'map.json'), 'utf8')));
const peak = process.env.PEAK ? +process.env.PEAK : undefined;
const sim = createSim(net, { scenario: 'pico', mode: 'ia', seed: 4242, peak, startClock: 16.5 * 3600 });
for (let t = 0; t < 3.5 * 3600; t += 0.25) sim.tick(0.25);
const plans = sim.nodeSt.map((st, i) => (net.nodes[i].sig ? st.count : null));
fs.writeFileSync(path.join(dir, 'plans.json'), JSON.stringify(plans));
console.log('planos calibrados:', plans.filter(Boolean).length);
