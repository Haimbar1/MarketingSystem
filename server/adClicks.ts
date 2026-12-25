// "👆 מה עשתה המודעה" under each ad in "📣 ממומן" (Haim, 2026-12-25): what the clicks on one ad were, per
// platform, and the page it leads to. Read only. Same rules as the CRM's getFbClickDetail (server/fbAds.ts):
// Meta's `clicks` counts everything; opening the picture, "see more" and the page's name aren't itemised, so they
// are only what's left over (worked out on the screen).
import express from 'express';
import { adsCredsForCurrentBusiness, readEdge, readNode } from './metaAdsSnapshot.js';

const PERIODS: Record<string, string> = { '7': 'last_7d', '30': 'last_30d', all: 'maximum' };
const LINK_KEYS = new Set(['link', 'link_url', 'website_url', 'object_url', 'unshimmed_url']);

// every web address in a creative that a click can open
export function linksIn(node: any, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach(n => linksIn(n, out));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === 'string') { if (LINK_KEYS.has(k) && /^https?:/i.test(v)) out.add(v); }
      else linksIn(v, out);
    }
  }
  return out;
}

const act = (list: any, type: string) => Number((Array.isArray(list) ? list : []).find((a: any) => a.action_type === type)?.value || 0);

export function platformRow(r: any) {
  const a = r.actions;
  return {
    platform: String(r.publisher_platform || 'unknown'),
    impressions: Number(r.impressions || 0),
    clicks: Number(r.clicks || 0),
    linkClicks: Number(r.inline_link_clicks || 0),
    outbound: act(r.outbound_clicks, 'outbound_click'),
    landing: act(a, 'landing_page_view') || act(a, 'omni_landing_page_view'),
    leads: act(a, 'lead') || act(a, 'onsite_conversion.lead_grouped'),
    conversations: act(a, 'onsite_conversion.messaging_conversation_started_7d'),
    reactions: act(a, 'post_reaction'),
    comments: act(a, 'comment'),
    shares: act(a, 'post'),
    saves: act(a, 'onsite_conversion.post_save'),
    follows: act(a, 'like'),
  };
}

export function registerAdClicksRoutes(app: express.Express) {
  // GET /api/meta-ads/ads/:adId/clicks?period=7|30|all
  app.get('/api/meta-ads/ads/:adId/clicks', async (req, res) => {
    try {
      const adId = String(req.params.adId);
      if (!/^\d{5,25}$/.test(adId)) return res.status(400).json({ success: false, error: 'מזהה מודעה לא תקין' });
      const creds = await adsCredsForCurrentBusiness();
      if (!creds) return res.json({ success: false, error: 'חסר טוקן פרסום של פייסבוק בפורטל' });
      const preset = PERIODS[String(req.query.period || '30')] || PERIODS['30'];
      const [ad, insights] = await Promise.all([
        readNode(adId, creds.token, ['account_id', 'creative{link_url,object_url,object_story_spec,asset_feed_spec,effective_object_story_id}']),
        readEdge(`${adId}/insights`, creds.token, ['impressions', 'clicks', 'inline_link_clicks', 'outbound_clicks', 'actions'], { date_preset: preset, breakdowns: 'publisher_platform' }),
      ]);
      if (!ad.ok) return res.json({ success: false, error: ad.error });
      // the token may reach another business's account - only this business's ads
      if (`act_${String(ad.data?.account_id || '')}` !== creds.accountId) return res.status(404).json({ success: false, error: 'המודעה לא בחשבון המודעות של העסק' });
      if (!insights.ok) return res.json({ success: false, error: insights.error });
      const links = linksIn(ad.data?.creative);
      const story = ad.data?.creative?.effective_object_story_id;
      if (!links.size && story) {
        // an ad made from an existing post keeps its link on the post
        const post = await readNode(String(story), creds.token, ['call_to_action', 'attachments{unshimmed_url,subattachments}']);
        if (post.ok) linksIn(post.data, links);
      }
      return res.json({ success: true, platforms: insights.data.map(platformRow), links: [...links] });
    } catch (err: any) {
      console.error('[ad clicks]', err?.message);
      return res.status(500).json({ success: false, error: err?.message || 'שגיאה בקריאת הקליקים' });
    }
  });
}
