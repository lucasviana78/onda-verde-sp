#!/usr/bin/env python3
"""Fase 4: treina um agente DQN único, compartilhado por todos os semáforos.

Primeiro imita a regra de pressão (sim.ruleActions, a mesma condição do modo 'ia'), depois o DQN tenta
melhorar nela. Decide a cada 1 s, o mesmo ritmo da regra: a cada 2 s, a própria regra sobe de 16 s para
18 s parado na validação. Mede em sementes que o treino nunca viu e só guarda em data/policy.json o
modelo que melhora a validação.
Uso: python src/tools/train_rl.py [episodios] [episodios_de_imitacao]
"""
import json
import os
import random
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

PROJETO = Path(__file__).resolve().parents[2]
SAIDA = PROJETO / 'data'
INTERVALO = 1  # segundos simulados entre decisões
PASSOS = 3600 // INTERVALO  # 1 hora simulada
GAMMA, LR, LOTE = 0.988 ** (INTERVALO / 2), 2e-4, 2048  # mesmo horizonte de antes, quando decidia a cada 2 s
DEV = 'cuda' if torch.cuda.is_available() else 'cpu'


class Ambiente:
    def __init__(self):
        # Treina com o mesmo erro de câmera que o YOLO mediu.
        det = json.loads((SAIDA / 'yolo' / 'metricas.json').read_text(encoding='utf-8'))['por_classe']
        amb = {**os.environ, 'PASSO': str(INTERVALO), 'DET_CAR': str(det['carro']['recall']), 'DET_PED': str(det['pedestre']['recall'])}
        self.p = subprocess.Popen(['node', str(PROJETO / 'src' / 'tools' / 'env_server.js')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1, env=amb)

    def _pedir(self, m):
        self.p.stdin.write(json.dumps(m) + '\n'); self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())

    def reset(self, seed, hora=17.5, pico=3):
        return self._pedir({'cmd': 'reset', 'seed': seed, 'hora': hora, 'pico': pico})

    def step(self, acoes):
        return self._pedir({'cmd': 'step', 'acoes': acoes})

    def resumo(self):
        return self._pedir({'cmd': 'resumo'})


class Rede(nn.Module):
    def __init__(self, entradas):
        super().__init__()
        self.c1, self.c2, self.c3 = nn.Linear(entradas, 96), nn.Linear(96, 96), nn.Linear(96, 2)

    def forward(self, x):
        return self.c3(F.relu(self.c2(F.relu(self.c1(x)))))


def exportar(rede, arquivo):
    camadas = [{'w': c.weight.detach().cpu().numpy().round(5).tolist(), 'b': c.bias.detach().cpu().numpy().round(5).tolist()} for c in (rede.c1, rede.c2, rede.c3)]
    arquivo.write_text(json.dumps({'every': INTERVALO, 'layers': camadas}))


def politica(rede, obs):
    with torch.no_grad():
        return rede(torch.tensor(obs, dtype=torch.float32, device=DEV)).argmax(1).cpu().tolist()


def avaliar(rede, env, sementes):
    """Tempo parado por viagem com a política sem exploração; menor é melhor."""
    parados, viagens, pedestres, totais = [], [], [], []
    for s in sementes:
        e = env.reset(s)
        for _ in range(PASSOS):
            e = env.step(politica(rede, e['obs']))
        r = env.resumo()
        parados.append(r['avgStopped']); viagens.append(r['avgTravel']); pedestres.append(r['pedWait']); totais.append(r['fuelL'])
    # Madrugada: o agente treinado só no pico deixava bicicleta esperando sem motivo.
    e = env.reset(sementes[0], hora=3, pico=3)
    for _ in range(PASSOS):
        e = env.step(politica(rede, e['obs']))
    noite = env.resumo()
    return {'parado': float(np.mean(parados)), 'viagem': float(np.mean(viagens)), 'pedestre': float(np.mean(pedestres)), 'combustivel': float(np.mean(totais)),
            'noite_parado': noite['avgStopped'], 'noite_bici': noite['bikeWait']}


