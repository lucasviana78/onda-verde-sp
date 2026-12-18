# Onda Verde SP

Semáforos que enxergam a fila. O centro de São Paulo em 3D roda duas vezes ao mesmo tempo, com os mesmos carros: de um lado, o semáforo de tempo fixo; do outro, um agente de IA que decide cada semáforo pelo que a câmera vê.

![As duas cidades lado a lado: tempo fixo à esquerda, agente de IA à direita](docs/telas/palco.png)

Área: cerca de 3 × 3 km com Sé, República, Anhangabaú, Liberdade e o trecho central da Paulista, com 197 semáforos. Ruas, mãos de direção, semáforos e prédios vêm do OpenStreetMap (© colaboradores do OpenStreetMap, licença ODbL).

**O que é real e o que é simulado:** o mapa é real, e a demanda de trânsito é simulada. As imagens do treino de visão vêm da cidade 3D e do COCO. O ESP32-CAM é simulado em software, sem placa física. Todos os ganhos abaixo foram medidos na simulação, não em ruas de verdade.

## Resultado

No pico (17h às 20h, média de 5 sementes que nenhum treino viu), o agente de IA é comparado com o melhor plano fixo encontrado por algoritmo genético:

| Medida | Tempo fixo otimizado | Agente de IA | Variação |
|---|---|---|---|
| Tempo parado por viagem de carro | 47,7 s | 22,8 s | −52% |
| Espera do pedestre | 16,2 s | 4,5 s | −72% |
| Tempo total de viagem | 352 s | 319 s | −9% |
| Ambulância da Paulista à Sé, parada em sinal | 106,4 s | 2,7 s | −97% |

Com a câmera enxergando como em imagens reais, e não como na cidade 3D, o tempo parado no pico cai 48%.

![Seção de medições da página](docs/telas/medido.png)

O problema, o público, os indicadores de impacto e as fontes estão em [docs/PROBLEMA_E_ODS.md](docs/PROBLEMA_E_ODS.md). As decisões técnicas, com o motivo de cada uma e o que deu errado no caminho, estão em [docs/DECISOES.md](docs/DECISOES.md).

## Como funciona

1. Uma ESP32-CAM por cruzamento captura os 50 m de cada via.
2. O YOLO conta carros, ônibus, bicicletas e pedestres. A imagem é descartada e só a contagem segue, assinada com HMAC.
3. Um agente PPO, o mesmo nos 197 semáforos, decide a cada segundo se mantém ou troca o verde. Amarelo, vermelho geral, verde mínimo de 5 s e prioridade da ambulância são travas fixas, fora da IA.
4. Contagem impossível, assinatura errada ou câmera sem sinal por 30 s tiram o cruzamento da IA e o devolvem ao tempo fixo, com alerta.
5. Um operador com LLM responde perguntas em português, por texto ou voz, consultando o banco. Ele só consulta: não comanda o semáforo.

![Saída do ESP32-CAM simulado e o operador com os alertas](docs/telas/cmd.png)

## Técnicas

| Técnica | Onde | O que faz |
|---|---|---|
| Visão computacional | `src/tools/train_yolo.py`, `src/tools/train_yolo_misto.py`, `src/tools/testar_video.py` | YOLO treinado com a cidade 3D e imagens reais do COCO, testado em vídeo real com contagem à mão |
| Aprendizado por reforço | `src/tools/train_ppo.py`, `src/tools/env_server.js` | Agente PPO único para os 197 semáforos, que aprendeu do zero, sem ver nenhuma regra escrita à mão. `train_rl.py` guarda a versão anterior, que imitava a regra |
| Redes neurais recorrentes | `src/tools/flow_dataset.js`, `src/tools/train_lstm.py` | LSTM do fluxo nos próximos 5 minutos |
| Algoritmo genético | `src/tools/calibrate.js`, `src/tools/ga.js` | Plano fixo calibrado pelo fluxo e otimizado, para a IA competir com o melhor tempo fixo |
| IA generativa | `src/backend/`, `src/frontend/src/Operator.jsx` | Operador com a API do Claude, que consulta o banco e explica, sem comandar o semáforo |
| Banco de dados | `src/backend/` | Django Ninja e Postgres: eventos, câmeras, decisões e alertas |
| Sensores e cibersegurança | `src/tools/esp32cam_sim.py`, `src/backend/` | Contagem assinada, câmera adulterada descartada e volta ao tempo fixo se a câmera falhar |
| Aplicação interativa | `src/frontend/` | React e Three.js: cidade 3D, placar ao vivo, primeira pessoa e operador com voz |
| Visualização dos treinos | `src/painel/` | Painel em Streamlit com o que cada modelo aprendeu e quanto rendeu na medição final |
| Análise exploratória | `notebooks/analise_exploratoria.ipynb` | Origem, qualidade e limites dos dados |

