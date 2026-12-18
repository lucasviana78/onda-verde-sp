#!/usr/bin/env python3
"""Agente que aprende sozinho, só por reforço (PPO), sem imitar a regra de pressão.

Diferenças em relação a train_rl.py: não há fase de imitação, a rede começa do zero e vê só as contagens
da câmera (sem a pressão, cujos pesos foram escolhidos à mão), e a cidade começa vazia no treino, sem
aquecimento pela regra. A única coisa que ele recebe é a recompensa: menos gente parada no cruzamento.
As travas de segurança do semáforo continuam: amarelo, vermelho geral e 5 s mínimos de verde.
Uso: python src/tools/train_ppo.py [minutos]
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
N_ENV, T, EPISODIO = 10, 128, 2400  # ambientes em paralelo, passos por coleta, passos por episódio de treino
GAMMA, LAMBDA, CLIP, LR = 0.99, 0.95, 0.2, 3e-4
EPOCAS, LOTE = 4, 32768
AVALIAR_A_CADA = 25
HORAS = [3, 12, 17.25, 17.5, 17.5, 18.0]
VAL = [9001, 9002]
torch.set_num_threads(4)


def det_yolo():
    det = json.loads((SAIDA / 'yolo' / 'metricas.json').read_text(encoding='utf-8'))['por_classe']
    return {'DET_CAR': str(det['carro']['recall']), 'DET_PED': str(det['pedestre']['recall'])}


class Ambiente:
    def __init__(self):
        amb = {**os.environ, 'PASSO': '1', 'CRU': '1', **det_yolo()}
        self.p = subprocess.Popen(['node', str(PROJETO / 'src' / 'tools' / 'env_server.js')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1, env=amb)

    def enviar(self, m):
        self.p.stdin.write(json.dumps(m) + '\n'); self.p.stdin.flush()

    def ler(self):
        return json.loads(self.p.stdout.readline())


def todos(envs, msgs):
    for e, m in zip(envs, msgs):
        e.enviar(m)
    return [e.ler() for e in envs]


class Ator(nn.Module):
    """Mesmo formato que sim.js lê de policy.json: três camadas, a última com as notas de manter e trocar."""

    def __init__(self, n):
        super().__init__()
        self.c1, self.c2, self.c3 = nn.Linear(n, 96), nn.Linear(96, 96), nn.Linear(96, 2)

    def forward(self, x):
        return self.c3(F.relu(self.c2(F.relu(self.c1(x)))))


class Critico(nn.Module):
    def __init__(self, n):
        super().__init__()
        self.r = nn.Sequential(nn.Linear(n, 128), nn.Tanh(), nn.Linear(128, 128), nn.Tanh(), nn.Linear(128, 1))

    def forward(self, x):
        return self.r(x).squeeze(-1)


def exportar(ator, nome):
    camadas = [{'w': c.weight.detach().numpy().round(5).tolist(), 'b': c.bias.detach().numpy().round(5).tolist()} for c in (ator.c1, ator.c2, ator.c3)]
    (SAIDA / f'{nome}.json').write_text(json.dumps({'every': 1, 'entradas': 'cru', 'layers': camadas}))
    torch.save(ator.state_dict(), SAIDA / f'{nome}.pt')


def decidir(ator, obs, amostrar):
    with torch.no_grad():
        logits = ator(torch.as_tensor(obs, dtype=torch.float32))
        if amostrar:
            d = torch.distributions.Categorical(logits=logits)
            a = d.sample()
            return a, d.log_prob(a)
        return logits.argmax(-1), None


def avaliar(ator, envs):
    """Como no bench: o próprio agente aquece a cidade por 5 min, zera as medidas e roda 1 h."""
    casos = [(s, 17.5) for s in VAL] + [(VAL[0], 3)]
    envs = envs[:len(casos)]
    est = todos(envs, [{'cmd': 'reset', 'seed': s, 'hora': h, 'pico': 3, 'aquecer': False} for s, h in casos])
    for passo in range(300 + 3600):
        if passo == 300:
            est = todos(envs, [{'cmd': 'zerar'}] * len(envs))
        est = todos(envs, [{'cmd': 'step', 'acoes': decidir(ator, e['obs'], False)[0].tolist()} for e in est])
    res = todos(envs, [{'cmd': 'resumo'}] * len(envs))
    pico, noite = res[:len(VAL)], res[-1]
    return {'parado': float(np.mean([r['avgStopped'] for r in pico])), 'viagem': float(np.mean([r['avgTravel'] for r in pico])),
            'pedestre': float(np.mean([r['pedWait'] for r in pico])), 'combustivel': float(np.mean([r['fuelL'] for r in pico])),
            'noite_parado': noite['avgStopped'], 'noite_bici': noite['bikeWait'], 'desistiram': float(np.mean([r['gaveUp'] for r in pico]))}


def nota_de(r):
    return r['parado'] + 0.02 * r['viagem'] + r['noite_parado'] + 0.2 * r['noite_bici']


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    minutos = float(sys.argv[1]) if len(sys.argv) > 1 else 180
    random.seed(11); np.random.seed(11); torch.manual_seed(11)
    envs = [Ambiente() for _ in range(N_ENV)]
    regra = todos(envs[:len(VAL)], [{'cmd': 'regra_real', 'seed': s, 'hora': 17.5, 'pico': 3} for s in VAL])
    ref = {'parado': float(np.mean([r['avgStopped'] for r in regra])), 'viagem': float(np.mean([r['avgTravel'] for r in regra]))}
    print(f'regra de pressão (validação, só para comparar): parado {ref["parado"]:.1f}s, viagem {ref["viagem"]:.0f}s', flush=True)

    def novo_episodio(i):
        envs[i].enviar({'cmd': 'reset', 'seed': random.randint(20000, 10 ** 6), 'hora': random.choice(HORAS), 'pico': random.uniform(2.2, 3.6), 'aquecer': False})
        return envs[i].ler()

    est = [novo_episodio(i) for i in range(N_ENV)]
    n_sem, n_ent = len(est[0]['obs']), len(est[0]['obs'][0])
    print(f'{n_sem} semáforos, {n_ent} entradas, {N_ENV} cidades em paralelo, rede começando do zero', flush=True)
    ator, critico = Ator(n_ent), Critico(n_ent)
    otim = torch.optim.Adam(list(ator.parameters()) + list(critico.parameters()), lr=LR)
    idade = [0] * N_ENV
    melhor, historico, t0, rodada = float('inf'), [], time.time(), 0

    while time.time() - t0 < minutos * 60:
        rodada += 1
        O = np.zeros((T, N_ENV, n_sem, n_ent), np.float32); A = np.zeros((T, N_ENV, n_sem), np.int64)
        LP = np.zeros((T, N_ENV, n_sem), np.float32); R = np.zeros((T, N_ENV, n_sem), np.float32)
        FIM = np.zeros((T, N_ENV), np.float32); VFIM = np.zeros((T, N_ENV, n_sem), np.float32)
        for t in range(T):
            obs = np.asarray([e['obs'] for e in est], np.float32)
            a, lp = decidir(ator, obs, True)
            O[t], A[t], LP[t] = obs, a.numpy(), lp.numpy()
            est = todos(envs, [{'cmd': 'step', 'acoes': a[i].tolist()} for i in range(N_ENV)])
            R[t] = np.asarray([e['recompensa'] for e in est], np.float32)
            for i in range(N_ENV):
                idade[i] += 1
                if idade[i] >= EPISODIO:
                    # Episódio cortado pelo tempo, não terminado: o valor do estado final entra no retorno.
                    with torch.no_grad():
                        VFIM[t, i] = critico(torch.as_tensor(est[i]['obs'], dtype=torch.float32)).numpy()
                    FIM[t, i] = 1; idade[i] = 0
                    est[i] = novo_episodio(i)
        with torch.no_grad():
            V = critico(torch.as_tensor(O)).numpy()
            V_ult = critico(torch.as_tensor(np.asarray([e['obs'] for e in est], np.float32))).numpy()
        # GAE por semáforo: cada um tem a própria recompensa (gente parada no seu cruzamento).
        adv = np.zeros_like(R); g = np.zeros((N_ENV, n_sem), np.float32)
        for t in reversed(range(T)):
            prox = V_ult if t == T - 1 else V[t + 1]
            fim = FIM[t][:, None]
            prox = fim * VFIM[t] + (1 - fim) * prox
            delta = R[t] + GAMMA * prox - V[t]
            g = delta + GAMMA * LAMBDA * (1 - fim) * g
            adv[t] = g
        ret = adv + V
        o = torch.as_tensor(O.reshape(-1, n_ent)); a = torch.as_tensor(A.reshape(-1)); lp0 = torch.as_tensor(LP.reshape(-1))
        ad = torch.as_tensor(adv.reshape(-1)); rt = torch.as_tensor(ret.reshape(-1))
        ad = (ad - ad.mean()) / (ad.std() + 1e-8)
        entropia_peso = max(0.002, 0.01 * (1 - (time.time() - t0) / (minutos * 60)))
        for _ in range(EPOCAS):
            ordem = torch.randperm(len(o))
            for j in range(0, len(o), LOTE):
                k = ordem[j:j + LOTE]
                d = torch.distributions.Categorical(logits=ator(o[k]))
                razao = torch.exp(d.log_prob(a[k]) - lp0[k])
                p_ator = -torch.min(razao * ad[k], razao.clamp(1 - CLIP, 1 + CLIP) * ad[k]).mean()
                p_crit = F.mse_loss(critico(o[k]), rt[k])
                perda = p_ator + 0.5 * p_crit - entropia_peso * d.entropy().mean()
                otim.zero_grad(); perda.backward()
                nn.utils.clip_grad_norm_(list(ator.parameters()) + list(critico.parameters()), 0.5)
                otim.step()
        troca = float(A.mean())
        linha = f'rodada {rodada} · {int(time.time() - t0)}s · recompensa média {R.mean():.3f} · troca {troca:.1%} das decisões'
        if rodada % AVALIAR_A_CADA == 0:
            r = avaliar(ator, envs)
            historico.append({'rodada': rodada, 'segundos': int(time.time() - t0), **r})
            linha += f" · validação parado {r['parado']:.1f}s, viagem {r['viagem']:.0f}s, noite {r['noite_parado']:.1f}s, bici noite {r['noite_bici']:.0f}s"
            if nota_de(r) < melhor:
                melhor = nota_de(r); exportar(ator, 'policy_ppo'); linha += ' · novo melhor'
            (SAIDA / 'ppo_historico.json').write_text(json.dumps({'regra': ref, 'historico': historico}, ensure_ascii=False, indent=1), encoding='utf-8')
            est = [novo_episodio(i) for i in range(N_ENV)]; idade = [0] * N_ENV
        print(linha, flush=True)
    print('fim', flush=True)


if __name__ == '__main__':
    main()
