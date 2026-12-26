// 🎤 A voice instruction (Haim, 2026-12-20): tap, speak, tap again to stop. The words
// appear in the box while the person speaks (Haim, 2026-12-26; utils/liveSpeech.ts), to read / fix before
// sending. Where the browser can't do that, the recording goes to POST /api/transcribe (Gemini) at the end.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { canSpeakLive, speakLive } from '../utils/liveSpeech';

const MAX_SEC = 150;

// Dictated text goes on a new line after what is already in the box
const join = (before: string, said: string) => (before.trim() ? `${before.trim()}\n${said}` : said);

export default function VoiceButton({ value, onChange, field, disabled }: {
  value: string; onChange: (text: string) => void; field?: React.RefObject<HTMLTextAreaElement | null>; disabled?: boolean;
}) {
  const [state, setState] = useState<'idle' | 'live' | 'rec' | 'busy'>('idle');
  const [sec, setSec] = useState(0);
  const [err, setErr] = useState('');
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<number | null>(null);
  const live = useRef<ReturnType<typeof speakLive> | null>(null);
  const [fixing, setFixing] = useState(false); // the words are in the box, being corrected
  const [undo, setUndo] = useState<{ before: string; after: string } | null>(null);
  const recordNext = useRef(false); // nothing was heard live: the next tap records instead
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  // The newest words stay in sight, and what the person types meanwhile is kept
  useLayoutEffect(() => {
    if (!live.current) return;
    live.current.typed(value);
    if (field?.current) field.current.scrollTop = field.current.scrollHeight;
  }, [value]);
  // sent while still speaking: stop, or the next words would land in the emptied box
  useEffect(() => {
    if (!disabled || !live.current) return;
    live.current.abort(); live.current = null; setState('idle');
  }, [disabled]);
  useEffect(() => () => { live.current?.abort(); if (timer.current) clearInterval(timer.current); rec.current?.stream.getTracks().forEach(t => t.stop()); }, []);

  const start = () => {
    setErr(''); setUndo(null);
    const base = value;
    if (!canSpeakLive() || recordNext.current) { recordNext.current = false; record(); return; }
    setState('live');
    live.current = speakLive({
      base,
      join,
      write: text => latest.current.onChange(text),
      onEnd: async ({ text, said, edited, failed, error }) => {
        live.current = null;
        setState('idle');
        if (failed) { record(); return; }
        if (!said) { recordNext.current = true; setErr('לא נשמע דיבור - לחצו שוב ונסו'); }
        else if (error) setErr('ההכתבה נעצרה - לחצו שוב כדי להמשיך');
        if (!said || edited) return;
        // words heard wrong are corrected - only if nobody touched the box (or sent it) meanwhile
        setState('busy'); setFixing(true);
        try {
          const d = await fetch('/api/dictation/polish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: said, before: base }) }).then(x => x.json());
          const after = d?.success && d.text ? join(base, d.text) : text;
          if (after !== text && latest.current.value === text) { latest.current.onChange(after); setUndo({ before: text, after }); }
        } catch { /* the words themselves are already in the box */ }
        setFixing(false); setState('idle');
      },
    });
  };

  const record = async () => {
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
        if (d?.success && d.text) latest.current.onChange(join(latest.current.value, d.text));
        else setErr(d?.error || 'לא נשמע דיבור - נסו שוב');
      } catch { setErr('שגיאת רשת בתמלול'); }
      setState('idle');
    };
    rec.current = r;
    r.start();
    setSec(0); setState('rec');
    timer.current = window.setInterval(() => setSec(s => { if (s + 1 >= MAX_SEC) r.state === 'recording' && r.stop(); return s + 1; }), 1000);
  };
  const stop = () => { if (live.current) live.current.stop(); else if (rec.current?.state === 'recording') rec.current.stop(); };

  return (
    <span className="inline-flex items-center gap-1">
      {state === 'rec' || state === 'live' ? (
        <button type="button" onClick={stop} className="inline-flex items-center gap-1 bg-red-600 text-white font-bold rounded-lg px-3 py-1.5 animate-pulse">⏹️ סיים{state === 'rec' && ` (${sec}ש׳)`}</button>
      ) : (
        <button type="button" onClick={start} disabled={disabled || state === 'busy'} title="הקליטו את ההוראה בקול - היא תיכתב בתיבה ואפשר לתקן לפני השליחה"
          className="inline-flex items-center gap-1 border border-gray-300 bg-white rounded-lg px-3 py-1.5 hover:bg-gray-50 disabled:opacity-50">
          {state === 'busy' ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> {fixing ? 'מתקן…' : 'מתמלל…'}</> : '🎤 הקלטה'}
        </button>
      )}
      {undo && state === 'idle' && value === undo.after && (
        <button type="button" onClick={() => { onChange(undo.before); setUndo(null); }} title="הטקסט תוקן אוטומטית אחרי ההכתבה - לחצו כדי להחזיר את המילים כמו שנקלטו"
          className="text-gray-500 underline whitespace-nowrap">↩️ בטל תיקון</button>
      )}
      {err && <span className="text-red-600">{err}</span>}
    </span>
  );
}
