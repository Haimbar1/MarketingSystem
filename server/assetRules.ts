// A flexible ad's placement customisation (Ads Manager's "customise media / text per placement"):
// `asset_feed_spec.asset_customization_rules` point at assets by their label (`adlabels` on an image /
// video / text). When a copy changes the texts or media, a rule may point at a label no asset carries
// any more, and Meta refuses the whole creative ("Target rule label must refer to asset label",
// #100/2446173 - Haim's first real build, 2026-11-20). Texts keep their labels where they can
// (applyTexts); here every rule label that no asset has is dropped, a rule left with none is dropped,
// and with no rules left the placement optimisation goes too.
const LISTS: Record<string, string> = {
  image_label: 'images', video_label: 'videos', body_label: 'bodies', title_label: 'titles',
  description_label: 'descriptions', link_url_label: 'link_urls', carousel_label: 'carousels',
};

export function fixAssetRules(afs: any): any {
  if (!afs || !Array.isArray(afs.asset_customization_rules)) return afs;
  const has = (list: string, label: any) => (Array.isArray(afs[list]) ? afs[list] : []).some((a: any) =>
    (a?.adlabels || []).some((l: any) => (label?.name && l?.name === label.name) || (label?.id && l?.id && String(l.id) === String(label.id))));
  const rules: any[] = [];
  for (const rule of afs.asset_customization_rules) {
    const r = { ...rule };
    let labels = 0;
    for (const key of Object.keys(r)) {
      if (!key.endsWith('_label')) continue;
      const list = LISTS[key];
      if (list && has(list, r[key])) labels++;
      else delete r[key];
    }
    if (labels) rules.push(r);
  }
  if (rules.length) afs.asset_customization_rules = rules;
  else {
    delete afs.asset_customization_rules;
    if (afs.optimization_type === 'PLACEMENT') delete afs.optimization_type;
  }
  return afs;
}

// Meta retired "standard enhancements" (`degrees_of_freedom_spec.creative_features_spec.standard_enhancements`):
// a creative copied from an older ad that still has it is refused — "Creative should not include standard
// enhancements … Please choose to set individual features instead" (#100/3858504, Haim's fourth try,
// 2026-11-20). The copy keeps every individual feature the ad had and drops only that one; with nothing
// left, the whole spec goes (Meta's defaults).
export function cleanDof(dof: any): any {
  if (!dof || typeof dof !== 'object') return undefined;
  const out = JSON.parse(JSON.stringify(dof));
  const cfs = out.creative_features_spec;
  if (cfs && typeof cfs === 'object') {
    delete cfs.standard_enhancements;
    if (!Object.keys(cfs).length) delete out.creative_features_spec;
  }
  return Object.keys(out).length ? out : undefined;
}


// The placement groups of a flexible ad with per-placement customisation (Ads Manager's "Feeds" /
// "Stories, Status, Reels" groups): each rule = the positions it covers + the label of the picture /
// video / text it shows there (Haim, 2026-12-13 — "two identical 9:16 videos in the ad — it makes no
// sense": one was for the feeds, one for stories / reels).
const POS_HE: Record<string, string> = {
  feed: 'פיד', stream: 'פיד', marketplace: 'מרקטפלייס', video_feeds: 'פיד וידאו', right_hand_column: 'עמודה ימנית',
  profile_feed: 'פיד פרופיל', explore: 'אקספלור', explore_home: 'אקספלור', ig_search: 'חיפוש', search: 'חיפוש',
  story: 'סטוריז', facebook_reels: 'רילס', reels: 'רילס', instream_video: 'בתוך סרטונים', facebook_reels_overlay: 'רילס',
  messenger_home: 'מסנג׳ר', status: 'סטטוס', notification: 'התראות', classic: 'רשת הקהלים', rewarded_video: 'רשת הקהלים',
};
const PLAT_HE: Record<string, string> = { facebook: 'פייסבוק', instagram: 'אינסטגרם', messenger: 'מסנג׳ר', audience_network: 'רשת הקהלים', whatsapp: 'וואטסאפ', threads: 'Threads' };

export function placementGroupName(spec: any): { name: string; detail: string } {
  if (!spec || !Object.keys(spec).length) return { name: 'כל שאר המיקומים', detail: '' };
  const kinds = new Set<string>(), detail: string[] = [];
  const add = (plat: string, list: any[] | undefined) => {
    if (!Array.isArray(list) || !list.length) return;
    const names = [...new Set(list.map(x => POS_HE[String(x)] || String(x)))];
    names.forEach(n => kinds.add(n));
    detail.push(`${PLAT_HE[plat] || plat}: ${names.join(', ')}`);
  };
  add('facebook', spec.facebook_positions); add('instagram', spec.instagram_positions);
  add('messenger', spec.messenger_positions); add('audience_network', spec.audience_network_positions);
  add('whatsapp', spec.whatsapp_positions); add('threads', spec.threads_positions);
  if (!kinds.size && Array.isArray(spec.publisher_platforms)) spec.publisher_platforms.forEach((x: string) => kinds.add(PLAT_HE[x] || x));
  return { name: [...kinds].join(', ') || 'כל שאר המיקומים', detail: detail.join(' · ') };
}

