export type Platform = 'fb' | 'ig' | 'igs';
export type Kind = 'image' | 'carousel' | 'video';
export const PLATFORM_LABEL: Record<Platform, string> = { fb: 'פייסבוק', ig: 'אינסטגרם', igs: 'סטורי באינסטגרם' };
export type Status = 'draft' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'fb_scheduled';
export type PostLite = {
  imported?: boolean;
  id: string; planId: string | null; intent: string; kind: string; platforms: Platform[]; status: Status;
  scheduledAt: string | null; hasMedia: boolean; thumb: string | null; error: string | null; fbText: string; igText?: string;
};
export type PostFull = PostLite & {
  igText: string; media: { id: string; url: string; type: 'image' | 'video'; size: number }[];
  formats: Partial<Record<'fb' | 'ig' | 'story', { id: string; url: string }>>;
  results: Partial<Record<Platform, { ok: boolean; id?: string; permalink?: string; error?: string; pending?: boolean }>>;
  approvedBy?: string | null; publishedAt?: string | null;
};
export type Schedule = { startDate?: string; endDate?: string; weekdays?: number[]; times?: string[]; count?: number };
export type Plan = { id: string; name: string; intent: string; platforms: Platform[]; schedule: Schedule; counts: Partial<Record<Status, number>> };

export const STATUS_LABEL: Record<Status, string> = { draft: 'טיוטה', scheduled: 'מאושר ומתוזמן', publishing: 'מתפרסם…', published: 'פורסם', failed: 'נכשל', fb_scheduled: 'מתוזמן בפייסבוק' };
export const STATUS_COLOR: Record<Status, string> = { draft: '#9CA3AF', scheduled: '#2563EB', publishing: '#D97706', published: '#16A34A', failed: '#DC2626', fb_scheduled: '#7C3AED' };
export const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
export const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
export const pad = (n: number) => String(n).padStart(2, '0');
export const toLocalInput = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const fmtWhen = (iso: string | null) => iso ? new Date(iso).toLocaleString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'ללא מועד';
