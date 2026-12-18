import React, { useRef, useState } from 'react';

const fmt = (v, d) => v.toFixed(d).replace('.', ',');
const num = s => parseFloat(String(s).replace(/\./g, '').replace(',', '.')) || 0;
const tom = d => (!d || d === '—' || d === '0%' ? '' : d.startsWith('−') ? 'bom' : d.startsWith('+') ? 'ruim' : '');

const ROWS = [
  ['Viagem de carro', s => s.avgTravel, 0, ' s'],
  ['Parado por viagem', s => s.avgStopped, 0, ' s'],
  ['Paradas por viagem', s => s.avgStops, 1, ''],
  ['Espera do pedestre', s => s.pedWait, 1, ' s'],
  ['Verde vazio', s => s.wastePct, 1, '%'],
  ['Combustível parado', s => s.fuelL, 1, ' L'],
  ['Viagens concluídas', s => s.tripsDone, 0, ''],
];

// Duas barras na mesma escala: tempo fixo em cima, proposta embaixo.
function Barras({ a, b, ta, tb }) {
  const m = Math.max(a, b) || 1;
  return (
    <div className="barras">
      <div className="barra hoje"><i style={{ width: `${(a / m) * 100}%` }} />{ta != null && <span>{ta}</span>}</div>
      <div className="barra ia"><i style={{ width: `${(b / m) * 100}%` }} />{tb != null && <span>{tb}</span>}</div>
    </div>
  );
}

export function Scoreboard({ info }) {
  if (!info) return <p className="nota">Preparando as duas cidades…</p>;
  // Sem percentual aqui: a variação oficial é a medida em results.json, na seção de baixo.
  const { a, b } = info;
  return (
    <ul className="placar">
      {ROWS.map(([name, get, d, unit]) => {
        const x = get(a), y = get(b);
        return (
          <li key={name}>
            <div className="placar-cab"><span>{name}</span></div>
            <Barras a={x} b={y} ta={`${fmt(x, d)}${unit}`} tb={`${fmt(y, d)}${unit}`} />
          </li>
        );
      })}
    </ul>
  );
}

export function Chart({ info, right, regiao }) {
  const ref = useRef(null);
  const [hover, setHover] = useState(null);
  const a = info?.seriesA || [], b = info?.seriesB || [], n = Math.max(a.length, b.length);
  const W = ref.current?.clientWidth || 600, H = 300, L = 34, R = 10, T = 12, B = 24;
  let body = null;
  if (n >= 2) {
    const maxV = Math.max(10, ...a, ...b), mag = Math.pow(10, Math.floor(Math.log10(maxV)));
    const stepY = [1, 2, 5, 10].map(m => m * mag).find(s => maxV / s <= 4) || mag * 10;
    const topY = Math.ceil(maxV / stepY) * stepY;
    const X = i => L + (i / (n - 1)) * (W - L - R), Y = v => T + (1 - v / topY) * (H - T - B);
    const path = s => s.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join('');
    const area = s => `${path(s)}L${X(s.length - 1).toFixed(1)} ${Y(0)}L${X(0)} ${Y(0)}Z`;
    const ticks = [];
    for (let v = 0; v <= topY + 1e-6; v += stepY) ticks.push(v);
    body = (
      <>
        <defs>
          <linearGradient id="gA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e8603c" stopOpacity=".28" /><stop offset="1" stopColor="#e8603c" stopOpacity="0" /></linearGradient>
          <linearGradient id="gB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2ba596" stopOpacity=".3" /><stop offset="1" stopColor="#2ba596" stopOpacity="0" /></linearGradient>
        </defs>
        {ticks.map(v => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="rgb(255 255 255 / .07)" strokeDasharray={v ? '2 4' : undefined} /><text x={L - 8} y={Y(v) + 4} textAnchor="end" className="eixo">{v}</text></g>)}
        <text x={L} y={H - 6} className="eixo">−{fmt(((n - 1) * 5) / 60, 1)} min</text>
        <text x={W - R} y={H - 6} textAnchor="end" className="eixo">agora</text>
        <path d={area(a)} fill="url(#gA)" />
        <path d={area(b)} fill="url(#gB)" />
        <path d={path(a)} fill="none" stroke="#e8603c" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        <path d={path(b)} fill="none" stroke="#2ba596" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {a.length > 0 && <circle cx={X(a.length - 1)} cy={Y(a[a.length - 1])} r="4" fill="#e8603c" stroke="#101315" strokeWidth="2" />}
        {b.length > 0 && <circle cx={X(b.length - 1)} cy={Y(b[b.length - 1])} r="4" fill="#2ba596" stroke="#101315" strokeWidth="2" />}
        {hover != null && <line x1={X(hover)} x2={X(hover)} y1={T} y2={H - B} stroke="rgb(255 255 255 / .35)" />}
      </>
    );
  }
  const move = e => {
    if (n < 2) return;
    const r = ref.current.getBoundingClientRect();
    setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - L) / (W - L - R)) * (n - 1)))));
  };
  return (
    <div className="grafwrap">
      <svg ref={ref} id="grafico" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Carros parados ao longo do tempo, tempo fixo e proposta" onPointerMove={move} onPointerLeave={() => setHover(null)}>{body}</svg>
      {hover != null && <div className="tip" style={{ left: 44, top: 16 }}>Hoje {a[hover] ?? '—'} · Onda Verde {b[hover] ?? '—'}</div>}
      <div className="legenda">
        <span><i style={{ background: 'var(--hoje)' }} />Hoje: tempo fixo</span><span><i style={{ background: 'var(--ia)' }} />{right}</span>
        <span className="nota">{regiao ? 'Região e cruzamentos a até 220 m' : 'Todo o centro'}, em tempo simulado</span>
      </div>
    </div>
  );
}

