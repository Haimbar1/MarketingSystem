// Words on the screen while the person speaks (Haim, 2026-12-26: "I want to see them right away, like when I
// talk to Claude"): the browser's own Hebrew dictation. The same file, in JavaScript, is TaskSystem's
// client/src/lib/liveSpeech.js — keep the two in sync.
const Recognition: any = typeof window === 'undefined' ? null : (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
// On phones one sentence at a time, started again until the person stops: long sessions repeat words there
const phone =
  typeof navigator !== 'undefined' &&
  (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Mac/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
const QUIET_ROUNDS = 3; // silences in a row before it stops by itself (quietRounds: another number)

let broken = false; // this browser has the feature but it doesn't work (a home-screen app, Brave…)
type Live = { stop(): void; abort(): void; typed(value: string): void };
let current: Live | null = null; // one dictation at a time on the page

export const canSpeakLive = () => Boolean(Recognition) && !broken;

// base: what is already in the field; join(base, said) → the field's text; write(text) puts it there.
// onEnd({ text, said, edited, failed }): failed = nothing was heard and the browser's dictation doesn't work
// here (record and transcribe instead); edited = the person also typed meanwhile.
// Returns { stop, abort, typed(value) } — call typed with every value the field shows.
export function speakLive({ base, join, write, onEnd, quietRounds = QUIET_ROUNDS }: {
  base: string;
  join: (base: string, said: string) => string;
  write: (text: string) => void;
  quietRounds?: number;
  onEnd: (r: { text: string; said: string; edited: boolean; failed: boolean; error: string }) => void;
}): Live {
  current?.stop();
  let rec: any = null;
  let done = false;
  let stopping = false;
  let edited = false;
  let heard = false;
  let quiet = 0;
  let before = base; // the text before the session now running
  let text = base;
  let saidBefore = '';
  let said = '';
  let skip = false; // the person typed: drop this session's words, go on from what they typed
  let error = '';
  let written = [base]; // put in the field, maybe not shown yet

  const end = (failed = false) => {
    if (done) return;
    done = true;
    if (current === api) current = null;
    onEnd({ text, said, edited, failed, error });
  };
  const listen = () => {
    const r = new Recognition();
    rec = r;
    skip = false;
    before = text;
    saidBefore = said;
    let words = '';
    r.lang = 'he-IL';
    r.continuous = !phone;
    r.interimResults = true;
    r.onresult = (e: any) => {
      if (done || skip || rec !== r) return;
      words = Array.from(e.results, (x: any) => x[0]?.transcript || '').join(' ').replace(/\s+/g, ' ').trim();
      if (!words) return;
      heard = true;
      said = [saidBefore, words].filter(Boolean).join(' ');
      text = join(before, words);
      written.push(text);
      write(text);
    };
    r.onerror = (e: any) => {
      if (!['no-speech', 'aborted'].includes(e.error)) error = e.error || 'error';
    };
    r.onend = () => {
      if (done || rec !== r) return;
      if (error) {
        // a refused microphone can still be allowed later; anything else won't start working on this page
        if (!heard && error !== 'not-allowed') broken = true;
        return end(!heard && !stopping);
      }
      quiet = words || skip ? 0 : quiet + 1;
      if (stopping || quiet >= quietRounds) return end();
      try {
        listen();
      } catch {
        end(!heard);
      }
    };
    r.start();
  };
  const api: Live = {
    // the last words still arrive after this
    stop() {
      if (done || stopping) return;
      stopping = true;
      try {
        rec?.stop();
      } catch {
        /* already stopped */
      }
      setTimeout(end, 2000);
    },
    abort() {
      done = true;
      if (current === api) current = null;
      try {
        rec?.abort();
      } catch {
        /* already stopped */
      }
    },
    typed(value) {
      if (done) return;
      const at = written.lastIndexOf(value);
      if (at >= 0) {
        written = written.slice(at); // our own words
        return;
      }
      edited = true;
      text = value;
      written = [value];
      if (skip) return;
      skip = true;
      try {
        rec?.abort();
      } catch {
        /* its onend goes on from here */
      }
    },
  };
  current = api;
  try {
    listen();
  } catch {
    broken = true;
    setTimeout(() => end(true), 0);
  }
  return api;
}
