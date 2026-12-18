import React, { useEffect, useRef, useState } from 'react';
import '../../sim.js';
import { createCity, shortName } from './city3d.js';
import { criarCabine, sortearRota } from './cabine.js';
import { criarFoco, nomeCruzamento } from './foco.js';
import Operator from './Operator.jsx';
import Negocio from './Negocio.jsx';
import Stalled, { Chart, Scoreboard } from './Panels.jsx';

const { SCENARIOS, buildNetwork, createSim, planFromGenome, policyFromModel, STOP_BACK, MAX_CAR_FLOW, CAOS_FLOW, TETO_FLOW } = window.OndaSim;
const milhar = n => n.toLocaleString('pt-BR');
const WARM = 300, WARM_CHEIO = 1200; // acima do limite, a fila leva 20 minutos para se formar
const clock = t => [t / 3600, (t % 3600) / 60, t % 60].map(v => String(Math.floor(v)).padStart(2, '0')).join(':');
const optional = url => fetch(url).then(r => (r.ok ? r.json() : null)).catch(() => null);
const mediaFim = (s, n) => { const k = Math.min(n, s.length); if (!k) return 0; let t = 0; for (let i = s.length - k; i < s.length; i++) t += s[i]; return t / k; };

export default function App() {
  const stageRef = useRef(null), canvasRef = useRef(null), ctx = useRef({});
  const [ready, setReady] = useState(false), [error, setError] = useState(null);
  const [cena, setCena] = useState('pico'), [speed, setSpeed] = useState(4), [paused, setPaused] = useState(false);
  const [camMode, setCamMode] = useState('cidade'), [heat, setHeat] = useState(true);
  const [rain, setRain] = useState(false), [buses, setBuses] = useState(false);
  const [rightMode, setRightMode] = useState('rl'), [hasPolicy, setHasPolicy] = useState(false);
  const [carFlow, setCarFlow] = useState(null), [flowText, setFlowText] = useState(''), [flowCut, setFlowCut] = useState(false);
  const [tickInfo, setTickInfo] = useState(null), [cmd, setCmd] = useState([]), [results, setResults] = useState(null);
  const [foco, setFoco] = useState(null), [piores, setPiores] = useState([]);
  const [cabine, setCabine] = useState(false), [chegada, setChegada] = useState(null);
  const [corrida, setCorrida] = useState(null), [enchendo, setEnchendo] = useState(null);
  const controlsRef = useRef({}); controlsRef.current = { speed, paused, foco };

  const scenario = cena === 'caos' ? 'pico' : cena;
  const fluxoUsado = cena === 'caos' ? CAOS_FLOW : carFlow;

  useEffect(() => {
    let alive = true, raf = 0;
    (async () => {
      const [map, plans, ga, policyModel, res] = await Promise.all([
        fetch('data/map.json').then(r => r.json()), fetch('data/plans.json').then(r => r.json()),
        optional('data/plan_ga.json'), optional('data/policy.json'), optional('data/results.json'),
        // Os rótulos do mapa são desenhados uma vez em canvas: a fonte precisa estar carregada antes.
        Promise.all(['400 26px Archivo', '500 34px Archivo'].map(f => document.fonts.load(f))).catch(() => {}),
      ]);
      if (!alive) return;
      setResults(res);
      const net = buildNetwork(map);
      const stage = stageRef.current, canvas = canvasRef.current;
      const city = createCity({ canvas, map, net, stopBack: STOP_BACK });
      const fixedPlan = ga ? planFromGenome(net, ga) : null;
      const policy = policyModel ? policyFromModel(policyModel) : null;
      setHasPolicy(!!policy);
      const paulista = map.polos.find(p => p.t.startsWith('Paulista')) || map.polos[0];
      const nearest = (x, z) => net.signals.reduce((b, n) => (Math.hypot(n.x - x, n.z - z) < Math.hypot(b.x - x, b.z - z) ? n : b), net.signals[0]).id;
      const c = ctx.current;
      Object.assign(c, { city, net, map, plans, fixedPlan, policy, det: res?.deteccao || {}, selected: nearest(paulista.x, paulista.z), sims: [], lines: [], logT: -99, focoDados: criarFoco(net), amostraT: 0, publicados: 0 });
      c.cabine = criarCabine({ city, net, stopBack: STOP_BACK, aoChegar: setChegada });
      const resize = () => { city.fit(stage.clientWidth, stage.clientHeight); if (c.sims.length) city.render(); };
      new ResizeObserver(resize).observe(stage);
      resize();
      city.enableControls();
      city.select(c.selected);

      let down = null;
      canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
      canvas.addEventListener('pointerup', e => {
        if (c.cabine.ativa || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
        const hit = city.pick(e.clientX, e.clientY);
        if (!hit) return;
        const id = nearest(hit.x, hit.z);
        selecionar(c, id, setCmd); setFoco({ id, nome: nomeCruzamento(net, id) });
      });

      let last = performance.now(), acc = 0, slow = 0.016, step = 0;
      const loop = now => {
        if (!alive) return;
        raf = requestAnimationFrame(loop);
        const raw = (now - last) / 1000; last = now;
        const dtw = Math.min(0.5, raw);
        slow = slow * 0.95 + raw * 0.05;
        if (slow > 0.05 && step < 2) { step++; slow = 0.02; city.renderer.setPixelRatio(step === 1 ? 1 : 0.75); resize(); }
        if (!c.sims.length) return;
        const { speed: sp, paused: pa, foco: fc } = controlsRef.current;
        if (c.cabine.ativa) {
          c.cabine.quadro(dtw, now);
          amostrar(c);
          return;
        }
        if (!pa) {
          const simDt = dtw * sp, n = Math.max(1, Math.ceil(simDt / 0.2)), dt = simDt / n;
          for (let i = 0; i < n; i++) c.sims.forEach(s => s.tick(dt));
          acc += dtw;
          amostrar(c);
          logLine(c, setCmd);
          if (acc >= 1) { acc = 0; publish(c, setTickInfo, fc, setPiores, setCorrida); }
        }
        city.frame(c.sims, dtw);
      };
      setReady(true);
      raf = requestAnimationFrame(loop);
    })().catch(e => { console.error(e); setError(e.message); });
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, []);

  useEffect(() => { // novos cenários começam antes da hora marcada para já abrir com trânsito
    const c = ctx.current;
    if (!ready) return undefined;
    let cancelado = false;
    const cheio = fluxoUsado > MAX_CAR_FLOW, aquece = cheio ? WARM_CHEIO : WARM;
    const startClock = SCENARIOS[scenario].clock - aquece;
    const base = { scenario, seed: 2026, plans: c.plans, fixedPlan: c.fixedPlan, startClock, rain, buses, carFlow: fluxoUsado, ...c.det };
    const sims = [
      createSim(c.net, { ...base, mode: 'fixed' }),
      createSim(c.net, { ...base, mode: rightMode === 'rl' && c.policy ? 'rl' : 'ia', policy: c.policy }),
    ];
    c.sims = [];
    c.focoDados.limpar(); c.ultimaCorrida = null; setCorrida(null);
    if (cheio) setEnchendo(0);
    (async () => {
      let t = 0, amostra = 0;
      while (t < aquece) {
        const ate = performance.now() + 40; // em fatias, para a página não congelar enquanto a cidade enche
        while (t < aquece && performance.now() < ate) {
          sims.forEach(s => s.tick(0.25));
          t += 0.25;
          if (t - amostra >= 5) { amostra = t; c.focoDados.amostrar(sims); }
        }
        if (cheio) setEnchendo(Math.round((t / aquece) * 100));
        await new Promise(r => setTimeout(r));
        if (cancelado) return;
      }
      c.sims = sims; c.amostraT = sims[0].t;
      setEnchendo(null);
      c.city.setScenarioLook(scenario, rain);
      c.lines = []; c.logT = -99; setCmd([]);
      c.city.drawNow(c.sims);
      publish(c, setTickInfo, controlsRef.current.foco, setPiores, setCorrida, true);
    })();
    return () => { cancelado = true; };
  }, [ready, scenario, rightMode, fluxoUsado]);

  useEffect(() => {
    const c = ctx.current;
    if (!ready || !c.sims.length) return;
    c.sims.forEach(s => { s.rain = rain; s.buses = buses; });
    c.city.setScenarioLook(scenario, rain);
  }, [rain, buses]);

  useEffect(() => { if (ready) ctx.current.city.setHeat(heat); }, [heat, ready]);

  useEffect(() => { // o gráfico responde na hora ao trocar a região, sem esperar o próximo segundo
    const c = ctx.current;
    if (ready && c.sims.length) publish(c, setTickInfo, foco, setPiores, setCorrida);
  }, [foco]);

  const verCidade = () => { setCamMode('cidade'); setFoco(null); ctx.current.city.flyCity(); };
  const irPara = (id, nome) => {
    const c = ctx.current;
    selecionar(c, id, setCmd);
    setCamMode('foco'); setFoco({ id, nome });
    c.city.flyTo(id);
  };
  const irAoPior = () => {
    const c = ctx.current, lista = c.focoDados.piores(1);
    if (lista.length) irPara(lista[0].id, lista[0].nome);
  };

  const sendAmbulance = () => {
    const c = ctx.current, rota = sortearRota(c.net);
    if (!rota || !c.sims.length) return;
    const [a, b] = c.sims.map(s => s.dispatchAmbulance(rota.origem, rota.destino));
    c.ultimaCorrida = { rota, a, b };
    publish(c, setTickInfo, foco, setPiores, setCorrida);
  };

  const entrarCabine = () => {
    const c = ctx.current;
    setChegada(null); setCabine(true); c.city.setHot([]);
    // Espera o React mostrar o painel da cabine, que a câmera usa para escrever o trajeto.
    requestAnimationFrame(() => { c.cabine.entrar(c.sims, rain, scenario === 'livre'); c.city.fit(stageRef.current.clientWidth, stageRef.current.clientHeight); canvasRef.current.focus(); });
  };
  const sairCabine = () => {
    const c = ctx.current;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    c.cabine.sair(); setCabine(false); setChegada(null);
    c.city.drawNow(c.sims);
    publish(c, setTickInfo, foco, setPiores, setCorrida, true);
  };
  const telaCheia = () => (document.fullscreenElement ? document.exitFullscreen() : stageRef.current.requestFullscreen()).catch(() => {});

  useEffect(() => {
    if (!cabine) return undefined;
    const tecla = e => {
      const k = ctx.current.cabine;
      if (e.code === 'Space') { e.preventDefault(); k.pausar(); }
      else if (e.key === 'f' || e.key === 'F') telaCheia();
      else if (e.key === 'Escape' && !document.fullscreenElement) sairCabine();
      else if (e.key === '1' || e.key === '2' || e.key === '4') k.velocidade(Number(e.key));
    };
    addEventListener('keydown', tecla);
    return () => removeEventListener('keydown', tecla);
  }, [cabine]);

  // Aceita 5000, 5.000 ou 5 000. Acima do que a rede aguenta por horas, avisa; o teto evita travar o navegador.
  const applyFlow = e => {
    e.preventDefault();
    const digits = flowText.replace(/[^0-9]/g, '');
    if (!digits) { setCarFlow(null); setFlowText(''); setFlowCut(false); return; }
    const pedido = Number(digits), usado = Math.max(1, Math.min(TETO_FLOW, pedido));
    setCena(v => (v === 'caos' ? 'pico' : v));
    setCarFlow(usado); setFlowText(milhar(usado)); setFlowCut(pedido > TETO_FLOW);
  };
  const avisoFluxo = flowCut ? `Teto: ${milhar(TETO_FLOW)} carros/h.`
    : carFlow > MAX_CAR_FLOW ? `Acima de ${milhar(MAX_CAR_FLOW)}, a rede satura.`
      : `Até ${milhar(TETO_FLOW)}. Vazio segue a hora do dia.`;
  const right = rightMode === 'rl' ? 'Agente de IA' : 'Regra de pressão';
  // O número da empresa: o mesmo −52% do destaque de "O que foi medido", lido de results.json.
  const oficial = results?.kpis?.find(k => k.id === 'parado');
  const min = tickInfo ? tickInfo.minuto : null;
  // O selo do palco mostra carros, não percentual: a porcentagem oficial é a medida em results.json, e um número ao vivo
  // que oscila competiria com ela.
  const dif = min && min.a > 0 ? Math.round(min.a - min.b) : null;

  return (
    <div className={`wrap${cabine ? ' em-cabine' : ''}`}>
      <header className="topo">
        <div className="marca"><span className="logo" aria-hidden="true"><i /><i /><i /></span><h1>Onda <span>Verde</span></h1><small>São Paulo · centro</small></div>
        <div className="topo-meio">
          <Seg label="Cenário" value={cena} set={setCena} options={[['livre', 'Madrugada · 03h'], ['pico', 'Pico · 18h'], ['caos', 'Caos']]} />
          <form className="vazao" onSubmit={applyFlow} title={avisoFluxo}>
            <span className="vazao-campo">
              <input id="vazao" aria-label="Carros por hora" inputMode="numeric" autoComplete="off" placeholder={cena === 'caos' ? `${milhar(CAOS_FLOW)} carros/h` : 'Carros/h: automático'} value={flowText} onChange={e => { setFlowText(e.target.value); setFlowCut(false); }} />
              <button type="submit">Aplicar</button>
            </span>
            {(flowCut || carFlow > MAX_CAR_FLOW) && <small role="status" className="corte-aviso">{avisoFluxo}</small>}
          </form>
        </div>
        <div className="topo-dir">
          <div className="hora"><div id="relogio">{tickInfo ? clock(tickInfo.clock) : clock(SCENARIOS[scenario].clock)}</div><div className="lab">relógio simulado</div></div>
          <button type="button" className="cta" disabled={!ready || enchendo != null} onClick={entrarCabine}>Dirigir em primeira pessoa</button>
        </div>
      </header>

      {/* O problema antes da solução: o número vem do TomTom Traffic Index 2025, citado também em "Quanto vale". */}
      <section className="problema" aria-label="O problema">
        <b>132 h</b>
        <p>É o que perdeu, em 2025, quem dirige 10 km de ida e volta no horário de pico em São Paulo. No pico da tarde, esses 10 km levam 37 minutos.<small>TomTom Traffic Index 2025</small></p>
      </section>

      <section className="abertura">
        <p className="manchete">Mesmos carros, mesmas ruas. <em>Só o semáforo muda.</em></p>
        <div className="abertura-dir">
          {oficial && <p className="oficial"><b>{oficial.delta}</b><span>de tempo parado por viagem no pico<small>média de 5 simulações que o agente nunca viu</small></span></p>}
          <p className="sub">O centro de São Paulo, com seus 197 semáforos, rodando duas vezes ao mesmo tempo. À esquerda, o tempo fixo de hoje. À direita, o semáforo que enxerga a fila pela câmera e dá verde a quem está esperando.</p>
        </div>
      </section>

      <div className="palco-card">
      <section className={`stage${cabine ? ' cabine' : ''}`} ref={stageRef} aria-label="Centro de São Paulo em 3D, simulado com os dois controles">
        <canvas ref={canvasRef} tabIndex={0} />
        {!ready && <div id="carregando">{error ? `A cidade não iniciou: ${error}. Recarregue com Ctrl+Shift+R.` : 'Carregando o mapa do centro de SP…'}</div>}
        {enchendo != null && <div id="carregando" className="enchendo">Enchendo a cidade para o caos… {enchendo}%</div>}
        {!cabine && <>
          <div className="pane" id="paneA">
            <b>Hoje · tempo fixo{ctx.current.fixedPlan ? ' otimizado' : ''}</b>
            <div className="kpi"><strong>{tickInfo ? milhar(tickInfo.paradosA) : '—'}</strong><span>carros parados<small>{tickInfo?.statA}</small></span></div>
          </div>
          <div className="pane" id="paneB">
            <b>Onda Verde · {right}</b>
            <div className="kpi"><strong>{tickInfo ? milhar(tickInfo.paradosB) : '—'}</strong><span>carros parados<small>{tickInfo?.statB}</small></span></div>
          </div>
          <div className="corte" />
          {dif != null && <div className={`delta ${dif > 0 ? 'bom' : dif < 0 ? 'ruim' : ''}`}><b>{milhar(Math.abs(dif))}</b><small>{dif >= 0 ? 'carros a menos parados' : 'carros a mais parados'}, média do último minuto{foco ? ', nesta região' : ''}</small></div>}
          {foco && <div className="foco-nome">Foco: {foco.nome}</div>}
          {corrida && <div className="corrida" role="status">
            <b>Ambulância</b><span>{corrida.rota}</span>
            <span className="ld"><i className="hoje" />Hoje: {corrida.a}</span><span className="ld"><i className="ia" />Onda Verde: {corrida.b}</span>
          </div>}
        </>}
        {cabine && <CabineHud chegada={chegada} onNova={() => ctx.current.cabine.nova()} onSair={sairCabine} onCheia={telaCheia} onPausar={() => ctx.current.cabine.pausar()} onVel={v => ctx.current.cabine.velocidade(v)} />}
      </section>
      <div className="painel">
        <Grupo titulo="Situações">
          <div className="seg" role="group" aria-label="Situações">
            <button type="button" aria-pressed={buses} onClick={() => setBuses(!buses)}>Ônibus</button>
            <button type="button" aria-pressed={rain} onClick={() => setRain(!rain)}>Chuva</button>
            <button type="button" onClick={sendAmbulance}>Ambulância</button>
          </div>
        </Grupo>
        <Grupo titulo="Câmera">
          <div className="seg" role="group" aria-label="Câmera">
            <button type="button" aria-pressed={camMode === 'cidade'} onClick={verCidade}>Centro inteiro</button>
            <button type="button" aria-pressed={camMode === 'foco'} onClick={irAoPior}>Pior ponto</button>
            <button type="button" aria-pressed={heat} onClick={() => setHeat(!heat)}>Filas</button>
          </div>
        </Grupo>
        {hasPolicy && <Grupo titulo="Controle da direita"><Seg label="Controle da direita" value={rightMode} set={setRightMode} options={[['rl', 'Agente'], ['ia', 'Regra']]} /></Grupo>}
        <Grupo titulo="Velocidade">
          <div className="seg" role="group" aria-label="Velocidade">
            <button type="button" onClick={() => setPaused(!paused)}>{paused ? 'Continuar' : 'Pausar'}</button>
            {[1, 4, 16].map(v => <button key={v} type="button" aria-pressed={!paused && speed === v} onClick={() => { setSpeed(v); setPaused(false); }}>{v}×</button>)}
          </div>
        </Grupo>
        <div className="chave" aria-label="Legenda">
          <span><i style={{ background: '#ff3b30' }} />parado</span><span><i style={{ background: '#f4f1e6' }} />andando</span>
          <span><i style={{ background: '#e8b923' }} />ônibus</span><span><i style={{ background: '#57e1c8' }} />bicicleta</span>
          <span><i style={{ background: '#ffc93c' }} />pedestre</span><span><i className="anel" />maior fila agora</span>
        </div>
      </div>
      </div>

      <section className="secao aovivo">
        <div className="secao-cab">
          <h2>Agora, nas duas cidades</h2>
        </div>
        <div className="grade-vivo">
          <article className="cartao c-grafico">
            <div className="cartao-cab">
              <h3>{foco ? foco.nome : 'Carros parados no centro'}</h3>
              {foco && <button type="button" className="limpar" onClick={verCidade}>Centro inteiro</button>}
            </div>
            <Chart info={tickInfo} right="Onda Verde" regiao={!!foco} />
          </article>
          <article className="cartao c-pontos">
            <div className="cartao-cab"><h3>Onde há trânsito agora</h3><span className="nota">parados no último minuto</span></div>
            <ol className="pontos">
              {piores.map(p => {
                const m = Math.max(1, ...piores.map(q => Math.max(q.a, q.b)));
                return (
                  <li key={p.id}>
                    <button type="button" aria-pressed={foco?.id === p.id} onClick={() => irPara(p.id, p.nome)}>
                      <span className="pt-nome">{p.nome}</span>
                      <span className="pt-barras"><i className="hoje" style={{ width: `${(p.a / m) * 100}%` }} /><i className="ia" style={{ width: `${(p.b / m) * 100}%` }} /></span>
                      <span className="pt-num"><b className="t-hoje">{p.a}</b><b className="t-ia">{p.b}</b></span>
                    </button>
                  </li>
                );
              })}
              {!piores.length && <li className="nota">Sem fila no momento.</li>}
            </ol>
          </article>
          <article className="cartao c-placar">
            <div className="cartao-cab"><h3>Nesta simulação</h3><span className="legenda-mini"><i className="hoje" />Hoje <i className="ia" />Onda Verde</span></div>
            <Scoreboard info={tickInfo} />
          </article>
        </div>
      </section>

      <Stalled results={results} />

      <Negocio results={results} />

      <section className="secao como">
        <div className="secao-cab">
          <h2>Como funciona em cada cruzamento</h2>
        </div>
        <ol className="etapas">
          <li><span className="etapa-tag">Câmera</span><h3>Conta quem está esperando</h3><p>Uma ESP32-CAM por cruzamento enxerga 50 m de cada via. O YOLO, treinado com a cidade 3D e imagens reais, acha {results?.deteccao?.detCar ? Math.round(results.deteccao.detCar * 100) : 88}% dos carros e {results?.deteccao?.detPed ? Math.round(results.deteccao.detPed * 100) : 75}% dos pedestres.</p></li>
          <li><span className="etapa-tag">Semáforo</span><h3>Uma IA decide a cada segundo</h3><p>Um agente de reforço, o mesmo nos 197 semáforos, olha as contagens de cada lado e decide se mantém ou troca o verde. Aprendeu sozinho, em simulação, só com a meta de deixar menos gente parada. Amarelo, vermelho geral e verde mínimo de 5 s são travas fixas.</p></li>
          <li><span className="etapa-tag">Central</span><h3>Acompanha e responde</h3><p>Contagens e decisões vão para o banco. Câmera sem sinal por mais de 30 s faz o cruzamento voltar ao tempo fixo. O operador pergunta em português e só consulta, nunca comanda o semáforo.</p></li>
        </ol>
        <div className="grade-como">
          <article className="cartao terminal">
            <div className="cartao-cab"><h3>Saída do ESP32-CAM</h3><span className="nota">semáforo selecionado</span></div>
            <div className="cmd" aria-live="off">{cmd.map((l, i) => <div key={i} className={l.cls}>{l.t ? <><span className="t">{l.t}</span> {l.text} <span className="p">→ {l.dec}</span></> : l.text}</div>)}</div>
          </article>
          <article className="cartao"><Operator /></article>
        </div>
      </section>

      <footer className="rodape">
        <span>Onda Verde SP</span>
        <span>Mapa: <a href="https://www.openstreetmap.org/copyright">© colaboradores do OpenStreetMap</a>, licença ODbL. Semáforos e alturas de prédio vêm do mapa e podem ter lacunas. A demanda é estimada; ainda não vem de contagem real.</span>
      </footer>
    </div>
  );
}

function Grupo({ titulo, children }) {
  return <div className="grupo"><div className="lab">{titulo}</div>{children}</div>;
}

function Seg({ label, value, set, options }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, t]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => set(v)}>{t}</button>)}
    </div>
  );
}

