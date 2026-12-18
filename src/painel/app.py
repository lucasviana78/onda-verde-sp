"""Painel dos treinos: o que cada modelo aprendeu e quanto isso rendeu na medição final.

Só lê arquivos de data/ (montada em /data no Docker). Não treina nem roda a simulação.
    docker compose up -d --build painel    ->  http://localhost:8501
"""
import json
import os
import re
from pathlib import Path

import altair as alt
import pandas as pd
import streamlit as st

DADOS = Path(os.environ['DADOS']) if 'DADOS' in os.environ else Path(__file__).resolve().parents[2] / 'data'
HOJE, IA, REGRA, NEUTRO = '#e8603c', '#2ba596', '#8a8f93', '#5b6266'
VERDE = '#3ee07a'

st.set_page_config(page_title='Onda Verde · Painel dos treinos', page_icon='🚦', layout='wide')
st.markdown("""<style>
  .block-container { padding-top: 2.2rem; max-width: 1400px; }
  h1, h2, h3 { font-weight: 400 !important; letter-spacing: -.01em; }
  [data-testid="stMetricValue"] { font-weight: 300; }
  .nota { color: #9aa0a3; font-size: .92rem; }
</style>""", unsafe_allow_html=True)


def ler(nome):
    return json.loads((DADOS / nome).read_text(encoding='utf-8'))


def br(v, d=1):
    return f'{v:,.{d}f}'.replace(',', 'X').replace('.', ',').replace('X', '.')


def nota(texto):
    st.markdown(f'<p class="nota">{texto}</p>', unsafe_allow_html=True)


def pct(novo, antigo):
    return 100 * (novo / antigo - 1)


def metrica(col, rotulo, valor, ganho=None, contexto=None):
    """Queda aparece como seta verde para baixo; o contexto vai como legenda, sem seta."""
    col.metric(rotulo, valor, None if ganho is None else f"{ganho:.0f}%".replace('.', ','), delta_color='inverse')
    if contexto:
        col.caption(contexto)


def barras_pareadas(df, x, y, cor, ordem_cor, cores, titulo, altura=260, fmt='.1f'):
    """Barras agrupadas com o valor escrito na ponta, mesma escala para todos os grupos."""
    base = alt.Chart(df, title=titulo).encode(
        y=alt.Y(f'{y}:N', title=None, sort=None, axis=alt.Axis(labelLimit=220)),
        yOffset=alt.YOffset(f'{cor}:N', sort=ordem_cor),
        x=alt.X(f'{x}:Q', title=None),
        color=alt.Color(f'{cor}:N', sort=ordem_cor, scale=alt.Scale(domain=ordem_cor, range=cores), legend=alt.Legend(orient='top', title=None, labelLimit=260)),
        tooltip=[y, cor, alt.Tooltip('rot:N', title=x)],
    )
    casas = int(fmt[1]) if fmt[1:2].isdigit() else 1
    base = base.transform_calculate(rot=f"replace(format(datum['{x}'], '.{casas}f'), '.', ',')")
    return (base.mark_bar(cornerRadiusEnd=3, height={'band': .8}) + base.mark_text(align='left', dx=4, color='#c9cdd0').encode(text='rot:N')).properties(height=altura)


res, med, real = ler('results.json'), ler('medicoes.json')['media'], ler('medicoes_real.json')['media']
kpi = {k['id']: k for k in res['kpis']}

st.title('Onda Verde SP · Painel dos treinos')
nota('Cada aba mostra uma técnica do projeto: com que dados treinou, como foi medida e o que entregou. '
     'Tudo vem de <code>data/</code>; a demanda de trânsito é simulada e o mapa é real (OpenStreetMap).')

abas = st.tabs(['Resumo', 'Visão computacional', 'Aprendizado por reforço', 'Previsão de fluxo', 'Algoritmo genético', 'Medição final'])

