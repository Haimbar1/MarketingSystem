// 🎬 the videos in the making, one tap to go back to each (Haim, 2026-12-12 — "I was in the middle of a video and
// it's hard to find it; I have to go analyst → suggestions → create video"). Data: GET /api/video-studio/mine.
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

const STAGE: Record<string, [string, string]> = {
  idea: ['💡 רעיון - עוד אין תסריט', 'bg-gray-100 text-gray-700'],
  in_progress: ['✏️ בעבודה', 'bg-amber-100 text-amber-900'],
  ready_to_join: ['🎞️ מוכן לחיבור', 'bg-sky-100 text-sky-800'],
  processing: ['⏳ מטא מעבדת', 'bg-purple-100 text-purple-800'],
  uploaded: ['✅ בספריית מטא', 'bg-green-100 text-green-800'],
};
const ago = (s: string) => { const m = Math.round((Date.now() - new Date(s).getTime()) / 60000); return m < 60 ? `לפני ${m} דק'` : m < 1440 ? `לפני ${Math.round(m / 60)} שע'` : `לפני ${Math.round(m / 1440)} ימים`; };

export default function MyVideos({ onOpen, compact }: { onOpen: (jobId: number, videoId: string) => void; compact?: boolean }) {
  const [list, setList] = useState<any[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { fetch('/api/video-studio/mine').then(r => r.json()).then(d => setList(d?.success ? d.videos : [])).catch(() => setList([])); }, []);
  if (!list) return compact ? null : <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> טוען סרטונים…</p>;
  const open = list.filter(v => v.stage !== 'uploaded');
  const shown = all ? list : open;
  if (compact && !open.length) return null;
  return (
    <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <b>🎬 סרטונים בעבודה {open.length ? `(${open.length})` : ''}</b>
        {list.length > open.length && <button onClick={() => setAll(a => !a)} className="text-xs text-blue-700 hover:underline">{all ? 'רק בעבודה' : `הצג גם שהועלו (${list.length - open.length})`}</button>}
      </div>
      {!shown.length && <p className="text-xs text-gray-600">אין סרטונים בעבודה. סרטון מתחילים מהצעה של האנליסט ("🎬 צור סרטון חדש").</p>}
      {shown.map(v => {
        const [label, cls] = STAGE[v.stage] || STAGE.in_progress;
        return (
          <button key={`${v.jobId}:${v.videoId}`} onClick={() => onOpen(v.jobId, v.videoId)} className="w-full text-right bg-white border border-gray-200 hover:border-purple-400 rounded-lg p-2 flex items-center gap-2">
            {v.thumb ? <img src={v.thumb} alt="" className="h-12 w-9 object-cover rounded" /> : <div className="h-12 w-9 rounded bg-purple-100 flex items-center justify-center">🎬</div>}
            <div className="flex-1 min-w-0">
              <div className="font-bold text-sm truncate">{v.title || 'סרטון'}</div>
              <div className="text-[11px] text-gray-500 truncate">{v.adName ? `למודעה ${v.adName}` : ''}{v.campaignName ? ` · ${v.campaignName}` : ''} · {ago(v.at)}</div>
              {v.scenes > 0 && <div className="text-[11px] text-gray-600">🎙️ {v.voice || 'אין קול'} · הקראה {v.voiced}/{v.scenes} · תמונות {v.visuals}/{v.scenes}</div>}
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className={`text-[11px] rounded-full px-2 py-0.5 whitespace-nowrap ${cls}`}>{label}</span>
              <span className="text-xs font-bold text-purple-700">המשך ←</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
