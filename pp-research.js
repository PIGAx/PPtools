/* ══ 研究資料核心：預估、情境模型、累計達成率、法說會、事件（不碰 DOM，頁面與測試共用） ══
   個人內容（預估、法說會、筆記、自選股）存 localStorage「pptools-research」並隨私人 repo 備份；
   data/ 底下只放全市場公開資料，看不出持有哪些股票。金額單位：億元。 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const R = node ? require('./pp-revenue.js') : root.PPRevenue;
  const KEY = 'pptools-research';
  const num = R.num;
  const sum = a => a.reduce((x, y) => x + y, 0);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function empty() { return { v: 1, watch: [], notes: {}, groups: [], memos: [], est: {}, skip: [], migrated: {} }; }
  function load(raw) {
    let o = null; try { o = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { /* 壞資料當空白，不覆寫原值由呼叫端決定 */ }
    return Object.assign(empty(), o || {});
  }

  /* ── 財報：FinMind 長表 → 每季一列。數值若為年初至今累計，用月營收判斷後轉單季 ──
     興櫃公司只公布半年報與年報：沒有 Q1 的 Q2 是上半年合計（記為 H1）、「全年」記為 FY，兩者只進年度、不進單季 */
  const TYPE = { rev: ['Revenue'], gp: ['GrossProfit'], op: ['OperatingIncome'], ni: ['EquityAttributableToOwnersOfParent', 'IncomeAfterTaxes', 'IncomeAfterTax'], eps: ['EPS'] };
  function parseFin(rows) {
    const by = {};
    (rows || []).forEach(r => { const m = String(r.date).match(/^(\d{4})-(\d{2})/); if (!m) return; const q = m[1] + (r.fy || /全年/.test(r.origin_name || '') ? 'FY' : 'Q' + Math.ceil(+m[2] / 3)); (by[q] = by[q] || {})[r.type] = num(r.value); });
    const out = {};
    Object.entries(by).forEach(([q, t]) => {
      const x = {}; Object.entries(TYPE).forEach(([k, names]) => { const n = names.find(z => t[z] != null); x[k] = n ? (k === 'eps' ? t[n] : t[n] / 1e8) : null; });
      if (x.rev != null || x.eps != null) out[q] = x;
    });
    return out;
  }
  function singleQuarters(fin, monthly) {
    const mv = {}; (monthly || []).forEach(m => { mv[m.ym] = m.rev / 100; });
    const mo = q => { const a = R.quarterMonths(q).map(y => mv[y]); return a.every(v => v != null) ? sum(a) : null; };
    const out = {}, part = {};
    Object.keys(fin).sort().forEach(q => {
      if (/FY$/.test(q)) { part[q] = fin[q]; return; }
      const y = q.slice(0, 4), n = +q[5], x = fin[q];
      if (n === 2 && !fin[y + 'Q1'] && x.rev != null && !(mo(q) != null && Math.abs(x.rev - mo(q)) < x.rev * 0.02)) { part[y + 'H1'] = x; return; }
      if (n === 1 || x.rev == null) { out[q] = x; return; }
      const own = mo(q), all = [1, 2, 3, 4].slice(0, n).map(i => mo(y + 'Q' + i)), ytd = all.every(v => v != null) ? sum(all) : null;
      if (own == null || ytd == null || Math.abs(x.rev - own) <= Math.abs(x.rev - ytd)) { out[q] = x; return; }
      const prior = [1, 2, 3].slice(0, n - 1).map(i => out[y + 'Q' + i]);
      if (prior.some(p => !p)) return;
      const z = {}; Object.keys(x).forEach(k => { z[k] = x[k] == null || prior.some(p => p[k] == null) ? null : x[k] - sum(prior.map(p => p[k])); });
      out[q] = z;
    });
    return { q: out, part };
  }
  function yearsOf(quarters, part) {
    const by = {}; Object.entries(quarters).forEach(([q, x]) => { (by[q.slice(0, 4)] = by[q.slice(0, 4)] || []).push(x); });
    Object.keys(part || {}).forEach(k => { by[k.slice(0, 4)] = by[k.slice(0, 4)] || []; });
    const out = {};
    Object.entries(by).forEach(([y, a]) => {
      const p = part || {}; if (p[y + 'FY']) { out[y] = Object.assign({}, p[y + 'FY']); return; }
      if (p[y + 'H1'] && quarters[y + 'Q3'] && quarters[y + 'Q4']) a = [p[y + 'H1'], quarters[y + 'Q3'], quarters[y + 'Q4']]; else if (a.length !== 4) return; const o = {}; ['rev', 'gp', 'op', 'ni', 'eps'].forEach(k => { o[k] = a.some(x => x[k] == null) ? null : sum(a.map(x => x[k])); }); out[y] = o; });
    return out;
  }
  const gmOf = x => (x && x.gm != null ? x.gm : x && x.gp != null && x.rev > 0 ? x.gp / x.rev * 100 : null);
  const gpOf = x => (x && x.gp != null ? x.gp : x && x.gm != null && x.rev != null ? x.rev * x.gm / 100 : null);
  const growth = (a, b) => (a != null && b != null && b > 0 ? (a / b - 1) * 100 : null);

  /* ── 月營收：官方追蹤檔 ＋ FinMind 歷史 ＋ 全市場最新值 ── */
  function mergeMonthly(company, fm, latest) {
    const c = company ? JSON.parse(JSON.stringify(company)) : { monthly: [], quarters: {} };
    c.monthly = c.monthly || []; c.quarters = c.quarters || {};
    const put = (ym, rev, py, src) => {
      const x = c.monthly.find(m => m.ym === ym);
      if (!x) c.monthly.push(py != null ? { ym, rev, prevYear: py, src } : { ym, rev, src });
      else if (x.prevYear == null && py != null) x.prevYear = py;
    };
    (latest || []).forEach(l => put(l.ym, l.rev, l.prevYear, 'mops'));
    const map = {};
    (fm || []).forEach(r => { const y = num(r.revenue_year), m = num(r.revenue_month), v = num(r.revenue); if (y && m && v != null) map[y + '-' + String(m).padStart(2, '0')] = v / 1e6; });
    Object.keys(map).sort().forEach(ym => put(ym, map[ym], map[R.addMonths(ym, -12)] ?? null, 'finmind'));
    c.monthly.forEach(m => { const py = map[R.addMonths(m.ym, -12)]; if (m.prevYear == null && py != null) m.prevYear = py; });
    c.monthly.sort((a, b) => (a.ym < b.ym ? -1 : 1));
    return c;
  }

  /* ── 預估 ── est = { src: [{ id, kind: 'cons'|'broker', name, date, y: { 2026: {rev, gm, op, ni, eps} } }], as, shares } */
  const FIELDS = ['rev', 'gm', 'op', 'ni', 'eps'];
  function consensus(est) {
    const s = (est && est.src) || [], c = s.filter(x => x.kind === 'cons').sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    if (c) return Object.assign({ basis: '輸入的共識' }, c);
    const b = s.filter(x => x.kind !== 'cons'); if (!b.length) return null;
    const y = {};
    b.forEach(x => Object.entries(x.y || {}).forEach(([k, v]) => { y[k] = y[k] || {}; FIELDS.forEach(f => { if (v[f] != null) (y[k][f] = y[k][f] || []).push(v[f]); }); }));
    Object.values(y).forEach(v => FIELDS.forEach(f => { v[f] = v[f] ? sum(v[f]) / v[f].length : null; }));
    return { kind: 'avg', name: '券商平均', basis: b.length + ' 家券商平均', y };
  }
  /* 貼上「營業收入 16 45 104」這類文字，每列依序對應 years */
  function parseEstimate(text, years) {
    const y = {}, map = [[/毛利率/, 'gm'], [/(營業)?收入|營收|revenue/i, 'rev'], [/營業利益|營益|operating/i, 'op'], [/淨利|net/i, 'ni'], [/每股盈餘|EPS/i, 'eps']];
    String(text || '').split('\n').forEach(l => {
      if (/率/.test(l) && !/毛利率/.test(l)) return;
      const hit = map.find(m => m[0].test(l)); if (!hit) return;
      const v = l.replace(/^[^\d\-–—]*(?:[（(][^）)]*[）)])?/, '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?|[–—-](?=\s|$)/g) || [];
      years.forEach((k, i) => { const n = v[i] == null ? null : num(v[i]); if (n != null) (y[k] = y[k] || {})[hit[1]] = n; });
    });
    return y;
  }

  /* ── 三情境模型：營收年增率、毛利率、費用率、稅率 → EPS ── */
  const SC = { bear: '悲觀', base: '基本', bull: '樂觀' };
  const r1 = v => Math.round(v * 10) / 10;
  function defaultAs(baseRev, years, cons, last) {
    const pick = (y, k) => cons && cons.y && cons.y[y] ? cons.y[y][k] : null;
    const g = [], gm = [], ox = []; let prev = baseRev, lastGm = gmOf(last) ?? 40, lastOx = last && last.rev && last.op != null && gpOf(last) != null ? (gpOf(last) - last.op) / last.rev * 100 : 20;
    years.forEach(y => {
      const rv = pick(y, 'rev'), op = pick(y, 'op');
      g.push(rv != null && prev > 0 ? r1((rv / prev - 1) * 100) : 10); lastGm = pick(y, 'gm') ?? lastGm; gm.push(r1(lastGm));
      if (rv > 0 && op != null) lastOx = lastGm - op / rv * 100; ox.push(r1(lastOx)); prev = rv ?? prev * 1.1;
    });
    const mk = (kg, km) => ({ g: g.map(v => r1(v + Math.abs(v) * kg)), gm: gm.map(v => r1(v + km)), ox: ox.slice(), tx: years.map(() => 20), years: years.slice() });
    return { bear: mk(-0.25, -3), base: mk(0, 0), bull: mk(0.2, 2) };
  }
  function project(as, baseRev, shares) {   // shares：億股
    const out = {}; let rev = baseRev;
    as.years.forEach((y, i) => { rev = rev * (1 + as.g[i] / 100); const op = rev * (as.gm[i] - as.ox[i]) / 100, ni = op > 0 ? op * (1 - as.tx[i] / 100) : op; out[y] = { rev, gm: as.gm[i], gp: rev * as.gm[i] / 100, op, ni, eps: shares > 0 ? ni / shares : null }; });
    return out;
  }
  function impliedShares(est, quarters) {
    if (est && est.shares > 0) return { v: est.shares, src: '自訂' };
    const q = Object.keys(quarters || {}).sort().reverse().find(k => quarters[k].ni > 0 && quarters[k].eps > 0);
    if (q) return { v: quarters[q].ni / quarters[q].eps, src: q + ' 淨利 ÷ EPS' };
    const c = consensus(est), y = c && Object.keys(c.y).sort().reverse().find(k => c.y[k].ni > 0 && c.y[k].eps > 0);
    return y ? { v: c.y[y].ni / c.y[y].eps, src: y + ' 預估淨利 ÷ EPS' } : { v: null, src: '' };
  }

  /* ── 累計達成率 ── 剩餘月份要達到的月均 vs 近三月平均，差距大才提醒 */
  function reach(monthly, year, estRev) {
    const m = (monthly || []).filter(x => x.ym.startsWith(year + '-')); if (!m.length || !(estRev > 0)) return null;
    const ytd = sum(m.map(x => x.rev)) / 100, n = m.length, left = 12 - n, recent = m.slice(-3), avg = sum(recent.map(x => x.rev)) / recent.length / 100;
    const need = left ? (estRev - ytd) / left : null;
    let flag = 'ok', text = '進度與預估大致相符';
    if (!left) { flag = ytd >= estRev ? 'done' : 'miss'; text = ytd >= estRev ? '全年營收已達預估' : '全年營收未達預估'; }
    else if (need <= 0) { flag = 'stale'; text = '累計已超過全年預估，預估可能偏舊'; }
    else if (n >= 6 && need < avg * 0.5) { flag = 'stale'; text = '剩餘月份只要近期月均的 ' + Math.round(need / avg * 100) + '% 就達標，預估可能偏舊'; }
    else if (n >= 6 && need > avg * 1.5) { flag = 'behind'; text = '剩餘月份要達到近期月均的 ' + (need / avg).toFixed(1) + ' 倍，達標難度高'; }
    return { ytd, est: estRev, pct: ytd / estRev * 100, pace: n / 12 * 100, months: n, left, need, avg, flag, text };
  }

  /* ── 法說會 ── */
  const SECTIONS = [['ask', '會前提問'], ['key', '重點'], ['gd', '財測與展望'], ['qa', '問答'], ['fu', '會後追蹤']];
  function newMemo(o) { return Object.assign({ id: uid(), t: '', m: 'TW', d: '', ti: '', st: '會前', ask: [], key: [], gd: [], qa: [], fu: [] }, o); }
  function parseMemo(text) {
    const o = { ask: [], key: [], gd: [], qa: [], fu: [] }; let c = 'key';
    String(text || '').split('\n').map(x => x.trim()).filter(Boolean).forEach(l => {
      const h = l.replace(/[【】#：:*\s]/g, '');
      const k = /^(會前)?提問$/.test(h) ? 'ask' : /^(會議)?重點(摘要|整理)?$/.test(h) ? 'key' : /^(財測|展望|財測[與及]展望|公司展望)$/.test(h) ? 'gd' : /^(問答|Q&A|QA)$/i.test(h) ? 'qa' : /^(會後)?追蹤(事項)?$/.test(h) ? 'fu' : null;
      if (k) { c = k; return; }
      const x = l.replace(/^(?:[-•*]\s*|\d+[.、)]\s*)/, ''); if (x) o[c].push(c === 'fu' ? [x, 0] : x);
    });
    return o;
  }

  /* ── 事件 ── { d, k, t, m, x, src: 'official'|'calc'|'manual', was } */
  const isEtf = t => /^00/.test(t);
  function deadlines(name, latestYm, today) {      // name: {t, m}
    if (name.m === 'US' || isEtf(name.t)) return [];
    const out = [], cur = today.slice(0, 7);
    for (let i = -1; i <= 2; i++) { const ym = R.addMonths(cur, i), d = R.revenueDeadline(ym); out.push({ d, k: '營收', t: name.t, m: name.m, ym, x: +ym.slice(5) + ' 月營收公布期限', src: 'calc' }); }
    const y = +today.slice(0, 4);
    for (const q of [y - 1 + 'Q4', y + 'Q1', y + 'Q2', y + 'Q3', y + 'Q4']) { const d = R.reportDeadline(q); if (d >= today) { out.push({ d, k: '財報', t: name.t, m: name.m, x: R.quarterLabel(q) + ' 財報公布期限', src: 'calc' }); } }
    return out;
  }
  function assemble(o) {   // names, market(events.json), custom, macro, memos, revOf(t), today
    const has = new Set(o.names.map(n => n.m + ':' + n.t)), ev = [];
    o.names.forEach(n => deadlines(n, null, o.today).forEach(e => {
      if (e.k === '營收' && o.revOf) { const r = o.revOf(n.t, e.ym); if (r) { const g = growth(r.rev, r.prevYear); e.x = +e.ym.slice(5) + ' 月營收 ' + (r.rev / 100).toFixed(2) + ' 億' + (g == null ? '' : '，年增 ' + (g > 0 ? '+' : '') + g.toFixed(1) + '%'); e.done = true; } }
      ev.push(e);
    }));
    ((o.market && o.market.events) || []).forEach(e => { if (has.has(e.m + ':' + e.t)) ev.push(Object.assign({ src: 'official' }, e)); });
    const seen = new Set(ev.filter(e => e.k === '法說').map(e => e.m + ':' + e.t + ':' + e.d));
    (o.memos || []).forEach(m => { const k = m.m + ':' + m.t + ':' + m.d; const same = ev.find(e => e.k === '法說' && e.m + ':' + e.t + ':' + e.d === k); if (same) same.memo = m.id; else if (!seen.has(k)) ev.push({ d: m.d, k: '法說', t: m.t, m: m.m, x: m.ti, memo: m.id, src: 'manual' }); });
    (o.custom || []).forEach(c => ev.push({ d: c.date, k: '自訂', t: '', m: '', x: c.title + (c.note ? '：' + c.note : ''), cid: c.id, src: 'manual' }));
    (o.macro || []).forEach(m => ev.push({ d: m[0], k: '總經', t: '', m: '', x: m[1], src: 'official' }));
    return ev.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  }
  /* 行事曆出現新的法說會 → 自動建會前筆記；改期時未整理的筆記跟著改日期 */
  function syncMemos(res, market, names, today) {
    const has = new Set(names.map(n => n.m + ':' + n.t)); let n = 0;
    ((market && market.events) || []).filter(e => e.k === '法說' && e.d >= today && has.has(e.m + ':' + e.t)).forEach(e => {
      const same = res.memos.find(m => m.t === e.t && m.m === e.m && (m.d === e.d || (e.was && m.d === e.was && m.st === '會前')));
      if (same) { if (same.d !== e.d) { same.was = same.d; same.d = e.d; n++; } return; }
      if (res.skip.includes(e.t + e.d)) return;
      res.memos.push(newMemo({ t: e.t, m: e.m, d: e.d, ti: e.x || '法人說明會', g: e.g || '', auto: 1 })); n++;
    });
    return n;
  }

  /* 產業族群筆記 → 自選股＋族群筆記（只做一次，原資料不刪） */
  function migrateSectors(res, raw) {
    if (res.migrated.sector || !raw) return 0;
    let n = 0; const o = typeof raw === 'string' ? JSON.parse(raw) : raw;
    (o.sectors || []).forEach(s => {
      const names = (s.stocks || []).filter(x => x.market === 'TW' || x.market === 'US').map(x => ({ t: String(x.ticker).toUpperCase(), m: x.market }));
      names.forEach(x => { if (!res.watch.some(w => w.t === x.t && w.m === x.m)) { res.watch.push(x); n++; } });
      const text = (s.notes || []).map(x => x.content).filter(Boolean).join('\n\n');
      if (names.length || text) res.groups.push({ id: String(s.id || uid()), name: s.name, names, text, other: (s.stocks || []).filter(x => x.market !== 'TW' && x.market !== 'US').map(x => x.ticker) });
    });
    res.migrated.sector = new Date().toISOString();
    return n;
  }
  /* 公開檔裡既有的券商預估搬進個人資料（只做一次） */
  function migrateEstimates(res, revenue) {
    if (res.migrated.est || !revenue) return;
    Object.entries(revenue.companies || {}).forEach(([code, c]) => {
      const k = 'TW:' + code, e = res.est[k] = res.est[k] || { src: [] }; e.src = e.src || [];
      Object.entries(c.brokers || {}).forEach(([id, b]) => {
        const y = {}, q = {};
        Object.entries(c.annual || {}).forEach(([yr, a]) => { const v = ((a.epsEst || {})[id]); if (v != null) y[yr] = { eps: v }; });
        Object.entries(c.quarters || {}).forEach(([kq, a]) => { const x = {}; if ((a.revEst || {})[id] != null) x.rev = a.revEst[id] / 100; if ((a.epsEst || {})[id] != null) x.eps = a.epsEst[id]; if (Object.keys(x).length) q[kq] = x; });
        if (Object.keys(y).length && !e.src.some(s => s.name === b.name)) e.src.push({ id: uid(), kind: 'broker', name: b.name, date: b.date, y, q });
      });
    });
    res.migrated.est = new Date().toISOString();
  }

  /* 重要總經日程：只放已核對的日期（聯準會 2026-11-12 修訂版）；非農與台灣央行 2027 年日期待官方公布或核對後再補 */
  const MACRO = [['2026-12-16', 'FOMC 利率決議'], ['2026-12-17', '台灣央行理監事會'], ['2027-01-13', '美國 12 月 CPI'], ['2027-01-27', 'FOMC 利率決議'], ['2027-02-11', '美國 1 月 CPI'], ['2027-03-10', '美國 2 月 CPI'],
    ['2027-03-17', 'FOMC 利率決議'], ['2027-04-28', 'FOMC 利率決議'], ['2027-06-09', 'FOMC 利率決議'], ['2027-07-28', 'FOMC 利率決議'], ['2027-09-15', 'FOMC 利率決議'], ['2027-10-27', 'FOMC 策略會議（不做利率決議）'], ['2027-11-17', 'FOMC 利率決議']];
  const api = { KEY, empty, load, parseFin, singleQuarters, yearsOf, gmOf, gpOf, growth, mergeMonthly, consensus, parseEstimate, defaultAs, project, impliedShares, reach, SC, FIELDS, SECTIONS, newMemo, parseMemo, assemble, syncMemos, migrateSectors, migrateEstimates, MACRO, uid };
  if (node) module.exports = api; else root.PPResearch = api;
})(typeof window !== 'undefined' ? window : globalThis);
