// Junta medições e métricas dos modelos em data/results.json, que a página exibe.
// Assim a página nunca mostra número digitado à mão. Uso: node src/tools/collect_results.js
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', '..', 'data');
const lerSe = f => (fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) : null);
const med = lerSe('medicoes.json'), medReal = lerSe('medicoes_real.json'), videoAntigo = lerSe('yolo/video_real_so_cidade.json'), yolo = lerSe('yolo/metricas.json'), video = lerSe('yolo/video_real.json'), lstm = lerSe('lstm_metricas.json'), ppo = lerSe('ppo_historico.json');
if (!med) { console.error('Rode bench.js antes.'); process.exit(1); }
const f = (v, d = 0) => v.toFixed(d).replace('.', ',');
const pct = (a, b) => { if (!(a > 0)) return '—'; const p = Math.round(((b - a) / a) * 100); return (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p) + '%'; };
const NOME = { calibrado: "Fixo calibrado", genetico: "Fixo genético", regra: "Regra", agente: "Agente" };
const base = med.controles.includes('genetico') ? 'genetico' : 'calibrado';
const LINHAS = [['Viagem de carro', 'avgTravel', 0, ' s'], ['Parado por viagem', 'avgStopped', 1, ' s'], ['Paradas por viagem', 'avgStops', 1, ''], ['Espera do pedestre', 'pedWait', 1, ' s'], ['Bicicleta parada', 'bikeWait', 0, ' s'], ['Verde vazio', 'wastePct', 1, '%'], ['Combustível parado', 'fuelL', 1, ' L'], ['Desistiram no travamento', 'gaveUp', 0, '']];
const columns = [];
for (const sc of ['pico', 'livre']) for (const c of med.controles) columns.push(`${sc === 'pico' ? 'Pico' : 'Livre'}: ${NOME[c]}`);
const rows = LINHAS.map(([nome, chave, d, u]) => {
  const r = [nome];
  for (const sc of ['pico', 'livre']) for (const c of med.controles) {
    const v = med.media[`${sc}/${c}`][chave], b = med.media[`${sc}/${base}`][chave];
    r.push(`${f(v, d)}${u}` + (c === base ? '' : ` (${pct(b, v)})`));
  }
  return r;
});
const models = [];
if (yolo) {
  const pc = yolo.por_classe;
  const g = video && video.gabarito;
  const ga = videoAntigo && videoAntigo.gabarito;
  const real = g
    ? `Em vídeo real de um cruzamento, com contagem à mão de ${g.total.carro} carros e ${g.total.pedestre} pedestres, achou ${g.total_nosso.carro} carros e ${g.total_nosso.pedestre} pedestres; o modelo pré-treinado achou ${g.total_coco.carro} e ${g.total_coco.pedestre}${ga ? `, e o nosso treinado só com a cidade 3D achou ${ga.total_nosso.carro} e ${ga.total_nosso.pedestre}` : ''}. Pedestres ainda são o ponto fraco.`
    : `Em uma foto real de exemplo achou ${yolo.imagem_real.nosso_modelo} objetos, contra ${yolo.imagem_real.pre_treinado_coco} do modelo pré-treinado.`;
  const coco = yolo.real_coco ? ` Em imagens reais do COCO, mAP50 de ${f(yolo.real_coco.map50, 2)}.` : '';
  models.push({ kind: 'Visão', name: `YOLO: mAP50 ${f(yolo.map50, 2)}`, text: `Treinado com a cidade 3D e imagens reais. Na cidade, recall de ${Math.round(pc.carro.recall * 100)}% em carros e ${Math.round(pc.pedestre.recall * 100)}% em pedestres.${coco} ${real}` });
}
if (med.media['pico/agente']) {
  const ag = med.media['pico/agente'], re = med.media['pico/regra'], ge = med.media['pico/genetico'];
  const hist = (ppo && ppo.historico) || [];
  const nota = r => r.parado + 0.02 * r.viagem + r.noite_parado + 0.2 * r.noite_bici;
  const salvo = hist.length ? hist.reduce((a, b) => (nota(b) < nota(a) ? b : a)) : null;
  const quando = salvo ? ` O modelo usado é o de ${Math.round(salvo.segundos / 60)} min de treino, o melhor na validação.` : '';
  const segundos = (lerSe('policy.json') || {}).every || 1;
  models.push({ kind: 'Reforço', name: `Agente PPO: ${f(ag.avgStopped, 1)} s parado`, text: `Um só modelo para os 197 semáforos, decidindo a cada ${segundos} s. Aprendeu do zero, só com as contagens da câmera e a recompensa de menos gente parada: não viu a regra de pressão. No pico, fica ${pct(ge.avgStopped, ag.avgStopped)} em relação ao tempo fixo otimizado (${f(ge.avgStopped, 1)} s); a regra de pressão, escrita por nós, chega a ${f(re.avgStopped, 1)} s.${quando}` });
}
if (lstm) models.push({ kind: 'Previsão', name: `LSTM: erro de ${f(lstm.lstm.mae, 1)} veículos`, text: `Erro médio a cada 5 minutos por eixo em ${lstm.dias_teste} dias não vistos. Repetir os últimos 5 minutos erra ${f(lstm.igual_ultimos_5min.mae, 1)}; regressão linear erra ${f(lstm.regressao_linear.mae, 1)}.` });
const evTxt = fs.existsSync(path.join(dir, 'eventos.log')) ? fs.readFileSync(path.join(dir, 'eventos.log'), 'utf8') : '';
const ev = (cena, modo) => { const m = evTxt.match(new RegExp(String.raw`${cena}\s+${modo}\s+parado ([\d.]+)s viagem (\d+)s ônibus (\d+)s ambulância (\d+)s \(parada ([\d.]+)s`)); return m ? m.slice(1).map(Number) : null; };
// Situações medidas com o controle padrão da página: o agente, se houver, senão a regra.
const modoP = med.media['pico/agente'] && ev('normal', 'rl') ? 'rl' : 'ia';
const [nf, ni, of, oi, cf, ci] = [ev('normal', 'fixed'), ev('normal', modoP), ev('ônibus', 'fixed'), ev('ônibus', modoP), ev('chuva', 'fixed'), ev('chuva', modoP)];
if (nf && ni) models.push({ kind: 'Situação', name: `Ambulância: ${nf[3]} → ${ni[3]} s`, text: `Da Paulista à Sé, com ${modoP === 'rl' ? 'o agente' : 'a regra de pressão'} abrindo o caminho. Tempo parado em sinal cai de ${f(nf[4], 1)} s para ${f(ni[4], 1)} s. Mede só o sinal: ela não fura vermelho em nenhum lado.` });
if (of && oi) models.push({ kind: 'Situação', name: `Ônibus: ${of[2]} → ${oi[2]} s`, text: `Viagem atravessando o centro, incluindo paradas nos pontos. ${modoP === 'rl' ? 'O agente não dá peso extra ao ônibus: o ganho vem do trânsito mais fluido.' : 'A regra dá peso extra ao ônibus.'}` });
if (cf && ci) models.push({ kind: 'Situação', name: `Chuva: ${f(cf[0], 1)} → ${f(ci[0], 1)} s parado`, text: 'Com carros mais lentos e câmera enxergando pior. O comparativo é do pico, em uma hora medida.' });
const detec = med.deteccao && med.deteccao.detCar ? `A câmera simulada usa o recall medido do YOLO (carros ${Math.round(med.deteccao.detCar * 100)}%, pedestres ${Math.round(med.deteccao.detPed * 100)}%).` : 'A câmera simulada enxerga 92% dos veículos e 85% dos pedestres.';
const prop = med.media['pico/agente'] ? 'agente' : 'regra';
let cameraReal = '';
if (medReal && medReal.deteccao && medReal.media[`pico/${prop}`]) {
  const r = medReal.media[`pico/${prop}`], b = medReal.media[`pico/${base}`];
  cameraReal = ` Com a câmera enxergando como em imagens reais (carros ${Math.round(medReal.deteccao.detCar * 100)}%, pedestres ${Math.round(medReal.deteccao.detPed * 100)}%), o tempo parado ${prop === 'agente' ? 'do agente' : 'da regra'} no pico fica em ${f(r.avgStopped, 1)} s (${pct(b.avgStopped, r.avgStopped)}).`;
}
// Os números de destaque comparam o controle padrão da página (o agente, se houver) com o tempo fixo otimizado pelo genético.
const kpis = [];
const pb = med.media[`pico/${base}`], pr = med.media[`pico/${prop}`], lb = med.media[`livre/${base}`], lr = med.media[`livre/${prop}`];
if (pb && pr) {
  kpis.push({ id: 'parado', titulo: 'Tempo parado por viagem', de: `${f(pb.avgStopped, 1)} s`, para: `${f(pr.avgStopped, 1)} s`, delta: pct(pb.avgStopped, pr.avgStopped), contexto: 'Pico, das 17h às 20h' });
  // Horas de carro: diferença na viagem média vezes as viagens concluídas nas 3 horas de pico.
  const horas = ((pb.avgTravel - pr.avgTravel) * pr.tripsDone) / 3600;
  kpis.push({ id: 'horas', titulo: 'Horas de carro a menos por pico', de: `${f(pb.avgTravel)} s`, para: `${f(pr.avgTravel)} s`, delta: `${f(horas)} h`, contexto: `Viagem média ${pct(pb.avgTravel, pr.avgTravel)}, em ${f(pr.tripsDone).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} viagens` });
  kpis.push({ id: 'pedestre', titulo: 'Espera do pedestre', de: `${f(pb.pedWait, 1)} s`, para: `${f(pr.pedWait, 1)} s`, delta: pct(pb.pedWait, pr.pedWait), contexto: 'Na faixa, até abrir para ele' });
  kpis.push({ id: 'co2', titulo: 'CO₂ com motor parado', de: `${f(pb.co2kg)} kg`, para: `${f(pr.co2kg)} kg`, delta: pct(pb.co2kg, pr.co2kg), contexto: `${f(pb.fuelL, 1)} → ${f(pr.fuelL, 1)} L de combustível` });
}
if (nf && ni) kpis.push({ id: 'ambulancia', titulo: 'Ambulância da Paulista à Sé', de: `${nf[3]} s`, para: `${ni[3]} s`, delta: pct(nf[3], ni[3]), contexto: `Parada em sinal: ${f(nf[4], 1)} → ${f(ni[4], 1)} s` });
if (lb && lr) kpis.push({ id: 'madrugada', titulo: 'Parado de madrugada', de: `${f(lb.avgStopped, 1)} s`, para: `${f(lr.avgStopped, 1)} s`, delta: pct(lb.avgStopped, lr.avgStopped), contexto: 'Às 03h, com a rua vazia' });

