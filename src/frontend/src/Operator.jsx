import React, { useEffect, useRef, useState } from 'react';

// Operador com LLM: pergunta por texto ou voz e ouve a resposta. Ele só consulta; nunca comanda o semáforo.
export default function Operator() {
  const [text, setText] = useState(''), [chat, setChat] = useState([]), [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false), [alerts, setAlerts] = useState([]), [voiceOut, setVoiceOut] = useState(false);
  const recRef = useRef(null), boxRef = useRef(null);
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;

  useEffect(() => {
    let alive = true;
    const load = () => fetch('/api/alerts?abertos=true').then(r => (r.ok ? r.json() : [])).then(a => { if (alive) setAlerts(a); }).catch(() => {});
    load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  useEffect(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight; }, [chat]);

  async function ask(q, speak) {
    if (!q.trim() || busy) return;
    setChat(c => [...c, { who: 'eu', text: q }]);
    setText(''); setBusy(true);
    try {
      const r = await fetch('/api/operator/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pergunta: q }) });
      const data = await r.json().catch(() => ({}));
      const answer = r.ok ? data.resposta : (data.detail || 'O operador não respondeu. Confira se o backend está no ar.');
      setChat(c => [...c, { who: 'op', text: answer }]);
      if ((speak || voiceOut) && r.ok && window.speechSynthesis) {
        const u = new SpeechSynthesisUtterance(answer); u.lang = 'pt-BR'; window.speechSynthesis.speak(u);
      }
    } catch (e) {
      setChat(c => [...c, { who: 'op', text: 'O backend não está no ar. Rode docker compose up.' }]);
    } finally { setBusy(false); }
  }
  function listen() {
    if (!Speech) return;
    if (listening) { recRef.current?.stop(); return; }
    const rec = new Speech();
    rec.lang = 'pt-BR'; rec.interimResults = false;
    rec.onresult = e => ask(e.results[0][0].transcript, true);
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec; setListening(true); rec.start();
  }
  return (
    <div className="operador">
      <div className="cartao-cab"><h3>Operador</h3><span className="nota">pergunte por texto ou voz</span></div>
      {alerts.slice(0, 3).map(a => <div key={a.id} className="alerta">Alerta: {a.camera} · {a.detalhe}</div>)}
      <div className="chat" ref={boxRef}>
        {chat.length === 0 && <span className="nota">Pergunte, por exemplo: “quais cruzamentos têm mais carros parados agora?”</span>}
        {chat.map((m, i) => <div key={i} className={m.who === 'eu' ? 'eu' : ''}>{m.text}</div>)}
        {busy && <span className="nota">Consultando o banco…</span>}
      </div>
      <form onSubmit={e => { e.preventDefault(); ask(text); }}>
        <input id="pergunta" value={text} onChange={e => setText(e.target.value)} placeholder="Faça uma pergunta ao operador" aria-label="Pergunta ao operador" />
        <button type="submit" disabled={busy}>Perguntar</button>
        {Speech && <button type="button" className={listening ? 'ativo' : ''} onClick={listen}>{listening ? 'Ouvindo…' : 'Falar'}</button>}
        <button type="button" className={voiceOut ? 'ativo' : ''} onClick={() => setVoiceOut(!voiceOut)} aria-pressed={voiceOut}>Ler respostas</button>
      </form>
    </div>
  );
}
