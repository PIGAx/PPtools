import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const P = createRequire(import.meta.url)('../pp-portfolio.js');
const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const st0 = (positions, x = {}) => P.load({ positions, exchangeRate: 30, ...x });

test('槓桿部位：市值、自有資金、停損價與緩衝', () => {
  const st = st0([{ ticker: '7828', market: 'TW', shares: 1000, price: 1000, borrow: 600000, currentPrice: 1100, prevClose: 1050, lots: [{ shares: 1000, price: 1000, lev: 2.5 }] }], { cash: 100000 });
  const m = P.metrics(st)[0];
  near(m.lev, 2.5); near(m.stop, 800); near(m.buffer, 300 / 1100 * 100); assert.equal(m.day, 50000);
  const T = P.totals(st);
  assert.equal(T.value, 1100000); assert.equal(T.net, 600000); near(T.lev, 1100000 / 600000);
});
test('舊資料只有倍數時換算借款；不認得的欄位保留', () => {
  const st = st0([{ ticker: 'NVDA', market: 'US', shares: 10, price: 100, lev: 2, currentPrice: 110, foo: 1 }], { mx: { key: 'k' } });
  assert.equal(st.positions[0].borrow, 500); assert.equal('lev' in st.positions[0], false);
  const j = JSON.parse(P.serialize(st)); assert.equal(j.mx.key, 'k'); assert.equal(j.positions[0].foo, 1);
  near(P.totals(st).pnl, 3000);
});
test('混合部位拆開後總成本與借款不變', () => {
  const st = st0([{ ticker: '1', market: 'TW', shares: 300, price: 200 / 3 * 2.5, borrow: 12000, lots: [{ shares: 200, price: 150, lev: 1 }, { shares: 100, price: 200, lev: 2.5 }] }]);
  assert.equal(st.positions.length, 2); near(P.totals(st).cost, 50000, 1); near(P.totals(st).borrow, 12000, 1);
});
test('買進：現股合併、槓桿獨立；現金只在勾選時變動', () => {
  const st = st0([], { cash: 1000000 });
  P.buy(st, { ticker: '2330', market: 'TW', shares: 100, price: 1000 });
  P.buy(st, { ticker: '2330', market: 'TW', shares: 100, price: 2000, adjCash: true });
  P.buy(st, { ticker: '2330', market: 'TW', shares: 100, price: 2000, lev: 2, adjCash: true });
  assert.equal(st.positions.length, 2); assert.equal(st.positions[0].price, 1500); assert.equal(st.cash, 700000);
  const g = P.groups(st); assert.equal(g.length, 1); assert.equal(g[0].shares, 300);
});
test('賣出：比例還款、已實現損益、現金等於拿回的自有本金加損益', () => {
  const st = st0([{ ticker: '1', market: 'TW', shares: 100, price: 100, borrow: 5000, lots: [{ shares: 100, price: 100, lev: 2 }] }]);
  const rec = P.sell(st, 0, { shares: 40, price: 110, adjCash: true });
  assert.equal(rec.pnlTWD, 400); assert.equal(st.cash, 2400); assert.equal(st.positions[0].borrow, 3000); near(P.metrics(st)[0].lev, 2);
  assert.throws(() => P.sell(st, 0, { shares: 61, price: 1 }), /超過庫存/);
  P.sell(st, 0, { shares: 60, price: 110 }); assert.equal(st.positions.length, 0);
});
test('放空：價格下跌獲利，賣出（回補）損益正確', () => {
  const st = st0([{ ticker: '1', market: 'TW', dir: 'short', shares: 100, price: 100, borrow: 0, currentPrice: 90 }]);
  assert.equal(P.totals(st).pnl, 1000); assert.equal(P.sell(st, 0, { shares: 100, price: 80, adjCash: true }).pnlTWD, 2000); assert.equal(st.cash, 12000);
});
test('強制回收兩段式：先標記，下一交易日結算並加回現金', () => {
  const now = Date.parse('2026-12-24T08:00:00Z');
  const st = st0([{ ticker: '1', market: 'TW', shares: 100, price: 100, borrow: 5000, lots: [{ shares: 100, price: 100, lev: 2 }] }], { tickerQuotes: { 'TW:1': { price: 70, date: '2026-12-23' } }, optCfg: { carryPct: 0, handlePct: 0 } });
  assert.deepEqual(P.autoSettle(st, now).done, []); assert.equal(st.positions[0].recall.date, '2026-12-23');
  st.tickerQuotes['TW:1'] = { price: 72, date: '2026-12-24' }; P.applyQuotes(st);
  const r = P.autoSettle(st, now); assert.equal(r.done.length, 1); assert.equal(r.done[0].pnlTWD, -2800); assert.equal(st.cash, 2200); assert.equal(st.positions.length, 0);
});
test('補淨值：同一檔多筆部位要加總，且不重複補', () => {
  const st = st0([{ ticker: '1', market: 'TW', shares: 100, price: 10, borrow: 0 }, { ticker: '1', market: 'TW', shares: 50, price: 10, borrow: 250 }], { netHistory: [{ date: '2026-12-21', value: 1, cost: 1 }] });
  const s = { 'TW:1': { dates: ['2026-12-21', '2026-12-22', '2026-12-23'], closes: [10, 11, 12] } };
  assert.equal(P.backfill(st, s, '2026-12-23'), 1); assert.equal(st.netHistory[1].value, 1650); assert.equal(P.backfill(st, s, '2026-12-23'), 0);
});
test('昨收取前一交易日，不用 5 日區間起點', async () => {
  const t = Date.parse('2026-12-24T01:00:00Z') / 1000, body = { chart: { result: [{ meta: { regularMarketPrice: 1175, regularMarketTime: t, gmtoffset: 28800, chartPreviousClose: 900 }, timestamp: [t - 172800, t - 86400, t], indicators: { quote: [{ close: [1100, 1120, 1175] }] } }] } };
  const w = { fetch: async () => ({ ok: true, json: async () => body }), localStorage: { getItem() {}, setItem() {} }, AbortController, setTimeout, clearTimeout };
  w.window = w; vm.runInNewContext(readFileSync(new URL('../pp-quotes.js', import.meta.url), 'utf8'), w);
  assert.equal((await w.PPQuotes.yahooQuote('7828.TWO')).prevClose, 1120);
});
