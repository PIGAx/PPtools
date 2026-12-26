/* ══ 部位計算核心：不碰 DOM，index.html 與 node 測試共用 ══
   資料格式沿用 quantPortfolioDataV2（舊版部位控管、scripts/check-stops.mjs 也讀同一份），
   不認得的欄位一律原樣保留。停損與強制回收規則直接用 pp-stop-alert.js，避免兩套公式。 */
(function (root) {
  'use strict';
  const A = typeof module !== 'undefined' && module.exports ? require('./pp-stop-alert.js') : root.PPStopAlert;

  const N = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const r4 = v => Math.round(v * 1e4) / 1e4;
  const isShort = p => p.dir === 'short';
  const keyOf = (t, m) => (m === 'US' ? 'US' : 'TW') + ':' + String(t || '').toUpperCase();
  const normLev = l => (Number(l) > 1 ? Number(l) : 1);
  const lotBorrow = (sh, px, lev) => N(sh) * N(px) * (1 - 1 / normLev(lev));
  const uid = () => Date.now().toString() + Math.random().toString(36).slice(2, 7);
  const localDate = (d) => { const x = d || new Date(); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const fxOf = (st, m) => (m === 'US' ? N(st.exchangeRate) || 1 : 1);

  function empty() {
    return { exchangeRate: 32.5, positions: [], history: [], netHistory: [], lastQuoteAt: null, cash: 0,
      riskCfg: { lossPct: 50, stressPct: 15, alertPct: 10 }, tickerQuotes: {},
      optCfg: { carryPct: 4, handlePct: 0.12, stockFeePct: 0.1425, stockTaxPct: 0.3 } };
  }

  /* 讀取：補預設值、舊版倍數轉借款餘額、混合部位拆成獨立單（與舊版 loadData 相同規則） */
  function load(raw) {
    const base = empty();
    if (!raw) return base;
    const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const st = Object.assign(base, p, {
      riskCfg: Object.assign({}, base.riskCfg, p.riskCfg), optCfg: Object.assign({}, base.optCfg, p.optCfg),
      history: p.history || [], netHistory: p.netHistory || [], tickerQuotes: p.tickerQuotes || {}, cash: N(p.cash)
    });
    const out = [];
    (p.positions || []).forEach(o => {
      const x = Object.assign({}, o);
      if (x.borrow == null || !Number.isFinite(Number(x.borrow))) x.borrow = lotBorrow(x.shares, x.price, x.lev);
      delete x.lev;
      const lots = A.posLots(x).filter(l => l.shares > 0);
      if (x.borrow > 0 && lots.length > 1) out.push(...splitLots(x, lots));
      else out.push(x);
    });
    st.positions = out;
    applyQuotes(st);
    return st;
  }
  function splitLots(p, lots) {
    const cash = lots.filter(l => !(l.lev > 1)), out = [];
    if (cash.length) {
      const sh = cash.reduce((a, l) => a + l.shares, 0), avg = cash.reduce((a, l) => a + l.shares * l.price, 0) / sh;
      out.push(Object.assign({}, p, { shares: sh, price: r4(avg), borrow: 0, source: '', lots: [{ shares: sh, price: avg, lev: 1 }] }));
    }
    lots.filter(l => l.lev > 1).forEach(l => out.push(Object.assign({}, p, { shares: l.shares, price: l.price, borrow: lotBorrow(l.shares, l.price, l.lev), lots: [Object.assign({}, l)] })));
    return out;
  }
  function serialize(st) {
    return JSON.stringify(Object.assign({}, st, {
      positions: st.positions.map(p => { const c = Object.assign({}, p); Object.keys(c).forEach(k => { if (k[0] === '_') delete c[k]; }); return c; })
    }));
  }
  /* 同一檔的各筆一律用同一個報價 */
  function applyQuotes(st) {
    st.positions.forEach(p => {
      const q = st.tickerQuotes[keyOf(p.ticker, p.market)];
      if (q && q.price > 0) { p.currentPrice = q.price; if (q.prevClose != null) p.prevClose = q.prevClose; }
    });
  }

  function metric(p, st) {
    const fx = fxOf(st, p.market), sh = N(p.shares), avg = N(p.price), cur = N(p.currentPrice) || avg, dir = isShort(p) ? -1 : 1;
    const cost = sh * avg, borrow = p.borrow != null ? Math.max(0, Math.min(N(p.borrow), cost)) : 0, own = cost - borrow;
    const pnl = dir * (cur - avg) * sh, prev = p.prevClose == null || p.prevClose === '' ? null : N(p.prevClose);
    const stop = borrow > 0 ? A.stopPrice(p, st.riskCfg) : 0;
    return {
      p, key: keyOf(p.ticker, p.market), ticker: p.ticker, market: p.market === 'US' ? 'US' : 'TW', dir, fx, shares: sh, avg, cur, prev,
      cost: cost * fx, borrow: borrow * fx, own: own * fx, pnl: pnl * fx, value: (cost + pnl) * fx, exp: sh * cur * fx,
      ret: cost ? pnl / cost * 100 : 0, lev: borrow > 0 && own > 0 ? cost / own : 1,
      day: prev ? dir * sh * (cur - prev) * fx : null, dayPct: prev ? (cur / prev - 1) * 100 : null,
      stop: stop > 0 ? stop : null, buffer: stop > 0 ? A.bufferPct(cur, stop, isShort(p)) : null,
      hit: stop > 0 && A.isHit(cur, stop, isShort(p)), recall: p.recall && p.recall.date ? p.recall : null
    };
  }
  const metrics = st => st.positions.map(p => metric(p, st));

  /* 同一檔的現股、槓桿、多空合併成一列，items 保留每一筆 */
  function groups(st) {
    const map = new Map();
    metrics(st).forEach((m, i) => {
      m.index = i;
      if (!map.has(m.key)) map.set(m.key, { key: m.key, ticker: m.ticker, market: m.market, items: [] });
      map.get(m.key).items.push(m);
    });
    const T = totals(st);
    return [...map.values()].map(g => {
      const s = f => g.items.reduce((a, m) => a + f(m), 0), first = g.items[0];
      const longs = g.items.filter(m => m.dir > 0), avgOf = l => { const n = l.reduce((a, m) => a + m.shares, 0); return n ? l.reduce((a, m) => a + m.shares * m.avg, 0) / n : null; };
      const stops = g.items.filter(m => m.stop != null).sort((a, b) => a.buffer - b.buffer), own = s(m => m.own), cost = s(m => m.cost), days = g.items.filter(m => m.day != null);
      return Object.assign(g, {
        name: (st.tickerQuotes[g.key] || {}).name || first.p.name || '', cur: first.cur, dayPct: first.dayPct,
        day: days.length ? days.reduce((a, m) => a + m.day, 0) : null, shares: s(m => m.dir * m.shares),
        avg: avgOf(longs.length ? longs : g.items), cost, own, borrow: s(m => m.borrow), value: s(m => m.value), exp: s(m => m.exp), pnl: s(m => m.pnl),
        ret: cost ? s(m => m.pnl) / cost * 100 : 0, lev: own > 0 ? cost / own : 1,
        weight: T.value + T.cash ? s(m => m.value) / (T.value + T.cash) * 100 : 0,
        stop: stops.length ? stops[0].stop : null, buffer: stops.length ? stops[0].buffer : null, recall: g.items.some(m => m.recall), hit: g.items.some(m => m.hit)
      });
    });
  }
  function totals(st) {
    const ms = metrics(st), s = k => ms.reduce((a, m) => a + (m[k] || 0), 0);
    const value = s('value'), cost = s('cost'), borrow = s('borrow'), exp = s('exp'), cash = N(st.cash), net = value - borrow + cash, day = s('day');
    return { value, cost, borrow, exp, cash, net, day, dayKnown: ms.filter(m => m.day != null).length, count: ms.length, pnl: s('pnl'),
      dayPct: net - day ? day / (net - day) * 100 : 0, lev: net > 0 ? exp / net : null,
      realized: st.history.filter(h => h.type === 'SELL').reduce((a, h) => a + N(h.pnlTWD), 0) };
  }

  function stamp(date) {
    const d = new Date();
    if (!date || date === localDate(d)) return d.toLocaleString('zh-TW', { hour12: false });
    const [y, m, x] = date.split('-').map(Number);
    return y + '/' + m + '/' + x + ' 23:59:59';
  }
  function histTime(s) {
    const m = String(s || '').match(/(\d{4})\D(\d{1,2})\D(\d{1,2})(?:\D+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime() : NaN;
  }
  const histDate = s => { const t = histTime(s); return isNaN(t) ? '' : localDate(new Date(t)); };
  function pushHistory(st, rec) {
    const t = histTime(rec.date), at = st.history.findIndex(h => histTime(h.date) > t);
    if (at < 0) st.history.push(rec); else st.history.splice(at, 0, rec);
    return rec;
  }
  const bad = m => { throw new Error(m); };

  /* 買進／建倉。槓桿單各自獨立；現股併入同來源、同方向的現股部位（與舊版規則相同） */
  function buy(st, o) {
    const ticker = String(o.ticker || '').trim().toUpperCase(), market = o.market === 'US' ? 'US' : 'TW', sh = N(o.shares), px = N(o.price), lev = normLev(o.lev), dir = o.dir === 'short' ? 'short' : 'long', source = String(o.source || '').trim();
    if (!ticker) bad('請填股票代碼');
    if (!(sh > 0 && px > 0)) bad('股數與成交價要大於 0');
    const borrow = lotBorrow(sh, px, lev), q = st.tickerQuotes[keyOf(ticker, market)];
    pushHistory(st, { id: uid(), type: 'BUY', ticker, market, shares: sh, buyPrice: px, dir, lev, date: stamp(o.date) });
    const ep = lev > 1 ? null : st.positions.find(p => p.ticker === ticker && (p.market === 'US' ? 'US' : 'TW') === market && isShort(p) === (dir === 'short') && String(p.source || '').trim() === source && !(N(p.borrow) > 0));
    if (ep) {
      const lots = A.posLots(ep).map(l => Object.assign({}, l)).concat([{ shares: sh, price: px, lev: 1 }]);
      ep.price = r4((ep.shares * ep.price + sh * px) / (ep.shares + sh));
      ep.shares += sh; ep.lots = lots;
    } else {
      st.positions.push({ ticker, market, dir, shares: sh, price: px, borrow, lots: [{ shares: sh, price: px, lev }], carryFee: N(o.carryFee), source, handlingFee: 0, lossPct: null,
        currentPrice: q && q.price > 0 ? q.price : px, prevClose: q ? q.prevClose : null, closeShares: null, closePrice: null, openedAt: o.date || localDate() });
    }
    if (o.adjCash) st.cash = Math.round((N(st.cash) - (sh * px - borrow) * fxOf(st, market)) * 100) / 100;
  }
  /* 出場：按股數比例還款，回傳已實現損益（TWD） */
  function sell(st, index, o) {
    const p = st.positions[index], sh = N(o.shares), px = N(o.price);
    if (!p) bad('找不到這筆部位');
    if (!(sh > 0 && px > 0)) bad('股數與成交價要大於 0');
    if (sh > p.shares) bad('賣出股數超過庫存 ' + p.shares + ' 股');
    const fx = fxOf(st, p.market), before = p.shares, borrow = N(p.borrow), lots = A.posLots(p), pnl = (isShort(p) ? -1 : 1) * (px - p.price) * sh;
    const rec = pushHistory(st, { id: uid(), type: 'SELL', ticker: p.ticker, market: p.market, buyPrice: p.price, dir: p.dir || 'long', sellPrice: px, shares: sh,
      pnlOrig: Math.round(pnl * 100) / 100, pnlTWD: Math.round(pnl * fx), date: stamp(o.date) });
    if (o.adjCash) st.cash = Math.round((N(st.cash) + ((before * p.price - borrow) * sh / before + pnl) * fx) * 100) / 100;
    p.shares = before - sh;
    if (p.shares <= 1e-9) st.positions.splice(index, 1);
    else { const f = p.shares / before; p.borrow = borrow * f; p.lots = lots.map(l => ({ shares: l.shares * f, price: l.price, lev: l.lev })); }
    return rec;
  }
  /* 手動修正：不寫交易明細 */
  function edit(st, index, o) {
    const p = st.positions[index], sh = N(o.shares), px = N(o.price), lev = normLev(o.lev);
    if (!(sh > 0 && px > 0)) bad('股數與均價要大於 0');
    const old = metric(p, st);
    if (Math.abs(sh - old.shares) > 1e-9 || Math.abs(px - old.avg) > 1e-9 || Math.abs(lev - old.lev) > 0.005) {
      p.shares = sh; p.price = px; p.borrow = lotBorrow(sh, px, lev); p.lots = [{ shares: sh, price: px, lev }];
      delete p.recall;
    }
    p.lossPct = N(o.lossPct) > 0 ? Math.min(100, N(o.lossPct)) : null;
    p.carryFee = N(o.carryFee); p.source = String(o.source || '').trim(); p.openedAt = o.openedAt || p.openedAt || null;
  }

  function recordNet(st, date) {
    if (!st.positions.length) return;
    const T = totals(st), d = date || localDate(), e = { date: d, value: Math.round(T.value), cost: Math.round(T.cost), netAsset: Math.round(T.net), borrow: Math.round(T.borrow) };
    const i = st.netHistory.findIndex(h => h.date === d);
    if (i >= 0) st.netHistory[i] = e; else { st.netHistory.push(e); st.netHistory.sort((a, b) => (a.date < b.date ? -1 : 1)); }
  }

  /* 強制回收兩段式（同舊版）：收盤跌破 → 待回收；下一交易日收盤 → 結算 */
  function autoSettle(st, now) {
    if (st.riskCfg.autoSettle === false) return { changed: false, done: [] };
    let changed = false; const done = [];
    for (const p of st.positions.slice()) {
      if (!(N(p.borrow) > 0)) continue;
      const tq = st.tickerQuotes[keyOf(p.ticker, p.market)] || {}, at = tq.at || st.lastQuoteAt || now || Date.now();
      const date = tq.date || A.marketNow(p.market, at).date;
      const step = A.recallStep(p, { price: N(p.currentPrice), date, final: A.quoteFinal(p.market, date, now) }, st.riskCfg);
      if (step.action === 'mark') { p.recall = { date: step.date, price: step.price }; changed = true; }
      else if (step.action === 'cancel') { delete p.recall; changed = true; }
      else if (step.action === 'settle') {
        const s = A.settle(p, step.price, Object.assign({ now }, st.optCfg)), fx = fxOf(st, p.market), lev = Math.round(metric(p, st).lev * 100) / 100, trig = p.recall, back = Math.round(s.back * fx);
        const rec = sell(st, st.positions.indexOf(p), { shares: p.shares, price: step.price, date: step.date });
        Object.assign(rec, { pnlOrig: Math.round((s.pnl - s.fee) * 100) / 100, pnlTWD: Math.round((s.pnl - s.fee) * fx), fee: Math.round(s.fee * 100) / 100, lev, cashBack: back,
          note: `強制回收自動結算：${trig.date} 收盤 ${trig.price} 觸發、${step.date} 收盤價估（收到對帳單請修改）` });
        st.cash = Math.round(N(st.cash) + back);
        done.push(rec); changed = true;
      }
    }
    return { changed, done };
  }

  /* 某一天收盤時各檔的股數與成本：由目前庫存往回扣掉之後的交易 */
  function stateAt(st, date) {
    const m = {};
    const add = (t, mk, sh, c) => { const k = keyOf(t, mk), x = m[k] = m[k] || { ticker: t, market: mk === 'US' ? 'US' : 'TW', shares: 0, cost: 0 }; x.shares += sh; x.cost += c; };
    st.positions.forEach(p => add(p.ticker, p.market, N(p.shares), N(p.shares) * N(p.price)));
    st.history.forEach(h => { if (!h.manual && histDate(h.date) > date) { const s = h.type === 'BUY' ? -1 : 1; add(h.ticker, h.market, s * N(h.shares), s * N(h.shares) * N(h.buyPrice)); } });
    Object.keys(m).forEach(k => { if (m[k].shares <= 1e-7) delete m[k]; });
    return m;
  }
  /* 沒開網站的日子用收盤價補淨值；series = { key: { dates, closes } }。只處理全部看多的情況 */
  function backfill(st, series, today) {
    if (st.positions.some(isShort)) return 0;
    const last = st.netHistory.reduce((a, h) => (h.date > a ? h.date : a), ''), px = {}, days = new Set();
    if (!last) return 0;
    Object.entries(series).forEach(([k, s]) => { px[k] = {}; s.dates.forEach((d, i) => { px[k][d] = s.closes[i]; if (d > last && d < today) days.add(d); }); });
    let n = 0;
    [...days].sort().forEach(d => {
      let value = 0, cost = 0, ok = true; const at = stateAt(st, d);
      Object.entries(at).forEach(([k, x]) => {
        let c = px[k] && px[k][d];
        if (c == null && px[k]) { const prev = Object.keys(px[k]).filter(z => z < d).sort().pop(); c = prev && px[k][prev]; } // 兩地休市日不同：沿用前一個收盤價
        if (c == null) { ok = false; return; }
        value += x.shares * c * fxOf(st, x.market); cost += x.cost * fxOf(st, x.market);
      });
      if (!ok || !Object.keys(at).length) return;
      st.netHistory.push({ date: d, value: Math.round(value), cost: Math.round(cost), src: 'backfill' }); n++;
    });
    st.netHistory.sort((a, b) => (a.date < b.date ? -1 : 1));
    return n;
  }

  function stress(st, pct) {
    const f = N(pct) / 100, ms = metrics(st), T = totals(st), chg = -ms.reduce((a, m) => a + m.dir * m.exp * f, 0), net = T.net + chg;
    return { chg, net, chgPct: T.net ? chg / T.net * 100 : 0, lev: net > 0 ? T.exp * (1 - f) / net : null, hits: ms.filter(m => m.stop && m.dir > 0 && A.isHit(m.cur * (1 - f), m.stop, false)) };
  }

  const api = { empty, load, serialize, applyQuotes, metric, metrics, groups, totals, buy, sell, edit, recordNet, autoSettle, backfill, stateAt, stress, keyOf, lotBorrow, localDate, histDate, histTime, pushHistory, uid };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PPPortfolio = api;
})(typeof window !== 'undefined' ? window : globalThis);
