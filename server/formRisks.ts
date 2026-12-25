// 🩺 What in a lead form can cost the campaign its leads (Haim, 2026-12-25 — "I'm checking if the form requires SMS and
// all sorts of things that can ruin my whole campaign; can I see and change it from here?").
// Since Marketing API v27 a form tells whether it verifies the phone with a code: phone_otp_verification_type =
// NOT_ENABLED | OTP_REQUIRED | OTP_OPTIONAL. Only these reads use v27; no answer = "not known", never "off".
const G27 = 'https://graph.facebook.com/v27.0';
export type Risk = { id: string; level: 'bad' | 'warn' | 'ok' | 'unknown'; text: string };
export const PREFILL = ['EMAIL', 'FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'PHONE', 'CITY', 'STATE', 'ZIP', 'POST_CODE', 'COUNTRY', 'GENDER', 'DOB', 'DATE_OF_BIRTH', 'STREET_ADDRESS', 'WORK_EMAIL', 'WORK_PHONE_NUMBER', 'JOB_TITLE', 'COMPANY_NAME', 'MARITAL_STATUS', 'RELATIONSHIP_STATUS'];

async function g27(path: string, token: string, params: Record<string, string>) {
  try {
    const r = await fetch(`${G27}/${path}?${new URLSearchParams({ ...params, access_token: token })}`, { signal: AbortSignal.timeout(20000) });
    return { ok: r.ok, data: (await r.json().catch(() => ({}))) as any };
  } catch { return { ok: false, data: {} as any }; }
}

// one form's phone verification; undefined = Meta didn't say
export async function formOtp(id: string, tokens: string[]): Promise<string | undefined> {
  for (const t of tokens) {
    const r = await g27(id, t, { fields: 'phone_otp_verification_type' });
    if (r.ok && r.data?.phone_otp_verification_type) return String(r.data.phone_otp_verification_type);
  }
  return undefined;
}

export function risksOf(f: any): Risk[] {
  const out: Risk[] = [];
  const otp = f.phone_otp_verification_type;
  out.push(otp === 'OTP_REQUIRED' ? { id: 'sms', level: 'bad', text: 'חובה לאמת את הטלפון בקוד SMS - הרבה אנשים נוטשים כאן' }
    : otp === 'OTP_OPTIONAL' ? { id: 'sms', level: 'warn', text: 'מוצע אימות SMS (לא חובה)' }
    : otp === 'NOT_ENABLED' ? { id: 'sms', level: 'ok', text: 'בלי אימות SMS' }
    : { id: 'sms', level: 'unknown', text: 'מטא לא אמרה אם יש אימות SMS - בדקו בספריית הטפסים' });
  if (f.is_optimized_for_quality != null) out.push(f.is_optimized_for_quality ? { id: 'quality', level: 'warn', text: '"כוונה גבוהה" - מסך אישור נוסף לפני השליחה, פחות לידים' } : { id: 'quality', level: 'ok', text: 'בלי מסך אישור נוסף' });
  if (Array.isArray(f.questions)) {
    const type = (q: any) => String(q.type || '').toUpperCase();
    const own = f.questions.filter((q: any) => !PREFILL.includes(type(q))).length;
    if (!f.questions.some((q: any) => ['PHONE', 'WORK_PHONE_NUMBER'].includes(type(q)))) out.push({ id: 'phone', level: 'bad', text: 'הטופס לא מבקש טלפון - לא יהיה איך לחזור לליד' });
    out.push(f.questions.length > 6 || own > 2 ? { id: 'questions', level: 'warn', text: `${f.questions.length} שאלות, ${own} מהן הלקוח עונה בעצמו - הרבה, חלק ינטשו` } : { id: 'questions', level: 'ok', text: `${f.questions.length} שאלות - סביר` });
  }
  const must = (f.legal_content?.custom_disclaimer?.checkboxes || []).filter((c: any) => c.is_required).length;
  if (must) out.push({ id: 'disclaimer', level: 'warn', text: `${must === 1 ? 'תיבת הסכמה אחת' : `${must} תיבות הסכמה`} שחובה לסמן לפני השליחה` });
  return out;
}

// all the Page's forms at once; a field Meta refuses is left out and the rest still read
export async function pageFormRisks(pageId: string, tokens: string[]): Promise<Record<string, Risk[]>> {
  const base = ['id', 'is_optimized_for_quality', 'questions{type,key}'], otp = 'phone_otp_verification_type', legal = 'legal_content{custom_disclaimer{checkboxes{is_required}}}';
  for (const t of tokens) for (const fields of [[...base, otp, legal], [...base, otp], base]) {
    const out: Record<string, Risk[]> = {};
    let after = '';
    for (let i = 0; i < 10; i++) {
      const r = await g27(`${pageId}/leadgen_forms`, t, { fields: fields.join(','), limit: '100', ...(after ? { after } : {}) });
      if (!r.ok) break;
      for (const f of r.data?.data || []) out[String(f.id)] = risksOf(f);
      after = r.data?.paging?.next ? r.data.paging.cursors?.after || '' : '';
      if (!after) break;
    }
    if (Object.keys(out).length) return out;
  }
  return {};
}
