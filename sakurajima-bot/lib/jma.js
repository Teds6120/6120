// 気象庁 防災情報XML（高頻度フィード）から桜島の噴火・爆発を読み取る
// 仕様: https://xml.kishou.go.jp/  /  フィード: https://www.data.jma.go.jp/developer/xml/feed/eqvol.xml

export const FEED_URL = 'https://www.data.jma.go.jp/developer/xml/feed/eqvol.xml';
export const SAKURAJIMA_CODE = '506';
// 通知の対象にする電文の種類
export const ERUPTION_TITLES = ['噴火に関する火山観測報', '噴火速報'];

const decode = (s = '') =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();

const pick = (xml, tag) => {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  return m ? decode(m[1]) : '';
};

const pickWithAttrs = (xml, tag) => {
  const m = xml.match(new RegExp(`<${tag}((?:\\s[^>]*)?)>([\\s\\S]*?)</${tag}>`));
  if (!m) return null;
  const attrs = {};
  for (const a of m[1].matchAll(/([\w:]+)="([^"]*)"/g)) attrs[a[1]] = decode(a[2]);
  return { attrs, text: decode(m[2]) };
};

// Atomフィードを読み、エントリーの一覧を返す（古い順）
export function parseFeed(xml) {
  const entries = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const link = e.match(/<link[^>]*href="([^"]+)"/);
    entries.push({
      id: pick(e, 'id'),
      title: pick(e, 'title'),
      updated: pick(e, 'updated'),
      author: pick(e.match(/<author>[\s\S]*?<\/author>/)?.[0] ?? '', 'name'),
      content: pick(e, 'content'),
      url: link ? decode(link[1]) : '',
    });
  }
  return entries.sort((a, b) => a.updated.localeCompare(b.updated));
}

// 桜島の噴火系の電文だけを残す
export function filterSakurajimaEruptions(entries) {
  return entries.filter((e) => ERUPTION_TITLES.includes(e.title) && e.content.includes('桜島'));
}

// 電文（詳細XML）を読み、噴火の内容を返す
export function parseEruptionReport(xml) {
  const head = xml.match(/<Head[\s\S]*?<\/Head>/)?.[0] ?? '';
  const body = xml.match(/<Body[\s\S]*?<\/Body>/)?.[0] ?? '';
  const info = body.match(/<VolcanoInfo[\s\S]*?<\/VolcanoInfo>/)?.[0] ?? body;
  const item = info.match(/<Item>[\s\S]*?<\/Item>/)?.[0] ?? info;
  const area = item.match(/<Area>[\s\S]*?<\/Area>/)?.[0] ?? '';
  const obs = body.match(/<VolcanoObservation>[\s\S]*?<\/VolcanoObservation>/)?.[0] ?? '';

  const plume = pickWithAttrs(obs, 'jmx_eb:PlumeHeightAboveCrater');
  const plumeNum = plume && /^\d+$/.test(plume.text) ? Number(plume.text) : null;
  const dir = pickWithAttrs(obs, 'jmx_eb:PlumeDirection');

  return {
    title: pick(xml.match(/<Control>[\s\S]*?<\/Control>/)?.[0] ?? '', 'Title'),
    infoType: pick(head, 'InfoType'), // 発表 / 訂正 / 取消
    reportTime: pick(head, 'ReportDateTime'),
    volcanoName: pick(area, 'Name'),
    volcanoCode: pick(area, 'Code'),
    crater: pick(area, 'CraterName'),
    kind: pick(item.match(/<Kind>[\s\S]*?<\/Kind>/)?.[0] ?? '', 'Name'), // 爆発 / 噴火 / 噴火多発 など
    eventTime: pick(obs, 'EventDateTime') || pick(item, 'EventDateTime') || pick(head, 'TargetDateTime'),
    plumeHeight: plumeNum, // 火口上の高さ（m）。不明なら null
    plumeNote: plume && plumeNum === null ? plume.attrs.description || plume.text : '',
    plumeDirection: dir ? dir.text || dir.attrs.description || '' : '',
    other: pick(obs, 'OtherObservation'),
    headline: pick(head.match(/<Headline>[\s\S]*?<\/Headline>/)?.[0] ?? '', 'Text'),
  };
}

export async function fetchText(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'sakurajima-bot' } });
  if (!res.ok) throw new Error(`fetch ${url} -> ${res.status}`);
  return res.text();
}
