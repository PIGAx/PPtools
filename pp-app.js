/* ══ PPtools 主介面：庫存 PORT／個股 SEC／法說會 CALL／行事曆 CAL／風險 RISK／資料 DATA ══
   計算在 pp-portfolio.js、pp-research.js；本檔只負責讀寫資料、畫面與操作。
   所有外部或使用者輸入的文字都要經過 esc() 才能放進 HTML。 */
(function () {
'use strict';
const P = PPPortfolio, X = PPResearch, R = PPRevenue, A = PPStopAlert;
const PK = 'quantPortfolioDataV2', CK = 'pptools-calendar-custom', MK = 'pptools-revenue-manual', TK = 'pptools-stop-alert', FK = 'pptools-fin-cache', UK = 'pptools-ui';

/* ── 小工具 ── */
const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const f = (n, d = 0) => n == null || n === '' || !isFinite(n) ? '–' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const cl = n => (n > 0 ? 'up' : n < 0 ? 'dn' : 'mut');
const sg = (n, d = 0, u = '') => n == null || !isFinite(n) ? '<span class="mut">–</span>' : `<span class="${cl(n)}">${n > 0 ? '+' : ''}${f(n, d)}${u}</span>`;
const today = () => P.localDate(), wk = s => '日一二三四五六'[new Date(s + 'T00:00').getDay()];
const days = s => Math.round((new Date(s + 'T00:00') - new Date(today() + 'T00:00')) / 864e5);
const when = t => (t ? new Date(t).toLocaleString('zh-TW', { hour12: false }) : '–');
const get = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('儲存失敗：瀏覽器空間不足或已停用儲存'); return false; } };
const btns = (field, list, cur) => list.map(([k, n]) => `<button data-a="set" data-f="${field}" data-k="${esc(k)}" class="${String(cur) === String(k) ? 'on' : ''}">${esc(n)}</button>`).join('');

/* ── 狀態 ── */
let S, res, locked = '', undo = null, settled = [];
const D = { snap: null, rev: null, ev: null, fu: null }, fin = {}, series = {};
const U = Object.assign({ v: 'port', t: '', tab: 'des', flt: 'all', sort: 'value', dir: -1, sel: '', per: 'y', src: 'cons', sc: 'base', memo: '', edit: 0, ct: 'all', cm: 0, pe: 25, py: '', plain: '', net: 'net', range: '6mo', hist: '', adjCash: true }, get(UK, {}), { edit: 0, cm: 0 });
function loadState() {
  locked = '';
  try { S = P.load(localStorage.getItem(PK)); } catch (e) { S = P.empty(); locked = '部位資料無法讀取，為避免覆寫已停止儲存。請到「資料」還原備份。'; }
  const raw = localStorage.getItem(X.KEY);
  if (raw) { try { JSON.parse(raw); } catch (e) { locked = '研究資料無法讀取，為避免覆寫已停止儲存。請到「資料」還原備份。'; } }
  res = X.load(raw);
}
const saveP = () => { if (locked) return toast(locked); P.recordNet(S); try { localStorage.setItem(PK, P.serialize(S)); } catch (e) { toast('儲存失敗：瀏覽器空間不足或已停用儲存'); } };
const saveX = () => { if (locked) return toast(locked); put(X.KEY, res); };
const saveU = () => { const { v, t, tab, edit, cm, ...o } = U; put(UK, o); };

/* ── 個股資訊 ── */
const mk = t => { const p = S.positions.find(x => x.ticker === t); return p ? (p.market === 'US' ? 'US' : 'TW') : /^\d/.test(t) ? 'TW' : 'US'; };
const K = t => P.keyOf(t, mk(t));
const heldNames = () => { const m = new Map(); S.positions.forEach(p => m.set(P.keyOf(p.ticker, p.market), { t: p.ticker, m: p.market === 'US' ? 'US' : 'TW' })); return [...m.values()]; };
const names = () => { const h = heldNames(), k = new Set(h.map(x => x.m + x.t)); return h.concat(res.watch.filter(w => !k.has(w.m + w.t))); };
const snapOf = t => (D.snap ? PPQuotes.snapQuote(D.snap, t, mk(t)) : null);
function info(t) {
  const q = S.tickerQuotes[K(t)], s = snapOf(t);
  const u = q && q.price > 0 && (!s || !s.date || !q.date || q.date >= s.date) ? { px: q.price, prev: q.prevClose, date: q.date, src: q.source } : s ? { px: s.price, prev: s.prevClose, date: s.date, src: 'close' } : {};
  if (u.prev == null && s && s.date === u.date) u.prev = s.prevClose;
  return Object.assign({ t, m: mk(t), name: (s && s.name) || (q && q.name) || t }, u);
}
const known = t => (mk(t) === 'US' ? /^[A-Z][A-Z.\-]{0,9}$/.test(t) : /^\d{4,6}[A-Z]?$/.test(t) && (!D.snap || !!snapOf(t)));
const unit = t => (mk(t) === 'US' ? '億美元' : '億元');

/* ── 財報與營收 ── */
function company(t) {
  if (mk(t) === 'US') return { monthly: [], quarters: {} };
  const base = D.rev && D.rev.companies && D.rev.companies[t], man = get(MK, {})[t];
  const latest = D.fu ? Object.entries(D.fu.rev || {}).filter(([, m]) => m[t]).map(([ym, m]) => ({ ym, rev: m[t][0], prevYear: m[t][1] })) : [];
  const c = X.mergeMonthly(base, (fin[t] || {}).rev, latest);
  return R.withManual(c, man);
}
function quarters(t, c) {
  const sq = X.singleQuarters(X.parseFin((fin[t] || {}).fin), c.monthly), q = sq.q;
  const mv = {}; c.monthly.forEach(m => { mv[m.ym] = m.rev / 100; });
  const ks = new Set([...Object.keys(c.quarters || {}), ...c.monthly.map(m => R.quarterOf(m.ym))]);
  ks.forEach(k => {
    const ms = R.quarterMonths(k).map(y => mv[y]), rev = ms.every(v => v != null) ? ms.reduce((a, b) => a + b, 0) : null, eps = ((c.quarters || {})[k] || {}).eps;
    if (!q[k]) { if (eps == null && (rev == null || !R.quarterMonths(k)[2])) return; q[k] = { rev, gp: null, op: null, ni: null, eps: eps ?? null, part: eps == null }; }
    else { if (q[k].rev == null) q[k].rev = rev; if (q[k].eps == null && eps != null) q[k].eps = eps; }
  });
  Object.keys(q).forEach(k => { if (q[k].rev == null && q[k].eps == null) delete q[k]; });
  return { q, part: sq.part };
}
function finView(t) {
  const c = company(t), qs = quarters(t, c), q = qs.q, y = X.yearsOf(q, qs.part), cur = +today().slice(0, 4), est = res.est[K(t)] || { src: [] };
  if (est.base && est.base.rev > 0 && !y[est.base.year]) y[est.base.year] = { rev: est.base.rev };
  Object.entries(c.priorYearTotal || {}).forEach(([k, v]) => { y[k] = y[k] || {}; if (y[k].rev == null) y[k].rev = v / 100; });
  const done = Object.keys(y).filter(k => y[k].rev != null && +k < cur).sort(), last = done[done.length - 1] || null;
  const y0 = Math.max(last ? +last + 1 : cur, cur - 1), ey = [0, 1, 2].map(i => String(y0 + i));
  return { c, q, y, last, act: done.slice(-3), ey, est, cons: X.consensus(est), sh: X.impliedShares(est, q) };
}
async function loadFin(t, force) {
  if (mk(t) === 'US' || /^00/.test(t)) return;
  const cache = get(FK, {}), h = cache[t];
  if (h && !fin[t]) fin[t] = h;
  if (!force && h && Date.now() - h.at < 12 * 36e5) return;
  if ((fin[t] || {}).busy) return;
  fin[t] = Object.assign({}, fin[t], { busy: true });
  const from = +today().slice(0, 4) - 4 + '-01-01', url = ds => `https://api.finmindtrade.com/api/v4/data?dataset=${ds}&data_id=${encodeURIComponent(t)}&start_date=${from}`;
  const one = async ds => {
    let j; try { const r = await fetch(url(ds), { signal: AbortSignal.timeout(12000) }); if (!r.ok) throw 0; j = await r.json(); } catch (e) { j = await PPQuotes.fetchJsonViaProxy(url(ds)); }
    if (!j || !Array.isArray(j.data)) throw new Error('回應格式不符'); return j.data;
  };
  const [a, b] = await Promise.allSettled([one('TaiwanStockFinancialStatements'), one('TaiwanStockMonthRevenue')]);
  const want = new Set(['Revenue', 'GrossProfit', 'OperatingIncome', 'EquityAttributableToOwnersOfParent', 'IncomeAfterTaxes', 'IncomeAfterTax', 'EPS']);
  const n = { at: Date.now(), fin: a.status === 'fulfilled' ? a.value.filter(r => want.has(r.type)).map(r => ({ date: r.date, type: r.type, value: r.value, ...(/全年/.test(r.origin_name || '') ? { fy: 1 } : {}) })) : (h || {}).fin,
    rev: b.status === 'fulfilled' ? b.value.map(r => ({ revenue_year: r.revenue_year, revenue_month: r.revenue_month, revenue: r.revenue })) : (h || {}).rev };
  const err = a.status === 'rejected' || b.status === 'rejected';
  fin[t] = Object.assign({ err: err ? '財報來源暫時連不上' : '' }, n);
  if (!err) { cache[t] = n; const ks = Object.keys(cache).sort((x, y) => cache[y].at - cache[x].at); ks.slice(30).forEach(k => delete cache[k]); try { localStorage.setItem(FK, JSON.stringify(cache)); } catch (e) { /* 快取寫不下就算了 */ } }
  if (!busyTyping()) draw();
}
const busyTyping = () => U.edit || $('dlg').open || /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName) && $('v').contains(document.activeElement);

/* ── 事件 ── */
const revOf = (t, ym) => company(t).monthly.find(m => m.ym === ym);
const events = () => X.assemble({ names: names(), market: D.ev, custom: get(CK, []), macro: X.MACRO, memos: res.memos, revOf, today: today() });
const upcoming = ev => ev.filter(e => e.d >= today());
const grp = a => a.reduce((o, e) => { const g = e.src === 'calc' && !e.done && o.find(z => z.d === e.d && z.k === e.k && z.x === e.x && z.src === 'calc'); g ? g.ts.push(e.t) : o.push(Object.assign({}, e, { ts: e.t ? [e.t] : [] })); return o; }, []);
const tabOf = k => ({ 營收: 'rev', 財報: 'fa' }[k] || 'des');
const evl = (a, n = 99) => grp(a).slice(0, n).map(e => `<div class="ev"><span>${e.d.slice(5)} ${wk(e.d)}</span><span class="tag ${e.k === '法說' ? 'b' : e.k === '總經' ? 'w' : ''}">${e.k}</span><span>${e.ts.map(t => `<button class="lk tk" data-a="${e.memo ? 'memo' : 'open'}" data-id="${esc(e.memo || '')}" data-t="${esc(t)}" data-tab="${tabOf(e.k)}">${esc(t)}</button> `).join('')}${esc(e.x)}${e.g ? ` <span class="mut" title="${esc(e.g)}">${esc(e.g.replace(/^本公司/, '').slice(0, 22))}${e.g.length > 25 ? '…' : ''}</span>` : ''}${e.was ? ` <span class="tag w">改期，原 ${esc(e.was.slice(5))}</span>` : ''} <span class="mut">${days(e.d) > 0 ? days(e.d) + ' 天後' : days(e.d) === 0 ? '今天' : '已過'}${e.src === 'calc' && !e.done ? '，推算期限' : ''}</span>${e.cid ? ` <button class="lk" data-a="evx" data-id="${esc(e.cid)}">刪除</button>` : ''}</span></div>`).join('') || '<p class="nt">沒有符合的事件</p>';