Outras partes:

| Parte | Onde | O que faz |
|---|---|---|
| Simulação | `src/sim.js` | Carros, ônibus, bicicletas, ambulância, pedestres, chuva e os controladores |
| Mapa | `src/tools/fetch_osm.sh`, `src/tools/build_map.py` | Baixa e converte o OpenStreetMap em `data/map.json` |
| Medição | `src/bench.js`, `src/tools/collect_results.js` | Compara os controles e publica `data/results.json` |
| Limite do fluxo | `src/tools/limite_fluxo.js`, `src/tools/limite_fluxo_longo.js` | Mede até que fluxo de carros a cidade continua andando |

## Estrutura

* **`data/`** Mapa, planos, modelos treinados e medições.
* **`docs/`** Problema e impacto, decisões técnicas e telas.
* **`notebooks/`** Análise exploratória dos dados.
* **`src/`** Simulação, frontend, backend, painel e scripts de treino e medição.

## Como executar

**Pré-requisito:** Docker com Compose.

```bash
docker compose up -d --build
```

Abra http://localhost:8090. O painel dos treinos fica em http://localhost:8501.

Para o backend receber câmeras, decisões e placar da simulação:

```bash
docker compose --profile feed up -d feed
```

Pare o `feed` quando terminar, porque ele enche o banco:

```bash
docker compose --profile feed stop feed
```

Para o operador com LLM, copie `.env.example` para `.env`, preencha `ANTHROPIC_API_KEY` e reinicie o backend.

Para simular uma câmera enviando contagens (precisa de Python 3):

```bash
python3 src/tools/esp32cam_sim.py --camera cam-811 --sem-visao --quadros 5
```

### Refazer as medições

Precisa de Node.js.

```bash
node src/bench.js 5
```

```bash
node src/bench.js 5 real
```

```bash
node src/tools/collect_results.js
```

### Análise exploratória

O notebook já está salvo com os resultados. Para executar de novo, rode na pasta `notebooks/`:

```bash
pip install -r requirements.txt
```

```bash
jupyter notebook analise_exploratoria.ipynb
```

### Treinos

Os treinos rodaram no Python do Windows, porque o Docker não acessava a GPU e o WSL tinha pouca memória. O `train_yolo.py` precisa rodar a partir de uma pasta do Windows: de dentro do caminho `\\wsl.localhost`, a biblioteca do YOLO quebra ao iniciar.

## Limitações

- A demanda de trânsito é simulada, e o adversário é um plano fixo otimizado por nós, não o plano que a CET usa hoje.
- O agente fica um pouco atrás da regra de pressão escrita à mão no pico (22,8 s contra 21,8 s). Ele foi escolhido porque a decisão não depende de pesos escolhidos à mão.
- O agente não dá prioridade ao ônibus: ele não vê ônibus nem conta passageiros.
- O YOLO acha 59 de 64 carros num vídeo real, mas só 29 de 73 pedestres. Falta testar com câmera instalada em São Paulo.
- Acima de 18 mil carros por hora, a rede trava dos dois lados.

## Licenças de terceiros

O Ultralytics YOLO usa licença AGPL-3.0, o que importa se o projeto virar produto. As anotações do COCO usam CC BY 4.0, e as imagens têm licenças próprias, definidas por cada autor. Os pesos em `data/yolo/best.pt` foram treinados com essas imagens. Os dados do mapa usam ODbL e exigem o crédito ao OpenStreetMap, que aparece na tela.

## Autor

[Lucas Viana de Lima](https://github.com/lucasviana78)
