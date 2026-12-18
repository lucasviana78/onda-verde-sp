import json
from typing import List, Optional

from django.db import transaction
from django.db.models import Sum
from ninja import NinjaAPI, Schema
from ninja.errors import HttpError

from . import seguranca
from .models import Alerta, Camera, Contagem, Decisao, Metrica
from .operador import OperadorIndisponivel, perguntar

api = NinjaAPI(title='Onda Verde', version='1.0')


class CameraIn(Schema):
    id: str
    nome: str
    eixo_a: str = ''
    eixo_b: str = ''
    x: float = 0
    z: float = 0


class ContagemIn(Schema):
    camera: str
    relogio: str = ''
    carros_a: int = 0
    carros_b: int = 0
    bicis_a: int = 0
    bicis_b: int = 0
    pedestres_a: int = 0
    pedestres_b: int = 0


class DecisaoIn(Schema):
    camera: str
    relogio: str = ''
    acao: str
    fase: str
    pressao_a: float = 0
    pressao_b: float = 0
    controlador: str = 'ia'


class MetricaIn(Schema):
    relogio: str = ''
    cenario: str
    controlador: str
    dados: dict


class Lote(Schema):
    cameras: List[CameraIn] = []
    contagens: List[ContagemIn] = []
    decisoes: List[DecisaoIn] = []
    metricas: List[MetricaIn] = []


class Pergunta(Schema):
    pergunta: str


def exigir_assinatura(request):
    if not seguranca.assinatura_ok(request.body, request.headers.get('X-Assinatura')):
        return False
    return True


@api.post('/eventos')
def receber_lote(request):
    """Lote assinado do simulador. Assinatura errada recusa tudo; contagem suspeita recusa só a câmera."""
    if not exigir_assinatura(request):
        for item in json.loads(request.body or '{}').get('contagens', [])[:1]:
            cam = Camera.objects.filter(id=item.get('camera')).first()
            if cam:
                seguranca.rejeitar_camera(cam, 'assinatura inválida')
        raise HttpError(401, 'Assinatura inválida')
    lote = Lote.parse_raw(request.body)
    recusadas = []
    with transaction.atomic():
        for c in lote.cameras:
            Camera.objects.update_or_create(id=c.id, defaults=c.dict(exclude={'id'}))
        cams = {c.id: c for c in Camera.objects.filter(id__in={x.camera for x in lote.contagens} | {x.camera for x in lote.decisoes})}
        novas = []
        for c in lote.contagens:
            cam = cams.get(c.camera)
            if not cam:
                recusadas.append(c.camera)  # câmera que o sistema não conhece
                continue
            motivo = seguranca.contagem_suspeita(cam, c.carros_a, c.carros_b)
            aceita = motivo is None and cam.status != 'suspeita'
            novas.append(Contagem(camera=cam, aceita=aceita, **c.dict(exclude={'camera'})))
            seguranca.marcar_vista(cam)
            if aceita:
                cam.ultima_a, cam.ultima_b = c.carros_a, c.carros_b
            if motivo:
                seguranca.rejeitar_camera(cam, motivo)
            if not aceita:
                recusadas.append(c.camera)
        Contagem.objects.bulk_create(novas)
        vistas = [cams[c.camera] for c in lote.contagens if c.camera in cams]
        if vistas:
            Camera.objects.bulk_update(list({c.id: c for c in vistas}.values()), ['visto_em', 'status', 'controle', 'ultima_a', 'ultima_b'])
        Decisao.objects.bulk_create([Decisao(camera=cams[d.camera], **d.dict(exclude={'camera'})) for d in lote.decisoes if d.camera in cams])
        for m in lote.metricas:
            Metrica.objects.create(**m.dict())
    return {'recusadas': recusadas}


@api.get('/cameras')
def cameras(request, status: Optional[str] = None):
    seguranca.checar_offline()
    q = Camera.objects.all()
    if status:
        q = q.filter(status=status)
    return list(q.values('id', 'nome', 'status', 'controle', 'eixo_a', 'eixo_b'))


@api.get('/alerts')
def alertas(request, abertos: bool = True):
    seguranca.checar_offline()
    q = Alerta.objects.select_related('camera').order_by('-criado_em')
    if abertos:
        q = q.filter(aberto=True)
    return [{'id': a.id, 'camera': a.camera.nome, 'tipo': a.tipo, 'detalhe': a.detalhe, 'criado_em': a.criado_em} for a in q[:20]]


@api.get('/decisoes')
def decisoes(request, camera: Optional[str] = None, limite: int = 50):
    q = Decisao.objects.order_by('-criado_em')
    if camera:
        q = q.filter(camera_id=camera)
    return list(q.values('camera_id', 'relogio', 'acao', 'fase', 'pressao_a', 'pressao_b', 'controlador')[:min(limite, 500)])


@api.get('/metricas')
def metricas(request):
    ultimas = {}
    for m in Metrica.objects.order_by('-criado_em')[:20]:
        ultimas.setdefault(m.controlador, {'relogio': m.relogio, 'cenario': m.cenario, **m.dados})
    return ultimas


@api.post('/cameras/{camera_id}/reabilitar')
def reabilitar(request, camera_id: str):
    """Só depois de alguém conferir a câmera: ela volta a influenciar o semáforo."""
    if not exigir_assinatura(request):
        raise HttpError(401, 'Assinatura inválida')
    cam = Camera.objects.filter(id=camera_id).first()
    if not cam:
        raise HttpError(404, 'Câmera não encontrada')
    cam.status, cam.controle = 'ok', 'ia'
    cam.save(update_fields=['status', 'controle'])
    Alerta.objects.filter(camera=cam, aberto=True).update(aberto=False)
    return {'status': 'ok'}


@api.post('/operator/ask')
def operador(request, corpo: Pergunta):
    if not corpo.pergunta.strip():
        raise HttpError(400, 'Escreva uma pergunta.')
    try:
        return {'resposta': perguntar(corpo.pergunta[:1000])}
    except OperadorIndisponivel as e:
        raise HttpError(503, str(e))


@api.get('/saude')
def saude(request):
    return {'cameras': Camera.objects.count(), 'contagens': Contagem.objects.aggregate(t=Sum('carros_a'))['t'] or 0, 'status': 'ok'}