/* ── 圖 ── */
function chart(id, data, marks) {          // data: [{x, y}]；marks: [{y, n, c}]
  const el = $(id); if (!el) return; const w = el.clientWidth || 300, h = +el.getAttribute('height');
  if (data.length < 2) { el.innerHTML = `<text x="8" y="${h / 2}">${data.length ? '累積兩天以上才會畫線' : '沒有資料'}</text>`; return; }
  const ys = data.map(p => p.y), m = (marks || []).filter(k => k.y > 0), mn = Math.min(...ys, ...m.map(k => k.y)), mx = Math.max(...ys, ...m.map(k => k.y)), sp = mx - mn || 1, W = w - 70;
  const x = i => i / (data.length - 1) * W, y = v => 12 + (mx - v) / sp * (h - 40), lab = v => (Math.abs(v) >= 1e6 ? f(v / 1e4) + '萬' : f(v, Math.abs(v) < 1000 ? 1 : 0)), pts = data.map((p, i) => x(i).toFixed(1) + ',' + y(p.y).toFixed(1)).join(' ');
  el.innerHTML = [mx, (mx + mn) / 2, mn].map(v => `<line x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="#363a41" stroke-dasharray="2 4"/><text x="${W + 6}" y="${y(v) + 4}">${lab(v)}</text>`).join('') +
    `<polygon points="0,${h - 28} ${pts} ${W},${h - 28}" fill="#ff9f1c22"/><polyline points="${pts}" fill="none" stroke="#ff9f1c" stroke-width="2"/>` +
    m.map(k => `<line x1="0" x2="${W}" y1="${y(k.y)}" y2="${y(k.y)}" stroke="${k.c}" stroke-dasharray="6 4"/><text x="4" y="${y(k.y) - 4}" style="fill:${k.c}">${k.n} ${f(k.y, 2)}</text>`).join('') +
    `<text x="0" y="${h - 8}">${esc(data[0].x)}</text><text x="${W}" y="${h - 8}" text-anchor="end">${esc(data[data.length - 1].x)}</text><g class="hv"></g>`;
  el.onpointermove = e => { const r = el.getBoundingClientRect(), i = Math.max(0, Math.min(data.length - 1, Math.round((e.clientX - r.left) / W * (data.length - 1)))), p = data[i], a = x(i) > W / 2; el.querySelector('.hv').innerHTML = `<line x1="${x(i)}" x2="${x(i)}" y1="12" y2="${h - 28}" stroke="#eceef0"/><text x="${x(i) + (a ? -6 : 6)}" y="24" text-anchor="${a ? 'end' : 'start'}" style="fill:#fff">${esc(p.x)}  ${f(p.y, p.y < 1e5 ? 2 : 0)}</text>`; };
  el.onpointerleave = () => { el.querySelector('.hv').innerHTML = ''; };
}
function bars(id, rows) {
  const el = $(id); if (!el) return; const w = el.clientWidth || 400, a = rows.slice(-Math.max(6, Math.min(18, Math.floor(w / 46)))), s = w / a.length, mx = Math.max(...a.map(r => r.rev), 1);
  el.innerHTML = a.map((r, i) => { const b = Math.max(1, r.rev / mx * 150); return `<rect x="${i * s + 3}" y="${180 - b}" width="${s - 6}" height="${b}" fill="${r.isRecord ? '#ff9f1c' : '#1565c0'}"/><text x="${i * s + s / 2}" y="${174 - b}" text-anchor="middle" style="fill:#eceef0">${r.rev >= 1e4 ? f(r.rev / 100) + '億' : f(r.rev)}</text><text x="${i * s + s / 2}" y="198" text-anchor="middle">${r.ym.slice(2).replace('-', '/')}</text>`; }).join('');
}
async function drawPrice(id, t, marks) {
  const el = $(id); if (!el) return; const k = K(t) + U.range;
  if (!series[k]) { el.innerHTML = '<text x="8" y="40">讀取走勢中…</text>'; try { series[k] = await PPQuotes.history(t, mk(t), U.range); } catch (e) { const z = $(id); if (z) z.innerHTML = '<text x="8" y="40">走勢暫時抓不到，稍後再試</text>'; return; } }
  const s = series[k], cur = U.v === 'port' ? U.sel : U.t; if (cur === t) chart(id, s.dates.map((d, i) => ({ x: d, y: s.closes[i] })), marks);
}

/* ══ 庫存 ══ */
const COL = [['ticker', '代碼'], ['cur', '現價'], ['dayPct', '漲跌%'], ['day', '當日損益'], ['shares', '股數'], ['avg', '均價'], ['value', '市值 TWD'], ['pnl', '未實現損益'], ['ret', '報酬%'], ['weight', '權重'], ['lev', '槓桿'], ['buffer', '停損距離']];
const COLR = ['#ff9f1c', '#6db3ff', '#f7d154', '#b79cff', '#59d0c4', '#ff8f87', '#9ccc65', '#c0c5cc'];
const alertPct = () => Number(S.riskCfg.alertPct) || A.DEFAULT_ALERT_PCT;
function notices() {
  const a = A.scan(S), out = [];
  if (locked) out.push(`<div class="msg bad">${esc(locked)}</div>`);
  if (settled.length) out.push(`<div class="msg bad"><span>已自動結算強制回收 ${settled.length} 筆：${settled.map(h => `${esc(h.ticker)} ${sg(h.pnlTWD)} TWD`).join('、')}。收到對帳單後可在交易明細修改。</span><button data-a="undo">復原並停用自動結算</button></div>`);
  a.forEach(x => { const d = A.describe(x); out.push(`<div class="msg ${x.level === 'warn' ? '' : 'bad'}"><span><b>${esc(d.head)}</b><br>${esc(d.body)}</span></div>`); });
  return out.join('');
}
function port() {
  const g0 = P.groups(S), T = P.totals(S), ev = upcoming(events());
  if (!g0.length && !U.empty) return notices() + `<section class="pn"><h2>還沒有庫存</h2><div class="bd stack"><p style="margin:0">新增第一筆交易，或從備份還原舊資料。</p><div class="rw"><button class="pri" data-a="trade">新增交易</button><button data-a="nav" data-k="data">還原備份</button></div></div></section><div class="half">${watchPn()}<section class="pn"><h2>近期事件</h2>${evl(ev, 6)}</section></div>`;
  if (!g0.some(g => g.ticker === U.sel)) U.sel = (g0.slice().sort((a, b) => b.value - a.value)[0] || {}).ticker || '';
  const g = g0.filter(x => U.flt === 'all' || (U.flt === 'lev' ? x.borrow > 0 : x.market === U.flt)).sort((a, b) => { const p = a[U.sort] ?? -1e18, q = b[U.sort] ?? -1e18; return (p < q ? -1 : p > q ? 1 : 0) * U.dir; });
  const dates = [...new Set(g0.map(x => (S.tickerQuotes[x.key] || {}).date).filter(Boolean))].sort(), dl = dates.length === 1 && dates[0] === today() ? '今日損益' : '當日損益';
  const tot = T.value + T.cash;
  return notices() + `<div class="kp"><div><span>淨值（扣融資，含現金）</span><strong>${f(T.net)}</strong><em class="mut">約當 TWD</em></div><div><span>${dl}</span><strong>${T.dayKnown ? sg(T.day) : '–'}</strong><em>${T.dayKnown ? sg(T.dayPct, 2, '%') : ''}${T.dayKnown && T.dayKnown < T.count ? ' <span class="mut">部分標的無昨收</span>' : ''}</em></div><div><span>未實現損益</span><strong>${sg(T.pnl)}</strong><em>${sg(T.cost ? T.pnl / T.cost * 100 : 0, 2, '%')}</em></div><div><span>已實現損益</span><strong>${sg(T.realized)}</strong><em class="mut">累計</em></div><div><span>持股曝險</span><strong>${f(T.exp)}</strong><em class="mut">整體槓桿 ${f(T.lev, 2)} 倍</em></div><div><span>現金</span><strong>${f(T.cash)}</strong><em><button class="lk" data-a="cash">修改</button></em></div></div>
  <div class="two"><div class="stack"><section class="pn"><h2>股票庫存<span class="r">${btns('flt', [['all', '全部'], ['TW', '台股'], ['US', '美股'], ['lev', '槓桿']], U.flt)}<button data-a="trade" class="pri">新增交易</button></span></h2>
  <div class="sc"><table><thead><tr>${COL.map(([k, n]) => `<th><button data-a="sort" data-k="${k}">${n}${U.sort === k ? (U.dir < 0 ? ' ▼' : ' ▲') : ''}</button></th>`).join('')}<th class="l">下一個事件</th></tr></thead><tbody>${g.map(x => { const e = ev.find(z => z.t === x.ticker), rc = x.items.length; return `<tr class="ck ${U.sel === x.ticker ? 'sel' : ''}" data-a="sel" data-t="${esc(x.ticker)}"><td><button class="lk tk" data-a="open" data-t="${esc(x.ticker)}">${esc(x.ticker)}</button> ${esc(info(x.ticker).name === x.ticker ? '' : info(x.ticker).name)}${rc > 1 ? ` <span class="tag">${rc} 筆</span>` : ''}</td><td>${f(x.cur, 2)}</td><td>${sg(x.dayPct, 2)}</td><td>${sg(x.day)}</td><td>${f(x.shares)}</td><td>${f(x.avg, 2)}</td><td>${f(x.value)}</td><td>${sg(x.pnl)}</td><td>${sg(x.ret, 1)}</td><td>${f(x.weight, 1)}%</td><td class="${x.borrow > 0 ? 'am' : 'mut'}">${f(x.lev, 1)}x</td><td>${x.buffer == null ? '<span class="mut">–</span>' : `<span class="${x.hit || x.recall ? 'up' : x.buffer < alertPct() ? 'am' : ''}">${x.recall ? '待回收' : f(x.buffer, 1) + '%'}</span>`}</td><td class="l">${e ? `<span class="tag ${e.k === '法說' ? 'b' : ''}">${e.k}</span> ${e.d.slice(5)}` : '<span class="mut">–</span>'}</td></tr>`; }).join('') || '<tr><td colspan="13" class="mut">這個分類沒有持股</td></tr>'}</tbody></table></div></section>
  <section class="pn"><h2>部位比例 <small>含現金</small></h2><div class="bd"><div class="al">${g0.slice().sort((a, b) => b.value - a.value).map((x, i) => `<i style="width:${Math.max(0, x.value / tot * 100)}%;background:${COLR[i % 8]}" title="${esc(x.ticker)} ${f(x.weight, 1)}%">${esc(x.ticker)}</i>`).join('')}${T.cash > 0 ? '<i style="flex:1;background:#5b616b;color:#fff">現金</i>' : ''}</div></div></section>
  <section class="pn"><h2>走勢<span class="r">${btns('net', [['net', '淨值'], ['value', '市值'], ['real', '已實現']], U.net)}</span></h2><div class="bd"><svg id="nv" height="180"></svg></div></section>${hist()}</div>
  <aside class="stack">${side(g0)}${watchPn()}<section class="pn"><h2>近期事件<span class="r"><button data-a="nav" data-k="cal">行事曆</button></span></h2>${evl(ev, 6)}</section></aside></div>`;
}
const watchPn = () => `<section class="pn"><h2>自選股<span class="r"><button data-a="wadd">新增</button></span></h2><table><tbody>${res.watch.filter(w => !heldNames().some(h => h.t === w.t)).map(w => { const q = info(w.t); return `<tr class="ck" data-a="open" data-t="${esc(w.t)}"><td><button class="lk tk">${esc(w.t)}</button> ${esc(q.name === w.t ? '' : q.name)}</td><td>${f(q.px, 2)}</td><td>${sg(q.prev ? (q.px / q.prev - 1) * 100 : null, 2, '%')}</td></tr>`; }).join('') || '<tr><td class="mut">加入後會自動帶入它的事件</td></tr>'}</tbody></table></section>`;
function side(gs) {
  const g = gs.find(x => x.ticker === U.sel); if (!g) return ''; const t = g.ticker, v = finView(t), m = res.memos.filter(x => x.t === t).sort((a, b) => (a.d < b.d ? 1 : -1))[0], lm = v.c.monthly[v.c.monthly.length - 1], rc = reachOf(v);
  return `<section class="pn"><h2><span class="tk">${esc(t)}</span> ${esc(info(t).name === t ? '' : info(t).name)}<span class="r">${sg(g.dayPct, 2, '%')}</span></h2><div class="bd stack"><svg id="px" height="130"></svg><dl class="kv">${v.cons ? `<dt>共識 EPS ${v.ey[0]} / ${v.ey[1]}</dt><dd>${f((v.cons.y[v.ey[0]] || {}).eps, 2)} / ${f((v.cons.y[v.ey[1]] || {}).eps, 2)}</dd>` : ''}${lm ? `<dt>${+lm.ym.slice(5)} 月營收</dt><dd>${f(lm.rev / 100, 2)} 億 ${sg(X.growth(lm.rev, lm.prevYear), 0, '%')}</dd>` : ''}${rc ? `<dt>累計達成率</dt><dd class="${rc.flag === 'ok' ? '' : 'am'}">${f(rc.pct, 0)}%${{ stale: ' 預估偏舊', behind: ' 落後' }[rc.flag] || ''}</dd>` : ''}<dt>法說會</dt><dd>${m ? `<button class="lk" data-a="memo" data-id="${esc(m.id)}">${esc(m.d.slice(5) + ' ' + m.ti)}</button>` : '–'}</dd></dl><div class="rw">${[['des', '總覽'], ['fa', '損益表'], ['ev', '評價'], ['ern', '法說會']].map(([k, n]) => `<button data-a="open" data-t="${esc(t)}" data-tab="${k}">${n}</button>`).join('')}</div>
  <div>${g.items.map(x => `<div class="lot"><div class="rw"><span>${x.dir < 0 ? '<span class="tag w">空</span> ' : ''}${f(x.shares)} 股 @${f(x.avg, 2)} ${x.lev > 1.001 ? `<span class="am">${f(x.lev, 1)}x</span>` : ''} <span class="mut">${esc(x.p.source || '')}</span></span>${sg(x.pnl)}</div><div class="rw" style="justify-content:start"><span class="mut">${x.stop ? '停損 ' + f(x.stop, 2) + '（' + f(x.buffer, 1) + '%）' : ''}</span><button class="lk" data-a="sell" data-i="${x.index}">${x.dir < 0 ? '回補' : '賣出'}</button><button class="lk" data-a="pedit" data-i="${x.index}">修正</button><button class="lk" data-a="pdel" data-i="${x.index}">刪除</button></div></div>`).join('')}</div></div></section>`;
}
function hist() {
  const h = S.history.slice().reverse(), a = U.hist ? h : h.slice(0, 8);
  return `<section class="pn"><h2>交易明細 <small>${h.length} 筆</small><span class="r"><button data-a="hadd">補登損益</button>${h.length > 8 ? `<button data-a="set" data-f="hist" data-k="${U.hist ? '' : 1}">${U.hist ? '收合' : '全部'}</button>` : ''}</span></h2><div class="sc"><table><thead><tr><th>日期</th><th class="l">買賣</th><th class="l">標的</th><th>股數</th><th>價格</th><th>已實現 TWD</th><th class="l">備註</th><th></th></tr></thead><tbody>${a.map(x => `<tr><td>${esc(P.histDate(x.date))}</td><td class="l ${x.type === 'BUY' ? 'up' : 'dn'}">${x.type === 'BUY' ? (x.dir === 'short' ? '放空' : '買進') : (x.dir === 'short' ? '回補' : '賣出')}</td><td class="l">${esc(x.ticker)}</td><td>${f(x.shares)}</td><td>${f(x.type === 'BUY' ? x.buyPrice : x.sellPrice, 2)}</td><td>${x.type === 'SELL' ? sg(x.pnlTWD) : ''}</td><td class="l" style="white-space:normal;min-width:120px">${esc(x.note || '')}</td><td>${x.type === 'SELL' ? `<button class="lk" data-a="hadd" data-id="${esc(x.id)}">修改</button> ` : ''}<button class="lk" data-a="hdel" data-id="${esc(x.id)}">刪除</button></td></tr>`).join('') || '<tr><td colspan="8" class="mut">還沒有交易紀錄</td></tr>'}</tbody></table></div></section>`;
}
function netData() {
  if (U.net === 'real') { let c = 0; const m = new Map(); S.history.filter(h => h.type === 'SELL').forEach(h => { c += Number(h.pnlTWD) || 0; m.set(P.histDate(h.date), c); }); return [...m].map(([x, y]) => ({ x, y })); }
  return S.netHistory.map(h => ({ x: h.date, y: U.net === 'value' ? Number(h.value) : h.netAsset })).filter(p => p.y != null);
}

