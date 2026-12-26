#!/usr/bin/env node
/* 全市場事件與基本面快照 → data/events.json、data/fundamentals.json
   抓全市場而不是個人清單：repo 是公開的，檔案內容不能透露持股；網頁端再依庫存與自選股篩選。
   任一來源失敗就保留上次的資料並在 sources 記錄錯誤；全部失敗才以錯誤結束。 */
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const R = createRequire(import.meta.url)('../pp-revenue.js');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const EV = new URL('../data/events.json', import.meta.url), FU = new URL('../data/fundamentals.json', import.meta.url);

/* 115/01/20、1150120、2027-01-20、2027/1/20 → 2027-01-20 */
export function isoDate(s) {
  const t = String(s ?? '').trim(); let m = t.match(/^(\d{2,4})\D+(\d{1,2})\D+(\d{1,2})/) || t.match(/^(\d{3,4})(\d{2})(\d{2})$/);
  if (!m) return null;
  let y = +m[1]; if (y < 1911) y += 1911;
  if (+m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return null;
  return y + '-' + String(+m[2]).padStart(2, '0') + '-' + String(+m[3]).padStart(2, '0');
}
const codeOf = r => String(R.pick(r, ['公司代號', 'SecuritiesCompanyCode', 'Code', '股票代號', /代號|Code$/]) ?? '').trim();
const stock = c => /^\d{4,6}[A-Z]?$/.test(c);

export function parseMeeting(rows) {
  return rows.map(r => ({ d: isoDate(R.pick(r, ['股東常(臨時)會日期-日期', /會日期|開會日期|MeetingDate/])), k: '股東會', t: codeOf(r), m: 'TW', x: /臨時/.test(String(R.pick(r, ['股東常(臨時)會日期-常或臨時', '股東常(臨時)會', /常或臨時/]) ?? '')) ? '股東臨時會' : '股東會' })).filter(e => e.d && stock(e.t));
}
export function parseExDiv(rows) {
  return rows.map(r => {
    const kind = String(R.pick(r, ['Exdividend', '除權息', 'ExRrightsExDividend', /^(除權息|權息|權\/息)|Ex.*(Dividend|Right)s?$/i]) ?? '').trim(), cash = R.num(R.pick(r, ['CashDividend', '現金股利', /現金股利|CashDiv/i]));
    const x = /權息/.test(kind) ? '除權息' : /權/.test(kind) ? '除權' : '除息';
    return { d: isoDate(R.pick(r, ['Date', '除權除息日期', 'ExRrightsExDividendDate', /除權.*日期|^Date$|ExDate/i])), k: '除權息', t: codeOf(r), m: 'TW', x: x + (cash > 0 ? ' 現金股利 ' + cash + ' 元' : '') };
  }).filter(e => e.d && stock(e.t));
}
/* 公開資訊觀測站「法人說明會一覽表」HTML：代號、名稱、日期（可能為區間）、時間、地點、擇要訊息 */
export function parseCalls(html) {
  const out = [], strip = s => s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const td = (tr.match(/<td[\s\S]*?<\/td>/gi) || []).map(strip);
    if (td.length < 4 || !stock(td[0])) continue;
    const d = isoDate(td[2]); if (!d) continue;
    out.push({ d, k: '法說', t: td[0], m: 'TW', x: '法人說明會' + (/\d{1,2}:\d{2}/.test(td[3]) ? ' ' + td[3].match(/\d{1,2}:\d{2}/)[0] : ''), ...(td[5] ? { g: td[5].slice(0, 60) } : {}) });
  }
  return out;
}
export function parseNasdaq(j, date, kind) {
  const rows = kind === '財報' ? j?.data?.rows : j?.data?.calendar?.rows;
  if (!j?.data) throw new Error('回應沒有 data');
  return (rows || []).map(r => kind === '財報'
    ? { d: date, k: '財報', t: String(r.symbol || '').trim(), m: 'US', x: '財報公布' + (/pre/.test(r.time) ? '（盤前）' : /after/.test(r.time) ? '（盤後）' : '') }
    : { d: isoDate(date), k: '除權息', t: String(r.symbol || '').trim(), m: 'US', x: '除息' + (r.dividend_Rate ? ' ' + r.dividend_Rate + ' 美元' : '') }).filter(e => /^[A-Z][A-Z.\-]*$/.test(e.t));
}
/* 以來源為單位更新：成功的整批換新，失敗的保留；同檔同類同標題換日期時記錄 was（法說會限 45 天內，避免把下一季當改期） */
export function mergeEvents(old, fresh, okSources, today) {
  const keep = old.filter(e => !okSources.has(e.s) || e.d < today), out = [], seen = new Set();
  const add = e => { const k = [e.m, e.t, e.k, e.d].join('|'); if (!seen.has(k)) { seen.add(k); out.push(e); } };
  const cut = new Date(Date.parse(today) - 60 * 864e5).toISOString().slice(0, 10), now = new Set(fresh.map(e => [e.m, e.t, e.k, e.d].join('|')));
  const gone = old.filter(e => okSources.has(e.s) && e.d >= today && !now.has([e.m, e.t, e.k, e.d].join('|')));
  fresh.forEach(e => {
    const prev = old.find(o => o.m === e.m && o.t === e.t && o.k === e.k && o.d === e.d);
    if (prev) { if (prev.was) e.was = prev.was; }
    else { const g = gone.find(o => o.m === e.m && o.t === e.t && o.k === e.k && Math.abs(Date.parse(o.d) - Date.parse(e.d)) < 45 * 864e5); if (g) e.was = g.d; }
    add(e);
  });
  keep.filter(e => e.d >= cut).forEach(add);
  return out.sort((a, b) => (a.d + a.m + a.t < b.d + b.m + b.t ? -1 : 1));
}