function Kpi({ k, grande }) {
  return (
    <article className={`kpi-card${grande ? ' destaque' : ''}`}>
      <span className="kpi-titulo">{k.titulo}</span>
      <strong className="kpi-delta">{k.delta}</strong>
      <Barras a={num(k.de)} b={num(k.para)} ta={k.de} tb={k.para} />
      <span className="kpi-ctx">{k.contexto}</span>
    </article>
  );
}

// Medições feitas fora da página, por src/tools/collect_results.js: nenhum número aqui é digitado à mão.
export default function Results({ results }) {
  const [cena, setCena] = useState('pico');
  if (!results?.cenarios) {
    return <section className="secao"><h2>O que foi medido</h2><p className="nota">Medições ainda não publicadas. Rode src/tools/collect_results.js.</p></section>;
  }
  const tabela = results.cenarios.find(c => c.id === cena) || results.cenarios[0];
  const por = Object.fromEntries((results.kpis || []).map(k => [k.id, k]));
  const parado = por.parado, madrugada = por.madrugada;
  const cartoes = ['horas', 'pedestre', 'co2', 'ambulancia'].map(id => por[id]).filter(Boolean);
  return (
    <section className="secao resultado">
      <div className="secao-cab">
        <h2>O que foi medido</h2>
        <p className="nota">{results.resumo}</p>
      </div>

      <div className="prova">
        {parado && (
          <article className="kpi-card destaque">
            <span className="kpi-titulo">{parado.titulo} · {parado.contexto}</span>
            <strong className="kpi-delta">{parado.delta}</strong>
            <Barras a={num(parado.de)} b={num(parado.para)} ta={`Tempo fixo  ${parado.de}`} tb={`Onda Verde  ${parado.para}`} />
            {madrugada && <p className="kpi-ctx">De madrugada, {madrugada.de} → {madrugada.para} ({madrugada.delta}): com a rua vazia, quase ninguém para no vermelho.</p>}
          </article>
        )}
        <div className="kpis">{cartoes.map(k => <Kpi key={k.id} k={k} />)}</div>
      </div>

      <details className="todas">
        <summary><span>Todas as medidas</span><span className="nota">Fixo calibrado, fixo genético, regra e agente, no pico e de madrugada</span></summary>
        <div className="res-cab">
          <div className="seg" role="group" aria-label="Cenário da tabela">
            {results.cenarios.map(c => <button key={c.id} type="button" aria-pressed={cena === c.id} onClick={() => setCena(c.id)}>{c.nome}</button>)}
          </div>
        </div>
        <div className="rolo"><table className="medidas">
          <thead><tr><th>Medida</th>{tabela.colunas.map(c => <th key={c.id} className={c.id === (results.proposta || 'regra') ? 'proposta' : undefined}>{c.nome}{c.base && <small>referência</small>}</th>)}</tr></thead>
          <tbody>{tabela.linhas.map(l => (
            <tr key={l.nome}><td>{l.nome}</td>{l.valores.map((x, i) => (
              <td key={i} className={`n${tabela.colunas[i].id === (results.proposta || 'regra') ? ' proposta' : ''}`}>{x.v}{x.d && <span className={`pilula ${tom(x.d)}`}>{x.d}</span>}</td>
            ))}</tr>
          ))}</tbody>
        </table></div>
      </details>
    </section>
  );
}