function CabineHud({ chegada, onNova, onSair, onCheia, onPausar, onVel }) {
  const valor = (lado, campo) => (chegada?.[lado] ? `${chegada[lado][campo]} s` : 'a caminho…');
  return (
    <div className="cabhud">
      <div id="cab-luz" aria-hidden="true" />
      <div className="c-via"><small>Trafegando em</small><b id="cab-via">—</b><span id="cab-rota" /></div>
      <div className="c-sinal">
        <div className="lampadas" id="cab-lampadas"><i /><i /><i /></div>
        <div><small>Próximo semáforo</small><b id="cab-distancia">—</b></div>
      </div>
      <div className="c-tempo"><small>Tempo de viagem</small><b id="cab-tempo">00:00</b></div>
      <div className="c-aviso" id="cab-aviso" role="status" />
      <div className="c-painel">
        <div><b id="cab-kmh">0</b><small>km/h simulados</small></div>
        <div><b id="cab-abertos">0</b><small>sinais abriram</small></div>
        <div><b id="cab-cruzados">0</b><small>sinais cruzados</small></div>
        <div><b id="cab-paradas">0</b><small>paradas</small></div>
      </div>
      <div className="c-controles" role="group" aria-label="Controles da viagem">
        <button type="button" id="cab-pausar" onClick={onPausar}>Pausar</button>
        {[1, 2, 4].map(v => <button key={v} type="button" data-vel={v} onClick={() => onVel(v)}>{v}×</button>)}
        <button type="button" onClick={onNova}>Novo trajeto</button>
        <button type="button" onClick={onCheia}>Tela cheia</button>
        <button type="button" className="c-sair" onClick={onSair}>Sair</button>
      </div>
      {chegada && (
        <section className="c-cartao">
          <h2>Chegou</h2>
          <table>
            <thead><tr><th /><th>Onda Verde</th><th>Tempo fixo</th></tr></thead>
            <tbody>
              <tr><th>Tempo de viagem</th><td>{valor('proposta', 'tempo')}</td><td>{valor('fixo', 'tempo')}</td></tr>
              <tr><th>Tempo parada</th><td>{valor('proposta', 'parado')}</td><td>{valor('fixo', 'parado')}</td></tr>
            </tbody>
          </table>
          <p>Uma rodada simulada, neste trajeto sorteado. Não é a média da cidade.</p>
          <div className="c-acoes">
            <button type="button" className="cta" onClick={onNova}>Novo trajeto</button>
            <button type="button" onClick={onSair}>Voltar à cidade</button>
          </div>
        </section>
      )}
    </div>
  );
}