def avaliar_regra(env, sementes):
    parados, viagens, pedestres, totais = [], [], [], []
    for s in sementes:
        r = env._pedir({'cmd': 'regra_real', 'seed': s, 'hora': 17.5, 'pico': 3})
        parados.append(r['avgStopped']); viagens.append(r['avgTravel']); pedestres.append(r['pedWait']); totais.append(r['fuelL'])
    return {'parado': float(np.mean(parados)), 'viagem': float(np.mean(viagens)), 'pedestre': float(np.mean(pedestres)), 'combustivel': float(np.mean(totais))}


def nota_de(r):
    return r['parado'] + 0.02 * r['viagem'] + r['noite_parado'] + 0.2 * r['noite_bici']


class Memoria:
    """Experiência em arrays fixos: sortear um lote não depende do tamanho da memória."""

    def __init__(self, tamanho, entradas):
        self.O = np.zeros((tamanho, entradas), np.float32); self.O2 = np.zeros((tamanho, entradas), np.float32)
        self.A = np.zeros(tamanho, np.int64); self.R = np.zeros(tamanho, np.float32)
        self.tam, self.n, self.i = tamanho, 0, 0

    def guardar(self, o, a, r, o2):
        k = len(a)
        idx = (self.i + np.arange(k)) % self.tam
        self.O[idx], self.A[idx], self.R[idx], self.O2[idx] = o, a, r, o2
        self.i = (self.i + k) % self.tam; self.n = min(self.n + k, self.tam)

    def lote(self, k):
        j = np.random.randint(0, self.n, k)
        para = lambda x, t=torch.float32: torch.as_tensor(x[j], dtype=t, device=DEV)
        return para(self.O), para(self.A, torch.long).unsqueeze(1), para(self.R), para(self.O2)


