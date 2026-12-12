// Browser checks from the idea's "How we'll know it works", in headless Chromium.
//   make e2e                        -> builds site/data from fixtures, serves site/ locally
//   BASE_URL=https://... node tests/e2e.mjs   -> checks the deployed page (make verify)
// Screenshots go to evidence/ (CI uploads them).
import { chromium, devices } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serve } from './serve.mjs';

const OUT = process.env.EVIDENCE_DIR || 'evidence';
fs.mkdirSync(OUT, { recursive: true });
const LIVE = !!process.env.BASE_URL;
let server = null;
let base = process.env.BASE_URL;
if (!base) { server = await serve(0); base = `http://127.0.0.1:${server.address().port}/`; }
if (!base.endsWith('/')) base += '/';
// Fixture data is dated 2026-11-24; pin the page's "today" so the checks never age.
const Q = LIVE ? '' : '?today=2026-11-25';

const browser = await chromium.launch();
const results = [];
let failed = 0;
async function check(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push(`ok   ${name} (${Date.now() - t0} ms)`); }
  catch (e) { failed++; results.push(`FAIL ${name}: ${e.message}`); }
  console.log(results[results.length - 1]);
}
async function open(ctxOpts = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...ctxOpts });
  // Fonts are cosmetic and come from a third party; keep tests hermetic.
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const page = await context.newPage();
  const errors = [], requests = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  page.on('request', (r) => requests.push(r.url()));
  await page.goto(base + Q, { waitUntil: 'load' });
  await page.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
  return { context, page, errors, requests };
}

await check('every section renders with values, sources and as-of dates; no console errors', async () => {
  const { context, page, errors } = await open();
  await page.waitForSelector('.card .px');
  assert.ok(await page.locator('.card .px').count() >= 1, 'watchlist card with a price');
  assert.ok(await page.locator('#bills tbody tr').count() >= 5, 'bill rows');
  assert.ok(await page.locator('#curve circle').count() >= 5, 'yield curve points');
  assert.ok(await page.locator('#auctions tbody tr').count() >= 1, 'auction rows');
  assert.ok(await page.locator('.ipo').count() >= 1, 'IPO entries');
  assert.ok(await page.locator('.ind .val').count() >= 1, 'indicator values');
  assert.ok(await page.locator('.cal-row').count() >= 1, 'calendar rows');
  for (const id of ['src-rates', 'src-ipos', 'src-ind', 'src-prices']) {
    const t = await page.locator('#' + id).textContent();
    assert.match(t, /as of/, `${id} shows an as-of date: ${t}`);
  }
  assert.match(await page.locator('#src-ipos').textContent(), /unofficial/i);
  await page.screenshot({ path: `${OUT}/1-desktop.png`, fullPage: true });
  assert.deepEqual(errors, []);
  await context.close();
});