function selecionar(c, id, setCmd) {
  c.selected = id; c.lines = []; c.logT = -99; c.city.select(id); setCmd([]);
}

function amostrar(c) {
  const t = c.sims[0].t;
  if (t - c.amostraT >= 5) { c.amostraT = t; c.focoDados.amostrar(c.sims); }
}

function publish(c, setInfo, foco, setPiores, setCorrida, forcar) {
  const [a, b] = c.sims;
  const stat = s => `${milhar(s.carsNow)} carros · ${milhar(s.peds.length)} pedestres`;
  const serie = foco ? c.focoDados.serie(foco.id) : { a: a.series, b: b.series };
  setInfo({
    a: a.summary(), b: b.summary(), statA: stat(a), statB: stat(b), clock: a.clockNow(),
    paradosA: a.carsStopped, paradosB: b.carsStopped,    seriesA: serie.a.slice(), seriesB: serie.b.slice(),
    minuto: { a: mediaFim(serie.a, 12), b: mediaFim(serie.b, 12) },
  });
  // A lista muda a cada poucos segundos, para não fugir do clique durante a apresentação.
  c.publicados++;
  if (forcar || c.publicados % 6 === 1) { const lista = c.focoDados.piores(5); setPiores(lista); c.city.setHot(lista); }
  const k = c.ultimaCorrida;
  if (k) {
    const txt = (v, s) => (v.t1 != null ? `chegou em ${Math.round(v.t1 - v.t0)} s` : `a caminho, ${Math.round(s.t - v.t0)} s`);
    setCorrida({ rota: `${k.rota.de} → ${k.rota.para} · ${k.rota.sinais} semáforos`, a: txt(k.a, a), b: txt(k.b, b) });
  }
}

