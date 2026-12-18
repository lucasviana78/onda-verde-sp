# Problema, público e ODS

## O problema

O motorista espera no vermelho enquanto a rua cruzada está vazia, e o pedestre espera para atravessar sem nenhum carro passando. O motivo é simples: o semáforo de tempo fixo não sabe quem está no cruzamento.

Os dados abaixo mostram o tamanho do problema na cidade. Eles não medem o efeito do semáforo sozinho: o congestionamento tem várias causas, e não encontramos uma fonte que separe a parte do semáforo.

| Dado | Número | Fonte |
|---|---|---|
| Horas perdidas por motorista no horário de pico, em 2025 | 132 horas | TomTom Traffic Index, citado pelo Diário de Pernambuco |
| Tempo diário em deslocamentos, em 2024 | 2h25 em média; 2h28 de carro; 2h47 de transporte público | Viver em São Paulo: Mobilidade 2024 |
| Meio de transporte mais usado | Ônibus municipal, 38%; carro, 23%; a pé, 9% | Viver em São Paulo: Mobilidade 2024 |
| Quem se sente pouco ou nada seguro ao atravessar na faixa | 66% | Viver em São Paulo: Mobilidade 2024 |
| Mortes no trânsito da capital, em 2025 | 1.034, das quais 410 de pedestres (372 em 2024) | Infosiga, citado pelo Portal do Trânsito |
| Semáforos da capital, em 2017 | 6.387, dos quais 1.179 ligados à central | Diário do Transporte |

**Limites desses dados:**
- A pesquisa Viver em São Paulo mede o que as pessoas dizem. Foram 800 entrevistas em agosto de 2024, com margem de erro de 3 pontos.
- A contagem de semáforos é de 2017 e pode estar defasada. Não achamos um número oficial mais recente.
- Não encontramos a parcela atual de semáforos de tempo fixo em São Paulo. Ela ainda precisa ser levantada com a CET.

## Quem se beneficia

| Público | Benefício esperado | Medido na simulação |
|---|---|---|
| Motoristas e passageiros de carro | Menos tempo parado | Sim |
| Pedestres | Menos espera para atravessar | Sim |
| Ciclistas | Menos tempo parado | Sim |
| Passageiros de ônibus | Prioridade no cruzamento | Só em cenário à parte, a medir de novo |
| Quem depende de ambulância | Caminho aberto até o destino | Só em cenário à parte, a medir de novo |

Na pesquisa, 61% das pessoas dizem usar mais o transporte coletivo. Por isso, o ônibus precisa ganhar peso nas próximas medições: hoje, o número principal do projeto é o tempo parado do motorista.

## Atores do ecossistema

| Ator | Papel |
|---|---|
| Moradores e quem trabalha no centro | Usam as vias e sentem o resultado |
| CET e Prefeitura de São Paulo | Operam os semáforos, autorizam o piloto e fornecem contagens e planos reais |
| Fabricantes e instaladores | Fornecem câmeras e controladores e fazem a manutenção |
| Empresas de ônibus e SPTrans | Definem onde a prioridade ao ônibus faz mais diferença |
| Serviços de emergência | Informam a rota da ambulância |
| Universidades e pesquisadores | Auditam os resultados de forma independente |
| Órgãos de proteção de dados | Fiscalizam o uso das imagens |

**Como ampliar:** começar por um corredor com poucos cruzamentos, comparar com um trecho parecido sem a solução e só então expandir. Como o modelo de decisão é único e usa só contagens, ele poderia ser testado em outras cidades, mas isso exigiria nova validação em cada uma.

## ODS relacionados

