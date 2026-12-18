"""Blue Team da câmera: assinatura, sanidade da contagem e câmeras que sumiram."""
import hashlib
import hmac
import os
from datetime import timedelta

from django.utils import timezone

from .models import Alerta, Camera

SEGREDO = os.environ.get('CAM_SECRET', 'onda-verde-dev').encode()
OFFLINE_APOS = timedelta(seconds=30)
LIMITE_CARROS = 100  # acima da lotação de um eixo inteiro no alcance da câmera, mesmo em via larga e parada
LIMITE_SALTO = 70  # de um envio para o outro, nem via larga muda tanto


def assinatura(corpo: bytes) -> str:
    return hmac.new(SEGREDO, corpo, hashlib.sha256).hexdigest()


def assinatura_ok(corpo: bytes, recebida: str) -> bool:
    return hmac.compare_digest(assinatura(corpo), recebida or '')


def abrir_alerta(camera, tipo, detalhe):
    if not Alerta.objects.filter(camera=camera, tipo=tipo, aberto=True).exists():
        Alerta.objects.create(camera=camera, tipo=tipo, detalhe=detalhe)


def contagem_suspeita(camera, a, b):
    if min(a, b) < 0:
        return 'contagem negativa'
    if a > LIMITE_CARROS or b > LIMITE_CARROS:
        return f'contagem impossível: {a}/{b} carros'
    if camera.ultima_a is not None and (abs(a - camera.ultima_a) > LIMITE_SALTO or abs(b - camera.ultima_b) > LIMITE_SALTO):
        return f'salto impossível: de {camera.ultima_a}/{camera.ultima_b} para {a}/{b} carros'
    return None


def rejeitar_camera(camera, motivo):
    """Contagem suspeita não entra na decisão: o semáforo volta ao tempo fixo e o operador é avisado."""
    camera.status, camera.controle = 'suspeita', 'fixo'
    camera.save(update_fields=['status', 'controle'])
    abrir_alerta(camera, 'adulterada', f'{motivo}; cruzamento voltou ao tempo fixo')


def marcar_vista(camera):
    """Só muda o objeto; quem chama grava todas as câmeras de uma vez."""
    camera.visto_em = timezone.now()
    if camera.status == 'offline':
        camera.status, camera.controle = 'ok', 'ia'
        Alerta.objects.filter(camera=camera, tipo='offline', aberto=True).update(aberto=False)


def checar_offline():
    limite = timezone.now() - OFFLINE_APOS
    for camera in Camera.objects.filter(visto_em__lt=limite, status='ok'):
        camera.status, camera.controle = 'offline', 'fixo'
        camera.save(update_fields=['status', 'controle'])
        abrir_alerta(camera, 'offline', 'sem sinal há mais de 30 s; cruzamento voltou ao tempo fixo')
