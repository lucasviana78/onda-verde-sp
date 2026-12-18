#!/usr/bin/env python3
"""Treina o YOLO com imagens reais do COCO e imagens da cidade 3D, e mede nos dois mundos.

O vídeo de Montreal não entra no treino nem na escolha do modelo: é o teste final.
Rode de uma pasta do Windows, não de dentro do caminho do WSL.

Uso: python train_yolo_misto.py preparar [imagens_treino] [imagens_val]
     python train_yolo_misto.py treinar [epocas]
     python train_yolo_misto.py medir [pesos_antigos]
     python train_yolo_misto.py publicar <pasta data/yolo>
"""
import json
import os
import random
import sys
import urllib.request
import zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

NOMES = ['carro', 'onibus', 'bici', 'pedestre']
# Moto e caminhão contam como carro, igual à contagem que o semáforo recebe.
DE_COCO = {'person': 3, 'bicycle': 2, 'car': 0, 'motorcycle': 0, 'truck': 0, 'bus': 1}
VEICULOS = {0, 1, 2}
SEMENTE = 2026
BASE = Path(os.environ['LOCALAPPDATA']) / 'onda-verde'
CIDADE = BASE / 'yolo'
COCO = BASE / 'coco'
RUNS = BASE / 'runs'
ANOTACOES = 'http://images.cocodataset.org/annotations/annotations_trainval2017.zip'


def baixar(url, destino):
    if destino.exists():
        return
    temporario = destino.with_name(destino.name + '.parte')
    req = urllib.request.Request(url, headers={'User-Agent': 'onda-verde-poc/1.0'})
    with urllib.request.urlopen(req, timeout=120) as r, open(temporario, 'wb') as f:
        while bloco := r.read(1 << 20):
            f.write(bloco)
    temporario.replace(destino)


def sobreposicao(dentro, fora):
    """Fração da caixa `dentro` coberta por `fora`; caixas em x, y, largura, altura."""
    largura = min(dentro[0] + dentro[2], fora[0] + fora[2]) - max(dentro[0], fora[0])
    altura = min(dentro[1] + dentro[3], fora[1] + fora[3]) - max(dentro[1], fora[1])
    if largura <= 0 or altura <= 0:
        return 0
    return largura * altura / max(dentro[2] * dentro[3], 1e-6)


def selecionar(arquivo, limite):
    """Escolhe imagens com veículo e devolve os rótulos no formato do YOLO."""
    dados = json.loads(arquivo.read_text(encoding='utf-8'))
    nome_categoria = {c['id']: c['name'] for c in dados['categories']}
    imagens = {i['id']: i for i in dados['images']}
    caixas, multidao = defaultdict(list), set()
    for a in dados['annotations']:
        nome = nome_categoria[a['category_id']]
        if nome not in DE_COCO:
            continue
        if a.get('iscrowd'):
            multidao.add(a['image_id'])  # multidão sem caixa individual ensinaria a ignorar objetos
            continue
        caixas[a['image_id']].append((nome, a['bbox']))

    selecionadas = {}
    for id_imagem, lista in caixas.items():
        if id_imagem in multidao or not any(DE_COCO[n] in VEICULOS for n, _ in lista):
            continue
        rodas = [b for n, b in lista if n in ('bicycle', 'motorcycle')]
        rotulos = []
        for nome, b in lista:
            # Quem está sobre bicicleta ou moto não é pedestre, como no rótulo da cidade 3D.
            if nome == 'person' and any(sobreposicao(b, r) > 0.5 for r in rodas):
                continue
            img = imagens[id_imagem]
            rotulos.append((DE_COCO[nome], (b[0] + b[2] / 2) / img['width'], (b[1] + b[3] / 2) / img['height'], b[2] / img['width'], b[3] / img['height']))
        selecionadas[id_imagem] = rotulos
    ids = sorted(selecionadas)
    random.Random(SEMENTE).shuffle(ids)
    return [(imagens[i], selecionadas[i]) for i in ids[:limite]]


def preparar(n_treino, n_val):
    (COCO / 'zip').mkdir(parents=True, exist_ok=True)
    pacote = COCO / 'zip' / 'annotations_trainval2017.zip'
    print('baixando anotações...', flush=True)
    baixar(ANOTACOES, pacote)
    with zipfile.ZipFile(pacote) as z:
        for nome in ('annotations/instances_train2017.json', 'annotations/instances_val2017.json'):
            if not (COCO / 'zip' / nome).exists():
                z.extract(nome, COCO / 'zip')

    for sub, origem, limite in (('train', 'train2017', n_treino), ('val', 'val2017', n_val)):
        escolhidas = selecionar(COCO / 'zip' / 'annotations' / f'instances_{origem}.json', limite)
        (COCO / 'images' / sub).mkdir(parents=True, exist_ok=True)
        (COCO / 'labels' / sub).mkdir(parents=True, exist_ok=True)
        contagem = [0, 0, 0, 0]
        for _, rotulos in escolhidas:
            for r in rotulos:
                contagem[r[0]] += 1
        print(f'{sub}: {len(escolhidas)} imagens, objetos {dict(zip(NOMES, contagem))}', flush=True)

        falhas = []

        def buscar(item):
            img, rotulos = item
            destino = COCO / 'images' / sub / img['file_name']
            try:
                baixar(f'http://images.cocodataset.org/{origem}/{img["file_name"]}', destino)
            except Exception as e:
                falhas.append((img['file_name'], str(e)))
                return
            with open(COCO / 'labels' / sub / (destino.stem + '.txt'), 'w') as f:
                for c, x, y, w, h in rotulos:
                    f.write(f'{c} {x:.5f} {y:.5f} {w:.5f} {h:.5f}\n')

        with ThreadPoolExecutor(12) as ex:
            for i, _ in enumerate(ex.map(buscar, escolhidas), 1):
                if i % 500 == 0:
                    print(f'{sub}: {i}/{len(escolhidas)}', flush=True)
        print(f'{sub}: pronto, {len(falhas)} falhas {falhas[:3]}', flush=True)


