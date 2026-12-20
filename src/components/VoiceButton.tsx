// 🎤 A voice instruction (Haim, 2026-12-20): tap to record, tap again to stop; the recording goes to
// POST /api/transcribe (Gemini) and the text comes back into the box, to read / fix before sending.
import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';

const MAX_SEC = 150;

export default function VoiceButton({ onText, disabled }: { onText: (text: string) => void; disabled?: boolean }) {
  const [state, setState] = useState<'idle' | 'rec' | 'busy'>('idle');
  const [sec, setSec] = useState(0);
  const [err, setErr] = useState('');
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); rec.current?.stream.getTracks().forEach(t => t.stop()); }, []);

  const start = async () => {
    setErr('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { setErr('הדפדפן הזה לא מאפשר הקלטה'); return; }
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { setErr('אין גישה למיקרופון - צריך לאשר בדפדפן'); return; }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(m => MediaRecorder.isTypeSupported?.(m)) || '';
    const r = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
    const parts: Blob[] = [];
    r.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    r.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      if (timer.current) { clearInterval(timer.current); timer.current = null; }
      const blob = new Blob(parts, { type: r.mimeType || mime || 'audio/webm' });
      setState('busy');
      try {
        const d = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob }).then(x => x.json());
        if (d?.success && d.text) onText(d.text);
        else setErr(d?.error || 'לא נשמע דיבור - נסו שוב');
      } catch { setErr('שגיאת רשת בתמלול'); }
      setState('idle');
    };
    rec.current = r;
    r.start();
    setSec(0); setState('rec');
    timer.current = window.setInterval(() => setSec(s => { if (s + 1 >= MAX_SEC) r.state === 'recording' && r.stop(); return s + 1; }), 1000);
  };
  const stop = () => { if (rec.current?.state === 'recording') rec.current.stop(); };

  return (
    <span className="inline-flex items-center gap-1">
      {state === 'rec' ? (
        <button type="button" onClick={stop} className="inline-flex items-center gap-1 bg-red-600 text-white font-bold rounded-lg px-3 py-1.5 animate-pulse">⏹️ סיים ({sec}ש׳)</button>
      ) : (
        <button type="button" onClick={start} disabled={disabled || state === 'busy'} title="הקליטו את ההוראה בקול - היא תיכתב בתיבה ואפשר לתקן לפני השליחה"
          className="inline-flex items-center gap-1 border border-gray-300 bg-white rounded-lg px-3 py-1.5 hover:bg-gray-50 disabled:opacity-50">
          {state === 'busy' ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> מתמלל…</> : '🎤 הקלטה'}
        </button>
      )}
      {err && <span className="text-red-600">{err}</span>}
    </span>
  );
}
