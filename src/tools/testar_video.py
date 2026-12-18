#!/usr/bin/env python3
"""Mede o YOLO da cidade 3D em um vídeo real, ao lado do YOLO pré-treinado no COCO.

Rode de uma pasta do Windows, não de dentro do caminho do WSL. Por padrão, nenhum quadro é
guardado. O modelo pré-treinado é só referência: a medida de verdade exige um gabarito,
contado à mão a partir dos quadros salvos com --salvar-quadros.

Exemplos:
  python testar_video.py --video cruzamento.webm --modelo best.pt --a-cada 2 --saida video_real.json
  python testar_video.py --video cruzamento.webm --modelo best.pt --salvar-quadros quadros
  python testar_video.py --video cruzamento.webm --modelo best.pt --gabarito gabarito.json

Formato do gabarito, com a chave no número do quadro amostrado:
  {"0": {"carro": 5, "onibus": 0, "bici": 0, "pedestre": 2}}
"""
import argparse
import json
import sys
from pathlib import Path

CLASSES = ['carro', 'onibus', 'bici', 'pedestre']
# Moto e caminhão contam como carro, igual à contagem que o semáforo recebe.
DE_COCO = {'person': 'pedestre', 'bicycle': 'bici', 'car': 'carro', 'motorcycle': 'carro', 'truck': 'carro', 'bus': 'onibus'}


def amostrar(video, a_cada):
    """Devolve (índice, tempo em segundos, quadro) a cada tantos segundos de vídeo."""
    import cv2
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        sys.exit(f'Não consegui abrir o vídeo: {video}')
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    if fps > 240:  # alguns .webm informam o valor multiplicado por 1000 (30000 em vez de 30)
        fps /= 1000
    passo = max(1, round(fps * a_cada))
    i = n = 0
    while cap.grab():
        if i % passo == 0:
            ok, quadro = cap.retrieve()
            if ok:
                yield n, round(i / fps, 2), quadro
                n += 1
        i += 1
    cap.release()


def contar(resultado, traduzir):
    contagem = dict.fromkeys(CLASSES, 0)
    for c in resultado.boxes.cls.tolist():
        classe = traduzir(resultado.names[int(c)])
        if classe:
            contagem[classe] += 1
    return contagem


def erro_medio(a, b, classe):
    return round(sum(abs(x[classe] - y[classe]) for x, y in zip(a, b)) / len(a), 2)


def comparar(contagens, referencia):
    return {c: erro_medio(contagens, referencia, c) for c in CLASSES}


def somar(contagens):
    return {c: sum(q[c] for q in contagens) for c in CLASSES}


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    p = argparse.ArgumentParser(description='YOLO da cidade 3D em vídeo real')
    p.add_argument('--video', required=True, type=Path)
    p.add_argument('--modelo', required=True, help='pesos treinados na cidade 3D')
    p.add_argument('--referencia', default='yolov8n.pt', help='pesos pré-treinados no COCO')
    p.add_argument('--a-cada', type=float, default=2, help='segundos entre quadros')
    p.add_argument('--conf', type=float, default=0.35, help='mesmo limite do esp32cam_sim.py')
    p.add_argument('--saida', type=Path, help='arquivo JSON com o resultado')
    p.add_argument('--salvar-quadros', type=Path, help='pasta para guardar os quadros e contar à mão')
    p.add_argument('--gabarito', type=Path, help='JSON com a contagem à mão')
    a = p.parse_args()

    import cv2
    from ultralytics import YOLO
    nosso, coco = YOLO(a.modelo), YOLO(a.referencia)
    if a.salvar_quadros:
        a.salvar_quadros.mkdir(parents=True, exist_ok=True)

    nomes_nosso = set(CLASSES)
    tempos, nossas, referencias = [], [], []
    for n, t, quadro in amostrar(a.video, a.a_cada):
        r_nosso = nosso.predict(quadro, conf=a.conf, verbose=False)[0]
        r_coco = coco.predict(quadro, conf=a.conf, verbose=False)[0]
        tempos.append(t)
        nossas.append(contar(r_nosso, lambda nome: nome if nome in nomes_nosso else None))
        referencias.append(contar(r_coco, DE_COCO.get))
        print(f'quadro {n:3d} · {t:6.1f} s · nosso {nossas[-1]} · COCO {referencias[-1]}', flush=True)
        if a.salvar_quadros:
            cv2.imwrite(str(a.salvar_quadros / f'{n:03d}.jpg'), quadro)
            cv2.imwrite(str(a.salvar_quadros / f'{n:03d}_nosso.jpg'), r_nosso.plot())
            cv2.imwrite(str(a.salvar_quadros / f'{n:03d}_coco.jpg'), r_coco.plot())
    if not tempos:
        sys.exit('O vídeo não rendeu nenhum quadro.')

    resultado = {
        'video': a.video.name, 'quadros': len(tempos), 'a_cada_s': a.a_cada, 'conf': a.conf,
        'total_nosso': somar(nossas), 'total_coco': somar(referencias),
        'erro_medio_por_quadro_contra_coco': comparar(nossas, referencias),
        'por_quadro': [{'t': t, 'nosso': x, 'coco': y} for t, x, y in zip(tempos, nossas, referencias)],
    }
    if a.gabarito:
        gabarito = json.loads(a.gabarito.read_text(encoding='utf-8'))
        indices = sorted(int(k) for k in gabarito)
        fora = [i for i in indices if i >= len(tempos)]
        if fora:
            sys.exit(f'O gabarito cita quadros que não existem: {fora}')
        certo = [gabarito[str(i)] for i in indices]
        resultado['gabarito'] = {
            'quadros': len(indices), 'total': somar(certo),
            'total_nosso': somar([nossas[i] for i in indices]),
            'total_coco': somar([referencias[i] for i in indices]),
            'erro_nosso': comparar([nossas[i] for i in indices], certo),
            'erro_coco': comparar([referencias[i] for i in indices], certo),
        }

    resumo = {k: v for k, v in resultado.items() if k != 'por_quadro'}
    print(json.dumps(resumo, ensure_ascii=False, indent=1))
    if a.saida:
        a.saida.write_text(json.dumps(resultado, ensure_ascii=False, indent=1), encoding='utf-8')


if __name__ == '__main__':
    main()
