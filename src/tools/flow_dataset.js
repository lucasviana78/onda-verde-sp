// Fase 5: grava o fluxo por semáforo ao longo de dias simulados, para treinar a LSTM.
// Cada linha: chegadas aos dois eixos a cada 60 s simulados, em todos os semáforos.
const fs = require('fs');
const path = require('path');
const { buildNetwork, createSim } = require('../sim.js');
const dir = path.join(__dirname, '..', '..', 'data');
const net = buildNetwork(JSON.parse(fs.readFileSync(path.join(dir, 'map.json'), 'utf8')));
const dias = Number(process.argv[2] || 12);
const saida = [];
for (let d = 0; d < dias; d++) {
  // Cada dia tem demanda diferente, para o modelo não decorar um dia só.
  const pico = 2.2 + ((d * 0.37) % 1.4);
  const sim = createSim(net, { scenario: 'pico', mode: 'ia', seed: 7000 + d, startClock: 5 * 3600, peak: pico });
  const ant = sim.nodeSt.map(s => [s.count[0], s.count[1]]);
  const linhas = [];
  for (let min = 0; min < 18 * 60; min++) { // das 5h às 23h
    for (let t = 0; t < 60; t += 0.5) sim.tick(0.5);
    const fluxo = net.signals.map(n => {
      const c = sim.nodeSt[n.id].count, a = ant[n.id];
      const v = [c[0] - a[0], c[1] - a[1]];
      ant[n.id] = [c[0], c[1]];
      return v;
    });
    linhas.push(fluxo);
  }
  saida.push({ dia: d, pico, inicio_min: 300, fluxo: linhas });
  console.log(`dia ${d + 1}/${dias}, pico ${pico.toFixed(2)}`);
}
fs.writeFileSync(path.join(dir, 'fluxo.json'), JSON.stringify(saida));
