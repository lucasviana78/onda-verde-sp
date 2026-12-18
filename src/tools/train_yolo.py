#!/usr/bin/env python3
"""Fase 3: gera imagens rotuladas da cidade 3D, treina o YOLO e mede.

Precisa do site no ar em localhost:8090 (a página dataset.html desenha a cidade).
Uso: python src/tools/train_yolo.py [imagens] [epocas]
"""
import base64
import json
import os
import random
import shutil
import sys
from pathlib import Path

NOMES = ['carro', 'onibus', 'bici', 'pedestre']
PROJETO = Path(__file__).resolve().parents[2]
TRABALHO = Path(os.environ['LOCALAPPDATA']) / 'onda-verde' / 'yolo'
SAIDA = PROJETO / 'data' / 'yolo'


def gerar(total):
    from playwright.sync_api import sync_playwright
    for sub in ('train', 'val'):
        (TRABALHO / 'images' / sub).mkdir(parents=True, exist_ok=True)
        (TRABALHO / 'labels' / sub).mkdir(parents=True, exist_ok=True)
    ja = len(list((TRABALHO / 'images' / 'train').glob('*.jpg'))) + len(list((TRABALHO / 'images' / 'val').glob('*.jpg')))
    if ja >= total:
        print(f'dataset pronto: {ja} imagens')
        return
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, args=['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'])
        pg = b.new_page(viewport={'width': 660, 'height': 660})
        pg.on('pageerror', lambda e: print('erro na página:', e))
        pg.goto('http://localhost:8090/dataset.html')
        pg.wait_for_function('window.datasetReady === true', timeout=180000)
        contagem = [0, 0, 0, 0]
        i = ja
        while i < total:
            r = pg.evaluate('window.nextFrame()')
            sub = 'val' if i % 8 == 0 else 'train'
            nome = f'{i:05d}'
            (TRABALHO / 'images' / sub / f'{nome}.jpg').write_bytes(base64.b64decode(r['png'].split(',', 1)[1]))
            with open(TRABALHO / 'labels' / sub / f'{nome}.txt', 'w') as f:
                for c, x, y, w, h in r['labels']:
                    f.write(f'{int(c)} {x:.5f} {y:.5f} {w:.5f} {h:.5f}\n')
                    contagem[int(c)] += 1
            i += 1
            if i % 200 == 0:
                print(f'{i}/{total} imagens · objetos: {dict(zip(NOMES, contagem))}', flush=True)
        b.close()


def treinar(epocas):
    from ultralytics import YOLO
    (TRABALHO / 'dados.yaml').write_text(
        f"path: {TRABALHO.as_posix()}\ntrain: images/train\nval: images/val\nnames:\n" + ''.join(f'  {i}: {n}\n' for i, n in enumerate(NOMES)))
    modelo = YOLO('yolov8n.pt')
    modelo.train(data=str(TRABALHO / 'dados.yaml'), epochs=epocas, imgsz=640, batch=24, device=0, workers=4, patience=12,
                 project=str(TRABALHO / 'runs'), name='onda', exist_ok=True, verbose=False, plots=False)
    return TRABALHO / 'runs' / 'onda' / 'weights' / 'best.pt'


def medir(pesos):
    from ultralytics import YOLO
    import ultralytics
    m = YOLO(str(pesos)).val(data=str(TRABALHO / 'dados.yaml'), device=0, workers=2, verbose=False, plots=False)
    por_classe = {NOMES[int(c)]: {'precisao': round(float(m.box.p[i]), 3), 'recall': round(float(m.box.r[i]), 3), 'map50': round(float(m.box.ap50[i]), 3)}
                  for i, c in enumerate(m.box.ap_class_index)}
    # Lacuna simulação-realidade: a mesma imagem real no detector nosso e no pré-treinado.
    real = Path(ultralytics.__file__).parent / 'assets' / 'bus.jpg'
    nosso = YOLO(str(pesos)).predict(str(real), conf=0.35, verbose=False, device=0)[0]
    coco = YOLO('yolov8n.pt').predict(str(real), conf=0.35, verbose=False, device=0)[0]
    return {
        'map50': round(float(m.box.map50), 3), 'map50_95': round(float(m.box.map), 3), 'por_classe': por_classe,
        'imagem_real': {'arquivo': 'bus.jpg, exemplo do próprio Ultralytics', 'nosso_modelo': len(nosso.boxes), 'pre_treinado_coco': len(coco.boxes), 'objetos_visiveis_aprox': 5},
    }


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    total = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
    epocas = int(sys.argv[2]) if len(sys.argv) > 2 else 40
    gerar(total)
    pesos = treinar(epocas)
    metricas = medir(pesos)
    (SAIDA / 'images' / 'val').mkdir(parents=True, exist_ok=True)
    shutil.copy(pesos, SAIDA / 'best.pt')
    amostra = sorted((TRABALHO / 'images' / 'val').glob('*.jpg'))
    random.Random(1).shuffle(amostra)
    for a in amostra[:40]:
        shutil.copy(a, SAIDA / 'images' / 'val' / a.name)
    (SAIDA / 'metricas.json').write_text(json.dumps(metricas, ensure_ascii=False, indent=1), encoding='utf-8')
    print(json.dumps(metricas, ensure_ascii=False))


if __name__ == '__main__':
    main()