def yaml_de(nome, treino, val):
    arquivo = BASE / f'{nome}.yaml'
    lista = lambda pastas: '[' + ', '.join(p.as_posix() for p in pastas) + ']'
    arquivo.write_text(f'train: {lista(treino)}\nval: {lista(val)}\nnames:\n' + ''.join(f'  {i}: {n}\n' for i, n in enumerate(NOMES)))
    return arquivo


def yamls():
    ct, cv = CIDADE / 'images' / 'train', CIDADE / 'images' / 'val'
    rt, rv = COCO / 'images' / 'train', COCO / 'images' / 'val'
    return yaml_de('misto', [ct, rt], [cv, rv]), yaml_de('so_cidade', [ct], [cv]), yaml_de('so_coco', [rt], [rv])


def treinar(epocas):
    from ultralytics import YOLO
    misto, _, _ = yamls()
    YOLO(str(BASE / 'yolov8n.pt')).train(
        data=str(misto), epochs=epocas, imgsz=640, batch=24, device=0, workers=4, patience=12,
        project=str(RUNS), name='misto', exist_ok=True, verbose=False, plots=False)


def resumo(m):
    por_classe = {NOMES[int(c)]: {'precisao': round(float(m.box.p[i]), 3), 'recall': round(float(m.box.r[i]), 3), 'map50': round(float(m.box.ap50[i]), 3)}
                  for i, c in enumerate(m.box.ap_class_index)}
    return {'map50': round(float(m.box.map50), 3), 'map50_95': round(float(m.box.map), 3), 'por_classe': por_classe}


def medir():
    from ultralytics import YOLO
    _, cidade, coco = yamls()
    saida = {}
    modelos = {'antigo': RUNS / 'onda' / 'weights' / 'best.pt', 'misto': RUNS / 'misto' / 'weights' / 'best.pt'}
    if not modelos['antigo'].exists():
        modelos['antigo'] = Path(sys.argv[2])
    for nome, pesos in modelos.items():
        saida[nome] = {
            'cidade': resumo(YOLO(str(pesos)).val(data=str(cidade), device=0, workers=2, verbose=False, plots=False)),
            'coco': resumo(YOLO(str(pesos)).val(data=str(coco), device=0, workers=2, verbose=False, plots=False)),
        }
    print(json.dumps(saida, ensure_ascii=False, indent=1))
    (BASE / 'comparacao_yolo.json').write_text(json.dumps(saida, ensure_ascii=False, indent=1), encoding='utf-8')


def publicar(pasta_dados):
    """Grava em data/yolo o modelo misto e as métricas que a medição final e a página leem."""
    import shutil
    import ultralytics
    from ultralytics import YOLO
    pasta = Path(pasta_dados)
    comparacao = json.loads((BASE / 'comparacao_yolo.json').read_text(encoding='utf-8'))
    pesos = RUNS / 'misto' / 'weights' / 'best.pt'
    foto = Path(ultralytics.__file__).parent / 'assets' / 'bus.jpg'
    metricas = {
        **comparacao['misto']['cidade'],
        'real_coco': comparacao['misto']['coco'],
        'modelo_so_cidade': comparacao['antigo'],
        'imagem_real': {
            'arquivo': 'bus.jpg, exemplo do próprio Ultralytics',
            'nosso_modelo': len(YOLO(str(pesos)).predict(str(foto), conf=0.35, verbose=False, device=0)[0].boxes),
            'pre_treinado_coco': len(YOLO(str(BASE / 'yolov8n.pt')).predict(str(foto), conf=0.35, verbose=False, device=0)[0].boxes),
            'objetos_visiveis_aprox': 5,
        },
    }
    if not (pasta / 'best_so_cidade.pt').exists():
        shutil.copy(pasta / 'best.pt', pasta / 'best_so_cidade.pt')
    shutil.copy(pesos, pasta / 'best.pt')
    (pasta / 'metricas.json').write_text(json.dumps(metricas, ensure_ascii=False, indent=1), encoding='utf-8')
    print(json.dumps(metricas['imagem_real'], ensure_ascii=False))


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    acao = sys.argv[1] if len(sys.argv) > 1 else ''
    if acao == 'preparar':
        preparar(int(sys.argv[2]) if len(sys.argv) > 2 else 6000, int(sys.argv[3]) if len(sys.argv) > 3 else 1000)
    elif acao == 'treinar':
        treinar(int(sys.argv[2]) if len(sys.argv) > 2 else 40)
    elif acao == 'medir':
        medir()
    elif acao == 'publicar':
        publicar(sys.argv[2])
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main()
