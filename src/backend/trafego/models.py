from django.db import models


class Camera(models.Model):
    """Um ESP32-CAM em um cruzamento. Guarda só metadados: nenhuma imagem passa pelo banco."""
    id = models.CharField(primary_key=True, max_length=20)
    nome = models.CharField(max_length=200)
    eixo_a = models.CharField(max_length=120, default='')
    eixo_b = models.CharField(max_length=120, default='')
    x = models.FloatField(default=0)
    z = models.FloatField(default=0)
    status = models.CharField(max_length=12, default='ok')  # ok | offline | suspeita
    controle = models.CharField(max_length=10, default='ia')  # ia | fixo
    visto_em = models.DateTimeField(null=True)
    ultima_a = models.IntegerField(null=True)  # última contagem aceita, para checar saltos sem varrer o histórico
    ultima_b = models.IntegerField(null=True)


class Contagem(models.Model):
    camera = models.ForeignKey(Camera, on_delete=models.CASCADE, related_name='contagens')
    criado_em = models.DateTimeField(auto_now_add=True, db_index=True)
    relogio = models.CharField(max_length=8, default='')
    carros_a = models.IntegerField(default=0)
    carros_b = models.IntegerField(default=0)
    bicis_a = models.IntegerField(default=0)
    bicis_b = models.IntegerField(default=0)
    pedestres_a = models.IntegerField(default=0)
    pedestres_b = models.IntegerField(default=0)
    aceita = models.BooleanField(default=True)


class Decisao(models.Model):
    camera = models.ForeignKey(Camera, on_delete=models.CASCADE, related_name='decisoes')
    criado_em = models.DateTimeField(auto_now_add=True, db_index=True)
    relogio = models.CharField(max_length=8, default='')
    acao = models.CharField(max_length=20)  # mantém | troca | ambulância
    fase = models.CharField(max_length=1)  # A | B
    pressao_a = models.FloatField(default=0)
    pressao_b = models.FloatField(default=0)
    controlador = models.CharField(max_length=10, default='ia')


class Alerta(models.Model):
    camera = models.ForeignKey(Camera, on_delete=models.CASCADE, related_name='alertas')
    criado_em = models.DateTimeField(auto_now_add=True, db_index=True)
    tipo = models.CharField(max_length=20)  # offline | adulterada
    detalhe = models.CharField(max_length=300)
    aberto = models.BooleanField(default=True)


class Metrica(models.Model):
    """Fotografia do placar: um registro por cidade a cada envio."""
    criado_em = models.DateTimeField(auto_now_add=True, db_index=True)
    relogio = models.CharField(max_length=8, default='')
    cenario = models.CharField(max_length=10)
    controlador = models.CharField(max_length=10)
    dados = models.JSONField()