Os textos das metas estão na [página da ONU Brasil](https://brasil.un.org/pt-br/sdgs/11).

| ODS e meta | Relação | O que o projeto mostra |
|---|---|---|
| **ODS 11, meta 11.2:** transporte seguro, acessível e sustentável | Direta | Menos tempo parado para carro, bicicleta e pedestre |
| **ODS 11, meta 11.6:** menor impacto ambiental das cidades, com atenção à qualidade do ar | Direta, estimada | Menos combustível gasto com o motor parado |
| **ODS 13, meta 13.2:** medidas de clima nas políticas e no planejamento | Indireta | Estimativa de CO₂ que uma prefeitura pode usar para decidir |

**O que não afirmamos:** a redução de mortes no trânsito (meta 3.6). A simulação não modela colisões. Além disso, encurtar a espera pode mudar o comportamento de quem atravessa, e isso só um piloto mediria.

## Como medir o impacto

### Na simulação (medido)

Comparação com o melhor plano fixo encontrado pelo algoritmo genético, das 17h às 20h, média de 5 sementes que nenhum treino viu. A demanda de carros é simulada, e não uma contagem real.

O controle medido é o agente de IA que aprendeu sozinho, que é o padrão da página. A regra de pressão, escrita por nós, aparece só para comparação.

| Indicador | Tempo fixo | Agente de IA | Variação | Regra de pressão |
|---|---|---|---|---|
| Parado por viagem de carro | 47,7 s | 22,8 s | −52% | 21,8 s |
| Espera do pedestre | 16,2 s | 4,5 s | −72% | 4,9 s |
| Bicicleta parada | 53 s | 22 s | −58% | 25 s |
| Verde sem ninguém passando | 21,2% | 1,6% | −93% | 2,3% |
| Combustível com o motor parado, nas 3 horas | 183,6 L | 87,2 L | −53% | 83,5 L |
| CO₂ estimado desse combustível, nas 3 horas | 422 kg | 200 kg | −53% | 192 kg |

O combustível usa um consumo assumido de 0,6 L/h em marcha lenta, e o CO₂ usa 2,3 kg por litro. São estimativas, e só valem para o motor parado.

### Em um piloto real (proposto)

| Indicador | Como medir | Meta ligada |
|---|---|---|
| Tempo de viagem e tempo parado | Dados de GPS ou contagem da própria câmera, antes e depois | 11.2 |
| Espera do pedestre | Amostra de vídeo em horários definidos, sem guardar rostos | 11.2 |
| Velocidade e pontualidade do ônibus | Dados de GPS da SPTrans | 11.2 |
| Sinistros no cruzamento | Infosiga, antes e depois, em período longo | 3.6 (a confirmar) |
| Combustível e CO₂ | Tempo parado multiplicado pelo consumo, com a frota real | 11.6 e 13.2 |
| Falhas e adulteração de câmera | Alertas registrados pelo backend | Confiabilidade |

## Fontes

Consultadas em 04/11/2026.

- [TomTom Traffic Index: São Paulo](https://www.tomtom.com/traffic-index/city/sao-paulo). O número veio pela matéria abaixo, porque a página não abriu por completo na consulta.
- [Diário de Pernambuco, 15/05/2026: horas perdidas em 2025](https://www.diariodepernambuco.com.br/vida-urbana/2026/05/11714322-motoristas-perderam-130-horas-no-transito-do-recife-em-2025-diz-pesquisa.html)
- [Rede Nossa São Paulo e Ipec: Viver em São Paulo, Mobilidade 2024](https://nossasaopaulo.org.br/wp-content/uploads/2019/01/Viver-em-SP-2024_Mobilidade_resumida.pdf)
- [Portal do Trânsito, 19/01/2026: mortes em 2025, segundo o Infosiga](https://www.portaldotransito.com.br/noticias/fiscalizacao-e-legislacao/estatisticas/sao-paulo-volta-a-registrar-mais-de-mil-mortes-no-transito-e-pedestres-puxam-alta/)
- [Diário do Transporte, 08/07/2017: semáforos da capital](https://diariodotransporte.com.br/2017/07/08/licitacao-da-cet-sp-define-empresas-que-cuidarao-do-conserto-dos-semaforos-da-capital-paulista/amp/)
- [ONU Brasil: ODS 11](https://brasil.un.org/pt-br/sdgs/11) e [ODS 13](https://brasil.un.org/pt-br/sdgs/13)