/* ══ 個股 ══ */
const TABS = [['des', '總覽'], ['fa', '損益表與預估'], ['rev', '月營收'], ['ev', '評價'], ['ern', '法說會'], ['chip', '籌碼'], ['note', '筆記']];
const pos = t => P.groups(S).find(g => g.ticker === t);
function reachOf(v) {
  const lm = v.c.monthly[v.c.monthly.length - 1]; if (!lm || !v.cons) return null; const y = lm.ym.slice(0, 4);
  return X.reach(v.c.monthly, y, (v.cons.y[y] || {}).rev);
}
const reachPn = v => { const r = reachOf(v), lm = v.c.monthly[v.c.monthly.length - 1]; if (!lm) return ''; const y = lm.ym.slice(0, 4);
  return `<section class="pn"><h2>${y} 年累計達成率${r && r.flag !== 'ok' ? ` <span class="tag w">${{ stale: '預估可能偏舊', behind: '落後', done: '達標', miss: '未達標' }[r.flag]}</span>` : ''}</h2>${r ? `<div class="bd"><div class="rw"><strong style="font-size:26px">${f(r.pct, 0)}%</strong><span>前 ${r.months} 個月累計 ${f(r.ytd, 2)} 億元，全年預估 ${f(r.est, 2)} 億元（${esc(v.cons.basis)}）。${esc(r.text)}。</span></div><div class="bar" style="margin-top:8px" title="灰線為時間進度 ${f(r.pace, 0)}%"><i style="width:${Math.min(100, r.pct)}%"></i><i style="left:${r.pace}%;width:2px;background:#fff"></i></div><p class="mut" style="margin:6px 0 0">白線是時間進度 ${f(r.pace, 0)}%${r.left ? `；${r.need > 0 ? '剩餘每月需 ' + f(r.need, 2) + ' 億元，' : ''}近三月平均 ${f(r.avg, 2)} 億元` : ''}。</p></div>` : `<p class="nt">輸入 ${y} 年營收預估後就會計算。<button class="lk" data-a="est">新增預估</button></p>`}</section>`; };
function sec() {
  const t = U.t; if (!t) return `<section class="pn"><h2>個股</h2><p class="nt">在上方指令列輸入代碼，例如 2330 或 2330 FA。</p></section>`;
  const q = info(t), p = pos(t), ch = q.prev ? q.px - q.prev : null, per = D.fu && mk(t) === 'TW' ? (D.fu.per || {})[t] : null, vol = mk(t) === 'TW' && D.snap ? ((D.snap.tw.stocks[t] || {}).volume) : null, w = res.watch.some(x => x.t === t);
  const kv = [...(vol ? [['成交張數', f(vol / 1000)]] : []), ...(per ? [['本益比', f(per[0], 2)], ['股價淨值比', f(per[1], 2)], ['殖利率', f(per[2], 2) + '%']] : []), ['資料日期', esc(q.date || '–')], ...(p ? [['我的股數', f(p.shares)], ['均價', f(p.avg, 2)], ['未實現損益 TWD', sg(p.pnl)]] : [])];
  return `<section class="pn hd"><h1><span class="tk">${esc(t)}</span> ${esc(q.name === t ? '' : q.name)}</h1><div class="px ${cl(ch)}">${f(q.px, 2)}</div><div>${sg(ch, 2)}<br>${sg(q.prev ? ch / q.prev * 100 : null, 2, '%')}</div>${kv.map(([a, b]) => `<dl><dt>${a}</dt><dd>${b}</dd></dl>`).join('')}<button style="margin-left:auto" data-a="watch" data-t="${esc(t)}">${w ? '★ 已自選' : '☆ 加入自選'}</button></section>
  <div class="tb" role="tablist">${TABS.map(([k, n]) => `<button role="tab" aria-selected="${U.tab === k}" data-a="tab" data-k="${k}" class="${U.tab === k ? 'on' : ''}">${n}</button>`).join('')}</div>${finMsg(t)}${{ des, fa, rev, ev: evl2, ern: () => calls(t), chip, note }[U.tab](t, p)}`;
}
const finMsg = t => { const x = fin[t] || {}; return !['fa', 'rev', 'ev'].includes(U.tab) ? '' : x.busy ? '<div class="load">讀取財報與月營收中…</div>' : x.err ? `<div class="msg"><span>${esc(x.err)}，目前顯示已有的資料。</span><button data-a="refin">重試</button></div>` : ''; };
function des(t, p) {
  const v = finView(t);
  return `<div class="two"><div class="stack"><section class="pn"><h2>股價走勢<span class="r">${btns('range', [['3mo', '3 個月'], ['6mo', '6 個月'], ['1y', '1 年']], U.range)}</span></h2><div class="bd"><svg id="px" height="260"></svg></div></section>${mk(t) === 'TW' ? reachPn(v) : ''}</div>
  <aside class="stack">${p ? `<section class="pn"><h2>我的部位<span class="r"><button data-a="trade" data-t="${esc(t)}">新增交易</button></span></h2><div class="bd"><dl class="kv"><dt>市值 TWD</dt><dd>${f(p.value)}</dd><dt>報酬率</dt><dd>${sg(p.ret, 1, '%')}</dd><dt>權重</dt><dd>${f(p.weight, 1)}%</dd><dt>槓桿</dt><dd>${f(p.lev, 1)} 倍</dd><dt>最近的停損價</dt><dd>${f(p.stop, 2)}${p.buffer == null ? '' : '（' + f(p.buffer, 1) + '%）'}</dd></dl></div></section>` : ''}<section class="pn"><h2>這檔的事件</h2>${names().some(n => n.t === t) ? evl(upcoming(events()).filter(e => e.t === t)) : '<p class="nt">加入自選股後會自動帶入事件。</p>'}</section><section class="pn"><h2>筆記</h2><p class="nt pre">${esc(res.notes[K(t)] || '還沒有筆記')}</p></section></aside></div>`;
}

