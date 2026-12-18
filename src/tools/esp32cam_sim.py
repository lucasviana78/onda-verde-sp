#!/usr/bin/env python3
"""ESP32-CAM simulado no CMD: lê imagens, conta com YOLO e envia só a contagem, assinada.

Exemplos:
  python src/tools/esp32cam_sim.py --camera cam-811 --imagens data/yolo/images/val --modelo data/yolo/best.pt
  python src/tools/esp32cam_sim.py --camera cam-811 --sem-visao
  python src/tools/esp32cam_sim.py --camera cam-811 --sem-visao --adulterar
  python src/tools/esp32cam_sim.py --camera cam-811 --sem-visao --cair-apos 10
  python src/tools/esp32cam_sim.py --camera cam-811 --sem-visao --chave-errada
"""
import argparse
import glob
import hashlib
import hmac
import json
import os
import random
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime

NOMES = ['carro', 'onibus', 'bici', 'pedestre']


class Camera:
    def __init__(self, args):
        self.args = args
        self.segredo = (b'chave-roubada' if args.chave_errada else os.environ.get('CAM_SECRET', 'onda-verde-dev').encode())
        self.modelo = None
        self.imagens = []
        if not args.sem_visao:
            from ultralytics import YOLO
            self.modelo = YOLO(args.modelo)
            self.imagens = sorted(glob.glob(os.path.join(args.imagens, '*.jpg')))
            if not self.imagens:
                sys.exit(f'Nenhuma imagem .jpg em {args.imagens}')

    def contar(self, i):
        """Devolve (carros, bicis, pedestres) e descarta a imagem: nada dela sai daqui."""
        if self.modelo is None:
            return random.randint(0, 12), random.randint(0, 2), random.randint(0, 4)
        r = self.modelo.predict(self.imagens[i % len(self.imagens)], conf=0.35, verbose=False)[0]
        classes = [int(c) for c in r.boxes.cls.tolist()]
        return classes.count(0) + classes.count(1), classes.count(2), classes.count(3)

    def enviar(self, corpo):
        texto = json.dumps(corpo).encode()
        assinatura = hmac.new(self.segredo, texto, hashlib.sha256).hexdigest()
        req = urllib.request.Request(f'{self.args.api}/eventos', data=texto, headers={'Content-Type': 'application/json', 'X-Assinatura': assinatura})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            return e.code, {}
        except (urllib.error.URLError, TimeoutError) as e:
            return f'sem resposta: {e}', {}

    def rodar(self):
        a = self.args
        print(f'[{a.camera}] ligada · API {a.api} · visão: {"YOLO" if self.modelo else "desligada"}')
        i, inicio = 0, time.time()
        while a.quadros == 0 or i < a.quadros:
            if a.cair_apos and time.time() - inicio > a.cair_apos:
                print(f'[{a.camera}] sem energia: parou de enviar. O backend deve alertar em cerca de 30 s.')
                return
            carros, bicis, peds = self.contar(i)
            if a.adulterar and i >= 2:
                carros = 999  # contagem falsa para abrir o verde na marra
            # O simulador usa uma câmera por eixo; aqui a mesma imagem alimenta o eixo A.
            corpo = {'contagens': [{'camera': a.camera, 'relogio': datetime.now().strftime('%H:%M:%S'), 'carros_a': carros, 'bicis_a': bicis, 'pedestres_a': peds}]}
            status, res = self.enviar(corpo)
            situacao = 'aceita' if status == 200 and a.camera not in res.get('recusadas', []) else f'RECUSADA ({status})'
            print(f'[{a.camera}] carros={carros} bicis={bicis} pedestres={peds} → {situacao}')
            i += 1
            time.sleep(a.intervalo)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description='ESP32-CAM simulado no CMD')
    p.add_argument('--camera', required=True)
    p.add_argument('--api', default='http://localhost:8090/api')
    p.add_argument('--imagens', default='data/yolo/images/val')
    p.add_argument('--modelo', default='data/yolo/best.pt')
    p.add_argument('--intervalo', type=float, default=2)
    p.add_argument('--quadros', type=int, default=0, help='0 = sem fim')
    p.add_argument('--sem-visao', action='store_true', help='gera contagens aleatórias, sem YOLO')
    p.add_argument('--adulterar', action='store_true', help='Red Team: envia contagem falsa')
    p.add_argument('--chave-errada', action='store_true', help='Red Team: assina com uma chave roubada errada')
    p.add_argument('--cair-apos', type=float, default=0, help='para de enviar depois de tantos segundos')
    Camera(p.parse_args()).rodar()


if __name__ == '__main__':
    main()