const labelNames = (a: any) => (a?.adlabels || []).map((l: any) => String(l?.name || l?.id || '')).filter(Boolean);
const labelHit = (asset: any, label: any) => !!label && (asset?.adlabels || []).some((l: any) => (label.name && l?.name === label.name) || (label.id && l?.id && String(l.id) === String(label.id)));

export function placementGroups(afs: any) {
  if (!afs || !Array.isArray(afs.asset_customization_rules) || !afs.asset_customization_rules.length) return [];
  return afs.asset_customization_rules.map((rule: any, index: number) => {
    const { name, detail } = placementGroupName(rule.customization_spec);
    const video = (afs.videos || []).find((v: any) => labelHit(v, rule.video_label));
    const image = (afs.images || []).find((x: any) => labelHit(x, rule.image_label));
    return { index, name, detail, priority: rule.priority ?? null, videoId: video ? String(video.video_id) : null, imageHash: image ? String(image.hash) : null, hasVideoLabel: !!rule.video_label, hasImageLabel: !!rule.image_label };
  });
}

// Assign pictures / videos to placement groups, add one, or take one out — returns the new asset_feed_spec
// or an error. kind = which assets (video / image). assign = { ruleIndex: assetId }.
export function reassignPlacementMedia(afsIn: any, kind: 'video' | 'image', assign: Record<string, string>, add?: { id?: string; hash?: string; thumb?: string } | null, remove?: string | null): any {
  const afs = JSON.parse(JSON.stringify(afsIn || {}));
  const listKey = kind === 'video' ? 'videos' : 'images', labelKey = kind === 'video' ? 'video_label' : 'image_label';
  const idOf = (a: any) => String(kind === 'video' ? a.video_id : a.hash);
  const list: any[] = Array.isArray(afs[listKey]) ? afs[listKey] : [];
  const rules: any[] = Array.isArray(afs.asset_customization_rules) ? afs.asset_customization_rules : [];
  if (add) {
    const nid = String(kind === 'video' ? add.id : add.hash || '');
    if (!nid) return { error: 'לא נבחרה מדיה להוספה' };
    if (!list.some(a => idOf(a) === nid)) list.push(kind === 'video' ? { video_id: nid, ...(add.thumb ? { thumbnail_url: add.thumb } : {}) } : { hash: nid });
  }
  const ensureLabel = (a: any) => {
    const names = labelNames(a);
    if (names.length) return a.adlabels.find((l: any) => l?.name) ? { name: a.adlabels.find((l: any) => l?.name).name } : { id: a.adlabels[0].id };
    const name = `mk_${kind}_${idOf(a)}`;
    a.adlabels = [{ name }];
    return { name };
  };
  for (const [idx, assetId] of Object.entries(assign || {})) {
    const rule = rules[Number(idx)];
    if (!rule) return { error: `קבוצת המיקומים ${Number(idx) + 1} לא נמצאה` };
    const asset = list.find(a => idOf(a) === String(assetId));
    if (!asset) return { error: `${kind === 'video' ? 'הסרטון' : 'התמונה'} שנבחר לא נמצא במודעה` };
    rule[labelKey] = ensureLabel(asset);
  }
  if (remove) {
    const used = rules.map((r, i) => ({ r, i })).filter(({ r }) => list.some(a => idOf(a) === String(remove) && labelHit(a, r[labelKey])));
    if (used.length) return { error: `${kind === 'video' ? 'הסרטון' : 'התמונה'} עדיין משויך לקבוצת מיקומים - שייכו לה קודם ${kind === 'video' ? 'סרטון' : 'תמונה'} אחר` };
    const i = list.findIndex(a => idOf(a) === String(remove));
    if (i < 0) return { error: 'המדיה לא נמצאה במודעה' };
    list.splice(i, 1);
  }
  // with placement groups, a picture / video no group shows is left out (each group shows exactly one)
  if (rules.length && rules.every(r => r[labelKey])) {
    for (let i = list.length - 1; i >= 0; i--) if (!rules.some(r => labelHit(list[i], r[labelKey]))) list.splice(i, 1);
  }
  const otherKey = kind === 'video' ? 'images' : 'videos';
  if (!list.length && !(afs[otherKey] || []).length) return { error: 'במודעה חייבת להישאר לפחות תמונה או סרטון אחד' };
  if (list.length) afs[listKey] = list; else delete afs[listKey];
  const fmt = kind === 'video' ? 'SINGLE_VIDEO' : 'SINGLE_IMAGE';
  if (list.length && Array.isArray(afs.ad_formats) && !afs.ad_formats.includes(fmt)) afs.ad_formats = [...afs.ad_formats, fmt];
  return { afs };
}