function logLine(c, setCmd) {
  const sim = c.sims[1], st = sim.nodeSt[c.selected], ob = st.obs, nd = c.net.nodes[c.selected];
  if (sim.t - c.logT < 2 || !ob.action) return;
  const ph = st.phase === 0 ? 'A' : 'B', oth = st.phase === 0 ? 'B' : 'A';
  const dec = ob.action === 'ambulância' ? 'abre para ambulância' : st.st === 0 ? `mantém ${ph}` : `troca ${ph}→${st.st === 1 ? oth : ph}`;
  const text = `carros A=${ob.cars[0]} B=${ob.cars[1]} · bici ${ob.bikes[0]}/${ob.bikes[1]} · ped ${ob.peds[0]}/${ob.peds[1]} · pressão ${ob.press[0].toFixed(1)}/${ob.press[1].toFixed(1)}`;
  if (text === c.lastLog && sim.t - c.logT < 10) return;
  c.lastLog = text; c.logT = sim.t;
  c.lines.push({ t: clock(sim.clockNow()), text, dec });
  if (c.lines.length > 11) c.lines.shift();
  const axis = ax => {
    const count = {};
    for (const lid of nd.inL[ax]) { const t = c.net.links[lid].name; if (t) count[t] = (count[t] || 0) + 1; }
    const top = Object.keys(count).sort((x, y) => count[y] - count[x])[0];
    return top ? shortName(top) : 'via local';
  };
  setCmd([
    { cls: 'p', text: `C:\\onda-verde> python tools\\esp32cam_sim.py --camera cam-${nd.id}` },
    { text: `A = ${axis(0)} · B = ${axis(1)}` },
    ...c.lines,
  ]);
}