// Tabela por cenário, com valor e variação separados para a página formatar.
const cenarios = ['pico', 'livre'].map(sc => ({
  id: sc, nome: sc === 'pico' ? 'Pico · 17h às 20h' : 'Madrugada · 03h',
  colunas: med.controles.map(c => ({ id: c, nome: NOME[c], base: c === base })),
  linhas: LINHAS.map(([nome, chave, d, u]) => ({
    nome,
    valores: med.controles.map(c => {
      const v = med.media[`${sc}/${c}`][chave], b = med.media[`${sc}/${base}`][chave];
      // Base abaixo de 1 (desistências quase zero no fixo genético) daria percentuais sem sentido.
      return { v: `${f(v, d)}${u}`, d: c === base || b < 1 ? null : pct(b, v) };
    }),
  })),
}));

const results = {
  note: `Média de ${med.sementes} sementes que nenhum treino viu, mesma demanda em todos. Pico: 17h às 20h. Livre: 1 hora às 03h. Percentuais em relação ao ${NOME[base].toLowerCase()}. ${detec}${cameraReal} Combustível conta só o motor em marcha lenta, a 0,6 L/h.`,
  resumo: `${prop === 'agente' ? 'Agente que aprendeu sozinho' : 'Regra de pressão'} contra o ${base === 'genetico' ? 'tempo fixo otimizado pelo algoritmo genético' : 'tempo fixo calibrado'}. Média de ${med.sementes} sementes que nenhum treino viu, mesma demanda nos dois.`,
  proposta: prop, kpis, cenarios, table: { columns, rows }, models, deteccao: med.deteccao || {},
};
fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(results, null, 1));
console.log(JSON.stringify(results, null, 1));
