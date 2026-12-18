"""Testa o laço do operador sem gastar API: um servidor falso pede uma ferramenta e depois responde.

Prova o código daqui (ferramentas, laço e tratamento de erro), não a resposta real do Claude.
Uso: python manage.py shell -c "from trafego.teste_operador import rodar; rodar()"
"""
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

pedidos = []


class Falso(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        corpo = json.loads(self.rfile.read(int(self.headers['content-length'])))
        pedidos.append({'corpo': corpo, 'beta': self.headers.get('anthropic-beta')})
        tem_resultado = any(isinstance(m['content'], list) and any(b.get('type') == 'tool_result' for b in m['content']) for m in corpo['messages'])
        if tem_resultado:
            conteudo, parada = [{'type': 'text', 'text': 'A Paulista está com alertas sob controle.'}], 'end_turn'
        else:
            conteudo, parada = [{'type': 'tool_use', 'id': 'toolu_1', 'name': 'alertas_abertos', 'input': {}}], 'tool_use'
        saida = json.dumps({'id': 'msg_1', 'type': 'message', 'role': 'assistant', 'model': corpo['model'], 'content': conteudo,
                            'stop_reason': parada, 'stop_sequence': None, 'usage': {'input_tokens': 1, 'output_tokens': 1}}).encode()
        self.send_response(200); self.send_header('content-type', 'application/json'); self.send_header('content-length', str(len(saida))); self.end_headers()
        self.wfile.write(saida)


def rodar():
    srv = HTTPServer(('127.0.0.1', 18999), Falso)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    os.environ['ANTHROPIC_BASE_URL'] = 'http://127.0.0.1:18999'
    os.environ['ANTHROPIC_API_KEY'] = 'teste-sem-valor'
    from .operador import perguntar
    resposta = perguntar('Tem algum alerta aberto?')
    primeiro = pedidos[0]
    segundo = pedidos[1]['corpo']['messages'][-1]['content'][0]
    print('resposta:', resposta)
    print('modelo:', primeiro['corpo']['model'], '| beta:', primeiro['beta'], '| fallbacks:', primeiro['corpo'].get('fallbacks'), '| effort:', primeiro['corpo'].get('output_config'))
    print('ferramentas:', [t['name'] for t in primeiro['corpo']['tools']])
    print('resultado da ferramenta enviado de volta:', str(segundo.get('content'))[:200])
    srv.shutdown()
