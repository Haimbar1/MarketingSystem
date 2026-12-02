// Emoji helpers for post texts: a fitting emoji for a fixed text's label (phone, address, site…),
// and a small palette for adding emojis anywhere in a text.

const RULES: [RegExp, string][] = [
  [/וואטסאפ|וואצאפ|whatsapp|ווטסאפ/i, '💬'],
  [/טלפון|נייד|סלולר|פלאפון|התקשר|phone|tel/i, '📞'],
  [/כתובת|מיקום|סניף|הגעה|address|location/i, '📍'],
  [/תור|קביעת|הזמנ|פגישה|book/i, '📅'],
  [/אתר|קישור|לינק|כניסה|דף נחיתה|site|web|link|url/i, '🌐'],
  [/אינסטגרם|instagram/i, '📸'],
  [/פייסבוק|facebook/i, '👍'],
  [/מייל|אימייל|דוא"?ל|email|mail/i, '✉️'],
  [/שעות|פתיחה|hours/i, '🕘'],
  [/האשטג|hashtag|תגיות/i, '#️⃣'],
  [/מבצע|הנחה|קופון|sale|discount/i, '🎁'],
];

export function emojiForLabel(label: string, value = ''): string {
  for (const [re, e] of RULES) if (re.test(label)) return e;
  if (/^\+?[\d\-\s()]{7,}$/.test(value.trim())) return '📞';
  if (/^(https?:\/\/|www\.)/i.test(value.trim())) return '🌐';
  if (/@.+\..+/.test(value) && !/\s/.test(value.trim())) return '✉️';
  return '';
}

// Does the text already start with an emoji / symbol (so we don't add a second one)?
const STARTS_WITH_EMOJI = /^\s*(\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]️?⃣)/u;

export function withEmoji(label: string, value: string): string {
  if (STARTS_WITH_EMOJI.test(value)) return value;
  if (/^\s*#/.test(value)) return value; // hashtags stay as they are
  const e = emojiForLabel(label, value);
  return e ? `${e} ${value}` : value;
}

export const EMOJI_GROUPS: { title: string; items: string[] }[] = [
  { title: 'פנים', items: ['😀', '😊', '😍', '🤩', '😎', '🤓', '🥳', '😉', '🙂', '🤗', '😮', '😢'] },
  { title: 'ידיים', items: ['👍', '👏', '🙌', '🙏', '💪', '👌', '✌️', '🤝', '👇', '👉', '👈', '👆'] },
  { title: 'לבבות וכוכבים', items: ['❤️', '💙', '💚', '💛', '🧡', '💜', '✨', '⭐', '🌟', '🔥', '💯', '🎉'] },
  { title: 'עסקים', items: ['📞', '📍', '🌐', '💬', '📅', '🕘', '✉️', '🎁', '💰', '🏷️', '✅', '⚠️'] },
  { title: 'אופטיקה וראייה', items: ['👓', '🕶️', '👁️', '👀', '🔍', '🔎', '🩺', '👨‍⚕️', '👩‍⚕️', '🧑‍⚕️', '🌈', '☀️'] },
  { title: 'חיצים וסימנים', items: ['➡️', '⬅️', '⬆️', '⬇️', '▶️', '🔔', '❗', '❓', '✔️', '❌', '➕', '🆕'] },
];