/* 損益表 */
const dec = a => { const m = Math.max(...a.filter(v => v != null).map(Math.abs), 0); return m >= 1000 ? 0 : m >= 50 ? 1 : 2; };
function tbl(H, R0) {      // H: [標題, 是否預估, 副標]; R0: [名稱, 值, 小數, 單位, 推算?, [[成長名稱, 值, 單位]]]
  const N = Array(H.length).fill(null);
  return `<div class="sc"><table class="fa"><thead><tr><th class="l">項目</th>${H.map(h => `<th class="${h[1] ? 'e' : ''}">${h[0]}<small>${h[2] || (h[1] ? '預估' : '實際')}</small></th>`).join('')}</tr></thead><tbody>${R0.map(([n, v, d, u, calc, gs]) => `<tr class="m"><td>${n}</td>${v.map((x, i) => `<td class="${H[i][1] ? 'e' : ''}">${f(x, d)}${x != null ? u : ''}${calc && calc[i] ? '<sup>推算</sup>' : ''}</td>`).join('')}</tr>${gs.map(([gn, g, gu]) => `<tr class="g"><td>${gn}</td>${(g || N).map((x, i) => `<td class="${H[i][1] ? 'e' : ''}">${sg(x, 2, gu || '%')}</td>`).join('')}</tr>`).join('')}`).join('')}</tbody></table></div>`;
}
function rowsFor(cols, cmp) {   // cols: 每欄數據；cmp: [名稱, 索引差]
  const val = k => cols.map(c => (c ? (k === 'gm' ? X.gmOf(c) : k === 'gp' ? X.gpOf(c) : c[k] ?? null) : null));
  const g = (v, o) => v.map((x, i) => (i - o >= 0 ? X.growth(x, v[i - o]) : null)), pp = (v, o) => v.map((x, i) => (i - o >= 0 && x != null && v[i - o] != null ? x - v[i - o] : null));
  return [['營業收入', 'rev'], ['營業毛利', 'gp'], ['毛利率', 'gm'], ['營業利益', 'op'], ['稅後淨利', 'ni'], ['每股盈餘（元）', 'eps']].map(([n, k]) => { const v = val(k); return [n, v, k === 'gm' || k === 'eps' ? 2 : dec(v), k === 'gm' ? '%' : '', k === 'gp' ? cols.map(c => c && c.gp == null && X.gpOf(c) != null) : null, cmp.map(([cn, o]) => [k === 'gm' ? cn.replace('率', '') : cn, (k === 'gm' ? pp : g)(v, o), k === 'gm' ? 'pp' : '%'])]; });
}
function asOf(t, v) {
  const e = v.est, base = v.last ? v.y[v.last] : null; if (!base || !(base.rev > 0)) return null;
  if (!e.as || String((e.as.base || {}).years) !== String(v.ey)) return X.defaultAs(base.rev, v.ey, v.cons, base);
  return e.as;
}
function estOf(t, v) {
  if (U.src === 'mine') { const as = asOf(t, v); return as ? { name: '我的預估：' + X.SC[U.sc], y: X.project(as[U.sc], v.y[v.last].rev, v.sh.v) } : { name: '我的預估', y: {} }; }
  const b = (v.est.src || []).find(s => s.id === U.src); return b || v.cons || { name: '', y: {} };
}
function faTable(t) {
  const v = finView(t);
  if (U.per === 'q') {
    const ks = Object.keys(v.q).filter(k => !v.q[k].part || R.quarterMonths(k)[2] < today().slice(0, 7)).sort().slice(-8); if (!ks.length) return '<p class="nt">還沒有單季資料。</p>';
    const all = {}; (v.est.src || []).forEach(s => Object.entries(s.q || {}).forEach(([k, x]) => { if (ks.includes(k) || k < ks[0]) return; X.FIELDS.forEach(m => { if (x[m] != null) ((all[k] = all[k] || {})[m] = all[k][m] || []).push(x[m]); }); }));
    const eq = Object.keys(all).sort().slice(0, 2), cols = ks.map(k => v.q[k]).concat(eq.map(k => { const o = {}; X.FIELDS.forEach(m => { o[m] = all[k][m] ? all[k][m].reduce((a, b) => a + b, 0) / all[k][m].length : null; }); return o; }));
    const run = [...ks, ...eq], yoy = k => cols.map((c, i) => { const j = run.indexOf(+run[i].slice(0, 4) - 1 + run[i].slice(4)), z = x => (k === 'gm' ? X.gmOf(x) : k === 'gp' ? X.gpOf(x) : x[k]); const pq = v.q[+run[i].slice(0, 4) - 1 + run[i].slice(4)]; const p = j >= 0 ? cols[j] : pq; return p ? (k === 'gm' ? (z(c) != null && z(p) != null ? z(c) - z(p) : null) : X.growth(z(c), z(p))) : null; });
    const rw = rowsFor(cols, [['季增率', 1]]); ['rev', 'gp', 'gm', 'op', 'ni', 'eps'].forEach((k, i) => rw[i][5].unshift([k === 'gm' ? '年增' : '年增率', yoy(k), k === 'gm' ? 'pp' : '%']));
    return tbl(run.map(k => [R.quarterLabel(k), eq.includes(k) ? 1 : 0, eq.includes(k) ? '券商平均' : v.q[k].part ? '營收已公布' : '']), rw);
  }
  const est = estOf(t, v), cols = [...v.act.map(y => v.y[y]), ...v.ey.map(y => est.y[y] || null)];
  const has = v.ey.some(y => est.y[y]), last = v.ey.map(y => (est.y[y] || {}).eps), ce = v.cons ? v.ey.map(y => (v.cons.y[y] || {}).eps) : [];
  return tbl([...v.act.map(y => [y, 0]), ...v.ey.map(y => [y, 1])], rowsFor(cols, [['年增率', 1]])) +
    (U.src === 'mine' && has && ce.some(x => x != null) ? `<p class="nt">EPS 與共識相比：${v.ey.map((y, i) => (last[i] != null && ce[i] ? y + ' ' + sg((last[i] / ce[i] - 1) * 100, 1, '%') : '')).filter(Boolean).join('、')}</p>` : '') +
    (!has ? `<p class="nt">${U.src === 'mine' ? '需要前一年的營收才能推算。' : '還沒有預估。'}${U.src === 'mine' ? `<button class="lk" data-a="base">輸入基期營收</button>` : '<button class="lk" data-a="est">新增或貼上預估</button>'}</p>` : `<p class="nt">預估來源：${esc(est.name || '')}${est.basis ? '（' + esc(est.basis) + '）' : ''}${est.date ? '，' + esc(est.date) : ''}。標示「推算」的毛利是營收 × 毛利率。</p>`);
}
function fa(t) {
  const v = finView(t), src = v.est.src || [], y = U.per === 'y', mine = U.src === 'mine'; if (U.src !== 'cons' && !mine && !src.some(s => s.id === U.src)) U.src = 'cons';
  const as = mine && y ? asOf(t, v) : null;
  return `<section class="pn"><h2>損益表與預估 <small>金額單位：${unit(t)}</small><span class="r">${btns('per', [['y', '年度'], ['q', '單季']], U.per)}</span></h2>
  ${y ? `<div class="bd rw"><span class="am">預估來源</span>${btns('src', [['cons', '券商共識'], ...src.filter(s => s.kind !== 'cons').map(s => [s.id, s.name]), ['mine', '我的預估']], U.src)}${mine ? '<span class="am" style="margin-left:12px">情境</span>' + btns('sc', Object.entries(X.SC), U.sc) : ''}</div>` : ''}
  <div id="faout">${faTable(t)}</div>${mk(t) === 'US' ? '<p class="nt">美股實際財報尚未串接，目前可輸入預估與基期營收。</p>' : ''}
  <div class="nt"><span class="tag b">白話</span> 由上往下是獲利一層層扣下來。${U.plain ? '營業收入扣掉成本是營業毛利，再扣管銷研發等費用是營業利益（本業賺的），再加減業外、扣稅後是稅後淨利，除以股數就是每股盈餘。' : ''}<button class="lk" data-a="set" data-f="plain" data-k="${U.plain ? '' : 1}">${U.plain ? '收合' : '展開'}</button></div></section>
  ${as ? `<section class="pn"><h2>${X.SC[U.sc]}情境的假設 <small>改數字，上方立即重算</small><span class="r"><button data-a="asrst">還原預設</button></span></h2><div class="sc"><table class="as"><thead><tr><th>假設</th>${v.ey.map(k => `<th>${k}</th>`).join('')}</tr></thead><tbody>${[['g', '營收年增率 %'], ['gm', '毛利率 %'], ['ox', '費用率 %'], ['tx', '稅率 %']].map(([k, n]) => `<tr><td>${n}</td>${[0, 1, 2].map(i => `<td><input type="number" step="0.5" data-as="${k}" data-i="${i}" id="as-${k}-${i}" value="${as[U.sc][k][i]}" aria-label="${n} ${v.ey[i]}"></td>`).join('')}</tr>`).join('')}<tr><td>股數（萬股）</td><td colspan="3"><input type="number" id="as-sh" style="width:140px" value="${v.sh.v ? Math.round(v.sh.v * 1e4) : ''}" aria-label="股數"></td></tr></tbody></table></div><p class="nt">基期為 ${v.last} 年營收 ${f(v.y[v.last].rev, 2)} ${unit(t)}。預設值由共識推估，沒有共識時年增 10%。股數來源：${esc(v.sh.src || '請自行輸入')}。未計業外損益。</p></section>` : ''}
  ${y ? `<section class="pn"><h2>已輸入的預估<span class="r"><button class="pri" data-a="est">新增或貼上預估</button></span></h2><div class="sc"><table><thead><tr><th>來源</th><th>日期</th>${v.ey.map(k => `<th>${k} 營收</th>`).join('')}${v.ey.map(k => `<th>${k} EPS</th>`).join('')}<th></th></tr></thead><tbody>${src.map(s => `<tr><td>${esc(s.name)}${s.kind === 'cons' ? ' <span class="tag b">共識</span>' : ''}</td><td>${esc(s.date)}</td>${v.ey.map(k => `<td>${f((s.y[k] || {}).rev, 1)}</td>`).join('')}${v.ey.map(k => `<td>${f((s.y[k] || {}).eps, 2)}</td>`).join('')}<td><button class="lk" data-a="est" data-id="${esc(s.id)}">修改</button> <button class="lk" data-a="estx" data-id="${esc(s.id)}">刪除</button></td></tr>`).join('') || '<tr><td colspan="9" class="mut">還沒有輸入</td></tr>'}</tbody></table></div><p class="nt">有輸入「共識」時以最新一份為準，否則用各券商平均。這些資料只存在你的裝置與私人備份。</p></section>` : ''}`;
}
function rev(t) {
  if (mk(t) === 'US') return '<section class="pn"><h2>月營收</h2><p class="nt">美股公司不公布月營收。</p></section>';
  const v = finView(t), a = R.analyze(v.c, today()), rows = a.rows; let c = 0, y = '';
  const cum = rows.map(r => { if (r.ym.slice(0, 4) !== y) { y = r.ym.slice(0, 4); c = 0; } return c += r.rev; });
  return `${reachPn(v)}<section class="pn"><h2>月營收 <small>百萬元，橘色為創新高</small><span class="r"><button data-a="man">手動補登</button></span></h2>${rows.length ? '<div class="bd"><svg id="rv" height="210"></svg></div>' : '<p class="nt">還沒有月營收資料。</p>'}</section>${rows.length ? `<section class="pn"><h2>明細</h2><div class="sc"><table><thead><tr><th>月份</th><th>營收</th><th>月增率</th><th>年增率</th><th>當年累計</th><th class="l">備註</th></tr></thead><tbody>${rows.map((r, i) => `<tr><td>${esc(r.ym)}${r.src === 'manual' ? ' <span class="tag w">手動</span>' : ''}</td><td>${f(r.rev, 1)}</td><td>${sg(r.mom, 1, '%')}</td><td>${r.yoy == null && r.yoyNote ? `<span class="mut">${esc(r.yoyNote)}</span>` : sg(r.yoy, 1, '%')}</td><td>${f(cum[i], 1)}</td><td class="l" style="white-space:normal;min-width:160px">${esc(r.note)}</td></tr>`).reverse().slice(0, 36).join('')}</tbody></table></div></section>` : ''}`;
}
function evl2(t, p) {
  const v = finView(t); if (!v.ey.includes(U.py)) U.py = v.ey[1];
  return `<section class="pn"><h2>目標價試算 <small>EPS × 本益比，換算成我的損益</small></h2><div class="bd"><div class="rw"><span class="am">採用年度</span>${btns('py', v.ey.map(y => [y, y]), U.py)}<label for="pe" style="flex:2 1 200px">本益比 <b id="pev" class="am">${U.pe}</b> 倍<input type="range" id="pe" min="5" max="100" value="${U.pe}"></label></div></div><div id="evout">${evo(t)}</div></section>`;
}
function evo(t) {
  const v = finView(t), p = pos(t), q = info(t), as = asOf(t, v), y = U.py, L = [];
  if (v.cons) L.push([v.cons.name, (v.cons.y[y] || {}).eps]); (v.est.src || []).filter(s => s.kind !== 'cons').forEach(s => L.push([s.name, (s.y[y] || {}).eps]));
  if (as) Object.entries(X.SC).forEach(([k, n]) => L.push(['我的預估：' + n, X.project(as[k], v.y[v.last].rev, v.sh.v)[y].eps]));
  const a = L.filter(x => x[1] > 0); if (!a.length) return `<p class="nt">沒有 ${esc(y)} 年 EPS 預估。<button class="lk" data-a="open" data-t="${esc(t)}" data-tab="fa">到損益表新增</button></p>`;
  return `<div class="sc"><table><thead><tr><th>預估來源</th><th>${esc(y)} EPS</th><th>目標價</th><th>與現價相比</th><th>現價本益比</th><th>到價時我的損益 TWD</th></tr></thead><tbody>${a.map(([n, e]) => { const g = e * U.pe; return `<tr><td>${esc(n)}</td><td>${f(e, 2)}</td><td><b>${f(g, g < 100 ? 2 : 0)}</b></td><td>${sg(q.px ? (g / q.px - 1) * 100 : null, 1, '%')}</td><td>${f(q.px / e, 1)}</td><td>${p ? sg(p.items.reduce((s, m) => s + m.dir * (g - m.avg) * m.shares * m.fx, 0)) : '未持有'}</td></tr>`; }).join('')}</tbody></table></div>`;
}
function chip(t) { const a = D.snap && D.snap.twInst && mk(t) === 'TW' ? D.snap.twInst.stocks[t] : null; return a ? `<section class="pn"><h2>三大法人買賣超 <small>${esc(D.snap.twInst.date)}，單位：張</small></h2><table><thead><tr><th>外資</th><th>投信</th><th>自營商</th><th>合計</th></tr></thead><tbody><tr><td>${sg(a.f)}</td><td>${sg(a.t)}</td><td>${sg(a.d)}</td><td>${sg(a.s)}</td></tr></tbody></table></section>` : '<section class="pn"><h2>三大法人買賣超</h2><p class="nt">沒有這檔的法人資料（只有台股提供）。</p></section>'; }
const note = t => `<section class="pn"><h2>個股筆記 <small>自動儲存</small></h2><div class="bd"><textarea id="nt" style="min-height:200px" aria-label="個股筆記">${esc(res.notes[K(t)] || '')}</textarea></div></section>${res.groups.filter(g => g.names.some(n => n.t === t)).map(g => `<section class="pn"><h2>族群筆記：${esc(g.name)} <small>同族群共用</small></h2><div class="bd stack"><div>${g.names.map(n => `<button class="lk tk" data-a="open" data-t="${esc(n.t)}" data-tab="note">${esc(n.t)}</button>`).join(' ')}${g.other && g.other.length ? ` <span class="mut">其他市場：${esc(g.other.join('、'))}</span>` : ''}</div><textarea data-gn="${esc(g.id)}" id="gn-${esc(g.id)}" aria-label="族群筆記 ${esc(g.name)}">${esc(g.text)}</textarea></div></section>`).join('')}`;

