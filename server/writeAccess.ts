import { gget, metaErr } from './campaignOptimizer.js';

// "No write permission on ad account" (#200/2490585, Haim 2026-12-20 — Pardes Hanna, "I gave it every
// permission, 24 of them"): the token's scopes aren't the point — the token's user needs a ROLE on this ad
// account. Says whose token it is and what it may do on the account, read from Meta.
export async function writeAccessWhy(token: string, accountId: string): Promise<string> {
  try {
    const [me, acct] = await Promise.all([
      gget('me', token, { fields: 'id,name' }),
      gget(accountId, token, { fields: 'name,account_status,business{id,name}' }),
    ]);
    const who = me.data?.name ? `"${me.data.name}" (${me.data.id})` : 'לא ידוע';
    const accName = acct.data?.name || accountId;
    const biz = acct.data?.business?.id;
    let tasks: string[] | null = null;
    if (biz && me.data?.id) {
      const au = await gget(`${accountId}/assigned_users`, token, { business: String(biz), fields: 'id,name,tasks', limit: '100' });
      if (au.ok) tasks = (au.data?.data || []).find((u: any) => String(u.id) === String(me.data.id))?.tasks || [];
    }
    const has = tasks == null ? 'לא הצלחנו לקרוא' : tasks.length ? tasks.join(', ') : 'שום תפקיד';
    return `🔍 בדיקה: הטוקן שבפורטל של העסק הזה שייך ל-${who}. בחשבון המודעות "${accName}" יש לו: ${has}.\n`
      + `ההרשאות של הטוקן (ads_management וכו') לא מספיקות לבד - המשתמש צריך גם תפקיד על חשבון המודעות עצמו: `
      + `Business Settings ← Accounts ← Ad accounts ← "${accName}" ← Assign people / Add people ← ${me.data?.name || 'משתמש המערכת של הטוקן'} ← Manage campaigns (או Full control) ← Assign. `
      + `אם השם כאן הוא לא המשתמש שנתתם לו הרשאות - בפורטל של העסק שמור טוקן של משתמש אחר, ואז צריך להחליף אותו ב"מזהים וחיבורים".`;
  } catch { return ''; }
}


// Meta's error, and when it is a missing permission (#200) on this ad account, whose token it is and its role
export async function metaErrWithAccess(data: any, token: string, accountId: string): Promise<string> {
  const base = metaErr(data);
  if (Number(data?.error?.code) !== 200) return base;
  const why = await writeAccessWhy(token, accountId);
  return why ? `${base}\n\n${why}` : base;
}
