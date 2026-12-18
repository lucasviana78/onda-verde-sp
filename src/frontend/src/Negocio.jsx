import React from 'react';

// Quanto vale: os ganhos medidos (results.json) levados a reais e toneladas com dados públicos.
// Cada constante abaixo tem a fonte citada na própria seção; nenhuma é estimativa nossa.
const RENDA_MES = 5491; // IBGE, PNAD Contínua, quadro sintético das capitais, 2º tri 2025: rendimento médio real habitual, município de São Paulo
const HORAS_MES = 220; // jornada de 44 h semanais, divisor da CLT
const DIAS = 230; // dias úteis por ano, a mesma conta do TomTom Traffic Index
const CRUZAMENTOS_SP = 6509; // CET, Relatório de Sustentabilidade 2019
const CENTRO = 197; // semáforos do centro simulado

const num = s => parseFloat(String(s).replace(/\./g, '').replace(',', '.')) || 0;
const br = (v, d = 0) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

export default function Negocio({ results }) {
  const por = Object.fromEntries((results?.kpis || []).map(k => [k.id, k]));
  if (!por.horas || !por.co2) return null;
  const valorHora = RENDA_MES / HORAS_MES;
  const horasAno = num(por.horas.delta) * DIAS;
  const reaisAno = horasAno * valorHora;
  const co2Ano = ((num(por.co2.de) - num(por.co2.para)) * DIAS) / 1000;
  const litros = por.co2.contexto.match(/([\d.,]+)\s*→\s*([\d.,]+)/);
  const litrosAno = litros ? (num(litros[1]) - num(litros[2])) * DIAS : null;
  return (
    <section className="secao negocio">
      <div className="secao-cab">
        <h2>Quanto vale</h2>
      </div>

      <div className="valor">
        <article className="kpi-card destaque">
          <span className="kpi-titulo">Tempo devolvido a quem dirige, por ano</span>
          <strong className="kpi-delta">R$ {br(reaisAno / 1e6, 1)} mi</strong>
          <p className="kpi-ctx">{br(horasAno)} horas de carro a menos no ano ({por.horas.delta} por pico, em {DIAS} dias úteis), valendo R$ {br(valorHora, 2)} a hora, a renda média do trabalho na capital.</p>
        </article>
        <div className="kpis">
          <article className="kpi-card">
            <span className="kpi-titulo">CO₂ que deixa de sair, por ano</span>
            <strong className="kpi-delta">{br(co2Ano)} t</strong>
            <span className="kpi-ctx">{litrosAno ? `${br(litrosAno / 1000)} mil litros de combustível a menos com o motor parado` : 'Do combustível queimado com o motor parado'}</span>
          </article>
          <article className="kpi-card">
            <span className="kpi-titulo">Espaço para crescer</span>
            <strong className="kpi-delta">{br(CRUZAMENTOS_SP)}</strong>
            <span className="kpi-ctx">cruzamentos com semáforo em São Paulo. A simulação cobre {CENTRO}, cerca de {br((CENTRO / CRUZAMENTOS_SP) * 100)}% da cidade.</span>
          </article>
        </div>
      </div>

      <div className="custo">
        <article className="cartao">
          <h3>Custo por cruzamento</h3>
          <div className="custo-linhas">
            <div><span className="lab">Controle adaptativo comercial</span><b>US$ 8 mil a 35 mil</b><small>instalação por cruzamento, segundo o Departamento de Transportes dos EUA</small></div>
            <div><span className="lab">Onda Verde</span><b>uma ESP32-CAM e software</b><small>placa de R$ 60 a R$ 140 no varejo brasileiro. Caixa, energia, instalação e a ligação ao controlador da CET ainda não estão orçadas.</small></div>
          </div>
        </article>
        <article className="cartao">
          <h3>Caminho até a cidade</h3>
          <ol className="trilha">
            <li><b>Piloto</b><span>Uma dezena de cruzamentos da Paulista, medidos contra os vizinhos em tempo fixo, com a contagem real das câmeras.</span></li>
            <li><b>Centro</b><span>Os {CENTRO} semáforos desta simulação, onde o ganho medido aqui pode ser conferido na rua.</span></li>
            <li><b>Cidade</b><span>Os {br(CRUZAMENTOS_SP)} cruzamentos, com o mesmo agente, que não depende de ajuste cruzamento a cruzamento.</span></li>
          </ol>
        </article>
      </div>

      <p className="fontes">
        Fontes: <a href="https://www.tomtom.com/traffic-index/city/sao-paulo/">TomTom Traffic Index 2025, São Paulo</a> ·{' '}
        <a href="https://www.cetsp.com.br/media/952656/20190924sustentabilidade.pdf">CET, Relatório de Sustentabilidade 2019</a> ·{' '}
        <a href="https://www.itskrs.its.dot.gov/2015-sc00355">US DOT, ITS Knowledge Resources</a> ·{' '}
        <a href="https://agenciadenoticias.ibge.gov.br/media/com_mediaibge/arquivos/225ca96e0d3f4a9977df4c7c70fdd125.pdf">IBGE, PNAD Contínua, capitais, 2º trimestre de 2025</a> ·{' '}
        <a href="https://lista.mercadolivre.com.br/esp32-cam-ov2640">ESP32-CAM no Mercado Livre, nov/2026</a>
      </p>
    </section>
  );
}