/* ══ 法說會 ══ */
const memoList = t => res.memos.filter(m => !t || m.t === t).sort((a, b) => (a.d < b.d ? 1 : -1));
const curMemo = () => { const L = memoList(U.v === 'sec' ? U.t : ''), up = L.filter(m => m.d >= today()); return L.find(m => m.id === U.memo) || up[up.length - 1] || L[0]; };
function calls(t) {
  const L = memoList(t), m = curMemo();
  return `<div class="two calls"><section class="pn"><h2>法說會${t ? '：' + esc(t) : ''}<span class="r"><button data-a="mnew" class="pri">新增</button></span></h2><table><tbody>${L.map(x => `<tr class="ck ${m === x ? 'sel' : ''}" data-a="msel" data-id="${esc(x.id)}"><td style="white-space:normal"><span class="tk">${esc(x.t)}</span> ${esc(info(x.t).name === x.t ? '' : info(x.t).name)}<br>${esc(x.ti)}<br><span class="mut">${esc(x.d)}（${wk(x.d)}）${x.auto ? ' 自動帶入' : ''}${x.was ? ' 改期，原 ' + esc(x.was) : ''}</span></td><td><span class="tag ${x.st === '會前' ? 'w' : 'b'}">${esc(x.st)}</span></td></tr>`).join('') || '<tr><td class="mut" style="white-space:normal">還沒有紀錄。庫存與自選股有新的法說會時會自動建立，也可以自己新增。</td></tr>'}</tbody></table></section>${m ? memo(m) : ''}</div>`;
}
function memo(m) {
  return `<section class="pn"><h2><button class="lk tk" data-a="open" data-t="${esc(m.t)}" data-tab="des">${esc(m.t)}</button>${esc(info(m.t).name === m.t ? '' : info(m.t).name)}：${esc(m.ti)} <small>${esc(m.d)}</small><span class="r">${U.edit ? '<button class="pri" data-a="msave">儲存</button><button data-a="medit">取消</button>' : `<button data-a="mpaste">貼上匯入</button><button data-a="medit">編輯</button><button data-a="mst">${m.st === '會前' ? '標為已整理' : '改回會前'}</button><button data-a="mdel">刪除</button>`}</span></h2>
  ${U.edit ? `<div class="bd rw"><label>標題<input id="m-ti" value="${esc(m.ti)}"></label><label>日期<input id="m-d" type="date" value="${esc(m.d)}"></label></div>` : ''}${m.g && !U.edit ? `<p class="nt">公告：${esc(m.g)}</p>` : ''}${X.SECTIONS.map(([k, n]) => `<div class="ms"><h3>${n}</h3>${U.edit ? `<textarea id="m-${k}" aria-label="${n}" placeholder="一行一項">${esc(m[k].map(x => (Array.isArray(x) ? x[0] : x)).join('\n'))}</textarea>` : !m[k].length ? `<span class="mut">${k === 'ask' ? '按「編輯」寫下想問的問題' : '會後填寫'}</span>` : k === 'fu' ? `<ul class="c">${m.fu.map((x, i) => `<li><label><input type="checkbox" data-fu="${i}" data-id="${esc(m.id)}" ${x[1] ? 'checked' : ''}><span class="${x[1] ? 'mut' : ''}">${esc(x[0])}</span></label></li>`).join('')}</ul>` : `<ul>${m[k].map(x => `<li>${esc(x)}</li>`).join('')}</ul>`}</div>`).join('')}</section>`;
}

/* ══ 行事曆 ══ */
const EK = ['all', '法說', '營收', '財報', '除權息', '股東會', '總經', '自訂'];
function cal() {
  const b = new Date(); b.setDate(1); b.setMonth(b.getMonth() + +U.cm); const y = b.getFullYear(), mo = b.getMonth(), n = new Date(y, mo + 1, 0).getDate(), E = events().filter(e => U.ct === 'all' || e.k === U.ct), c = Array(b.getDay()).fill('<div></div>');
  for (let i = 1; i <= n; i++) { const d = P.localDate(new Date(y, mo, i)); c.push(`<div class="${d === today() ? 't' : ''}">${i}${E.filter(e => e.d === d).map(e => `<button data-a="${e.memo ? 'memo' : e.t ? 'open' : 'none'}" data-id="${esc(e.memo || '')}" data-t="${esc(e.t)}" data-tab="${tabOf(e.k)}" title="${esc((e.t + ' ' + e.x).trim())}">${esc(e.t ? e.t + ' ' + e.k : e.x)}</button>`).join('')}</div>`); }
  while (c.length % 7) c.push('<div></div>');
  const src = Object.entries((D.ev || {}).sources || {});
  return `<div class="two"><section class="pn"><h2>${y} 年 ${mo + 1} 月<span class="r"><button data-a="set" data-f="cm" data-k="${+U.cm - 1}">上個月</button><button data-a="set" data-f="cm" data-k="0">今天</button><button data-a="set" data-f="cm" data-k="${+U.cm + 1}">下個月</button><button class="pri" data-a="evadd">新增事件</button></span></h2><div class="mg">${[...'日一二三四五六'].map(x => `<div class="h">${x}</div>`).join('')}${c.join('')}</div></section>
  <aside class="stack"><section class="pn"><h2>接下來</h2><div class="bd rw" style="gap:4px">${btns('ct', EK.map(k => [k, k === 'all' ? '全部' : k]), U.ct)}</div>${evl(upcoming(E), 30)}</section><section class="pn"><h2>資料來源</h2>${src.length ? `<table><tbody>${src.map(([k, s]) => `<tr><td>${esc(k)}</td><td class="${s.ok ? '' : 'am'}">${s.ok ? f(s.n) + ' 筆' : '抓取失敗'}</td><td class="mut">${esc((s.at || '').slice(0, 10) || '尚未成功')}</td></tr>`).join('')}</tbody></table>` : '<p class="nt">市場事件檔還沒產生。目前只顯示推算期限、總經與你新增的事件。</p>'}<p class="nt">庫存與自選股會自動帶入事件。「推算期限」是法定公布期限，不是公司實際公布日。</p></section></aside></div>`;
}

/* ══ 風險 ══ */
function risk() {
  const ms = P.metrics(S).filter(m => m.stop).sort((a, b) => a.buffer - b.buffer), T = P.totals(S), tg = (get(TK, {}) || {}).cfg || {}, rate = m => Number(m.p.carryFee) || Number(S.optCfg.carryPct) || 0, carry = ms.reduce((a, m) => a + (m.dir > 0 ? m.cost : m.borrow) * rate(m) / 100, 0);
  return notices() + `<div class="kp"><div><span>整體槓桿</span><strong>${f(T.lev, 2)} 倍</strong><em class="mut">曝險 ÷ 淨值</em></div><div><span>融資餘額</span><strong>${f(T.borrow)}</strong><em class="mut">約當 TWD</em></div><div><span>預估年持有成本</span><strong>${f(carry)}</strong><em class="mut">每天約 ${f(carry / 365)}</em></div><div><span>低於預警門檻</span><strong class="${ms.some(m => m.buffer < alertPct()) ? 'am' : ''}">${ms.filter(m => m.buffer < alertPct()).length} 筆</strong><em class="mut">門檻 ${f(alertPct())}%</em></div></div>
  <section class="pn"><h2>停損距離 <small>每筆槓桿單各自計算，由近到遠</small></h2><div class="sc"><table><thead><tr><th>標的</th><th>股數</th><th>成交價</th><th>槓桿</th><th>現價</th><th>停損價</th><th>距離</th><th class="l" style="width:26%"></th></tr></thead><tbody>${ms.map(x => `<tr class="ck" data-a="open" data-t="${esc(x.ticker)}" data-tab="des"><td><span class="tk">${esc(x.ticker)}</span> ${esc(info(x.ticker).name === x.ticker ? '' : info(x.ticker).name)}${x.dir < 0 ? ' <span class="tag w">空</span>' : ''} <span class="mut">${esc(x.p.source || '')}</span></td><td>${f(x.shares)}</td><td>${f(x.avg, 2)}</td><td>${f(x.lev, 1)}x</td><td>${f(x.cur, 2)}</td><td>${f(x.stop, 2)}</td><td class="${x.hit || x.recall ? 'up' : x.buffer < alertPct() ? 'am' : ''}">${x.recall ? '待回收' : f(x.buffer, 1) + '%'}</td><td><div class="bar"><i style="width:${Math.max(0, Math.min(100, x.buffer * 2))}%;background:${x.buffer < alertPct() ? 'var(--am)' : 'var(--lb)'}"></i></div></td></tr>`).join('') || '<tr><td colspan="8" class="mut">沒有槓桿部位</td></tr>'}</tbody></table></div></section>
  <div class="half"><div class="stack"><section class="pn"><h2>壓力測試</h2><div class="bd"><label for="st">所有持股同時下跌 <b id="stv" class="am">${f(S.riskCfg.stressPct)}%</b><input type="range" id="st" min="0" max="50" value="${Number(S.riskCfg.stressPct) || 0}"></label></div><div id="stout">${sto()}</div></section>
  <section class="pn"><h2>停損規則</h2><div class="bd rw"><label>虧損上限（% 保證金）<input id="rk-loss" type="number" min="1" max="100" value="${Number(S.riskCfg.lossPct) || 50}"></label><label>預警門檻（% 距離）<input id="rk-alert" type="number" min="1" max="50" value="${alertPct()}"></label><label class="ck"><input id="rk-auto" type="checkbox" ${S.riskCfg.autoSettle === false ? '' : 'checked'}>收盤跌破停損價後，下一交易日自動結算</label></div></section></div>
  <div class="stack"><section class="pn"><h2>加碼試算</h2><div class="bd stack">${S.positions.length ? `<div class="rw"><label>部位<select id="ad-t">${S.positions.map((p, i) => `<option value="${i}">${esc(p.ticker)} ${f(p.shares)} 股 @${f(p.price, 2)}</option>`).join('')}</select></label></div><div class="rw"><label>加碼股數<input id="ad-s" type="number" min="0" value="1000"></label><label>加碼價<input id="ad-p" type="number" min="0" step="any" value="${Number(S.positions[0].currentPrice) || ''}"></label><label>槓桿倍數<input id="ad-l" type="number" min="1" step="0.5" value="1"></label></div><div id="adout">${ado(0, 1000, Number(S.positions[0].currentPrice), 1)}</div>` : '<span class="mut">新增庫存後就能試算</span>'}</div></section>
  <section class="pn"><h2>Telegram 停損通知 <small>${tg.enabled ? '已啟用' : '未啟用'}</small></h2><div class="bd stack"><div class="rw"><label>Bot Token<input id="tg-token" type="password" autocomplete="off" value="${esc(tg.token || '')}"></label><label>Chat ID<input id="tg-chat" autocomplete="off" value="${esc(tg.chatId || '')}"></label></div><div class="rw"><label class="ck"><input id="tg-on" type="checkbox" ${tg.enabled ? 'checked' : ''}>更新報價後，低於門檻時通知</label><button data-a="tgsave">儲存</button><button data-a="tgtest">傳送測試</button></div><p class="mut" style="margin:0">設定只存在這台裝置，不會進備份。每日排程的通知不受這裡影響。</p></div></section>
  <section class="pn"><h2>其他試算 <small>舊版頁面</small></h2><p class="nt">損益矩陣、現股轉槓桿、強制收回後重新承作、逐筆拆單，仍在 <a href="return_equity.html" target="_blank" rel="noopener">舊版部位控管</a>，兩邊共用同一份資料。</p></section></div></div>`;
}
function sto() { const r = P.stress(S, S.riskCfg.stressPct), h = [...new Set(r.hits.map(m => m.ticker))]; return `<div class="kp" style="border-width:1px 0 0"><div><span>淨值變化</span><strong>${sg(r.chg)}</strong><em>${sg(r.chgPct, 1, '%')}</em></div><div><span>剩餘淨值</span><strong>${f(r.net)}</strong><em class="mut">槓桿 ${f(r.lev, 2)} 倍</em></div><div><span>觸及停損</span><strong class="${r.hits.length ? 'am' : ''}">${r.hits.length} 筆</strong><em>${esc(h.join('、')) || '無'}</em></div></div>`; }
function ado(i, s, p, l) {
  const x = P.metrics(S)[i]; if (!x || !(s > 0 && p > 0)) return '<span class="mut">輸入股數與價格</span>'; const n = x.shares + s, a = (x.shares * x.avg + s * p) / n, L = Math.max(1, l || 1), loss = (Number(x.p.lossPct) || Number(S.riskCfg.lossPct) || 50) / 100;
  return `<dl class="kv"><dt>合計均價</dt><dd>${f(x.avg, 2)} → <b>${f(a, 2)}</b></dd><dt>合計股數</dt><dd>${f(x.shares)} → <b>${f(n)}</b></dd><dt>需要自有資金 TWD</dt><dd>${f(s * p / L * x.fx)}</dd>${L > 1 ? `<dt>新單停損價</dt><dd>${f(p - x.dir * p / L * loss, 2)}（${f(loss / L * 100, 1)}%）</dd>` : ''}<dt>回到成本所需${x.dir > 0 ? '漲' : '跌'}幅</dt><dd>${f(Math.max(0, x.dir * (a / x.cur - 1) * 100), 1)}%</dd></dl>`;
}

