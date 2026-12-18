// Onde está o trânsito: conta os carros parados em cada semáforo, nas duas cidades, e agrupa em regiões.
// A região é o cruzamento mais os vizinhos a até RAIO metros, para a fila que transborda continuar na conta.
import { shortName } from './city3d.js';

const RAIO = 220, SEPARA = 450, JANELA = 240, MINUTO = 12; // amostras de 5 s de tempo simulado

function parados(sim, net, no) {
  let n = 0;
  for (const lid of net.nodes[no].allIn) for (const ln of sim.lanes[lid].cars) for (const v of ln.veh) if (v.v < 0.5) n++;
  return n;
}

export function nomeCruzamento(net, no) {
  const nd = net.nodes[no], nomes = [];
  for (const ax of [0, 1]) {
    const conta = {};
    for (const lid of nd.inL[ax]) { const t = net.links[lid].name; if (t) conta[t] = (conta[t] || 0) + 1; }
    const top = Object.keys(conta).sort((x, y) => conta[y] - conta[x])[0];
    if (top && !nomes.includes(shortName(top))) nomes.push(shortName(top));
  }
  return nomes.length ? nomes.join(' × ') : `Cruzamento ${no}`;
}

export function criarFoco(net) {
  const ids = net.signals.map(s => s.id);
  const vizinhos = new Map(net.signals.map(a => [a.id, net.signals.filter(b => Math.hypot(a.x - b.x, a.z - b.z) <= RAIO).map(b => b.id)]));
  let hist = new Map();
  const limpar = () => { hist = new Map(ids.map(id => [id, { a: [], b: [] }])); };
  limpar();
  const media = (s, n) => { const k = Math.min(n, s.length); if (!k) return 0; let t = 0; for (let i = s.length - k; i < s.length; i++) t += s[i]; return t / k; };
  return {
    limpar,
    amostrar([simA, simB]) {
      for (const id of ids) {
        const h = hist.get(id);
        h.a.push(parados(simA, net, id)); h.b.push(parados(simB, net, id));
        if (h.a.length > JANELA) { h.a.shift(); h.b.shift(); }
      }
    },
    // Série da região, somando o cruzamento e os vizinhos a cada amostra.
    serie(no) {
      const lista = vizinhos.get(no) || [no], n = hist.get(ids[0]).a.length, a = new Array(n).fill(0), b = new Array(n).fill(0);
      for (const id of lista) { const h = hist.get(id); for (let i = 0; i < n; i++) { a[i] += h.a[i]; b[i] += h.b[i]; } }
      return { a, b };
    },
    // As regiões mais paradas no último minuto, contando as duas cidades para não favorecer nenhum lado.
    piores(qtd = 5) {
      const nota = ids.map(id => {
        let a = 0, b = 0;
        for (const v of vizinhos.get(id)) { const h = hist.get(v); a += media(h.a, MINUTO); b += media(h.b, MINUTO); }
        return { id, a, b };
      }).sort((x, y) => y.a + y.b - x.a - x.b);
      const out = [];
      for (const p of nota) {
        if (out.length >= qtd || p.a + p.b < 1) break;
        const nd = net.nodes[p.id];
        if (out.some(q => Math.hypot(net.nodes[q.id].x - nd.x, net.nodes[q.id].z - nd.z) < SEPARA)) continue;
        out.push({ id: p.id, nome: nomeCruzamento(net, p.id), a: Math.round(p.a), b: Math.round(p.b) });
      }
      return out;
    },
  };
}