await check('search by company name adds a card; it survives a reload and ✕ removes it', async () => {
  const { context, page, errors } = await open();
  await page.fill('#q', 'bank of america');
  await page.waitForSelector('#results button');
  const first = await page.locator('#results button').first().textContent();
  assert.match(first, /^BAC/, `first result is BAC: ${first}`);
  await page.keyboard.press('Enter');
  await page.waitForSelector('.card[data-tk="BAC"] .px');
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await page.waitForSelector('.card[data-tk="BAC"] .px');
  await page.locator('.card[data-tk="BAC"] .x').click();
  assert.equal(await page.locator('.card[data-tk="BAC"]').count(), 0);
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  assert.equal(await page.locator('.card[data-tk="BAC"]').count(), 0, 'removal persisted');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('cards show period changes, one headline signal and more behind a tap; glance strip renders', async () => {
  const { context, page, errors } = await open();
  const card = page.locator('.card[data-tk="NVDA"]');
  await card.locator('.periods').waitFor();
  assert.match(await card.locator('.periods').textContent(), /1w [+-][\d.]+%.*1m [+-][\d.]+%.*YTD/);
  assert.equal(await card.locator('.signal').count(), 1, 'exactly one headline signal');
  if (!LIVE) assert.match(await card.locator('.signal').textContent(), /Unusual week \(\+7\.9%\)/);
  assert.equal(await card.locator('details.more .row').first().isVisible(), false, 'details start closed');
  await card.locator('details.more summary').click();
  assert.match(await card.locator('details.more').textContent(), /vs S&P 500, 3 months.*From 52-week high.*vs 200-day average/s);
  assert.ok(await page.locator('#glance tbody tr').count() >= (LIVE ? 5 : 4), 'glance rows');
  assert.match(await page.locator('#glance').textContent(), /US stocks.*Gold/s);
  await card.screenshot({ path: `${OUT}/3-card-signals.png` });
  assert.deepEqual(errors, []);
  await context.close();
});

await check('the gist: one sentence, six dials, and a tap opens the numbers, history and rule', async () => {
  const { context, page, errors } = await open();
  await page.locator('#dials .dial').first().waitFor();
  assert.match(await page.locator('#gist-summary').textContent(), /^In the US, .+\.$/);
  assert.equal(await page.locator('#dials .dial').count(), 6);
  for (const d of await page.locator('#dials .dial').all()) assert.match(await d.textContent(), /OK|Watch|Alert/);
  assert.equal(await page.locator('#dial-detail').isVisible(), false, 'detail starts closed');
  await page.locator('.dial[data-dial="recession"]').click();
  const det = page.locator('#dial-detail');
  await det.waitFor();
  const text = await det.textContent();
  assert.match(text, /yield curve/i);
  assert.match(text, /Sahm rule/);
  assert.match(text, /How this is judged/);
  assert.match(text, /What this is\./);
  assert.match(text, /Why it matters\./);
  assert.match(text, /Direction/);
  // every dial tile shows which way it moved and that it can be opened
  for (const d of await page.locator('#dials .dial').all()) assert.match(await d.textContent(), /[▲▼■].*(Explain|Close)/s);
  // a "?" explains a row in plain words, and closes again
  const sahm = det.locator('.part', { hasText: 'Sahm rule' });
  assert.equal(await sahm.locator('.helpbox').isVisible(), false);
  await sahm.locator('button.q').click();
  assert.match(await sahm.locator('.helpbox').textContent(), /Claudia Sahm/);
  await sahm.locator('button.q').click();
  assert.equal(await sahm.locator('.helpbox').isVisible(), false);
  if (!LIVE) assert.match(text, /inversions came before 3 of 3 recessions, with 1 false alarm/);
  assert.ok(await det.locator('.hist svg rect').count() >= 1, 'recession shading on the history chart');
  await page.locator('#gist-panel').screenshot({ path: `${OUT}/4-gist.png` });
  await page.locator('.dial[data-dial="recession"]').click();
  assert.equal(await det.isVisible(), false, 'second tap closes it');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('sections explain themselves; rates are summarised with the tables behind a tap; glance shows prices', async () => {
  const { context, page, errors } = await open();
  await page.locator('#rates-summary .stat').first().waitFor();
  const stats = await page.locator('#rates-summary').textContent();
  assert.match(stats, /3-month T-bill\s*[\d.]+%/);
  assert.match(stats, /10-year Treasury\s*[\d.]+%/);
  assert.match(stats, /Yield curve\s*(Normal|Inverted)/);
  assert.equal(await page.locator('#bills').isVisible(), false, 'full table starts collapsed');
  await page.locator('#rates-more summary').click();
  assert.equal(await page.locator('#bills').isVisible(), true);
  for (const id of ['help-gist', 'help-glance', 'help-watch', 'help-rates', 'help-cal']) {
    assert.equal(await page.locator('#' + id).isVisible(), false, id + ' starts hidden');
    await page.locator(`button.q[data-q="${id}"]`).click();
    assert.ok((await page.locator('#' + id).textContent()).length > 80, id + ' has an explanation');
  }
  assert.match(await page.locator('#help-glance').textContent(), /VEA holds large companies in developed countries outside the US/);
  assert.match(await page.locator('#glance thead').textContent(), /Fund price/);
  assert.match(await page.locator('#glance tbody tr').first().textContent(), /\$[\d,.]+/);
  assert.deepEqual(errors, []);
  await context.close();
});

if (!LIVE) await check('a stale cached script heals itself: one reload, then everything works, never a loop', async () => {
  // A deploy stamps index.html and app.js with one build id. Simulate a browser that has the
  // new page but an older stamped script cached: the first app.js it gets is from build OLD.
  const html = fs.readFileSync('site/index.html', 'utf8')
    .replace('<head>\n', '<head>\n<meta name="build" content="NEW">\n').replace('src="app.js"', 'src="app.js?v=NEW"');
  const js = fs.readFileSync('site/app.js', 'utf8');
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  let served = 0;
  await context.route(/\/(\?.*)?$/, (r) => r.fulfill({ body: html, contentType: 'text/html' }));
  await context.route(/\/app\.js/, (r) => { served++; r.fulfill({ body: js.replace('__BUILD__', served === 1 ? 'OLD' : 'NEW'), contentType: 'text/javascript' }); });
  const page = await context.newPage();
  let navs = 0; page.on('framenavigated', (f) => { if (f === page.mainFrame()) navs++; });
  await page.goto(base + Q);
  await page.waitForSelector('body[data-ready="1"]');
  await page.waitForSelector('#dials .dial-more');
  assert.equal(served, 2, 'script fetched again after the mismatch');
  assert.equal(navs, 2, 'exactly one automatic reload');
  await page.locator('button.q[data-q="help-rates"]').click();
  assert.equal(await page.locator('#help-rates').isVisible(), true, '? works after healing');
  assert.equal(await page.locator('#rates-summary .stat').count(), 4);
  // A mismatch that persists (e.g. a broken CDN) reloads once and then stops.
  served = -100;
  const p2 = await context.newPage(); let navs2 = 0; p2.on('framenavigated', (f) => { if (f === p2.mainFrame()) navs2++; });
  await context.unroute(/\/app\.js/);
  await context.route(/\/app\.js/, (r) => r.fulfill({ body: js.replace('__BUILD__', 'OLD'), contentType: 'text/javascript' }));
  await p2.evaluate(() => sessionStorage.clear()).catch(() => {});
  await p2.goto(base + Q);
  await p2.waitForTimeout(1500);
  assert.ok(navs2 <= 2, `navigated ${navs2} times`);
  assert.match(await p2.locator('#gist-summary').textContent(), /^In the US/, 'still renders after giving up')
  await context.close();
});

if (!LIVE) await check('tax maths: long-term date, leap day, wash-sale window', async () => {
  const { context, page } = await open();
  const r = await page.evaluate(() => {
    const M = window.TickerRadarMath;
    return {
      lt: M.longTermDate('2025-03-10'), leap: M.longTermDate('2024-02-29'), yearEnd: M.longTermDate('2025-12-31'),
      notYet: M.isLongTerm('2025-11-26', '2026-11-26'), onDay: M.isLongTerm('2025-11-26', '2026-11-27'),
      wash30: M.washSaleRisk([{ tk: 'X', date: '2026-10-26' }], 'X', '2026-11-25'), wash31: M.washSaleRisk([{ tk: 'X', date: '2026-10-25' }], 'X', '2026-11-25'),
      cls: [M.assetClass('SGOV', 'ETF'), M.assetClass('TLT', 'ETF'), M.assetClass('GLD', 'ETF'), M.assetClass('QQQ', 'ETF'), M.assetClass('NVDA', 'Nasdaq')],
    };
  });
  assert.equal(r.lt, '2026-03-11', 'long-term the day after the one-year anniversary');
  assert.equal(r.leap, '2025-03-01', 'Feb 29 purchase: anniversary Feb 28, long-term Mar 1');
  assert.equal(r.yearEnd, '2027-01-01');
  assert.equal(r.notYet, false, 'exactly one year is not more than one year');
  assert.equal(r.onDay, true);
  assert.equal(r.wash30, true, 'bought 30 days ago: inside the window');
  assert.equal(r.wash31, false, 'bought 31 days ago: outside');
  assert.deepEqual(r.cls, ['Cash-like', 'Bonds', 'Gold & metals', 'Stock funds', 'Individual stocks']);
  await context.close();
});

if (!LIVE) await check('portfolio: add lots, value them, tax check with wash-sale warning, briefing speaks to you, survives reload and moves devices', async () => {
  const { context, page, errors, requests } = await open();
  // the briefing starts with market lines and a nudge to add holdings
  await page.waitForSelector('#briefing-panel[data-ready="1"]');
  assert.match(await page.locator('#briefing').textContent(), /Add what you own/);
  assert.match(await page.locator('#briefing').textContent(), /Your watchlist\. NVDA moved \+7\.9% this week/);
  assert.match(await page.locator('#briefing').textContent(), /Your cash\. Short-term US Treasury bills pay 4\.15%/);
  async function add(tk, shares, cost, date) {
    await page.fill('#pf-tk', tk); await page.fill('#pf-shares', String(shares)); await page.fill('#pf-cost', String(cost)); await page.fill('#pf-date', date);
    await page.click('#pf-form button[type=submit]');
  }
  await add('ZZZZZ', 1, 1, '2026-01-01');
  assert.match(await page.locator('#pf-msg').textContent(), /isn’t a US-listed ticker/);
  await add('NVDA', 10, 200, '2025-11-26');
  await add('AAPL', 5, 150, '2024-01-02');
  await add('NVDA', 2, 120, '2026-11-10');
  await page.waitForFunction(() => document.querySelectorAll('table.pf tbody tr').length === 3);
  const foot = await page.locator('table.pf tfoot').textContent();
  assert.match(foot, /\$2,990/, 'cost basis');
  assert.match(foot, /\$2,533/, 'value at the fixture closes');
  assert.match(foot, /-\$457/, 'total gain');
  const rows = await page.locator('table.pf tbody tr').allTextContents();
  assert.match(rows[0], /AAPL.*Long-term/s);
  assert.match(rows[1], /NVDA.*-\$658.*Short-term.*long-term from Nov 27.*2 days/s);
  assert.match(await page.locator('#pf-alloc').textContent(), /Individual stocks 100%.*NVDA is 64% of your portfolio/s);
  // tax check opens itself in the last quarter
  const tax = page.locator('#pf-tax');
  assert.equal(await tax.evaluate((d) => d.open), true);
  const taxText = await tax.textContent();
  assert.match(taxText, /36 days to Dec 31/);
  assert.match(taxText, /Short-term \(held 1 year or less\)\s*-\$630/);
  assert.match(taxText, /Long-term \(held over 1 year\)\s*\+\$173/);
  assert.match(taxText, /NVDA bought Nov 26: -\$658 \(short-term\) wash-sale risk/);
  // the briefing now talks about your money first
  const brief = await page.locator('#briefing .bi.mine').allTextContents();
  assert.match(brief[0], /Your portfolio is worth \$2,533/);
  assert.ok(brief.some((b) => /Before year end.*\$658 of unrealised losses across 1 holding/.test(b)), brief.join(' | '));
  assert.ok(brief.some((b) => /Concentration.*NVDA is 64%/.test(b)));
  // the whole page never names your holdings in a request
  const origin = new URL(base).origin;
  assert.deepEqual(requests.filter((u) => u.startsWith(origin) && /NVDA|AAPL/.test(u)), []);
  await page.screenshot({ path: `${OUT}/5-portfolio.png`, fullPage: true });
  // survives a reload
  await page.reload(); await page.waitForSelector('body[data-ready="1"]');
  await page.waitForFunction(() => document.querySelectorAll('table.pf tbody tr').length === 3);
  // removing a lot updates everything
  await page.locator('table.pf tbody tr').nth(2).locator('button.x').click();
  await page.waitForFunction(() => document.querySelectorAll('table.pf tbody tr').length === 2);
  // the code carries holdings to another browser
  const code = await page.locator('#code').inputValue();
  await context.close();
  const b = await open();
  await b.page.fill('#paste', code); await b.page.click('#import');
  await b.page.waitForFunction(() => document.querySelectorAll('table.pf tbody tr').length === 2);
  assert.match(await b.page.locator('#move-msg').textContent(), /and 2 holdings/);
  assert.deepEqual(errors, []);
  await b.context.close();
});

await check('signals: cards, then the explanation, then the companies; add to watchlist from there', async () => {
  const { context, page, errors } = await open();
  await page.locator('#sigcards .sigcard').first().waitFor();
  const titles = await page.locator('#sigcards .dial-name').allTextContents();
  assert.deepEqual(titles, ['Cash', 'Bonds', 'US stocks', 'Tech', 'International', 'Gold']);
  assert.equal(await page.locator('#sig-detail').isVisible(), false, 'layer 2 starts closed');
  await page.locator('.sigcard[data-sig="tech"]').click();
  const det = page.locator('#sig-detail');
  const text = await det.textContent();
  assert.match(text, /What the data shows.*What disciplined investors often consider.*The risk/s);
  assert.match(text, /not advice for your situation/);
  const chips = det.locator('details.grp[data-grp="chips"]');
  assert.equal(await chips.locator('table').isVisible(), false, 'layer 3 starts closed');
  await chips.locator('summary').click();
  assert.ok(await chips.locator('tbody tr').count() >= 3, 'chip companies listed');
  assert.match(await chips.locator('tbody').textContent(), /Still falling|Stabilising|Uptrend/);
  if (!LIVE) {
    // AMD is not on the default watchlist: add it from the board
    assert.equal(await page.locator('.card[data-tk="AMD"]').count(), 0);
    await chips.locator('button[data-watch="AMD"]').click();
    await page.waitForSelector('.card[data-tk="AMD"]');
    assert.equal(await det.locator('details.grp[data-grp="chips"]').evaluate((d) => d.open), true, 'the open group stays open');
    assert.match(await det.locator('details.grp[data-grp="chips"] tbody').textContent(), /watching/);
  }
  await page.locator('.sigcard[data-sig="intl"]').click();
  assert.match(await det.textContent(), /By region/);
  assert.ok(await det.locator('table.sig tbody tr').count() >= 2);
  await page.locator('.sigcard[data-sig="us"]').click();
  assert.match(await det.textContent(), /Far below their highs.*At or near their highs/s);
  await page.locator('#signals-panel').screenshot({ path: `${OUT}/6-signals.png` });
  await page.locator('.sigcard[data-sig="us"]').click();
  assert.equal(await det.isVisible(), false, 'second tap closes it');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('a ticker without price data says so instead of showing a number', async () => {
  const { context, page } = await open();
  await page.fill('#q', 'microsoft');
  await page.waitForSelector('#results button');
  assert.match(await page.locator('#results button').first().textContent(), /no price data/);
  await page.keyboard.press('Enter');
  await page.waitForSelector('.card[data-tk="MSFT"]');
  assert.match(await page.locator('.card[data-tk="MSFT"]').textContent(), /No price data/);
  assert.equal(await page.locator('.card[data-tk="MSFT"] .px').count(), 0);
  await context.close();
});

if (!LIVE) await check('"since your last visit" shows a move past the alert level', async () => {
  const { context, page } = await open();
  const chips = await page.locator('#alerts .chip').allTextContents();
  assert.ok(chips.some((c) => /NVDA \+6\.8%/.test(c)), `chips: ${chips}`);
  await context.close();
});

await check('the watchlist never leaves the device: no request names a watched ticker', async () => {
  const { context, page, requests } = await open();
  await page.fill('#q', 'intel');
  await page.waitForSelector('#results button');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.card[data-tk="INTC"]');
  await page.waitForTimeout(500);
  const origin = new URL(base).origin;
  const ours = requests.filter((u) => u.startsWith(origin)).map((u) => new URL(u).pathname + new URL(u).search);
  const leaks = ours.filter((u) => /NVDA|AAPL|INTC|SGOV/i.test(u));
  assert.deepEqual(leaks, [], `requests naming tickers: ${leaks}`);
  const foreign = requests.filter((u) => !u.startsWith(origin) && !/fonts\.(googleapis|gstatic)\.com/.test(u) && !u.startsWith('data:'));
  assert.deepEqual(foreign, [], 'no third-party requests');
  await context.close();
});

await check('watchlist code moves the list to another browser', async () => {
  const a = await open();
  await a.page.fill('#q', 'intel'); await a.page.waitForSelector('#results button'); await a.page.keyboard.press('Enter');
  await a.page.waitForSelector('.card[data-tk="INTC"]');
  const code = await a.page.locator('#code').inputValue();
  assert.match(code, /^TR1\./);
  await a.context.close();
  const b = await open();
  assert.equal(await b.page.locator('.card[data-tk="INTC"]').count(), 0, 'fresh browser starts without INTC');
  await b.page.fill('#paste', code); await b.page.click('#import');
  await b.page.waitForSelector('.card[data-tk="INTC"]');
  assert.match(await b.page.locator('#move-msg').textContent(), /Loaded \d+ tickers/);
  await b.context.close();
});

await check('calendar feed is a valid iCalendar file', async () => {
  const r = await fetch(base + 'data/calendar.ics');
  assert.equal(r.status, 200);
  const t = await r.text();
  assert.match(t, /^BEGIN:VCALENDAR/);
  assert.match(t, /BEGIN:VEVENT[\s\S]*DTSTART;VALUE=DATE:\d{8}[\s\S]*END:VEVENT/);
});

await check('phone width: no horizontal scroll, search works', async () => {
  const { context, page, errors } = await open({ ...devices['Pixel 7'] });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `page scrolls sideways by ${overflow}px`);
  await page.fill('#q', 'spy'); await page.waitForSelector('#results button');
  await page.screenshot({ path: `${OUT}/2-phone.png`, fullPage: false });
  assert.deepEqual(errors, []);
  await context.close();
});

await browser.close();
if (server) server.close();
console.log(`\n${results.length - failed}/${results.length} browser checks passed against ${base}`);
fs.writeFileSync(`${OUT}/e2e-results.txt`, results.join('\n') + '\n');
process.exit(failed ? 1 : 0);