/* ══ 資料 ══ */
function data() {
  const c = PPStore.getCfg(), m = PPStore.getMeta(), old = [['return_equity.html', '部位控管'], ['inventory.html', '庫存戰情室'], ['revenue.html', '營收追蹤'], ['calendar.html', '投資行事曆'], ['sector-notes.html', '產業族群筆記'], ['market.html', '市場指標'], ['datahub.html', '資料中心']];
  return `<div class="half"><section class="pn"><h2>雲端備份 <small>${PPStore.cfgReady() ? '已設定' : '未設定'}</small></h2><div class="bd stack"><div class="rw"><label>GitHub 帳號<input id="c-owner" value="${esc(c.owner || '')}" autocomplete="off"></label><label>私人 Repo<input id="c-repo" value="${esc(c.repo || '')}" autocomplete="off"></label><label>分支<input id="c-branch" value="${esc(c.branch || 'main')}" autocomplete="off"></label></div><label>Personal Access Token<input id="c-token" type="password" value="${esc(c.token || '')}" autocomplete="off"></label><label class="ck"><input id="c-auto" type="checkbox" ${c.auto ? 'checked' : ''}>資料有變動時自動備份（每 5 分鐘檢查）</label><div class="rw"><button data-a="cfgsave">儲存設定</button><button data-a="cfgtest">測試連線</button></div><dl class="kv"><dt>上次備份</dt><dd>${esc(when(m.lastPushAt))}</dd><dt>上次還原</dt><dd>${esc(when(m.lastPullAt))}</dd></dl><div class="rw"><button class="pri" data-a="push">立即備份</button><button data-a="pull">從雲端還原</button><button data-a="vers">歷史版本</button></div><div id="vers"></div></div></section>
  <div class="stack"><section class="pn"><h2>檔案備份</h2><div class="bd stack"><div class="rw"><button data-a="exp">匯出 JSON</button></div><label>匯入 JSON<input type="file" id="imp" accept=".json,application/json"></label><p class="mut" style="margin:0">匯入會覆蓋這台裝置上的對應資料，建議先匯出一份。</p></div></section>
  <section class="pn"><h2>舊版頁面 <small>確認新版後再移除</small></h2><p class="nt">${old.map(([h, n]) => `<a href="${h}" target="_blank" rel="noopener">${n}</a>`).join('、')}</p></section></div></div>
  <section class="pn"><h2>這台裝置上的資料</h2><div class="sc"><table><thead><tr><th>項目</th><th class="l">內容</th><th>大小</th></tr></thead><tbody>${PPStore.REGISTRY.map(r => { const v = localStorage.getItem(r.key); return `<tr><td>${esc(r.name)}</td><td class="l">${esc(r.desc)}</td><td>${v == null ? '<span class="mut">無</span>' : f(new Blob([v]).size / 1024, 1) + ' KB'}</td></tr>`; }).join('')}</tbody></table></div></section>`;
}

/* ══ 導覽與繪製 ══ */
const NAV = [['port', 'PORT', '庫存'], ['sec', 'SEC', '個股'], ['call', 'CALL', '法說會'], ['cal', 'CAL', '行事曆'], ['risk', 'RISK', '風險'], ['data', 'DATA', '資料']];
const V = { port, sec, call: () => calls(''), cal, risk, data };
let quoteMsg = '';
function draw() {
  $('nav').innerHTML = NAV.map(([k, c, n]) => `<button data-a="nav" data-k="${k}" class="${U.v === k ? 'on' : ''}"><i>${c}</i>${n}</button>`).join('');
  $('stat').innerHTML = `<span>${esc(quoteMsg || (S.lastQuoteAt ? '上次更新報價：' + when(S.lastQuoteAt) : '尚未更新報價'))}</span><button data-a="refresh">更新報價</button>`;
  $('v').innerHTML = V[U.v](); charts();
}
function charts() {
  chart('nv', netData()); const t = U.v === 'port' ? U.sel : U.t;
  if ($('px') && t) { const g = pos(t); drawPrice('px', t, g && U.v === 'sec' ? [{ y: g.avg, n: '均價', c: '#6db3ff' }, { y: g.stop, n: '停損', c: '#ff5a52' }] : []); }
  if ($('rv')) bars('rv', R.analyze(company(t), today()).rows);
}
function tape() {
  const s = D.snap; if (!s) return; const L = [['TWII', '加權'], ['TWOII', '櫃買'], ['GSPC', 'S&P 500'], ['IXIC', '那斯達克'], ['SOX', '費半']].map(([k, n]) => [n, (s.indices || {})[k]]).concat([['USD/TWD', (s.fx || {}).USDTWD]]).filter(x => x[1]);
  $('tape').innerHTML = L.map(([n, q]) => `<span title="${esc(q.date || q.asOf || '')}"><span class="am">${esc(n)}</span> ${f(q.price, 2)} ${sg(q.changePct, 2, '%')}</span>`).join('');
}
const hash = () => (U.v === 'sec' && U.t ? U.tab + '-' + U.t : U.v);
function go() { if (U.v === 'sec' && !U.t) U.t = U.sel || (names()[0] || {}).t || ''; saveU(); draw(); if (location.hash.slice(1) !== hash()) location.hash = hash(); if (U.v === 'sec' && U.t && ['fa', 'rev', 'ev', 'des'].includes(U.tab)) loadFin(U.t); }
function route() {
  const h = decodeURIComponent(location.hash.slice(1)), i = h.indexOf('-');
  if (V[h]) U.v = h; else if (i > 0 && TABS.some(t => t[0] === h.slice(0, i)) && /^[A-Z0-9.\-]+$/.test(h.slice(i + 1))) { U.v = 'sec'; U.tab = h.slice(0, i); U.t = h.slice(i + 1); }
  go();
}
addEventListener('hashchange', () => { if (decodeURIComponent(location.hash.slice(1)) !== hash()) { U.edit = 0; route(); } });
let tt; function toast(s) { $('toast').textContent = s; clearTimeout(tt); tt = setTimeout(() => { $('toast').textContent = ''; }, 3200); }
function dlg(title, body, ok, label) {
  $('dlg').innerHTML = `<form class="pn" id="df"><h2>${title}</h2><div class="bd stack">${body}<div class="rw"><button class="pri">${label || '確定'}</button><button type="button" data-a="close">取消</button></div><div id="derr" class="up"></div></div></form>`;
  if (!$('dlg').open) $('dlg').showModal();
  $('df').onsubmit = async e => { e.preventDefault(); try { await ok(i => ($(i).type === 'checkbox' ? $(i).checked : $(i).value.trim())); $('dlg').close(); draw(); } catch (x) { $('derr').textContent = x.message; } };
}
const ask = (title, text, ok, label) => dlg(title, `<p style="margin:0">${text}</p>`, ok, label);
const inp = (id, l, type = 'text', v = '', x = '') => `<label>${l}<input id="${id}" type="${type}" value="${esc(v ?? '')}" ${type === 'number' ? 'step="any"' : ''} ${x}></label>`;
const no = m => { throw new Error(m); };
const dl = () => `<datalist id="tks">${names().map(n => `<option value="${esc(n.t)}">${esc(info(n.t).name)}</option>`).join('')}</datalist>`;
const norm = s => s.trim().toUpperCase();
function afterNames() { X.syncMemos(res, D.ev, names(), today()); saveX(); }