# ----------------------------------------------------------------------------- Resumo
with abas[0]:
    c = st.columns(4)
    metrica(c[0], 'Tempo parado por viagem, pico', f"{br(med['pico/agente']['avgStopped'])} s", pct(med['pico/agente']['avgStopped'], med['pico/genetico']['avgStopped']), 'contra o tempo fixo otimizado')
    metrica(c[1], 'Espera do pedestre', f"{br(med['pico/agente']['pedWait'])} s", pct(med['pico/agente']['pedWait'], med['pico/genetico']['pedWait']), 'até abrir para ele')
    metrica(c[2], 'Com a câmera de imagens reais', f"{br(real['pico/agente']['avgStopped'])} s", pct(real['pico/agente']['avgStopped'], real['pico/genetico']['avgStopped']), 'recall de 57% em carros e 55% em pedestres')
    metrica(c[3], 'Horas de carro a menos por pico', kpi['horas']['delta'], contexto=kpi['horas']['contexto'])
    st.subheader('As técnicas e o papel de cada uma')
    yolo, lstm = ler('yolo/metricas.json'), ler('lstm_metricas.json')
    tecnicas = pd.DataFrame([
        ('Visão computacional', 'YOLOv8n', 'Cidade 3D + COCO', f"mAP50 {br(yolo['map50'], 2)} na cidade · {br(yolo['real_coco']['map50'], 2)} em imagens reais", 'Conta quem espera em cada via'),
        ('Aprendizado por reforço', 'PPO, uma rede para os 197 semáforos', 'Simulação do centro', f"{br(med['pico/agente']['avgStopped'])} s parado no pico ({kpi['parado']['delta']})", 'Decide manter ou trocar o verde a cada segundo'),
        ('Rede recorrente', 'LSTM', '12 dias simulados de fluxo', f"erro de {br(lstm['lstm']['mae'], 2)} veículos a cada 5 min", 'Previsão de fluxo, à parte da decisão'),
        ('Otimização', 'Algoritmo genético', 'Simulação do centro', f"fixo de {br(med['pico/calibrado']['avgStopped'])} s para {br(med['pico/genetico']['avgStopped'])} s parado", 'Melhor tempo fixo, para a comparação ser justa'),
        ('IA generativa', 'Claude, só com ferramentas de leitura', 'Banco de eventos', 'Respostas conferidas com o banco; pedidos de comando recusados', 'Operador que explica as decisões'),
    ], columns=['Técnica', 'Modelo', 'Treinou com', 'Resultado medido', 'Papel'])
    st.dataframe(tecnicas, hide_index=True, use_container_width=True)
    nota('Medição oficial: 5 sementes que nenhum treino viu, 3 horas de pico (17h às 20h), mesma demanda em todos os controles. '
         'O tempo fixo de referência é o melhor plano encontrado pelo genético, não o plano real da CET.')

# ----------------------------------------------------------------------------- YOLO
with abas[1]:
    yolo, video, so_cidade = ler('yolo/metricas.json'), ler('yolo/video_real.json')['gabarito'], ler('yolo/video_real_so_cidade.json')['gabarito']
    classes = {'carro': 'Carro', 'onibus': 'Ônibus', 'bici': 'Bicicleta', 'pedestre': 'Pedestre'}
    c = st.columns(3)
    metrica(c[0], 'mAP50 na cidade 3D', br(yolo['map50'], 2), contexto='imagens fora do treino')
    metrica(c[1], 'mAP50 em imagens reais (COCO)', br(yolo['real_coco']['map50'], 2), contexto='era 0,00 treinando só com a cidade')
    metrica(c[2], 'Carros achados no vídeo real', f"{video['total_nosso']['carro']} de {video['total']['carro']}", contexto=f"pedestres: {video['total_nosso']['pedestre']} de {video['total']['pedestre']}")
    esq, dir_ = st.columns(2)
    linhas = []
    for k, n in classes.items():
        linhas += [{'Classe': n, 'Onde': 'Cidade 3D', 'Recall': yolo['por_classe'][k]['recall'] * 100},
                   {'Classe': n, 'Onde': 'Imagens reais (COCO)', 'Recall': yolo['real_coco']['por_classe'][k]['recall'] * 100}]
    esq.altair_chart(barras_pareadas(pd.DataFrame(linhas), 'Recall', 'Classe', 'Onde', ['Cidade 3D', 'Imagens reais (COCO)'], [IA, HOJE], 'Recall por classe (%): quanto de cada classe o modelo encontra', fmt='.0f'), use_container_width=True)
    linhas = []
    for k, n in classes.items():
        linhas += [{'Classe': n, 'Contagem': 'Contagem à mão', 'Objetos': video['total'][k]},
                   {'Classe': n, 'Contagem': 'Treinado só com a cidade', 'Objetos': so_cidade['total_nosso'][k]},
                   {'Classe': n, 'Contagem': 'Pré-treinado COCO', 'Objetos': video['total_coco'][k]},
                   {'Classe': n, 'Contagem': 'Nosso, cidade + COCO', 'Objetos': video['total_nosso'][k]}]
    ordem = ['Contagem à mão', 'Treinado só com a cidade', 'Pré-treinado COCO', 'Nosso, cidade + COCO']
    dir_.altair_chart(barras_pareadas(pd.DataFrame(linhas), 'Objetos', 'Classe', 'Contagem', ordem, ['#c9cdd0', NEUTRO, HOJE, IA], 'Vídeo real de um cruzamento em Montreal: objetos em 11 quadros', altura=340, fmt='.0f'), use_container_width=True)
    nota('Treinar só com imagens da cidade 3D deu mAP alto na própria cidade e quase nada em imagem real (2 de 64 carros no vídeo). '
         'Juntar 6.000 imagens reais do COCO às 2.625 da cidade resolveu os carros. Pedestres seguem como o ponto fraco. '
         'O vídeo, de Thomas1313 (CC BY-SA 4.0), ficou fora do treino e da escolha do modelo.')
    st.subheader('O que a câmera vê na cidade 3D')
    imagens = sorted((DADOS / 'yolo' / 'images' / 'val').glob('*.jpg'))[:4]
    if imagens:
        for col, img in zip(st.columns(len(imagens)), imagens):
            col.image(str(img), use_column_width=True)
        nota('Imagens de validação geradas pela própria cidade 3D, do ponto de vista da câmera no poste.')

