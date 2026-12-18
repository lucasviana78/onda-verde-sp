// Mede a ambulância em trajetos sorteados, com as regras do botão da página: 1,5 a 4 km e ao menos 5 semáforos.
// Uso: node src/tools/ambulancia_sorteada.js
const fs = require('fs');
const path = require('path');
const { buildNetwork, createSim, planFromGenome, SCENARIOS, CAOS_FLOW } = require('../sim.js');

const dir = path.join(__dirname, '..', '..', 'data');
const ler = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const net = buildNetwork(ler('map.json')), plans = ler('plans.json'), det = ler('results.json').deteccao || {};
const fixedPlan = planFromGenome(net, ler('plan_ga.json'));
const VIAGENS = 40;

function rand(seed) { let a = seed >>> 0; return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296; }; }
function sortear(r) {
  for (;;) {
    const o = net.inner[Math.floor(r() * net.inner.length)], d = net.inner[Math.floor(r() * net.inner.length)];
    const rota = net.route(o, d);
    if (!rota || rota.length < 4) continue;
    let metros = 0, sinais = 0;
    for (let i = 1; i < rota.length; i++) { metros += net.links[net.index.get(rota[i - 1] * 100000 + rota[i])].L; if (net.nodes[rota[i]].sig) sinais++; }
    if (metros >= 1500 && metros <= 4000 && sinais >= 5) return { o, d };
  }
}

for (const [nome, carFlow, aquece] of [['pico', null, 300], ['caos', CAOS_FLOW, 1200]]) {
  for (const seed of [21, 22, 23]) {
    const base = { scenario: 'pico', seed, plans, fixedPlan, carFlow, startClock: SCENARIOS.pico.clock - aquece, ...det };
    const a = createSim(net, { ...base, mode: 'fixed' }), b = createSim(net, { ...base, mode: 'ia' });
    for (let t = 0; t < aquece; t += 0.25) { a.tick(0.25); b.tick(0.25); }
    const r = rand(seed * 1000), pares = [];
    for (let k = 0; k < VIAGENS; k++) {
      const { o, d } = sortear(r);
      pares.push([a.dispatchAmbulance(o, d), b.dispatchAmbulance(o, d)]);
      for (let t = 0; t < 45; t += 0.25) { a.tick(0.25); b.tick(0.25); }
    }
    for (let t = 0; t < 3600 && (a.ambulances.length || b.ambulances.length); t += 0.25) { a.tick(0.25); b.tick(0.25); }
    const presas = [a, b].map(x => x.ambulances.length);
    if (presas[0] || presas[1]) console.log('PRESAS depois de 1 h:', presas.join(' e '));
    const media = f => pares.reduce((s, p) => s + f(p), 0) / pares.length;
    const pior = Math.max(...pares.flat().map(v => (v.t1 ?? a.t) - v.t0));
    console.log('maior viagem', Math.round(pior), 's');
    const tempo = v => v.t1 - v.t0;
    console.log(nome, 'semente', seed, 'viagem', media(p => tempo(p[0])).toFixed(0), '->', media(p => tempo(p[1])).toFixed(0), 's | parada', media(p => p[0].stopT).toFixed(0), '->', media(p => p[1].stopT).toFixed(0), 's | proposta mais rápida em', pares.filter(p => tempo(p[1]) < tempo(p[0])).length, 'de', pares.length);
  }
}