/* ── 操作 ── */
const ACT = {
  none() {}, close() { $('dlg').close(); },
  nav(d) { U.v = d.k; U.edit = 0; go(); }, tab(d) { U.tab = d.k; U.edit = 0; go(); },
  open(d) { U.v = 'sec'; U.t = d.t; U.tab = d.tab || (TABS.some(t => t[0] === U.tab) ? U.tab : 'des'); U.edit = 0; go(); scrollTo(0, 0); },
  set(d) { U[d.f] = d.k; saveU(); draw(); }, sel(d) { U.sel = d.t; saveU(); draw(); },
  sort(d) { if (U.sort === d.k) U.dir *= -1; else { U.sort = d.k; U.dir = d.k === 'ticker' ? 1 : -1; } saveU(); draw(); },
  refresh() { refresh(true); }, refin() { loadFin(U.t, true); draw(); },
  sug(d) { run(d.c); },
  trade(d) {
    dlg('新增交易', `${dl()}<div class="rw">${inp('b-t', '股票代碼', 'text', d.t || '', 'required list="tks" autocapitalize="characters"')}<label>方向<select id="b-d"><option value="long">買進</option><option value="short">放空</option></select></label>${inp('b-dt', '日期', 'date', today(), 'required max="' + today() + '"')}</div><div class="rw">${inp('b-s', '股數', 'number', '', 'required min="0"')}${inp('b-p', '成交價', 'number', '', 'required min="0"')}${inp('b-l', '槓桿倍數', 'number', 1, 'min="1"')}</div><div class="rw">${inp('b-src', '資金來源／帳戶（可不填）')}${inp('b-c', '年費率 %（可不填）', 'number', '', 'min="0"')}</div><label class="ck"><input type="checkbox" id="b-cash" ${U.adjCash ? 'checked' : ''}>同步扣除現金（自有資金部分）</label><p class="mut" style="margin:0">賣出請在庫存點該檔，再按「賣出」。槓桿單會各自獨立計算停損。</p>`, v => {
      const t = norm(v('b-t')); if (!known(t)) no('找不到這個代碼：' + t); U.adjCash = v('b-cash');
      P.buy(S, { ticker: t, market: mk(t), dir: v('b-d'), shares: v('b-s'), price: v('b-p'), lev: v('b-l'), source: v('b-src'), carryFee: v('b-c'), date: v('b-dt'), adjCash: U.adjCash });
      const s = snapOf(t); if (s && !S.tickerQuotes[K(t)]) { S.tickerQuotes[K(t)] = { price: s.price, prevClose: s.prevClose, date: s.date, source: 'close', name: s.name || '', at: Date.now() }; P.applyQuotes(S); }
      saveP(); U.sel = t; saveU(); afterNames(); toast('已新增 ' + t);
    });
  },
  sell(d) {
    const i = +d.i, p = S.positions[i], short = p.dir === 'short';
    dlg(`${short ? '回補' : '賣出'} ${esc(p.ticker)}`, `<div class="rw">${inp('s-s', '股數（庫存 ' + f(p.shares) + '）', 'number', p.shares, 'required min="0"')}${inp('s-p', '成交價', 'number', p.currentPrice, 'required min="0"')}${inp('s-dt', '日期', 'date', today(), 'required max="' + today() + '"')}</div><label class="ck"><input type="checkbox" id="s-cash" ${U.adjCash ? 'checked' : ''}>拿回的本金與損益加回現金</label><p class="mut" style="margin:0">損益未扣手續費與稅，可事後在交易明細修改。</p>`, v => {
      if (S.positions[i] !== p) no('庫存已變動，請重新操作'); U.adjCash = v('s-cash'); const r = P.sell(S, i, { shares: v('s-s'), price: v('s-p'), date: v('s-dt'), adjCash: U.adjCash }); saveP(); saveU();
      if (!S.positions.some(x => x.ticker === p.ticker) && !res.watch.some(w => w.t === p.ticker)) { res.watch.push({ t: p.ticker, m: p.market === 'US' ? 'US' : 'TW' }); saveX(); toast(`已實現 ${f(r.pnlTWD)} TWD，已移到自選股`); } else toast(`已實現 ${f(r.pnlTWD)} TWD`);
    });
  },
  pedit(d) {
    const i = +d.i, m = P.metrics(S)[i], p = m.p;
    dlg(`修正 ${esc(p.ticker)}`, `<div class="rw">${inp('e-s', '股數', 'number', p.shares, 'required')}${inp('e-p', '均價', 'number', p.price, 'required')}${inp('e-l', '槓桿倍數', 'number', Math.round(m.lev * 1000) / 1000, 'min="1"')}</div><div class="rw">${inp('e-loss', '虧損上限 %（空白用預設）', 'number', p.lossPct || '')}${inp('e-c', '年費率 %', 'number', p.carryFee || '')}</div><div class="rw">${inp('e-src', '資金來源／帳戶', 'text', p.source || '')}${inp('e-o', '建倉日', 'date', p.openedAt || '')}</div><p class="mut" style="margin:0">只修正庫存，不會寫入交易明細，也不會改現金。</p>`, v => { if (S.positions[i] !== p) no('庫存已變動，請重新操作'); P.edit(S, i, { shares: v('e-s'), price: v('e-p'), lev: v('e-l'), lossPct: v('e-loss'), carryFee: v('e-c'), source: v('e-src'), openedAt: v('e-o') }); saveP(); toast('已修正'); });
  },
  pdel(d) { const p = S.positions[+d.i]; ask('刪除部位', `從庫存刪除 ${esc(p.ticker)} ${f(p.shares)} 股？交易明細與現金不會變動。`, () => { S.positions = S.positions.filter(x => x !== p); saveP(); }, '刪除'); },
  cash() { dlg('現金部位', inp('ca', '約當 TWD', 'number', S.cash, 'required'), v => { S.cash = Number(v('ca')) || 0; saveP(); }); },
  hadd(d) {
    const o = d.id ? S.history.find(h => h.id === d.id) : null, us = o ? o.market === 'US' : false;
    dlg(o ? '修改已實現損益' : '補登已實現損益', `<div class="rw">${inp('h-t', '股票代碼', 'text', o ? o.ticker : '', 'required')}${inp('h-d', '日期', 'date', o ? P.histDate(o.date) : today(), 'required')}</div><div class="rw">${inp('h-s', '股數', 'number', o ? o.shares : '')}${inp('h-b', '成本價', 'number', o ? o.buyPrice : '')}${inp('h-x', '出場價', 'number', o ? o.sellPrice : '')}</div>${inp('h-p', '損益 TWD', 'number', o ? o.pnlTWD : '', 'required')}${inp('h-n', '備註', 'text', o ? o.note || '' : '')}`, v => {
      const pnl = Math.round(Number(v('h-p'))), t = norm(v('h-t')), n = x => (v(x) === '' ? null : Number(v(x))), fx = o ? (us && o.pnlOrig ? Math.abs(o.pnlTWD / o.pnlOrig) || S.exchangeRate : 1) : mk(t) === 'US' ? S.exchangeRate : 1, same = o && P.histDate(o.date) === v('h-d'), [y, m, x] = v('h-d').split('-').map(Number);
      const rec = Object.assign({ id: P.uid(), type: 'SELL', dir: 'long', market: mk(t) }, o || {}, { ticker: t, shares: n('h-s') || 0, buyPrice: n('h-b'), sellPrice: n('h-x'), pnlTWD: pnl, pnlOrig: Math.round(pnl / fx * 100) / 100, note: v('h-n'), manual: true, date: same ? o.date : `${y}/${m}/${x} 23:59:59` });
      if (o && o.cashBack != null) { const dlt = pnl - (Number(o.pnlTWD) || 0); rec.cashBack = o.cashBack + dlt; S.cash = (Number(S.cash) || 0) + dlt; }
      if (o) S.history = S.history.filter(h => h.id !== o.id); P.pushHistory(S, rec); saveP();
    });
  },
  hdel(d) { ask('刪除交易明細', '刪除這筆紀錄？庫存股數與現金不會跟著變動。', () => { S.history = S.history.filter(h => h.id !== d.id); saveP(); }, '刪除'); },
  undo() { ask('復原自動結算', '部位、交易明細與現金會回到結算前，並停用自動結算。', () => { S = P.load(undo); S.riskCfg.autoSettle = false; settled = []; undo = null; saveP(); }, '復原'); },
  wadd() { dlg('新增自選股', inp('w-t', '股票代碼', 'text', '', 'required autocapitalize="characters"'), v => { const t = norm(v('w-t')); if (!known(t)) no('找不到這個代碼：' + t); if (!res.watch.some(w => w.t === t)) res.watch.push({ t, m: mk(t) }); afterNames(); refresh(false); }); },
  watch(d) { const i = res.watch.findIndex(w => w.t === d.t); if (i < 0) { if (!known(d.t)) return toast('找不到這個代碼'); res.watch.push({ t: d.t, m: mk(d.t) }); afterNames(); toast('已加入自選股，會自動帶入事件'); } else { res.watch.splice(i, 1); saveX(); } draw(); },
  est(d) {
    const t = U.v === 'sec' ? U.t : U.sel, v = finView(t), k = K(t), o = d.id ? v.est.src.find(s => s.id === d.id) : null, F = [['rev', '營收（' + unit(t) + '）'], ['gm', '毛利率 %'], ['op', '營業利益'], ['ni', '稅後淨利'], ['eps', 'EPS']];
    dlg(`${esc(t)} 預估`, `<div class="rw"><label>類型<select id="x-k"><option value="broker">單一券商</option><option value="cons" ${o && o.kind === 'cons' ? 'selected' : ''}>券商共識</option></select></label>${inp('x-n', '來源名稱', 'text', o ? o.name : '', 'required')}${inp('x-d', '日期', 'date', o ? o.date : today(), 'required')}</div><label>貼上文字自動填入（每列依序為 ${v.ey.join('、')}）<textarea id="x-p" placeholder="營業收入 16 45 104&#10;毛利率 77.69% 74.04% 72.88%&#10;每股盈餘 15.80 57.97 147.34"></textarea></label><div class="gridin"><span></span>${v.ey.map(y => `<span class="am" style="text-align:right">${y}</span>`).join('')}${F.map(([m, n]) => `<span>${n}</span>${v.ey.map(y => `<input id="x-${m}-${y}" type="number" step="any" aria-label="${n} ${y}" value="${esc(o && o.y[y] ? o.y[y][m] ?? '' : '')}">`).join('')}`).join('')}</div>`, g => {
      const y = o ? Object.fromEntries(Object.entries(o.y).filter(([z]) => !v.ey.includes(z))) : {}; v.ey.forEach(z => X.FIELDS.forEach(m => { const a = g('x-' + m + '-' + z); if (a !== '') (y[z] = y[z] || {})[m] = Number(a); }));
      if (!Object.keys(y).length) no('至少填一格預估'); const e = res.est[k] = res.est[k] || { src: [] }; e.src = e.src || [];
      const n = Object.assign({ id: X.uid() }, o || {}, { kind: g('x-k'), name: g('x-n'), date: g('x-d'), y }); const at = o ? e.src.findIndex(q => q.id === o.id) : -1; if (at >= 0) e.src[at] = n; else e.src.push(n); saveX();
    });
    $('x-p').oninput = e => { const y = X.parseEstimate(e.target.value, v.ey); Object.entries(y).forEach(([z, a]) => Object.entries(a).forEach(([m, n]) => { $('x-' + m + '-' + z).value = n; })); };
  },
  estx(d) { const e = res.est[K(U.t)], s = e.src.find(x => x.id === d.id); ask('刪除預估', `刪除「${esc(s.name)}」的預估？`, () => { const en = res.est[K(U.t)]; en.src = en.src.filter(x => x.id !== s.id); saveX(); }, '刪除'); },
  base() { const y = String(+finView(U.t).ey[0] - 1); dlg('基期營收', inp('bs', y + ' 年營收（' + unit(U.t) + '）', 'number', '', 'required min="0"'), v => { const e = res.est[K(U.t)] = res.est[K(U.t)] || { src: [] }; e.base = { year: y, rev: Number(v('bs')) }; saveX(); }); },
  asrst() { const e = res.est[K(U.t)]; if (e && e.as) { const v = finView(U.t), df = X.defaultAs(v.y[v.last].rev, v.ey, v.cons, v.y[v.last]); e.as[U.sc] = df[U.sc]; saveX(); } draw(); },
  man() { dlg('手動補登月營收', `<div class="rw">${inp('r-m', '月份', 'month', '', 'required')}${inp('r-v', '營收（百萬元，空白為刪除補登）', 'number')}</div><p class="mut" style="margin:0">只填補缺漏，官方資料進來後以官方為準。</p>`, v => { const a = get(MK, {}), c = a[U.t] = a[U.t] || { monthly: {}, eps: {} }; c.monthly = c.monthly || {}; if (!/^\d{4}-\d{2}$/.test(v('r-m'))) no('月份格式為 2026-11'); if (v('r-v') === '') delete c.monthly[v('r-m')]; else c.monthly[v('r-m')] = Number(v('r-v')); put(MK, a); }); },
  memo(d) { U.v = 'call'; U.memo = d.id; U.edit = 0; go(); }, msel(d) { U.memo = d.id; U.edit = 0; draw(); },
  medit() { U.memo = curMemo().id; U.edit = U.edit ? 0 : 1; draw(); }, mst() { const m = curMemo(); U.memo = m.id; m.st = m.st === '會前' ? '已整理' : '會前'; saveX(); draw(); },
  msave() { const m = curMemo(); m.ti = $('m-ti').value.trim() || m.ti; if ($('m-d').value) m.d = $('m-d').value; X.SECTIONS.forEach(([k]) => { const a = $('m-' + k).value.split('\n').map(x => x.trim()).filter(Boolean); m[k] = k === 'fu' ? a.map(x => [x, (m.fu.find(z => z[0] === x) || [0, 0])[1]]) : a; }); U.edit = 0; saveX(); draw(); toast('已儲存'); },
  mpaste() { const id = curMemo().id; U.memo = id; dlg('貼上匯入', '<p class="mut" style="margin:0">用標題分段，例如「重點」「財測」「問答」「追蹤」各自一行。沒有標題的內容會放進「重點」。</p><textarea id="mp" style="min-height:240px" aria-label="貼上內容"></textarea>', v => { const o = X.parseMemo(v('mp')); if (!Object.values(o).flat().length) no('沒有可匯入的內容'); const m = res.memos.find(x => x.id === id) || no('這筆紀錄已不存在'); Object.keys(o).forEach(k => m[k].push(...o[k])); saveX(); }); },
  mnew() { dlg('新增法說會', `${dl()}<div class="rw">${inp('mt', '股票代碼', 'text', U.v === 'sec' ? U.t : '', 'required list="tks"')}${inp('md', '日期', 'date', today(), 'required')}</div>${inp('mi', '標題', 'text', '法人說明會', 'required')}`, v => { const t = norm(v('mt')); if (!known(t)) no('找不到這個代碼：' + t); const m = X.newMemo({ t, m: mk(t), d: v('md'), ti: v('mi') }); res.memos.push(m); U.memo = m.id; saveX(); }); },
  mdel() { const m = curMemo(); ask('刪除法說會紀錄', `刪除 ${esc(m.t)} ${esc(m.d)} 的紀錄與筆記？`, () => { res.memos = res.memos.filter(x => x.id !== m.id); res.skip.push(m.t + m.d); saveX(); }, '刪除'); },
  evadd() { dlg('新增事件', `<div class="rw">${inp('v-d', '日期', 'date', today(), 'required')}${inp('v-t', '標題', 'text', '', 'required')}</div>${inp('v-n', '備註')}`, v => { const a = get(CK, []); a.push({ id: 'c' + Date.now(), date: v('v-d'), title: v('v-t'), type: 'custom', note: v('v-n') }); put(CK, a); }); },
  evx(d) { ask('刪除事件', '刪除這個自訂事件？', () => { put(CK, get(CK, []).filter(e => String(e.id) !== d.id)); }, '刪除'); },
  tgsave() { const s = get(TK, {}); s.cfg = { token: $('tg-token').value.trim(), chatId: $('tg-chat').value.trim(), enabled: $('tg-on').checked }; put(TK, s); toast('已儲存通知設定'); },
  async tgtest() { try { await A.sendTelegram($('tg-token').value.trim(), $('tg-chat').value.trim(), 'PPtools 停損通知測試成功'); toast('測試訊息已送出'); } catch (e) { toast(e.message); } },
  cfgsave(q) { const c = PPStore.getCfg(); ['owner', 'repo', 'branch', 'token'].forEach(k => { c[k] = $('c-' + k).value.trim(); }); c.branch = c.branch || 'main'; c.auto = $('c-auto').checked; PPStore.setCfg(c); if (q !== 1) toast('設定已儲存'); },
  async cfgtest() { ACT.cfgsave(1); try { const r = await PPStore.testConnection(); toast(r.isPrivate ? '連線成功：' + r.fullName : '連線成功，但這是公開 Repo，請改用私人 Repo'); } catch (e) { toast(e.message); } },
  async push() { ACT.cfgsave(1); try { if (!(await PPStore.testConnection()).isPrivate) throw new Error('這是公開 Repo，已停止備份。請改用私人 Repo'); await PPStore.push(); toast('備份完成'); draw(); } catch (e) { toast(e.message); } },
  async pull() { ACT.cfgsave(1); try { const r = await PPStore.getRemote(); if (!r) throw new Error('遠端還沒有備份'); restore(r.snapshot); } catch (e) { toast(e.message); } },
  async vers() { try { const L = await PPStore.listHistory(10); $('vers').innerHTML = L.map(h => `<div class="rw lot"><span>${esc(when(h.date))}</span><button data-a="ver" data-id="${esc(h.sha)}">還原</button></div>`).join('') || '尚無紀錄'; } catch (e) { toast(e.message); } },
  async ver(d) { try { restore(await PPStore.getVersion(d.id)); } catch (e) { toast(e.message); } },
  exp() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(PPStore.buildSnapshot(), null, 2)], { type: 'application/json' })); a.download = 'pptools-data_' + today() + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
};
function restore(s) {
  if (!s || typeof s.data !== 'object' || !s.data) return toast('檔案格式不符');
  ask('還原備份', `備份時間 ${esc(when(s.exportedAt))}，共 ${Object.keys(s.data).length} 項。會覆蓋這台裝置上的對應資料。`, () => { const ok = new Set(PPStore.REGISTRY.map(r => r.key)); PPStore.applySnapshot(s, Object.keys(s.data).filter(k => ok.has(k) && typeof s.data[k] === 'string')); location.reload(); }, '還原');
}
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && ACT[b.dataset.a]) ACT[b.dataset.a](b.dataset); if (!e.target.closest('#go')) $('sug').hidden = true; });
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.as || t.id === 'as-sh') {
    if (t.value === '' || !isFinite(t.value)) return; const v = finView(U.t), k = K(U.t), en = res.est[k] = res.est[k] || { src: [] }; if (!en.as || String(en.as.base.years) !== String(v.ey)) en.as = asOf(U.t, v);
    if (t.id === 'as-sh') en.shares = Number(t.value) / 1e4; else en.as[U.sc][t.dataset.as][+t.dataset.i] = Number(t.value);
    saveX(); $('faout').innerHTML = faTable(U.t);
  } else if (t.id === 'pe') { U.pe = +t.value; $('pev').textContent = t.value; $('evout').innerHTML = evo(U.t); saveU(); }
  else if (t.id === 'st') { S.riskCfg.stressPct = +t.value; $('stv').textContent = t.value + '%'; $('stout').innerHTML = sto(); }
  else if (/^ad-/.test(t.id)) { if (t.id === 'ad-t') $('ad-p').value = S.positions[+t.value].currentPrice; $('adout').innerHTML = ado(+$('ad-t').value, +$('ad-s').value, +$('ad-p').value, +$('ad-l').value); }
  else if (t.id === 'nt') { res.notes[K(U.t)] = t.value; saveX(); }
  else if (t.dataset.gn) { res.groups.find(g => g.id === t.dataset.gn).text = t.value; saveX(); }
  else if (t.id === 'q') suggest();
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.fu) { const m = res.memos.find(x => x.id === t.dataset.id); m.fu[+t.dataset.fu][1] = t.checked ? 1 : 0; saveX(); draw(); }
  else if (t.id === 'st') saveP();
  else if (t.id === 'rk-loss' || t.id === 'rk-alert') { const n = Number(t.value); if (n > 0 && n <= 100) { S.riskCfg[t.id === 'rk-loss' ? 'lossPct' : 'alertPct'] = n; saveP(); draw(); } }
  else if (t.id === 'rk-auto') { S.riskCfg.autoSettle = t.checked; saveP(); }
  else if (t.id === 'imp' && t.files[0]) t.files[0].text().then(s => restore(JSON.parse(s))).catch(() => toast('匯入失敗：檔案不是有效的 JSON'));
});

