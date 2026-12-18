#!/usr/bin/env python3
"""Fase 5: LSTM que prevê o fluxo dos próximos 5 minutos em cada eixo de cada semáforo.

Compara com dois modelos simples, porque previsão só vale se superar o óbvio:
"igual aos últimos 5 minutos" e regressão linear. Os últimos dias ficam fora do treino.
Uso: python src/tools/train_lstm.py
"""
import json
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

SAIDA = Path(__file__).resolve().parents[2] / 'data'
JANELA, HORIZONTE = 20, 5  # olha 20 min, prevê a soma dos próximos 5
DEV = 'cuda' if torch.cuda.is_available() else 'cpu'


def montar(dias):
    X, Y, atual = [], [], []
    for d in dias:
        f = np.array(d['fluxo'], dtype=np.float32)  # minutos, semáforos, 2 eixos
        T, S, _ = f.shape
        minuto = (d['inicio_min'] + np.arange(T)) / 1440.0
        sen, cos = np.sin(2 * np.pi * minuto), np.cos(2 * np.pi * minuto)
        for t in range(JANELA, T - HORIZONTE, 3):
            janela = f[t - JANELA:t]  # JANELA, S, 2
            alvo = f[t:t + HORIZONTE].sum(0)  # S, 2
            ultimo5 = f[t - HORIZONTE:t].sum(0)
            tempo = np.stack([sen[t - JANELA:t], cos[t - JANELA:t]], 1)
            for s in range(S):
                for ax in range(2):
                    # Fluxo deste eixo, do outro eixo e o relógio; o modelo é um só para todos.
                    x = np.column_stack([janela[:, s, ax] / 10, janela[:, s, 1 - ax] / 10, tempo])
                    X.append(x); Y.append(alvo[s, ax] / 50); atual.append(ultimo5[s, ax] / 50)
    return np.array(X, dtype=np.float32), np.array(Y, dtype=np.float32), np.array(atual, dtype=np.float32)


class Previsor(nn.Module):
    def __init__(self):
        super().__init__()
        self.lstm = nn.LSTM(4, 48, batch_first=True)
        self.saida = nn.Linear(48, 1)

    def forward(self, x):
        out, _ = self.lstm(x)
        return self.saida(out[:, -1]).squeeze(1)


def erros(prev, real):
    """Em veículos a cada 5 minutos por eixo."""
    mae = float(np.abs(prev - real).mean() * 50)
    rmse = float(np.sqrt(((prev - real) ** 2).mean()) * 50)
    return {'mae': round(mae, 2), 'rmse': round(rmse, 2)}


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    dias = json.load(open(SAIDA / 'fluxo.json'))
    n_teste = max(2, len(dias) // 5)
    treino, teste = dias[:-n_teste], dias[-n_teste:]
    Xt, Yt, _ = montar(treino)
    Xv, Yv, Av = montar(teste)
    print(f'{len(Xt)} amostras de treino, {len(Xv)} de teste ({n_teste} dias nunca vistos)', flush=True)
    modelo = Previsor().to(DEV)
    otim = torch.optim.Adam(modelo.parameters(), lr=1e-3)
    Xt_t, Yt_t = torch.tensor(Xt, device=DEV), torch.tensor(Yt, device=DEV)
    Xv_t = torch.tensor(Xv, device=DEV)
    melhor, estado = 1e9, None
    n_val = len(Xt) // 10
    for ep in range(12):
        perm = torch.randperm(len(Xt) - n_val, device=DEV) + n_val
        total = 0.0
        for i in range(0, len(perm), 4096):
            idx = perm[i:i + 4096]
            perda = nn.functional.mse_loss(modelo(Xt_t[idx]), Yt_t[idx])
            otim.zero_grad(); perda.backward(); otim.step()
            total += float(perda) * len(idx)
        with torch.no_grad():
            val = float(nn.functional.mse_loss(modelo(Xt_t[:n_val]), Yt_t[:n_val]))
        print(f'época {ep + 1}: treino {total / len(perm):.5f}, validação {val:.5f}', flush=True)
        if val < melhor:
            melhor, estado = val, {k: v.clone() for k, v in modelo.state_dict().items()}
    modelo.load_state_dict(estado)
    with torch.no_grad():
        prev = np.concatenate([modelo(Xv_t[i:i + 8192]).cpu().numpy() for i in range(0, len(Xv_t), 8192)])
    # Regressão linear sobre a mesma janela, sem o relógio não linear do LSTM.
    A = np.c_[Xt.reshape(len(Xt), -1), np.ones(len(Xt))]
    idx = np.random.default_rng(1).choice(len(A), min(200_000, len(A)), replace=False)
    coef, *_ = np.linalg.lstsq(A[idx], Yt[idx], rcond=None)
    linear = np.c_[Xv.reshape(len(Xv), -1), np.ones(len(Xv))] @ coef
    metricas = {
        'lstm': erros(prev, Yv), 'igual_ultimos_5min': erros(Av, Yv), 'regressao_linear': erros(linear, Yv),
        'fluxo_medio_5min': round(float(Yv.mean() * 50), 2), 'dias_teste': n_teste, 'dias_treino': len(treino),
    }
    torch.save(estado, SAIDA / 'lstm.pt')
    (SAIDA / 'lstm_metricas.json').write_text(json.dumps(metricas, ensure_ascii=False, indent=1), encoding='utf-8')
    print(json.dumps(metricas, ensure_ascii=False))


if __name__ == '__main__':
    main()
