// Alimenta o backend com a simulação: as câmeras de todos os semáforos, decisões e placar.
// Uso: API=http://web/api VELOCIDADE=4 node src/tools/feed.js
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { buildNetwork, createSim, planFromGenome } = require('../sim.js');

const API = process.env.API || 'http://localhost:8090/api';
const SEGREDO = process.env.CAM_SECRET || 'onda-verde-dev';
const VELOCIDADE = Number(process.env.VELOCIDADE || 2);
const INICIO = (Number(process.env.HORA || 17.5)) * 3600;
const dir = path.join(__dirname, '..', '..', 'data');
const lerSe = f => (fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) : null);

const net = buildNetwork(lerSe('map.json'));
const plans = lerSe('plans.json'), ga = lerSe('plan_ga.json');
const base = { scenario: 'pico', seed: 2026, plans, fixedPlan: ga ? planFromGenome(net, ga) : null, startClock: INICIO };
const fixo = createSim(net, { ...base, mode: 'fixed' });
const proposta = createSim(net, { ...base, mode: 'ia' });
const hora = t => [t / 3600, (t % 3600) / 60, t % 60].map(v => String(Math.floor(v)).padStart(2, '0')).join(':');

function eixo(n, ax) {
  const cont = {};
  for (const lid of n.inL[ax]) { const t = net.links[lid].name; if (t) cont[t] = (cont[t] || 0) + 1; }
  return Object.keys(cont).sort((a, b) => cont[b] - cont[a])[0] || 'via local';
}
const cameras = net.signals.map(n => {
  const a = eixo(n, 0), b = eixo(n, 1);
  return { id: `cam-${n.id}`, nome: `${a} × ${b}`, eixo_a: a, eixo_b: b, x: n.x, z: n.z };
});

async function enviar(corpo) {
  const texto = JSON.stringify(corpo);
  const assinatura = crypto.createHmac('sha256', SEGREDO).update(texto).digest('hex');
  const r = await fetch(`${API}/eventos`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Assinatura': assinatura }, body: texto });
  if (!r.ok) throw new Error(`API respondeu ${r.status}: ${(await r.text()).slice(0, 200)}`);
}
const placar = s => {
  const { avgTravel, avgStopped, pedWait, wastePct, tripsDone, gaveUp, carsNow } = s.summary();
  const r = v => Math.round(v * 10) / 10;
  return { viagem_s: r(avgTravel), parado_s: r(avgStopped), pedestre_s: r(pedWait), verde_vazio_pct: r(wastePct), viagens: tripsDone, desistiram: gaveUp, carros_agora: carsNow, parados_agora: s.carsStopped };
};

(async () => {
  for (let tentativa = 0; ; tentativa++) { // o backend pode ainda estar subindo
    try { await enviar({ cameras }); break; } catch (e) {
      if (tentativa >= 20) throw e;
      await new Promise(r => setTimeout(r, 3000));
    }
  }
  console.log(`${cameras.length} câmeras registradas em ${API}. Enviando a cada 5 s simulados.`);
  for (;;) {
    const t0 = Date.now();
    for (let t = 0; t < 5; t += 0.25) { fixo.tick(0.25); proposta.tick(0.25); }
    const relogio = hora(proposta.clockNow());
    const contagens = [], decisoes = [];
    net.signals.forEach(n => {
      const st = proposta.nodeSt[n.id], ob = st.obs, camera = `cam-${n.id}`;
      contagens.push({ camera, relogio, carros_a: ob.cars[0], carros_b: ob.cars[1], bicis_a: ob.bikes[0], bicis_b: ob.bikes[1], pedestres_a: ob.peds[0], pedestres_b: ob.peds[1] });
      if (ob.action === 'troca' || ob.action === 'ambulância' || Math.random() < 0.05) {
        decisoes.push({ camera, relogio, acao: ob.action || 'mantém', fase: st.phase === 0 ? 'A' : 'B', pressao_a: ob.press[0], pressao_b: ob.press[1], controlador: 'ia' });
      }
    });
    const metricas = [
      { relogio, cenario: 'pico', controlador: 'fixo', dados: placar(fixo) },
      { relogio, cenario: 'pico', controlador: 'ia', dados: placar(proposta) },
    ];
    try {
      await enviar({ contagens, decisoes, metricas });
      console.log(`${relogio} · ${contagens.length} contagens, ${decisoes.length} decisões`);
    } catch (e) { console.error(`${relogio} · falha: ${e.message}`); }
    await new Promise(r => setTimeout(r, Math.max(0, (5000 / VELOCIDADE) - (Date.now() - t0))));
  }
})();