# A colisão no cruzamento pesa mais no pico, então o pico aparece mais vezes que a madrugada.
HORAS = [3, 12, 17.25, 17.5, 17.5, 18.0]


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    episodios = int(sys.argv[1]) if len(sys.argv) > 1 else 40
    imitar = int(sys.argv[2]) if len(sys.argv) > 2 else 8
    random.seed(7); torch.manual_seed(7); np.random.seed(7)
    env = Ambiente()
    e = env.reset(1)
    n_ent = len(e['obs'][0])
    n_sem = len(e['obs'])
    print(f'{n_sem} semáforos, {n_ent} entradas, {DEV}', flush=True)
    rede, alvo = Rede(n_ent).to(DEV), Rede(n_ent).to(DEV)
    otim = torch.optim.Adam(rede.parameters(), lr=LR)
    memoria = Memoria(1_000_000, n_ent)
    VAL = [9001, 9002]
    referencia = avaliar_regra(env, VAL)
    print('regra de pressão (validação):', referencia, flush=True)

    # 1. Parte do último agente salvo; se não houver, do agente treinado só no pico.
    inicio = SAIDA / 'policy.pt' if (SAIDA / 'policy.pt').exists() else SAIDA / 'policy_2s_pico.pt'
    rede.load_state_dict(torch.load(inicio, map_location=DEV, weights_only=True))
    partida = avaliar(rede, env, VAL)
    print(f'ponto de partida ({inicio.name}):', partida, flush=True)
    melhor = nota_de(partida)
    historico = [{'etapa': 'partida', **partida}]
    t_ini = time.time()

    def guardar_se_melhor(r, etapa):
        nonlocal melhor
        historico.append({'etapa': etapa, **r})
        nota = nota_de(r)
        if nota < melhor:
            melhor = nota
            exportar(rede, SAIDA / 'policy.json')
            torch.save(rede.state_dict(), SAIDA / 'policy.pt')
            return ' · novo melhor'
        return ''

    # 2. Imitação da regra de pressão, que serve de piso. A experiência também vai para a memória do DQN.
    if imitar:
        X, Y = [], []
        for k in range(imitar):
            e = env.reset(30000 + k, hora=HORAS[k % len(HORAS)], pico=random.uniform(2.2, 3.6))
            for _ in range(PASSOS):
                o, ac = np.asarray(e['obs'], np.float32), e['regra']
                e2 = env.step(ac)
                memoria.guardar(o, ac, e2['recompensa'], e2['obs'])
                X.append(o); Y.append(np.asarray(ac, np.int64))
                e = e2
            print(f'imitação: episódio {k + 1}/{imitar} coletado · {int(time.time() - t_ini)}s', flush=True)
        X = torch.as_tensor(np.concatenate(X), device=DEV); Y = torch.as_tensor(np.concatenate(Y), device=DEV)
        otim_im = torch.optim.Adam(rede.parameters(), lr=1e-3)
        for ep in range(6):
            ordem = torch.randperm(len(X), device=DEV)
            for i in range(0, len(X), 8192):
                j = ordem[i:i + 8192]
                perda = F.cross_entropy(rede(X[j]), Y[j])
                otim_im.zero_grad(); perda.backward(); otim_im.step()
            with torch.no_grad():
                pred = torch.cat([rede(X[i:i + 65536]).argmax(1) for i in range(0, len(X), 65536)])
            troca = Y == 1  # trocar é raro (menos de 10% das decisões): a taxa geral de acerto esconde o erro
            print(f'imitação: época {ep + 1}/6 · acerta {(pred[troca] == 1).float().mean():.1%} das trocas e {(pred[~troca] == 0).float().mean():.1%} das manutenções', flush=True)
        r = avaliar(rede, env, VAL)
        print(f"imitação pronta · validação parado {r['parado']:.1f}s, viagem {r['viagem']:.0f}s, noite {r['noite_parado']:.1f}s" + guardar_se_melhor(r, 'imitação'), flush=True)
        del X, Y
        (SAIDA / 'rl_historico.json').write_text(json.dumps({'regra': referencia, 'historico': historico}, ensure_ascii=False, indent=1), encoding='utf-8')
    alvo.load_state_dict(rede.state_dict())

    # 3. DQN: explora pouco em volta do que já sabe e melhora com a experiência.
    for ep in range(episodios):
        eps = max(0.01, 0.06 * (1 - ep / max(1, episodios * 0.7)))
        pico = random.uniform(2.2, 3.6)
        e = env.reset(20000 + ep, hora=random.choice(HORAS), pico=pico)
        soma = 0.0
        for passo in range(PASSOS):
            ac = politica(rede, e['obs'])
            ac = [random.randint(0, 1) if random.random() < eps else a for a in ac]
            e2 = env.step(ac)
            memoria.guardar(e['obs'], ac, e2['recompensa'], e2['obs'])
            soma += float(np.sum(e2['recompensa']))
            e = e2
            if passo % 4 == 0 and memoria.n > LOTE:
                O, A, R, O2 = memoria.lote(LOTE)
                with torch.no_grad():
                    prox = rede(O2).argmax(1, keepdim=True)  # Double DQN
                    y = R + GAMMA * alvo(O2).gather(1, prox).squeeze(1)
                perda = F.smooth_l1_loss(rede(O).gather(1, A).squeeze(1), y)
                otim.zero_grad(); perda.backward()
                nn.utils.clip_grad_norm_(rede.parameters(), 5.0)
                otim.step()
                with torch.no_grad():
                    for p, q in zip(rede.parameters(), alvo.parameters()):
                        q.mul_(0.995).add_(p, alpha=0.005)
        linha = f'episódio {ep + 1}/{episodios} · recompensa {soma:.0f} · exploração {eps:.2f} · {int(time.time() - t_ini)}s'
        if (ep + 1) % 5 == 0:
            r = avaliar(rede, env, VAL)
            linha += guardar_se_melhor(r, f'episódio {ep + 1}')
            linha += f" · validação parado {r['parado']:.1f}s, viagem {r['viagem']:.0f}s, noite {r['noite_parado']:.1f}s, bici noite {r['noite_bici']:.0f}s"
        print(linha, flush=True)
        (SAIDA / 'rl_historico.json').write_text(json.dumps({'regra': referencia, 'historico': historico}, ensure_ascii=False, indent=1), encoding='utf-8')
    print('fim', flush=True)


if __name__ == '__main__':
    main()