// A new picture / video shown in the chosen placement groups, the others keep theirs - also of the other kind:
// a reel in stories / reels next to pictures in the feed (Haim, 2026-12-25 — "so I can't add a reel to a set of
// pictures, only replace?"). Each rule shows one asset; what no rule shows is left out. Pictures and videos
// together = Meta's AUTOMATIC_FORMAT.
export function mediaIntoGroups(afsIn: any, media: { type: 'video'; id: string; thumb: string } | { type: 'image'; hash: string }, groups: number[]): any {
  const afs = JSON.parse(JSON.stringify(afsIn || {}));
  const rules: any[] = Array.isArray(afs.asset_customization_rules) ? afs.asset_customization_rules : [];
  if (!rules.length) return { error: 'במודעה אין חלוקה למיקומים' };
  if (!groups.length || groups.some(i => !rules[i])) return { error: 'בחרו באיזה מיקום להציג את המדיה החדשה' };
  const video = media.type === 'video';
  const name = `mk_${media.type}_${video ? (media as any).id : (media as any).hash}`;
  const key = video ? 'videos' : 'images';
  const entry = video ? { video_id: (media as any).id, thumbnail_url: (media as any).thumb } : { hash: (media as any).hash };
  afs[key] = [...(Array.isArray(afs[key]) ? afs[key] : []).filter((a: any) => String(a.video_id ?? a.hash) !== String(video ? (media as any).id : (media as any).hash)), { ...entry, adlabels: [{ name }] }];
  for (const i of groups) {
    delete rules[i].image_label; delete rules[i].video_label;
    rules[i][video ? 'video_label' : 'image_label'] = { name };
  }
  for (const [list, label] of [['images', 'image_label'], ['videos', 'video_label']] as const) {
    if (!Array.isArray(afs[list])) continue;
    afs[list] = afs[list].filter((a: any) => rules.some(r => labelHit(a, r[label])));
    if (!afs[list].length) delete afs[list];
  }
  afs.ad_formats = [afs.images && afs.videos ? 'AUTOMATIC_FORMAT' : afs.videos ? 'SINGLE_VIDEO' : 'SINGLE_IMAGE'];
  return { afs };
}

// One picture / video out of a flexible ad, from its tile (Haim, 2026-12-25 — a picture whose placements aren't in
// the ad set: "it isn't relevant, how do I take it off?"). A placement group that showed it shows another one that
// stays (the same kind first) - Meta wants every group to have an asset, the "everything else" group too.
// `alone` = the only one left: with placement groups there is nothing to split any more, so the caller makes the ad
// an ordinary single picture / video one (or, in a Dynamic Creative set, uses `afs` - flexible without groups).
export function removeFromFlexible(afsIn: any, type: 'video' | 'image', id: string): { error: string } | { afs: any; alone: { type: 'video' | 'image'; id: string } | null } {
  const afs = JSON.parse(JSON.stringify(afsIn || {}));
  const all = [...(afs.videos || []).map((a: any) => ({ type: 'video' as const, id: String(a.video_id), a })), ...(afs.images || []).map((a: any) => ({ type: 'image' as const, id: String(a.hash), a }))];
  const gone = all.filter(x => x.type === type && x.id === String(id));
  if (!gone.length) return { error: 'המדיה כבר לא במודעה - רעננו את העמוד' };
  const rest = all.filter(x => !gone.includes(x));
  if (!rest.length) return { error: 'זו המדיה היחידה במודעה - אפשר להחליף אותה, לא להסיר' };
  const rules: any[] = Array.isArray(afs.asset_customization_rules) ? afs.asset_customization_rules : [];
  const only = new Set(rest.map(x => `${x.type}:${x.id}`)).size === 1;
  if (rules.length && only) {
    delete afs.asset_customization_rules;
    if (afs.optimization_type === 'PLACEMENT') delete afs.optimization_type;
  } else {
    const to = rest.find(x => x.type === type) || rest[0];
    for (const r of rules) {
      const key = type === 'video' ? 'video_label' : 'image_label';
      if (!gone.some(x => labelHit(x.a, r[key]))) continue;
      delete r[key];
      if (!labelNames(to.a).length) to.a.adlabels = [{ name: `mk_${to.type}_${to.id}` }];
      const l = to.a.adlabels.find((x: any) => x?.name) || to.a.adlabels[0];
      r[to.type === 'video' ? 'video_label' : 'image_label'] = l.name ? { name: l.name } : { id: l.id };
    }
  }
  const videos = rest.filter(x => x.type === 'video').map(x => x.a), images = rest.filter(x => x.type === 'image').map(x => x.a);
  if (videos.length) afs.videos = videos; else delete afs.videos;
  if (images.length) afs.images = images; else delete afs.images;
  if (!(videos.length && images.length)) afs.ad_formats = [videos.length ? 'SINGLE_VIDEO' : 'SINGLE_IMAGE'];
  return { afs, alone: rules.length && only ? { type: rest[0].type, id: rest[0].id } : null };
}
