import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { isoDate, parseCalls, parseExDiv, parseMeeting, parseNasdaq, mergeEvents } from '../scripts/fetch-market.mjs';
const X = createRequire(import.meta.url)('../pp-research.js');
const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

test('累計達成率：剩餘月均遠低於近期 → 預估偏舊；反之達標難', () => {
  const m = [73, 15.6, 63.7, 130, 112.4, 116.8, 129.6, 157, 156.167, 285.684, 322.498].map((rev, i) => ({ ym: '2026-' + String(i + 1).padStart(2, '0'), rev }));
  const r = X.reach(m, '2026', 15.92); near(r.ytd, 15.62); near(r.pct, 98.1, 0.1); assert.equal(r.flag, 'stale');
  assert.equal(X.reach(m, '2026', 30).flag, 'behind'); assert.equal(X.reach(m, '2026', 18.2).flag, 'ok'); assert.equal(X.reach(m, '2027', 10), null);
});
test('財報累計值轉單季；單季值原樣保留', () => {
  const mon = []; for (let i = 1; i <= 6; i++) mon.push({ ym: '2026-0' + i, rev: 100 });
  const fin = X.parseFin([['2026-03-31', 'Revenue', 3e8], ['2026-06-30', 'Revenue', 6e8], ['2026-03-31', 'EPS', 1], ['2026-06-30', 'EPS', 2.5]].map(([date, type, value]) => ({ date, type, value })));
  assert.deepEqual([X.singleQuarters(fin, mon).q['2026Q2'].rev, X.singleQuarters(fin, mon).q['2026Q2'].eps], [3, 1.5]);
  fin['2026Q2'].rev = 3.05; near(X.singleQuarters(fin, mon).q['2026Q2'].rev, 3.05);
});
test('興櫃公司：全年與上半年合計只進年度，不當成單季', () => {
  const row = (date, value, origin_name = '營業收入') => ({ date, type: 'Revenue', value, origin_name });
  const s = X.singleQuarters(X.parseFin([row('2024-12-31', 4.06e8, '營業收入（全年）'), row('2025-06-30', 1.65e8), row('2025-09-30', 1.57e8), row('2025-12-31', 3.94e8)]), [{ ym: '2025-04', rev: 0.4 }, { ym: '2025-05', rev: 31 }, { ym: '2025-06', rev: 33 }]);
  assert.deepEqual(Object.keys(s.q), ['2025Q3', '2025Q4']); const y = X.yearsOf(s.q, s.part); near(y['2024'].rev, 4.06); near(y['2025'].rev, 7.16);
  s.q['2025Q2'] = { rev: 0.65, gp: null, op: null, ni: null, eps: null, part: true }; near(X.yearsOf(s.q, s.part)['2025'].rev, 7.16);
});
test('情境模型與共識', () => {
  const p = X.project({ years: ['2026', '2027'], g: [100, 50], gm: [70, 70], ox: [20, 20], tx: [20, 20] }, 10, 0.5);
  assert.equal(p['2026'].rev, 20); near(p['2026'].eps, 16); near(p['2027'].ni, 12);
  const e = { src: [{ kind: 'broker', name: 'A', date: '1', y: { 2026: { eps: 10 } } }, { kind: 'broker', name: 'B', date: '1', y: { 2026: { eps: 20, rev: 5 } } }] };
  assert.equal(X.consensus(e).y[2026].eps, 15); assert.equal(X.consensus(e).y[2026].rev, 5);
  e.src.push({ kind: 'cons', date: '2', y: { 2026: { eps: 12 } } }); assert.equal(X.consensus(e).y[2026].eps, 12);
});
test('貼上預估表：略過年增率列，毛利率不會當成毛利', () => {
  const y = X.parseEstimate('營業收入\t16\t45\t104\n年增率 – +182.59% +130.98%\n毛利率 77.69% 74.04% 72.88%\n營業利益 7 28 70\n稅後淨利 6 21 54\n每股盈餘(元) 15.80 57.97 147.34', ['2026', '2027', '2028']);
  assert.deepEqual(y['2027'], { rev: 45, gm: 74.04, op: 28, ni: 21, eps: 57.97 });
});
test('貼上法說會重點自動分段', () => {
  const o = X.parseMemo('開頭\n【財測】\n- 毛利率 50%\nQ&A\n1. 產能？\n追蹤：\n• 查證');
  assert.deepEqual(o, { ask: [], key: ['開頭'], gd: ['毛利率 50%'], qa: ['產能？'], fu: [['查證', 0]] });
});
test('事件：只帶入清單內個股、營收公布後顯示實績、法說自動建筆記且尊重刪除', () => {
  const names = [{ t: '7828', m: 'TW' }, { t: 'NVDA', m: 'US' }], market = { events: [{ d: '2027-01-20', k: '法說', t: '7828', m: 'TW', x: '法人說明會' }, { d: '2027-01-21', k: '法說', t: '1101', m: 'TW', x: 'x' }] };
  const res = X.empty(); assert.equal(X.syncMemos(res, market, names, '2026-12-26'), 1); assert.equal(X.syncMemos(res, market, names, '2026-12-26'), 0);
  const ev = X.assemble({ names, market, memos: res.memos, today: '2026-12-26', revOf: (t, ym) => (ym === '2026-11' ? { rev: 322.498, prevYear: 123.018 } : null) });
  assert.equal(ev.some(e => e.t === '1101'), false); assert.equal(ev.filter(e => e.k === '法說').length, 1); assert.match(ev.find(e => e.ym === '2026-11').x, /3\.22 億，年增 \+162/);
  assert.equal(ev.some(e => e.t === 'NVDA'), false); assert.ok(ev.find(e => e.ym === '2026-12' && e.d === '2027-01-10'));
  market.events[0] = { ...market.events[0], d: '2027-01-22', was: '2027-01-20' }; X.syncMemos(res, market, names, '2026-12-26'); assert.equal(res.memos.length, 1); assert.equal(res.memos[0].d, '2027-01-22');
  res.memos = []; res.skip = ['78282027-01-22']; assert.equal(X.syncMemos(res, market, names, '2026-12-26'), 0);
});
test('族群筆記轉移：股票進自選、筆記保留、只做一次', () => {
  const r = X.empty(), s = { sectors: [{ id: 1, name: '探針卡', stocks: [{ ticker: '6223', market: 'TW' }, { ticker: '6857', market: 'JP' }], notes: [{ content: 'a' }, { content: 'b' }] }] };
  assert.equal(X.migrateSectors(r, JSON.stringify(s)), 1); assert.equal(r.groups[0].text, 'a\n\nb'); assert.deepEqual(r.groups[0].other, ['6857']); assert.equal(X.migrateSectors(r, s), 0);
});
test('抓取解析：日期、法說會、除權息、股東會、Nasdaq', () => {
  assert.equal(isoDate('116/01/20'), '2027-01-20'); assert.equal(isoDate('1160120'), '2027-01-20'); assert.equal(isoDate('20270120'), '2027-01-20'); assert.equal(isoDate('--'), null);
  assert.deepEqual(parseCalls('<tr><th>x</th></tr><tr><td>7828</td><td>創新</td><td>116/01/20 至 116/01/21</td><td>14:00</td><td>台北</td><td>營運概況</td></tr>'), [{ d: '2027-01-20', k: '法說', t: '7828', m: 'TW', x: '法人說明會 14:00', g: '營運概況' }]);
  assert.equal(parseExDiv([{ Date: '1160120', Code: '2330', Exdividend: '息', CashDividend: '5.0' }])[0].x, '除息 現金股利 5 元');
  assert.equal(parseMeeting([{ 公司代號: '2330', '股東常(臨時)會日期-日期': '1160603' }])[0].d, '2027-06-03');
  assert.equal(parseNasdaq({ data: { rows: [{ symbol: 'NVDA', time: 'time-after-hours' }] } }, '2027-02-24', '財報')[0].x, '財報公布（盤後）');
});
test('改期：記錄原日期；來源失敗時保留舊資料', () => {
  const o = [{ d: '2027-01-20', k: '法說', t: '1', m: 'TW', s: 'A' }, { d: '2027-01-05', k: '除權息', t: '2', m: 'TW', s: 'B' }];
  const r = mergeEvents(o, [{ d: '2027-01-22', k: '法說', t: '1', m: 'TW', s: 'A' }], new Set(['A']), '2026-12-26');
  assert.equal(r.length, 2); assert.equal(r.find(e => e.t === '1').was, '2027-01-20');
});