# ----------------------------------------------------------------------------- PPO
with abas[2]:
    ppo = ler('ppo_historico.json')
    h = pd.DataFrame(ppo['historico']).assign(minutos=lambda d: d.segundos / 60)
    usado = h.iloc[(h.minutos - 44).abs().argmin()]
    c = st.columns(3)
    metrica(c[0], 'Primeira validação', f"{br(h.parado.iloc[0])} s", contexto=f"aos {br(h.minutos.iloc[0], 0)} min de treino")
    metrica(c[1], 'Modelo usado', f"{br(usado.parado)} s", contexto=f"aos {br(usado.minutos, 0)} min · a regra de pressão fica em {br(ppo['regra']['parado'])} s")
    metrica(c[2], 'Na medição oficial, pico', f"{br(med['pico/agente']['avgStopped'])} s", pct(med['pico/agente']['avgStopped'], med['pico/genetico']['avgStopped']), 'contra o tempo fixo otimizado')
    linha = alt.Chart(h).mark_line(color=IA, strokeWidth=2.5).encode(
        x=alt.X('minutos:Q', title='Minutos de treino'), y=alt.Y('parado:Q', title='Parado por viagem na validação (s)', scale=alt.Scale(domain=[0, 40])),
        tooltip=[alt.Tooltip('minutos:Q', format='.0f', title='minutos'), alt.Tooltip('parado:Q', format='.1f', title='parado (s)'), alt.Tooltip('pedestre:Q', format='.1f', title='pedestre (s)')])
    regra = alt.Chart(pd.DataFrame({'y': [ppo['regra']['parado']], 't': [f"regra de pressão, {br(ppo['regra']['parado'])} s"]})).encode(y='y:Q')
    ponto = alt.Chart(pd.DataFrame([usado])).mark_point(size=160, filled=True, color=VERDE).encode(x='minutos:Q', y='parado:Q')
    st.altair_chart((linha + regra.mark_rule(color=REGRA, strokeDash=[6, 4]) + regra.mark_text(align='right', dy=-8, color=REGRA).encode(x=alt.value(1150), text='t:N') + ponto)
                    .properties(height=320, title='Validação durante o treino: o agente começou do zero, sem ver a regra'), use_container_width=True)
    nota('O agente é uma rede 96-96-2 compartilhada pelos 197 semáforos, treinada com PPO em 10 cidades em paralelo, 3 horas em CPU. '
         'Ele vê só as contagens da câmera, a idade da espera e o estado do sinal; a recompensa é menos gente parada no cruzamento. '
         'Empatou com a regra aos 44 minutos e depois piorou, porque a taxa de aprendizado ficou fixa: o treino guarda só o melhor modelo.')
    st.subheader('Agente contra a regra escrita por nós e contra o tempo fixo')
    medidas = [('Parado por viagem (s)', 'avgStopped'), ('Espera do pedestre (s)', 'pedWait'), ('Bicicleta parada (s)', 'bikeWait'), ('Verde vazio (%)', 'wastePct')]
    linhas = []
    for nome, campo in medidas:
        for ctrl, rot in (('genetico', 'Tempo fixo otimizado'), ('regra', 'Regra de pressão'), ('agente', 'Agente PPO')):
            linhas.append({'Medida': nome, 'Controle': rot, 'Valor': med[f'pico/{ctrl}'][campo]})
    st.altair_chart(barras_pareadas(pd.DataFrame(linhas), 'Valor', 'Medida', 'Controle', ['Tempo fixo otimizado', 'Regra de pressão', 'Agente PPO'], [HOJE, REGRA, IA], 'Pico, média de 5 sementes', altura=340), use_container_width=True)