async function get(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { 'User-Agent': UA, Accept: '*/*', ...opt.headers }, signal: AbortSignal.timeout(90000) });
  if (!r.ok) throw new Error('HTTP ' + r.status); return r;
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const rows = async (u, again = 1) => {
  try { const j = await (await get(u)).json(); if (!Array.isArray(j)) throw new Error('回應不是陣列'); return j; }
  catch (e) { if (!again) throw e; await wait(5000); return rows(u, 0); }
};
const plus = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

/* 觀測站會擋短時間內的連續查詢：每次間隔 10 秒，按月分開記錄；被擋就保留上次的資料，等下次排程，不重試 */
async function calls(kind, ym) {
  await wait(10000);
  const h = await (await get('https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ encodeURIComponent: '1', step: '1', firstin: '1', off: '1', TYPEK: kind, year: String(+ym.slice(0, 4) - 1911), month: ym.slice(5), co_id: '' }).toString() })).text();
  if (/SECURITY REASONS/i.test(h)) throw new Error('網站暫時拒絕查詢');
  if (!/<table/i.test(h) && !/查無|沒有資料/.test(h)) throw new Error('回應格式不符：' + h.replace(/<[^>]+>|\s+/g, ' ').slice(0, 80));
  return parseCalls(h);
}
async function nasdaq(kind, today, days) {
  let out = [];
  for (let i = 0; i <= days; i++) {
    const d = plus(today, i), w = new Date(d).getUTCDay(); if (w === 0 || w === 6) continue;
    out = out.concat(parseNasdaq(await (await get(`https://api.nasdaq.com/api/calendar/${kind === '財報' ? 'earnings' : 'dividends'}?date=${d}`)).json(), d, kind));
    await wait(300);
  }
  return out;
}

async function main() {
  const today = plus(new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10), 0), at = new Date().toISOString();
  const read = async (u, d) => { try { return JSON.parse(await readFile(u, 'utf8')); } catch (e) { return d; } };
  const ev = await read(EV, { events: [], sources: {} }), fu = await read(FU, { rev: {}, per: {}, sources: {} });
  const S = [
    ['股東會（上市）', async () => parseMeeting(await rows('https://openapi.twse.com.tw/v1/opendata/t187ap38_L'))],
    ['股東會（上櫃）', async () => parseMeeting(await rows('https://www.tpex.org.tw/openapi/v1/t187ap41_O'))],
    ['除權息（上市）', async () => parseExDiv(await rows('https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL'))],
    ['除權息（上櫃）', async () => parseExDiv(await rows('https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost'))],
    ...[0, 1, 2].flatMap(i => { const ym = R.addMonths(today.slice(0, 7), i); return [['sii', '上市'], ['otc', '上櫃']].map(([k, n]) => [`法說會（${n}）${ym}`, () => calls(k, ym)]); }),
    ['美股財報', () => nasdaq('財報', today, 45)], ['美股除息', () => nasdaq('除權息', today, 30)]
  ];
  const ok = new Set(); let fresh = [];
  Object.keys(ev.sources).forEach(k => { if (!S.some(x => x[0] === k)) delete ev.sources[k]; });
  /* 不同網站平行、同一網站依序 */
  const host = n => (/法說/.test(n) ? 'mops' : /美股/.test(n) ? 'nasdaq' : /上櫃/.test(n) ? 'tpex' : 'twse');
  await Promise.all(['mops', 'nasdaq', 'tpex', 'twse'].map(async h => {
    for (const [name, fn] of S.filter(x => host(x[0]) === h)) {
      try { const e = (await fn()).filter(x => x.d >= today).map(x => ({ ...x, s: name })); fresh = fresh.concat(e); ok.add(name); ev.sources[name] = { ok: true, at, n: e.length }; }
      catch (e) { ev.sources[name] = { ...(ev.sources[name] || {}), ok: false, err: String(e.message).replace(/\s*<!DOCTYPE.*/, '').slice(0, 120), errAt: at }; }
      console.log(name, JSON.stringify(ev.sources[name]));
    }
  }));
  ev.events = mergeEvents(ev.events, fresh, ok, today); ev.generatedAt = at;
  let good = ok.size;
  const F = [
    ['月營收（上市）', 'https://openapi.twse.com.tw/v1/opendata/t187ap05_L', 'rev'], ['月營收（上櫃）', 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O', 'rev'],
    ['評價（上市）', 'https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL', 'per'], ['評價（上櫃）', 'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis', 'per']
  ];
  for (const [name, url, kind] of F) {
    try {
      const a = await rows(url); let n = 0;
      a.forEach(r => {
        if (kind === 'rev') { const x = R.parseRevenueRow(r); if (x) { (fu.rev[x.ym] = fu.rev[x.ym] || {})[x.code] = [Math.round(x.rev * 1000) / 1000, x.prevYear == null ? null : Math.round(x.prevYear * 1000) / 1000]; n++; } }
        else { const c = codeOf(r); if (stock(c)) { fu.per[c] = [R.num(R.pick(r, ['PEratio', 'PriceEarningRatio', /本益比/])), R.num(R.pick(r, ['PBratio', 'PriceBookRatio', /淨值比/])), R.num(R.pick(r, ['DividendYield', 'YieldRatio', /殖利率/]))]; n++; } }
      });
      if (!n) throw new Error('解析後 0 筆，欄位：' + Object.keys(a[0] || {}).join(','));
      fu.sources[name] = { ok: true, at, n }; good++;
    } catch (e) { fu.sources[name] = { ...(fu.sources[name] || {}), ok: false, err: String(e.message).slice(0, 200), errAt: at }; }
    console.log(name, JSON.stringify(fu.sources[name]));
  }
  Object.keys(fu.rev).sort().slice(0, -3).forEach(k => delete fu.rev[k]); fu.generatedAt = at;
  if (!good) { console.error('所有來源都失敗，不寫檔'); process.exit(1); }
  const { events, ...head } = ev;
  await writeFile(EV, JSON.stringify(head).slice(0, -1) + ',"events":[\n' + events.map(e => JSON.stringify(e)).join(',\n') + '\n]}\n');
  await writeFile(FU, JSON.stringify(fu) + '\n');
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
