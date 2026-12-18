#!/usr/bin/env python3
"""Grava cenas da demo em vídeo com o navegador automatizado. Precisa do site em localhost:8090.
Uso: python src/tools/gravar_video.py [pasta_de_saida]
A qualidade depende da placa de vídeo em modo headless; a gravação pela tela (OBS) segue sendo a opção final.
"""
import os
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

SAIDA = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / 'video')


def clicar(pg, texto):
    pg.get_by_role('button', name=texto, exact=True).click()


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    SAIDA.mkdir(exist_ok=True)
    tmp = Path(os.environ.get('TEMP', '.')) / 'onda-video'
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, args=['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'])
        ctx = b.new_context(viewport={'width': 1600, 'height': 900}, record_video_dir=str(tmp), record_video_size={'width': 1600, 'height': 900})
        pg = ctx.new_page()
        pg.goto('http://localhost:8090')
        pg.wait_for_selector('#carregando', state='detached', timeout=180000)
        print('pico: centro inteiro'); time.sleep(20)
        clicar(pg, 'Cruzamento'); print('pico: cruzamento da Paulista'); time.sleep(20)
        clicar(pg, 'Ambulância'); print('ambulância'); time.sleep(25)
        clicar(pg, 'Centro inteiro'); clicar(pg, 'Chuva'); print('chuva'); time.sleep(15)
        clicar(pg, 'Chuva'); clicar(pg, 'Livre · 03h'); print('madrugada'); time.sleep(20)
        clicar(pg, 'Pico · 18h'); clicar(pg, '16×'); print('pico acelerado'); time.sleep(20)
        video = pg.video
        ctx.close()
        destino = SAIDA / 'demo_onda_verde.webm'
        video.save_as(str(destino))
        b.close()
    print('vídeo salvo em', destino, round(destino.stat().st_size / 1e6, 1), 'MB')


if __name__ == '__main__':
    main()