# ----------------------------------------------------------------------------- LSTM
with abas[3]:
    lstm = ler('lstm_metricas.json')
    epocas = [tuple(map(float, m.groups())) for m in re.finditer(r'época (\d+): treino ([\d.]+), validação ([\d.]+)', (DADOS / 'lstm.log').read_text(encoding='utf-8'))]
    c = st.columns(3)
    metrica(c[0], 'LSTM', f"{br(lstm['lstm']['mae'], 2)} veículos", pct(lstm['lstm']['mae'], lstm['igual_ultimos_5min']['mae']), 'contra repetir os últimos 5 min')
    metrica(c[1], 'Regressão linear', f"{br(lstm['regressao_linear']['mae'], 2)} veículos", contexto='erro médio a cada 5 min')
    metrica(c[2], 'Repetir os últimos 5 min', f"{br(lstm['igual_ultimos_5min']['mae'], 2)} veículos", contexto='referência mais simples')
    esq, dir_ = st.columns(2)
    if epocas:
        e = pd.DataFrame(epocas, columns=['época', 'Treino', 'Validação']).melt('época', var_name='Conjunto', value_name='Perda')
        esq.altair_chart(alt.Chart(e, title='Perda por época (erro quadrático, fluxo normalizado)').mark_line(point=True).encode(
            x=alt.X('época:Q', title='Época'), y=alt.Y('Perda:Q', title=None, scale=alt.Scale(zero=False), axis=alt.Axis(labelExpr="replace(datum.label, '.', ',')")),
            color=alt.Color('Conjunto:N', scale=alt.Scale(domain=['Treino', 'Validação'], range=[NEUTRO, IA]), legend=alt.Legend(orient='top', title=None))).properties(height=300), use_container_width=True)
    m = pd.DataFrame([('Repetir os últimos 5 min', lstm['igual_ultimos_5min']['mae']), ('Regressão linear', lstm['regressao_linear']['mae']), ('LSTM', lstm['lstm']['mae'])], columns=['Modelo', 'Erro'])
    dir_.altair_chart(alt.Chart(m, title=f"Erro médio em {lstm['dias_teste']} dias nunca vistos (veículos)").mark_bar(cornerRadiusEnd=3).encode(
        y=alt.Y('Modelo:N', sort=None, title=None, axis=alt.Axis(labelLimit=220)), x=alt.X('Erro:Q', title=None, axis=alt.Axis(labelExpr="replace(datum.label, '.', ',')")),
        color=alt.Color('Modelo:N', scale=alt.Scale(domain=list(m.Modelo), range=[NEUTRO, REGRA, IA]), legend=None)).properties(height=300), use_container_width=True)
    nota(f"Treino com {lstm['dias_treino']} dias simulados e teste com {lstm['dias_teste']} dias que o modelo nunca viu, em janelas de 5 minutos por eixo de cada semáforo. "
         'A LSTM ganha de repetir o último valor, mas só empata com a regressão linear: por isso fica como previsão à parte e não entra na decisão do agente.')