/* ── 指令列 ── */
const FN = { DES: 'des', FA: 'fa', REV: 'rev', EV: 'ev', ERN: 'ern', CHIP: 'chip', NOTE: 'note' };
function find(w) {
  const mine = names().map(n => n.t); if (mine.includes(w)) return [w]; const tw = D.snap ? Object.entries(D.snap.tw.stocks) : [], hit = [...mine.filter(t => t.startsWith(w) || info(t).name.toUpperCase().includes(w))];
  for (const [c, s] of tw) { if (hit.length >= 8) break; if (!hit.includes(c) && (c.startsWith(w) || s.name.toUpperCase().includes(w))) hit.push(c); }
  Object.keys((D.snap || {}).us || {}).forEach(c => { if (c.startsWith(w) && !hit.includes(c)) hit.push(c); });
  return hit.sort((a, b) => (b === w) - (a === w));
}
function run(s) {
  const w = norm(s).split(/\s+/); $('sug').hidden = true; if (!w[0]) return; const n = NAV.find(x => x[1] === w[0] || x[2] === w[0]);
  const t = n || FN[w[0]] ? null : find(w[0])[0] || (/^[A-Z][A-Z.\-]{0,9}$/.test(w[0]) ? w[0] : null);
  if (!n && !t && !FN[w[0]]) return toast('找不到「' + s.trim() + '」'); $('q').value = ''; $('q').blur();
  if (n) return ACT.nav({ k: n[0] }); if (FN[w[0]]) { if (!U.t) U.t = U.sel; return U.t ? ACT.open({ t: U.t, tab: FN[w[0]] }) : toast('請先輸入股票代碼'); }
  ACT.open({ t, tab: FN[w[1]] || 'des' });
}
function suggest() {
  const w = norm($('q').value).split(/\s+/), o = []; if (w[0]) { NAV.forEach(n => { if (n[1].startsWith(w[0])) o.push([n[1], n[2]]); }); const L = find(w[0]); L.forEach(t => Object.entries(FN).forEach(([c, b]) => { if (w[1] ? c.startsWith(w[1]) : L.length === 1 ? true : c === 'DES') o.push([t + ' ' + c, info(t).name + ' ' + TABS.find(x => x[0] === b)[1]]); })); }
  $('sug').innerHTML = o.slice(0, 8).map(([c, n]) => `<button type="button" data-a="sug" data-c="${esc(c)}"><b class="am">${esc(c)}</b>${esc(n)}</button>`).join(''); $('sug').hidden = !o.length;
}
$('go').addEventListener('submit', e => { e.preventDefault(); run($('q').value); });
addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('q').focus(); } if (e.key === 'Escape') $('sug').hidden = true; });
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(charts, 150); });
addEventListener('storage', e => { if ([PK, X.KEY, CK, MK].includes(e.key)) { loadState(); if (!busyTyping()) draw(); }   /* 正在輸入時也要換成最新資料，只是不重畫，避免舊資料覆寫 */ });

/* ── 報價 ── */
let busy = false;
function setQuotes(m) { m.forEach((q, k) => { if (q.price > 0) S.tickerQuotes[k] = { price: Math.round(q.price * 100) / 100, prevClose: q.prevClose ?? null, at: Date.now(), source: q.source, date: q.date || null, name: q.name || (S.tickerQuotes[k] || {}).name || '' }; }); P.applyQuotes(S); }
async function refresh(manual) {
  if (busy) return; const L = names().map(n => ({ ticker: n.t, market: n.m })); if (!L.length) { if (manual) toast('先新增庫存或自選股'); return; }
  busy = true; quoteMsg = '報價更新中…'; if (!busyTyping()) draw();
  try {
    const r = await PPQuotes.fetchQuotes(L, { fx: true }); if (r.fx > 0) S.exchangeRate = Math.round(r.fx * 100) / 100;
    setQuotes(r.quotes); S.lastQuoteAt = Date.now(); quoteMsg = PPQuotes.statusText(r); settle(); saveP(); await notify();
  } catch (e) { quoteMsg = '報價更新失敗：' + e.message; }
  busy = false; if (!busyTyping()) draw(); fill();
}
function settle() { const before = P.serialize(S), r = P.autoSettle(S); if (r.done.length) { undo = undo || before; settled = settled.concat(r.done); } }
async function notify() {
  const st = get(TK, {}), c = st.cfg || {}, a = A.scan(S); if (!a.length || !c.enabled || !c.token || !c.chatId) return;
  const sent = st.sent && st.sent.date === today() ? st.sent.keys : {}, fresh = a.filter(x => { const k = A.alertKey(x); return !sent[k] || (sent[k] === 'warn' && x.level !== 'warn') || (sent[k] !== 'recall' && x.level === 'recall'); }); if (!fresh.length) return;
  try { await A.sendTelegram(c.token, c.chatId, A.formatMessage(fresh, { alertPct: alertPct() })); fresh.forEach(x => { sent[A.alertKey(x)] = x.level; }); const s2 = get(TK, {}); s2.sent = { date: today(), keys: sent }; put(TK, s2); } catch (e) { toast(e.message); }
}
/* 沒開網站的日子：用歷史收盤價補淨值 */
let filled = false;
async function fill() {
  if (filled || !S.positions.length || !S.netHistory.length) return; filled = true; const past = S.netHistory.filter(h => h.date < today()), last = past.length ? past[past.length - 1].date : null; if (!last || days(last) >= -1) return;
  const keep = S.netHistory.filter(h => h.date >= today()), need = Object.assign({}, P.stateAt(S, last), P.stateAt(S, today())), sr = {};
  try { for (const [k, x] of Object.entries(need)) sr[k] = await PPQuotes.history(x.ticker, x.market, days(last) < -85 ? '1y' : '3mo'); } catch (e) { return; }
  S.netHistory = past; const n = P.backfill(S, sr, today()); S.netHistory = S.netHistory.concat(keep.filter(h => !S.netHistory.some(z => z.date === h.date))); if (n) { saveP(); if (!busyTyping()) draw(); }
}

/* ── 啟動 ── */
loadState(); route();
(async () => {
  const j = u => fetch(u, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  [D.snap, D.rev, D.ev, D.fu] = await Promise.all([PPQuotes.loadSnapshot(), j('data/revenue.json'), j('data/events.json'), j('data/fundamentals.json')]);
  if (!locked) {
    const m = JSON.stringify(res); X.migrateSectors(res, localStorage.getItem('pptools-sector-notes')); X.migrateEstimates(res, D.rev); X.syncMemos(res, D.ev, names(), today()); if (JSON.stringify(res) !== m) saveX();
    const q = new Map(); names().forEach(n => { const s = snapOf(n.t), o = S.tickerQuotes[K(n.t)]; if (s && s.date && (!o || !o.date || s.date > o.date || (s.date === o.date && o.prevClose == null))) q.set(K(n.t), Object.assign({ source: 'close' }, s)); });
    if (q.size) { setQuotes(q); settle(); saveP(); }
  }
  tape(); if (!busyTyping()) draw();
  if (names().length && (!S.lastQuoteAt || P.localDate(new Date(S.lastQuoteAt)) !== today())) refresh(false); else fill();
  PPStore.startAuto();
})();
})();