# ----------------------------------------------------------------------------- Genético
with abas[4]:
    ger = [tuple(map(float, m.groups())) for m in re.finditer(r'geração (\d+): melhor (\d+) · plano calibrado (\d+) · ganho ([\d.]+)%', (DADOS / 'ga.log').read_text(encoding='utf-8'))]
    c = st.columns(3)
    metrica(c[0], 'Fixo calibrado pelo fluxo', f"{br(med['pico/calibrado']['avgStopped'])} s", contexto='parado por viagem no pico')
    metrica(c[1], 'Fixo otimizado pelo genético', f"{br(med['pico/genetico']['avgStopped'])} s", pct(med['pico/genetico']['avgStopped'], med['pico/calibrado']['avgStopped']), 'contra o calibrado')
    metrica(c[2], 'Viagens que desistiram, no genético', br(med['pico/genetico']['gaveUp'], 0), contexto=f"no calibrado: {br(med['pico/calibrado']['gaveUp'], 0)}")
    if ger:
        g = pd.DataFrame(ger, columns=['Geração', 'Melhor', 'Calibrado', 'Ganho'])
        g['Melhor até aqui'] = g['Ganho'].cummax()
        st.altair_chart(alt.Chart(g, title='Primeira otimização: ganho do melhor plano sobre o calibrado, por geração (%)').mark_line(color=HOJE, strokeWidth=2.5, point=alt.OverlayMarkDef(color=HOJE)).encode(
            x=alt.X('Geração:Q'), y=alt.Y('Melhor até aqui:Q', title='Ganho (%)'), tooltip=['Geração', alt.Tooltip('Ganho:Q', format='.1f')]).properties(height=300), use_container_width=True)
    nota('Cada indivíduo é um plano fixo para os 197 semáforos: ciclo, divisão do verde e defasagem. A nota é o tempo total na simulação. '
         'O plano foi otimizado de novo, partindo deste, depois que o cruzamento passou a impedir caminhos que se cruzam. '
         'O genético não decide em tempo real: ele dá ao tempo fixo o melhor plano que encontramos, para a IA não competir com um adversário fraco.')

# ----------------------------------------------------------------------------- Medição final
with abas[5]:
    cen = st.radio('Cenário', ['pico', 'livre'], format_func={'pico': 'Pico, 17h às 20h', 'livre': 'Madrugada, 03h'}.get, horizontal=True)
    linhas = []
    for ctrl, rot in (('calibrado', 'Fixo calibrado'), ('genetico', 'Fixo genético'), ('regra', 'Regra de pressão'), ('agente', 'Agente PPO')):
        m = med[f'{cen}/{ctrl}']
        linhas.append({'Controle': rot, 'Parado (s)': m['avgStopped'], 'Desvio entre sementes': m['avgStopped_dp'], 'Viagem (s)': m['avgTravel'],
                       'Pedestre (s)': m['pedWait'], 'Bicicleta (s)': m['bikeWait'], 'Verde vazio (%)': m['wastePct'], 'Viagens': m['tripsDone']})
    t = pd.DataFrame(linhas)
    barra = alt.Chart(t, title='Parado por viagem de carro (s), com o desvio entre as 5 sementes').encode(y=alt.Y('Controle:N', sort=None, title=None))
    st.altair_chart((barra.mark_bar(cornerRadiusEnd=3).encode(x=alt.X('Parado (s):Q', title=None), color=alt.Color('Controle:N', scale=alt.Scale(domain=list(t.Controle), range=[NEUTRO, HOJE, REGRA, IA]), legend=None))
                     + barra.mark_errorbar(color='#e6e9eb').encode(x='lo:Q', x2='hi:Q').transform_calculate(lo='datum["Parado (s)"] - datum["Desvio entre sementes"]', hi='datum["Parado (s)"] + datum["Desvio entre sementes"]')).properties(height=230), use_container_width=True)
    st.dataframe(t.style.format({c: (lambda v: br(v, 0)) if c == 'Viagens' else (lambda v: br(v, 1)) for c in t.columns if c != 'Controle'}), hide_index=True, use_container_width=True)
    st.subheader('Câmera pior: o recall medido em imagens reais')
    s = []
    for nome, fonte in (('Câmera da cidade 3D (carros 88%, pedestres 75%)', med), ('Câmera de imagens reais (carros 57%, pedestres 55%)', real)):
        g, a = fonte[f'{cen}/genetico']['avgStopped'], fonte[f'{cen}/agente']['avgStopped']
        s.append({'Câmera': nome, 'Fixo (s)': g, 'Agente (s)': a, 'Redução': f'{br(100 * (a / g - 1), 0)}%'})
    st.dataframe(pd.DataFrame(s).style.format({'Fixo (s)': lambda v: br(v), 'Agente (s)': lambda v: br(v)}), hide_index=True, use_container_width=True)
    nota(res['note'])
