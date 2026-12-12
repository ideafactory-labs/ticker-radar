/* Ticker Radar — static page over data/*.json built by radar/build.py.
 * Your watchlist, watched IPOs and chosen indicators live in this browser (localStorage);
 * the page only downloads public data files and never sends anything about your list. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  // Published pages stamp this script and index.html with the same build id. If a browser
  // cache pairs a new page with an old script (or the reverse), reload once to fetch both.
  (function checkBuild() {
    const BUILD = '__BUILD__';
    const meta = document.querySelector('meta[name="build"]');
    const page = meta && meta.content;
    if (!page || BUILD.startsWith('__') || page === BUILD) return;
    try {
      if (sessionStorage.getItem('tr-reloaded') === page) return; // never loop
      sessionStorage.setItem('tr-reloaded', page);
    } catch (e) { return; }
    location.reload();
  })();
  const DAY = 86400000;
  // ?today=YYYY-MM-DD pins the date (tests only); everyone else gets the real date.
  const pinned = /^\d{4}-\d{2}-\d{2}$/.test(new URLSearchParams(location.search).get('today') || '') ? new URLSearchParams(location.search).get('today') : null;
  const today = pinned ? new Date(pinned + 'T00:00:00') : new Date(); today.setHours(0, 0, 0, 0);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const parseDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const fmtDate = (s) => parseDay(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const fmtDay = (s) => parseDay(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safe = (t) => t.toUpperCase().replace(/[^A-Z0-9-]/g, '-');
  const daysOld = (s) => Math.round((today - parseDay(s)) / DAY);

  async function getJSON(path) {
    try { const r = await fetch(path, { cache: 'no-cache' }); if (!r.ok) return null; return await r.json(); } catch (e) { return null; }
  }

  // ---------- state on this device ----------
  const KEY = 'ticker-radar.v1';
  const DEFAULT = { watch: [{ tk: 'NVDA', alert: 5 }, { tk: 'AAPL', alert: 5 }, { tk: 'SPY', alert: 3 }, { tk: 'SGOV', alert: 2 }], ipos: [], inds: null, lastVisit: null, seen: {}, holdings: [] };
  function load() { try { const s = JSON.parse(localStorage.getItem(KEY)); return s && Array.isArray(s.watch) ? Object.assign({}, DEFAULT, s) : null; } catch (e) { return null; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* storage blocked: page still works for this visit */ } }
  const state = load() || JSON.parse(JSON.stringify(DEFAULT));
  const firstVisit = !state.lastVisit;
  const prevVisit = state.lastVisit || iso(new Date(today - 3 * DAY));

  // ---------- data ----------
  const D = {};
  // Every priced ticker comes in one file, so the server never learns which ones you watch.
  let pricesP = null;
  function allPrices() { if (!pricesP) pricesP = getJSON('data/prices.json'); return pricesP; }
  async function loadPrice(tk) { const doc = await allPrices(); return doc && doc.data[tk] ? doc.data[tk] : null; }

  function srcLabel(doc) {
    if (!doc) return 'unavailable';
    const badge = doc.official ? '' : '<span class="badge unofficial">unofficial</span>';
    return `${esc(doc.source)}${badge} · as of ${esc(fmtDate(doc.as_of))}`;
  }
  function staleNote(el, doc, maxDays) {
    if (!el) return;
    if (!doc) { el.hidden = false; el.textContent = 'This source could not be loaded. It will retry on the next scheduled refresh.'; return; }
    const old = daysOld(doc.as_of);
    if (doc.stale || old > maxDays) {
      el.hidden = false;
      el.textContent = `Stale: the latest data is from ${fmtDay(doc.as_of)}${doc.stale ? ' (the source failed on the last refresh, so this is the previous copy)' : ''}.`;
    } else el.hidden = true;
  }

  // ---------- watchlist ----------
  function spark(vals) {
    if (!vals || vals.length < 2) return '';
    const w = 200, h = 40, min = Math.min(...vals), max = Math.max(...vals), span = Math.max(max - min, Math.abs(max) * 0.02, 1e-9);
    const pts = vals.map((v, i) => [(i / (vals.length - 1)) * (w - 4) + 2, h - 4 - ((v - min) / span) * (h - 8)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const color = vals[vals.length - 1] >= vals[0] ? 'var(--up)' : 'var(--down)';
    const last = pts[pts.length - 1];
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d} L ${w - 2} ${h} L 2 ${h} Z" fill="${color}" opacity="0.1"/><path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/><circle cx="${last[0]}" cy="${last[1]}" r="2.4" fill="${color}"/></svg>`;
  }
  const money = (v) => (v >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : v.toFixed(2));
  function nameOf(tk) { const r = (D.searchIndex || []).find((x) => x[0] === tk); return r ? r[1] : ''; }

  // ---------- the gist ----------
  const STATUS_WORD = { green: 'OK', amber: 'Watch', red: 'Alert' };
  const HISTORY_LABEL = { valuation: 'Stock market value as % of GDP', recession: '10-year minus 3-month Treasury yield (points)', credit: 'Financial conditions index (0 = average)', inflation: 'CPI inflation, % change from a year earlier', jobs: 'Unemployment rate (%)' };
  let openDial = null;
  function historyChart(dial, recessions) {
    const h = dial.history; if (!h || h.length < 3) return '';
    const W = 600, H = 220, L = 52, R = 10, T = 12, B = 30;
    const t = (d) => parseDay(d).getTime();
    const x0 = t(h[0][0]), x1 = t(h[h.length - 1][0]);
    const vals = h.map((p) => p[1]); let lo = Math.min(...vals), hi = Math.max(...vals);
    if (dial.key === 'recession' || dial.key === 'credit') { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
    const X = (d) => L + ((t(d) - x0) / (x1 - x0 || 1)) * (W - L - R), Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    let g = '';
    for (const [a, b] of recessions || []) { if (b < h[0][0] || a > h[h.length - 1][0]) continue; const xa = X(a < h[0][0] ? h[0][0] : a), xb = X(b); g += `<rect x="${xa.toFixed(1)}" y="${T}" width="${Math.max(1.5, xb - xa).toFixed(1)}" height="${H - T - B}" fill="var(--muted)" opacity="0.18"/>`; }
    for (let i = 0; i <= 3; i++) { const v = lo + ((hi - lo) * i) / 3; g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 7}" y="${Y(v) + 5}" text-anchor="end" font-size="15" fill="var(--muted)" font-family="var(--mono)">${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)}</text>`; }
    if (lo < 0 && hi > 0) g += `<line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--ink)" stroke-width="1" stroke-dasharray="3 3"/>`;
    const y0 = +h[0][0].slice(0, 4), y1 = +h[h.length - 1][0].slice(0, 4); const step = Math.max(1, Math.ceil((y1 - y0) / 6 / 5) * 5);
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) { const d = `${y}-01-01`; if (d >= h[0][0]) g += `<text x="${X(d)}" y="${H - 8}" text-anchor="middle" font-size="15" fill="var(--muted)" font-family="var(--mono)">${y}</text>`; }
    g += `<path d="${h.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(' ')}" fill="none" stroke="var(--accent)" stroke-width="1.8"/>`;
    const last = h[h.length - 1]; g += `<circle cx="${X(last[0])}" cy="${Y(last[1])}" r="3" fill="var(--accent)"/>`;
    return `<figure class="hist"><figcaption>${esc(HISTORY_LABEL[dial.key] || '')}${recessions && recessions.length ? ' · shaded: US recessions' : ''}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(HISTORY_LABEL[dial.key] || dial.name)} over time">${g}</svg></figure>`;
  }
  function renderGist() {
    const doc = D.gist; const box = $('gist-panel');
    if (!doc || !doc.data.dials.length) { box.hidden = true; return; }
    box.hidden = false;
    const g = doc.data;
    $('gist-summary').textContent = g.summary;
    $('src-gist').innerHTML = `as of ${esc(fmtDate(doc.as_of))}`;
    const ARROW = { up: '▲', down: '▼', flat: '■' };
    const moved = (d) => { const t = d.trend; if (!t) return ''; return `<span class="dial-move">${ARROW[t.dir]} ${t.prev ? (t.dir === 'flat' ? 'unchanged' : 'from ' + esc(t.prev)) : (t.dir === 'up' ? 'rising' : t.dir === 'down' ? 'falling' : 'flat')}</span>`; };
    $('dials').innerHTML = g.dials.map((d) => `<button type="button" class="dial ${esc(d.status)}${openDial === d.key ? ' open' : ''}" data-dial="${esc(d.key)}" aria-expanded="${openDial === d.key}" aria-controls="dial-detail">
        <span class="dial-name">${esc(d.name)}</span>
        <span class="dial-value">${esc(d.value)}</span>${d.sub ? `<span class="dial-sub">${esc(d.sub)}</span>` : ''}
        ${moved(d)}
        <span class="dial-foot"><span class="dial-status"><i></i>${STATUS_WORD[d.status]}</span><span class="dial-more">${openDial === d.key ? 'Close ×' : 'Explain ›'}</span></span></button>`).join('');
    const det = $('dial-detail'); const d = g.dials.find((x) => x.key === openDial);
    if (!d) { det.hidden = true; det.textContent = ''; }
    else {
      det.hidden = false;
      const t = d.trend;
      const recent = t && t.recent && t.recent.length ? `<div class="recent num">${t.recent.map((r) => `<span><small>${esc(r[0])}</small>${esc(r[1])}</span>`).join('')}</div>` : '';
      det.innerHTML = `<h3>${esc(d.name)} <span class="dial-status ${esc(d.status)}"><i></i>${STATUS_WORD[d.status]}</span></h3>
        <p class="lead">${esc(d.headline)}</p>
        ${d.help ? `<div class="explain"><p><strong>What this is.</strong> ${esc(d.help.what)}</p><p><strong>Why it matters.</strong> ${esc(d.help.why)}</p></div>` : ''}
        ${t ? `<div class="trendbox"><div class="eyebrow">Direction${d.trend_of ? ' · ' + esc(d.trend_of) : ''}</div><p>${esc(t.text)}</p>${recent}</div>` : ''}
        <div class="parts">${d.parts.map((p, i) => `<div class="part"><span class="part-label">${esc(p.label)}${p.help ? ` <button type="button" class="q" data-q="q-${esc(d.key)}-${i}" aria-expanded="false" aria-label="What is ${esc(p.label)}?">?</button>` : ''}</span><span class="part-value num">${esc(p.value)}</span>${p.note ? `<span class="part-note">${esc(p.note)}</span>` : ''}${p.help ? `<span class="helpbox" id="q-${esc(d.key)}-${i}" hidden>${esc(p.help)}</span>` : ''}</div>`).join('')}</div>
        ${historyChart(d, g.recessions)}
        <p class="rule"><strong>How this is judged.</strong> ${esc(d.rule)}</p>
        <p class="src">Data through ${esc(fmtDate(d.as_of))}. A dial describes where things stand; it is not a forecast or advice.</p>`;
    }
    const miss = Object.keys(g.missing || {});
    $('gist-missing').hidden = !miss.length;
    if (miss.length) $('gist-missing').textContent = 'Not available on this refresh: ' + miss.join(', ') + '.';
  }
  $('dials').addEventListener('click', (e) => { const b = e.target.closest('[data-dial]'); if (!b) return; openDial = openDial === b.dataset.dial ? null : b.dataset.dial; renderGist(); if (openDial) $('dial-detail').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('button.q'); if (!b) return;
    const box = document.getElementById(b.dataset.q); if (!box) return;
    box.hidden = !box.hidden; b.setAttribute('aria-expanded', String(!box.hidden));
  });


  // ---------- signals board: cards -> explanation -> the stocks behind it ----------
  let openSignal = null;
  const STATE_LABEL = { falling: 'Still falling', stabilising: 'Stabilising', uptrend: 'Uptrend' };
  const stateTag = (st) => (st ? `<span class="tag st-${esc(st)}">${STATE_LABEL[st]}</span>` : '');
  function stockTable(rows, opts = {}) {
    if (!rows.length) return '<p class="muted">None right now.</p>';
    const watching = (tk) => state.watch.some((w) => w.tk === tk);
    return `<div class="scroll"><table class="sig"><thead><tr><th>${opts.first || 'Company'}</th><th>Price</th><th>1m</th><th class="wide">3m</th><th>From high</th><th>Trend</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr>
      <td><strong>${esc(r.label || r.ticker)}</strong><small>${esc(r.label ? (r.note ? r.note + ' · ' : '') + r.ticker : r.name || '')}</small></td>
      <td>$${money(r.close)}</td><td>${pctSpan(r.chg_1m, 0)}</td><td class="wide">${pctSpan(r.chg_3m, 0)}</td><td>${pctSpan(r.from_high, 0)}</td>
      <td style="font-family:var(--body)">${stateTag(r.state)}</td>
      <td>${watching(r.ticker) ? '<span class="muted">watching</span>' : `<button type="button" class="mini" data-watch="${esc(r.ticker)}" aria-label="Add ${esc(r.ticker)} to your watchlist">+ Watch</button>`}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function signalDrill(c, d) {
    if (c.key === 'tech') {
      return `<div class="eyebrow">Inside tech · tap an area for its companies</div>` + d.tech.map((g) => `<details class="grp" data-grp="${esc(g.key)}">
        <summary><span class="grp-name">${esc(g.name)}</span>${stateTag(g.state)}<span class="grp-stat num">${g.above_50d} of ${g.count} above 50-day avg</span><span class="grp-stat num">typical ${pctSpan(g.median.from_high, 0)} from high</span></summary>
        <p class="src">${esc(g.what)} Typical stock: ${pctSpan(g.median.chg_1m, 0)} in a month, ${pctSpan(g.median.chg_ytd, 0)} this year.</p>${stockTable(g.members)}</details>`).join('')
        + `<p class="rule"><strong>How to read “Trend”.</strong> Still falling: the price is below its 50-day average. Stabilising: back above the 50-day average but still below the 200-day. Uptrend: above both. An area’s label needs most of its companies to agree.</p>`;
    }
    if (c.key === 'us') {
      const sc = d.scan;
      return `<details class="grp"><summary><span class="grp-name">Far below their highs</span><span class="grp-stat num">${sc.dips.length} of ${sc.counted} large companies · 30% or more down</span></summary>${stockTable(sc.dips)}</details>
        <details class="grp"><summary><span class="grp-name">At or near their highs</span><span class="grp-stat num">${sc.highs.length} within 3% of the 52-week high</span></summary>${stockTable(sc.highs)}</details>
        <p class="rule">A list of what has moved, for awareness. A large fall is not by itself a reason to buy: most of these are still falling.</p>`;
    }
    if (c.key === 'intl' && d.international) {
      const i = d.international;
      return `<div class="eyebrow">By region · one fund per market</div>${stockTable(i.rows, { first: 'Market' })}
        ${i.dollar ? `<p class="src">US dollar index: ${pctSpan(i.dollar.chg_3m)} in three months${i.dollar.chg_1y != null ? `, ${pctSpan(i.dollar.chg_1y)} in a year` : ''} (FRED, as of ${esc(fmtDate(i.dollar.as_of))}). When the dollar falls, foreign holdings are worth more in dollars.</p>` : ''}`;
    }
    return '';
  }
  function renderSignals() {
    const doc = D.signals; const box = $('signals-panel');
    if (!doc || !doc.data.cards.length) { box.hidden = true; return; }
    box.hidden = false;
    const d = doc.data;
    $('src-signals').textContent = 'as of ' + fmtDate(doc.as_of);
    $('sigcards').innerHTML = d.cards.map((c) => `<button type="button" class="sigcard ${esc(c.tone)}${openSignal === c.key ? ' open' : ''}" data-sig="${esc(c.key)}" aria-expanded="${openSignal === c.key}" aria-controls="sig-detail">
      <span class="dial-name">${esc(c.title)}</span><span class="sig-head">${esc(c.headline)}</span><span class="dial-more">${openSignal === c.key ? 'Close ×' : 'What to know ›'}</span></button>`).join('');
    const det = $('sig-detail'); const c = d.cards.find((x) => x.key === openSignal);
    if (!c) { det.hidden = true; det.textContent = ''; return; }
    det.hidden = false;
    det.innerHTML = `<h3>${esc(c.title)}</h3>
      <div class="three">
        <div><div class="eyebrow">What the data shows</div><p>${esc(c.shows)}</p></div>
        <div><div class="eyebrow">What disciplined investors often consider</div><p>${esc(c.consider)}</p></div>
        <div><div class="eyebrow">The risk</div><p>${esc(c.risk)}</p></div>
      </div>${signalDrill(c, d)}
      <p class="src">General information built by fixed rules from the numbers on this page. It is not advice for your situation.</p>`;
  }
  $('sigcards').addEventListener('click', (e) => { const b = e.target.closest('[data-sig]'); if (!b) return; openSignal = openSignal === b.dataset.sig ? null : b.dataset.sig; renderSignals(); if (openSignal) $('sig-detail').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
  $('sig-detail').addEventListener('click', (e) => {
    const b = e.target.closest('[data-watch]'); if (!b) return;
    const tk = b.dataset.watch;
    if (!state.watch.some((w) => w.tk === tk)) state.watch.unshift({ tk, alert: 5 });
    save(); const open = [...$('sig-detail').querySelectorAll('details[open]')].map((x) => x.querySelector('.grp-name').textContent);
    renderSignals(); $('sig-detail').querySelectorAll('details').forEach((x) => { if (open.includes(x.querySelector('.grp-name').textContent)) x.open = true; });
    renderCards(); renderAlerts(); renderCode(); renderBriefing();
  });

  // ---------- signals ----------
  const sign = (v, d = 1) => (v > 0 ? '+' : '') + v.toFixed(d) + '%';
  const pctSpan = (v, d = 1) => (v == null ? '<span class="muted">n/a</span>' : `<span class="${v > 0 ? 'up' : v < 0 ? 'down' : 'muted'}">${sign(v, d)}</span>`);
  // The one thing most worth knowing about this ticker right now, in priority order.
  function headline(p) {
    if (p.cross === 'death') return { cls: 'bad', text: 'Death cross', tip: 'The 50-day average fell below the 200-day average in the last two weeks. Often read as a weakening trend.' };
    if (p.cross === 'golden') return { cls: 'good', text: 'Golden cross', tip: 'The 50-day average rose above the 200-day average in the last two weeks. Often read as a strengthening trend.' };
    if (p.week_z != null && Math.abs(p.week_z) >= 2) return { cls: p.week_z > 0 ? 'good' : 'bad', text: `Unusual week (${sign(p.chg_1w)})`, tip: 'This week’s move is more than 2 standard deviations from this stock’s normal weekly move over the past year.' };
    if (p.from_high != null && p.from_high <= -20) return { cls: 'bad', text: `${Math.abs(p.from_high).toFixed(0)}% below 52-week high`, tip: 'A fall of 20% or more from the high is the usual definition of a bear market for a stock.' };
    if (p.from_high != null && p.from_high >= -2) return { cls: 'good', text: 'Near 52-week high', tip: 'Within 2% of its highest close in the past year.' };
    if (p.from_low != null && p.from_low <= 3) return { cls: 'bad', text: 'Near 52-week low', tip: 'Within 3% of its lowest close in the past year.' };
    if (p.vs_ma200 != null) return p.vs_ma200 >= 0
      ? { cls: 'good', text: 'Uptrend', tip: 'Trading above its 200-day average, a common long-term trend line.' }
      : { cls: 'bad', text: 'Downtrend', tip: 'Trading below its 200-day average, a common long-term trend line.' };
    return null;
  }
  function signalsBlock(p) {
    if (p.chg_1w == null && p.from_high == null) return '';
    const h = headline(p);
    const rows = [
      ['3 months', pctSpan(p.chg_3m)], ['vs S&P 500, 3 months', p.rel_3m == null ? '<span class="muted">n/a</span>' : `<span class="${p.rel_3m >= 0 ? 'up' : 'down'}">${p.rel_3m > 0 ? '+' : ''}${p.rel_3m.toFixed(1)} pts</span>`],
      ['From 52-week high', pctSpan(p.from_high)], ['From 52-week low', pctSpan(p.from_low)],
      ['vs 50-day average', pctSpan(p.vs_ma50)], ['vs 200-day average', pctSpan(p.vs_ma200)],
    ].map((r) => `<div class="row"><span>${r[0]}</span><span class="num">${r[1]}</span></div>`).join('');
    return `<div class="periods num"><span>1w ${pctSpan(p.chg_1w)}</span><span>1m ${pctSpan(p.chg_1m)}</span><span>YTD ${pctSpan(p.chg_ytd)}</span></div>
      ${h ? `<div class="signal ${h.cls}" title="${esc(h.tip)}">${esc(h.text)}</div>` : ''}
      <details class="more"><summary>More signals</summary>${h ? `<p class="tip">${esc(h.tip)}</p>` : ''}${rows}</details>`;
  }

  function renderGlance() {
    const doc = D.glance; const box = $('glance-panel');
    if (!doc || !doc.data.length) { box.hidden = true; return; }
    box.hidden = false;
    $('src-glance').innerHTML = srcLabel(doc);
    $('glance').innerHTML = `<thead><tr><th>Market</th><th>Fund price</th><th>Day</th><th class="wide">1m</th><th>YTD</th><th>Trend</th></tr></thead><tbody>${doc.data.map((g) => {
      const trend = g.vs_ma200 == null ? '<span class="muted">n/a</span>' : (g.vs_ma200 >= 0 ? '<span class="up" aria-label="uptrend">▲</span>' : '<span class="down" aria-label="downtrend">▼</span>');
      return `<tr><td><strong>${esc(g.label)}</strong><small>${esc(g.note ? g.note + ' · ' : '')}${esc(g.ticker)}</small></td><td>$${money(g.close)}</td><td>${pctSpan(g.change_pct)}</td><td class="wide">${pctSpan(g.chg_1m)}</td><td>${pctSpan(g.chg_ytd)}</td><td style="font-family:var(--body)" title="Above or below its 200-day average">${trend}</td></tr>`;
    }).join('')}</tbody>`;
  }

  async function renderCards() {
    const el = $('cards');
    if (!state.watch.length) { el.innerHTML = '<div class="empty">Your watchlist is empty. Search above to add a stock or ETF.</div>'; return; }
    const docs = await Promise.all(state.watch.map((w) => loadPrice(w.tk)));
    el.textContent = '';
    state.watch.forEach((w, idx) => {
      const p = docs[idx];
      const card = document.createElement('article'); card.className = 'card'; card.dataset.tk = w.tk;
      const x = `<button class="x" data-rm="${idx}" aria-label="Remove ${esc(w.tk)}">✕</button>`;
      const nm = nameOf(w.tk);
      if (!p) {
        card.innerHTML = `${x}<div class="row"><span class="tk">${esc(w.tk)}</span></div><div class="name">${esc(nm)}</div><div class="nodata">No price data yet. This ticker is outside the priced universe, or its source had no data today.</div>`;
      } else {
        const chg = p.change_pct; const stale = daysOld(p.as_of) > 4;
        if (Math.abs(chg) >= w.alert) card.classList.add('moved');
        if (stale) card.classList.add('stale');
        const pos = ((p.close - p.low_52w) / ((p.high_52w - p.low_52w) || 1)) * 100;
        const opts = [2, 3, 5, 8, 10].map((v) => `<option value="${v}"${v === w.alert ? ' selected' : ''}>±${v}%</option>`).join('');
        card.innerHTML = `${x}<div class="row"><span class="tk">${esc(w.tk)}</span><span class="chg ${chg >= 0 ? 'up' : 'down'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span></div>
          <div class="name" title="${esc(nm)}">${esc(nm)}</div>
          <div class="px">$${money(p.close)}</div>
          ${spark(p.spark)}
          ${signalsBlock(p)}
          <div class="range"><div class="bar"><i style="left:calc(${Math.max(0, Math.min(100, pos)).toFixed(1)}% - 1px)"></i></div><div class="row"><span class="num">52w $${money(p.low_52w)}</span><span class="num">$${money(p.high_52w)}</span></div></div>
          <div class="row"><label class="thresh">Alert at <select id="al-${esc(safe(w.tk))}" data-al="${idx}" aria-label="Alert threshold for ${esc(w.tk)}">${opts}</select></label><span class="asof">${stale ? 'Stale · ' : ''}${esc(fmtDate(p.as_of))} · ${esc(p.source)}</span></div>`;
      }
      el.append(card);
    });
  }
  $('cards').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (!b) return; state.watch.splice(+b.dataset.rm, 1); save(); renderCards(); renderAlerts(); renderCode(); });
  $('cards').addEventListener('change', (e) => { const s = e.target.closest('[data-al]'); if (!s) return; state.watch[+s.dataset.al].alert = +s.value; save(); renderCards(); renderAlerts(); renderCode(); });

  // ---------- search ----------
  const q = $('q'), res = $('results');
  let active = 0, matches = [];
  async function ensureIndex() {
    if (D.searchIndex) return D.searchIndex;
    const doc = await getJSON('data/search.json');
    D.searchIndex = doc ? doc.data : [];
    const pr = await allPrices();
    D.priced = new Set(pr ? Object.keys(pr.data) : []);
    return D.searchIndex;
  }
  function search(text) {
    const t = text.trim().toLowerCase(); if (!t) return [];
    const out = [];
    for (const r of D.searchIndex || []) {
      const tk = r[0].toLowerCase(), nm = r[1].toLowerCase();
      const score = tk === t ? 0 : tk.startsWith(t) ? 1 : nm.startsWith(t) ? 2 : (' ' + nm).includes(' ' + t) ? 3 : nm.includes(t) ? 4 : 9;
      if (score < 9) out.push([score + (D.priced && D.priced.has(r[0]) ? 0 : 0.5), r]);
    }
    return out.sort((a, b) => a[0] - b[0] || a[1][0].length - b[1][0].length).slice(0, 8).map((m) => m[1]);
  }
  async function showResults() {
    await ensureIndex();
    matches = search(q.value); res.textContent = '';
    if (!matches.length) { res.hidden = !q.value.trim(); if (q.value.trim()) res.innerHTML = '<div style="padding:10px 12px" class="muted">No US-listed ticker or ETF matches.</div>'; return; }
    matches.forEach((m, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'option'); b.className = i === active ? 'active' : '';
      const have = state.watch.some((w) => w.tk === m[0]);
      const tag = have ? 'On your list' : (D.priced && !D.priced.has(m[0]) ? 'no price data' : m[2]);
      b.innerHTML = `<span class="tk">${esc(m[0])}</span><span>${esc(m[1])}</span><span class="tag">${esc(tag)}</span>`;
      b.addEventListener('click', () => add(m[0])); res.append(b);
    });
    res.hidden = false;
  }
  function add(tk) {
    if (!state.watch.some((w) => w.tk === tk)) state.watch.unshift({ tk, alert: 5 });
    save(); q.value = ''; res.hidden = true; active = 0; renderCards(); renderAlerts(); renderCode(); q.focus();
  }
  q.addEventListener('focus', ensureIndex, { once: true });
  q.addEventListener('input', () => { active = 0; showResults(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(active + 1, matches.length - 1); showResults(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(active - 1, 0); showResults(); e.preventDefault(); }
    else if (e.key === 'Enter' && matches[active]) { add(matches[active][0]); e.preventDefault(); }
    else if (e.key === 'Escape') { res.hidden = true; }
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search')) res.hidden = true; });

  // ---------- since your last visit ----------
  async function renderAlerts() {
    const el = $('alerts'); el.textContent = '';
    const items = [];
    const docs = await Promise.all(state.watch.map((w) => loadPrice(w.tk)));
    state.watch.forEach((w, i) => {
      const p = docs[i];
      if (p && p.as_of > prevVisit.slice(0, 10) && Math.abs(p.change_pct) >= w.alert) {
        items.push({ hot: true, cls: p.change_pct > 0 ? 'up' : 'down', text: `${w.tk} ${p.change_pct > 0 ? '+' : ''}${p.change_pct.toFixed(1)}% on ${fmtDate(p.as_of)} (your alert: ±${w.alert}%)` });
      }
    });
    state.watch.forEach((w, i) => {
      const p = docs[i]; if (!p || p.as_of <= prevVisit.slice(0, 10)) return;
      if (p.cross) items.push({ hot: true, cls: p.cross === 'golden' ? 'up' : 'down', text: `${w.tk}: ${p.cross} cross (50-day vs 200-day average)` });
      else if (p.week_z != null && Math.abs(p.week_z) >= 2.5 && Math.abs(p.change_pct) < w.alert) items.push({ hot: true, cls: p.week_z > 0 ? 'up' : 'down', text: `${w.tk}: unusual week, ${sign(p.chg_1w)}` });
    });
    for (const ipo of (D.ipos && D.ipos.data) || []) {
      if (!state.ipos.includes(ipoKey(ipo))) continue;
      for (const s of ipo.steps || []) {
        if (s.date > prevVisit && s.date <= iso(today)) items.push({ hot: true, text: `${ipo.name}: ${s.label.toLowerCase()} ${fmtDate(s.date)}` });
        const d = (parseDay(s.date) - today) / DAY;
        if (s.key === 'lockup' && d >= 0 && d <= 7) items.push({ hot: true, text: `${ipo.name}: lock-up ends in ${Math.round(d)} days (est.)` });
      }
    }
    if (D.bills && D.bills.data) {
      const b = D.bills.data.find((r) => r.label === '13-week bill');
      if (b && b.w1 != null && Math.abs(b.yield - b.w1) >= 0.15) items.push({ hot: true, text: `13-week bill ${b.yield > b.w1 ? '+' : ''}${Math.round((b.yield - b.w1) * 100)} bp in a week` });
    }
    if (!items.length) items.push({ text: firstVisit ? 'Welcome. Moves past your alert levels and IPO milestones you watch will show up here.' : 'Nothing crossed your alert levels.' });
    items.forEach((it) => { const c = document.createElement('span'); c.className = 'chip' + (it.hot ? ' hot' : ''); const d = document.createElement('span'); d.className = 'dot ' + (it.cls || ''); c.append(d, document.createTextNode(it.text)); el.append(c); });
    $('lastvisit').textContent = firstVisit ? 'First visit on this device' : 'Last visit ' + fmtDay(prevVisit);
  }

  // ---------- rates ----------
  function bp(a, b) { if (a == null || b == null) return '<span class="muted">—</span>'; const v = Math.round((a - b) * 100); return `<span class="${v > 0 ? 'up' : v < 0 ? 'down' : 'muted'}">${v > 0 ? '+' : ''}${v} bp</span>`; }
  function renderRates() {
    const bills = D.bills, curve = D.curve, auc = D.auctions;
    $('src-rates').innerHTML = srcLabel(bills);
    const b3 = bills && bills.data.find((r) => r.label === '13-week bill');
    const t10 = curve && curve.data.find((c) => c.tenor === '10 Yr');
    const m3 = curve && curve.data.find((c) => c.tenor === '3 Mo');
    const stats = [];
    if (b3) stats.push(['3-month T-bill', b3.yield.toFixed(2) + '%', b3.m1 != null ? bp(b3.yield, b3.m1) + ' in a month' : '']);
    if (t10) stats.push(['10-year Treasury', t10.now.toFixed(2) + '%', t10.m1 != null ? bp(t10.now, t10.m1) + ' in a month' : '']);
    if (t10 && m3) { const sp = t10.now - m3.now; stats.push(['Yield curve', sp < 0 ? 'Inverted' : 'Normal', `10-year is ${Math.abs(sp).toFixed(2)} pts ${sp < 0 ? 'below' : 'above'} 3-month`]); }
    const nextAuc = auc && auc.data.find((a) => a.status === 'Upcoming');
    $('rates-summary').innerHTML = stats.map((x) => `<div class="stat"><span class="stat-label">${x[0]}</span><span class="stat-value num">${x[1]}</span><span class="stat-note">${x[2]}</span></div>`).join('')
      + (nextAuc ? `<div class="stat"><span class="stat-label">Next bill auction</span><span class="stat-value">${esc(fmtDate(nextAuc.auction_date))}</span><span class="stat-note">${esc(nextAuc.security)}</span></div>` : '');
    staleNote($('stale-rates'), bills, 4);
    if (bills) {
      const extra = curve ? curve.data.filter((c) => c.tenor === '2 Yr' || c.tenor === '10 Yr').map((c) => ({ label: c.tenor.replace(' Yr', '-year note'), yield: c.now, w1: null, m1: c.m1 })) : [];
      const rows = bills.data.concat(extra).map((r) => `<tr><td>${esc(r.label)}</td><td>${r.yield.toFixed(2)}%</td><td>${bp(r.yield, r.w1)}</td><td>${bp(r.yield, r.m1)}</td></tr>`).join('');
      $('bills').innerHTML = `<thead><tr><th>Maturity</th><th>Yield</th><th>1 week</th><th>1 month</th></tr></thead><tbody>${rows}</tbody>`;
    } else $('bills').innerHTML = '<tbody><tr><td>Bill rates unavailable right now.</td></tr></tbody>';
    if (curve && curve.data.length > 1) {
      const pts = curve.data.filter((p) => p.now != null);
      const vals = pts.flatMap((p) => [p.now, p.m1]).filter((v) => v != null);
      const ymin = Math.floor((Math.min(...vals) - 0.05) * 10) / 10, ymax = Math.ceil((Math.max(...vals) + 0.05) * 10) / 10;
      const W = 320, H = 170, L = 34, R = 10, T = 12, B = 26;
      const X = (i) => L + (i / (pts.length - 1)) * (W - L - R), Y = (v) => T + (1 - (v - ymin) / (ymax - ymin || 1)) * (H - T - B);
      let g = '';
      const step = (ymax - ymin) > 1.2 ? 0.5 : 0.2;
      for (let v = Math.ceil(ymin / step) * step; v <= ymax + 1e-9; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="var(--muted)" font-family="var(--mono)">${v.toFixed(1)}</text>`;
      pts.forEach((p, i) => { g += `<text x="${X(i)}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="var(--muted)" font-family="var(--mono)">${esc(p.tenor.replace(' Mo', 'm').replace(' Yr', 'y'))}</text>`; });
      const line = (k) => pts.map((p, i) => (p[k] == null ? '' : (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p[k]).toFixed(1))).join(' ');
      if (pts.every((p) => p.m1 != null)) g += `<path d="${line('m1')}" fill="none" stroke="var(--muted)" stroke-width="1.4" stroke-dasharray="4 3"/>`;
      g += `<path d="${line('now')}" fill="none" stroke="var(--accent)" stroke-width="2"/>`;
      pts.forEach((p, i) => { g += `<circle cx="${X(i)}" cy="${Y(p.now)}" r="2.6" fill="var(--accent)"/>`; });
      g += `<text x="${W - R}" y="${T + 4}" text-anchor="end" font-size="10" fill="var(--accent)">${esc(fmtDate(curve.as_of))}</text><text x="${W - R}" y="${T + 16}" text-anchor="end" font-size="10" fill="var(--muted)">a month earlier</text>`;
      $('curve').innerHTML = g;
    }
    $('src-auctions').innerHTML = auc ? '· ' + srcLabel(auc) : '';
    if (auc && auc.data.length) {
      $('auctions').innerHTML = `<thead><tr><th>Security</th><th>Auction</th><th>Status</th><th>High rate</th></tr></thead><tbody>${auc.data.map((a) => `<tr><td>${esc(a.security)}</td><td>${esc(fmtDate(a.auction_date))}</td><td style="font-family:var(--body)">${esc(a.status)}</td><td>${a.high_rate != null ? a.high_rate.toFixed(3) + '%' : '—'}</td></tr>`).join('')}</tbody>`;
    } else $('auctions').innerHTML = '<tbody><tr><td>Auction data unavailable right now.</td></tr></tbody>';
  }

  // ---------- IPOs ----------
  const ipoKey = (p) => (p.ticker || p.name).toUpperCase();
  function renderIpos() {
    const doc = D.ipos; const el = $('ipos'); el.textContent = '';
    $('src-ipos').innerHTML = srcLabel(doc) + ' · dates in italics are estimated';
    staleNote($('stale-ipos'), doc, 3);
    if (!doc || !doc.data.length) { el.innerHTML = '<div class="empty">No IPO data right now.</div>'; }
    else {
      const t = iso(today);
      const relevant = doc.data.filter((p) => p.status !== 'priced' || state.ipos.includes(ipoKey(p)) || (p.trade_date && daysOld(p.trade_date) <= 45) || (p.steps || []).some((s) => s.key === 'lockup' && s.date >= t && daysOld(s.date) >= -30));
      relevant.sort((a, b) => (state.ipos.includes(ipoKey(b)) - state.ipos.includes(ipoKey(a))) || ((b.trade_date || b.filed_date || '') > (a.trade_date || a.filed_date || '') ? 1 : -1));
      relevant.slice(0, 15).forEach((p) => {
        const w = state.ipos.includes(ipoKey(p)); const box = document.createElement('article'); box.className = 'ipo' + (w ? ' watched' : '');
        let nextMarked = false;
        const steps = (p.steps || []).map((s) => { const done = s.date <= t; let cls = done ? 'done' : ''; if (!done && !nextMarked) { cls = 'next'; nextMarked = true; }
          return `<div class="step ${cls}"><b>${esc(s.label)}</b><span class="${s.est ? 'est' : ''}">${esc(fmtDate(s.date))}${s.est ? ' est.' : ''}</span></div>`; }).join('');
        const meta = [p.exchange, p.price ? '$' + p.price : null, p.deal_size, p.status].filter(Boolean).map(esc).join(' · ');
        box.innerHTML = `<div class="ipo-head">${p.ticker ? `<span class="tk">${esc(p.ticker)}</span>` : ''}<strong>${esc(p.name)}</strong><span class="meta">${meta}</span><button class="star" data-ipo="${esc(ipoKey(p))}" aria-pressed="${w}">${w ? '★ Watching' : '☆ Watch'}</button></div>${steps ? `<div class="timeline">${steps}</div>` : ''}`;
        el.append(box);
      });
    }
    const f = D.filings;
    if (f && f.data.length) $('filings').innerHTML = `<thead><tr><th>Company</th><th>Form</th><th>Filed</th></tr></thead><tbody>${f.data.slice(0, 25).map((x) => `<tr><td><a href="${esc(x.url)}" rel="noopener">${esc(x.company)}</a></td><td>${esc(x.form)}</td><td>${esc(fmtDate(x.filed))}</td></tr>`).join('')}</tbody>`;
    else $('filings-box').hidden = true;
  }
  $('ipos').addEventListener('click', (e) => { const b = e.target.closest('[data-ipo]'); if (!b) return; const k = b.dataset.ipo; state.ipos = state.ipos.includes(k) ? state.ipos.filter((x) => x !== k) : state.ipos.concat(k); save(); renderIpos(); renderAlerts(); renderCode(); });

  // ---------- indicators ----------
  function fmtInd(v, unit) {
    if (unit === '%') return v.toFixed(1) + '%';
    if (unit === 'pp') return (v > 0 ? '+' : '') + v.toFixed(2);
    if (unit === 'k') return (v > 0 && v < 5000 ? '' : '') + Math.round(v).toLocaleString() + 'k';
    return v.toFixed(1);
  }
  function renderInds() {
    const doc = D.indicators; const el = $('inds'); el.textContent = '';
    $('src-ind').innerHTML = srcLabel(doc);
    staleNote($('stale-ind'), doc, 45);
    const cat = doc ? doc.data : {};
    const chosen = state.inds || Object.keys(cat).filter((k) => cat[k].default);
    chosen.filter((k) => cat[k]).forEach((k) => {
      const c = cat[k]; const d = document.createElement('div'); d.className = 'ind';
      const vals = c.history.map((h) => h[1]);
      d.innerHTML = `<span class="label">${esc(c.label)}</span><span class="val">${esc(fmtInd(c.latest, c.unit))}</span><span class="prev">prev ${esc(fmtInd(c.previous, c.unit))} · ${esc(fmtDate(c.latest_date))}</span>${spark(vals)}`;
      el.append(d);
    });
    if (!el.children.length) el.innerHTML = doc ? '<div class="empty">No indicators chosen. Open "Choose indicators" below.</div>' : '<div class="empty">Indicator data unavailable right now.</div>';
    const cl = $('catlist'); cl.textContent = '';
    Object.keys(cat).forEach((k) => {
      const l = document.createElement('label'); const cb = document.createElement('input'); cb.type = 'checkbox'; cb.id = 'ind-' + k; cb.checked = chosen.includes(k);
      cb.addEventListener('change', () => { const cur = state.inds || chosen.slice(); state.inds = cb.checked ? cur.concat(k) : cur.filter((x) => x !== k); save(); renderInds(); renderCode(); });
      l.append(cb, document.createTextNode(cat[k].label)); cl.append(l);
    });
  }

  // ---------- calendar ----------
  function renderCal() {
    const doc = D.calendar; const el = $('cal');
    const t = iso(today), end = iso(new Date(today.getTime() + 30 * DAY));
    const ev = doc ? doc.data.filter((e) => e.date >= t && e.date <= end) : [];
    el.innerHTML = ev.length ? ev.map((e) => `<div class="cal-row"><span class="cal-date">${esc(fmtDay(e.date))}</span><span>${esc(e.title)}</span><span class="kind ${esc(e.kind)}">${e.kind === 'fed' ? 'Fed' : e.kind === 'ipo' ? 'IPO' : e.kind === 'auction' ? 'Auction' : 'Data'}</span></div>`).join('')
      : '<div class="empty">No key dates found for the next 30 days.</div>';
    if (doc && doc.notes) $('src-cal').textContent = 'Fed dates: ' + doc.notes.fomc + ' · Release dates: ' + doc.notes.bls;
  }


  // ---------- portfolio and tax maths (pure; exposed for tests) ----------
  // US rules, simplified and stated on the page: a holding is long-term when sold more than
  // one year after purchase (the holding period starts the day after you buy); selling at a
  // loss and buying the same security within 30 days before or after is a "wash sale" and the
  // loss can't be claimed yet; up to $3,000 a year of net losses can offset ordinary income.
  const M = {
    longTermDate(buy) {
      const [y, m, d] = buy.split('-').map(Number);
      const anniv = new Date(y + 1, m - 1, d);
      if (anniv.getMonth() !== m - 1) anniv.setDate(0); // Feb 29 bought -> Feb 28 anniversary
      anniv.setDate(anniv.getDate() + 1);
      return iso(anniv);
    },
    isLongTerm(buy, todayIso) { return todayIso >= M.longTermDate(buy); },
    daysBetween(a, b) { return Math.round((parseDay(b) - parseDay(a)) / DAY); },
    lot(h, price, todayIso) {
      const cost = h.shares * h.cost;
      const out = { ...h, costBasis: cost, price: null, value: null, gain: null, gainPct: null, ltDate: M.longTermDate(h.date) };
      out.term = M.isLongTerm(h.date, todayIso) ? 'long' : 'short';
      out.daysToLong = out.term === 'long' ? 0 : M.daysBetween(todayIso, out.ltDate);
      if (price) {
        out.price = price.close; out.value = h.shares * price.close; out.gain = out.value - cost;
        out.gainPct = cost > 0 ? (out.gain / cost) * 100 : null;
        out.weekAgo = price.chg_1w != null ? out.value / (1 + price.chg_1w / 100) : null;
      }
      return out;
    },
    // Another purchase of the same ticker within 30 days of today: selling this lot at a loss
    // now would be a wash sale for those shares.
    washSaleRisk(holdings, tk, todayIso) {
      return holdings.some((h) => h.tk === tk && h.date <= todayIso && M.daysBetween(h.date, todayIso) <= 30);
    },
    assetClass(tk, exch) {
      if (['SGOV', 'BIL', 'SHV', 'USFR', 'TFLO'].includes(tk)) return 'Cash-like';
      if (['AGG', 'BND', 'TLT', 'IEF', 'SHY', 'TIP', 'LQD', 'HYG', 'VCIT', 'MUB'].includes(tk)) return 'Bonds';
      if (['GLD', 'IAU', 'SLV', 'GLDM'].includes(tk)) return 'Gold & metals';
      return exch === 'ETF' ? 'Stock funds' : 'Individual stocks';
    },
  };
  window.TickerRadarMath = M;

  const usd = (v, d = 0) => (v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  const usdSigned = (v, d = 0) => (v > 0 ? '+' : v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  const exchOf = (tk) => { const r = (D.searchIndex || []).find((x) => x[0] === tk); return r ? r[2] : ''; };

  async function portfolioLots() {
    const doc = await allPrices();
    const t = iso(today);
    return state.holdings.map((h) => M.lot(h, doc && doc.data[h.tk], t));
  }

  async function renderPortfolio() {
    await ensureIndex();
    const lots = await portfolioLots();
    const t = iso(today);
    const body = $('pf-body');
    if (!lots.length) {
      body.innerHTML = `<div class="empty">Add what you own to see its value, gains, how long you’ve held it (which decides the tax rate when you sell) and how your money is spread. Each purchase is a separate line, because each one has its own price and date.</div>`;
      $('pf-alloc').innerHTML = ''; $('pf-tax').hidden = true; return;
    }
    const priced = lots.filter((l) => l.value != null);
    const total = priced.reduce((a, l) => a + l.value, 0), basis = priced.reduce((a, l) => a + l.costBasis, 0);
    const rows = lots.map((l, i) => {
      const gainCls = l.gain == null ? 'muted' : l.gain >= 0 ? 'up' : 'down';
      const held = l.term === 'long' ? '<span class="tag good">Long-term</span>'
        : `<span class="tag">Short-term</span><small>long-term from ${esc(fmtDate(l.ltDate))}${l.daysToLong <= 60 ? ` · ${l.daysToLong} days` : ''}</small>`;
      return `<tr><td><strong>${esc(l.tk)}</strong><small>${esc(nameOf(l.tk))}</small></td><td>${l.shares.toLocaleString()}</td>
        <td>${usd(l.cost, 2)}<small>${esc(fmtDate(l.date))}</small></td><td>${l.price != null ? usd(l.price, 2) : '<span class="muted">no price</span>'}</td>
        <td>${l.value != null ? usd(l.value) : '—'}</td>
        <td class="${gainCls}">${l.gain != null ? usdSigned(l.gain) + `<small>${l.gainPct >= 0 ? '+' : ''}${l.gainPct.toFixed(1)}%</small>` : '—'}</td>
        <td class="held">${held}</td><td><button type="button" class="x" data-pf-rm="${i}" aria-label="Remove ${esc(l.tk)} bought ${esc(l.date)}">✕</button></td></tr>`;
    }).join('');
    const tg = total - basis;
    body.innerHTML = `<div class="scroll"><table class="pf"><thead><tr><th>Holding</th><th>Shares</th><th>Paid / date</th><th>Price</th><th>Value</th><th>Gain</th><th>Held</th><th></th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr><td>Total</td><td></td><td>${usd(basis)}<small>cost</small></td><td></td><td>${usd(total)}</td>
      <td class="${tg >= 0 ? 'up' : 'down'}">${usdSigned(tg)}<small>${basis ? ((tg / basis) * 100).toFixed(1) : '0.0'}%</small></td><td></td><td></td></tr></tfoot></table></div>`;
    // allocation
    const by = {};
    priced.forEach((l) => { const c = M.assetClass(l.tk, exchOf(l.tk)); by[c] = (by[c] || 0) + l.value; });
    const order = ['Individual stocks', 'Stock funds', 'Bonds', 'Cash-like', 'Gold & metals'];
    const segs = order.filter((c) => by[c]).map((c, i) => ({ c, v: by[c], pct: (by[c] / total) * 100, cls: 'a' + i }));
    const byTk = {}; priced.forEach((l) => { byTk[l.tk] = (byTk[l.tk] || 0) + l.value; });
    const big = Object.entries(byTk).filter(([, v]) => v / total > 0.2).sort((a, b) => b[1] - a[1]);
    $('pf-alloc').innerHTML = total > 0 ? `<div class="eyebrow">How your money is spread</div>
      <div class="allocbar" role="img" aria-label="Allocation">${segs.map((x) => `<span class="${x.cls}" style="width:${x.pct.toFixed(2)}%"></span>`).join('')}</div>
      <div class="alloclegend">${segs.map((x) => `<span><i class="${x.cls}"></i>${esc(x.c)} <strong>${x.pct.toFixed(0)}%</strong></span>`).join('')}</div>
      ${big.length ? `<p class="note">${big.map(([tk, v]) => `${esc(tk)} is ${((v / total) * 100).toFixed(0)}% of your portfolio.`).join(' ')} A single holding above about 20% means one company’s news can move your whole portfolio.</p>` : ''}` : '';
    renderTax(lots, t);
  }

  function renderTax(lots, t) {
    const box = $('pf-tax');
    const priced = lots.filter((l) => l.gain != null);
    if (!priced.length) { box.hidden = true; return; }
    box.hidden = false;
    const sum = (f) => priced.filter(f).reduce((a, l) => a + l.gain, 0);
    const stG = sum((l) => l.term === 'short' && l.gain > 0), stL = sum((l) => l.term === 'short' && l.gain < 0);
    const ltG = sum((l) => l.term === 'long' && l.gain > 0), ltL = sum((l) => l.term === 'long' && l.gain < 0);
    const losers = priced.filter((l) => l.gain < 0).sort((a, b) => a.gain - b.gain);
    const soon = priced.filter((l) => l.term === 'short' && l.gain > 0 && l.daysToLong <= 60);
    const yearEnd = `${today.getFullYear()}-12-31`; const left = M.daysBetween(t, yearEnd);
    box.open = today.getMonth() >= 9;
    $('pf-tax-sum').textContent = left >= 0 && today.getMonth() >= 9 ? `Year-end tax check · ${left} days to Dec 31` : 'Tax check';
    $('pf-tax-body').innerHTML = `
      <div class="stats">
        <div class="stat"><span class="stat-label">Short-term (held 1 year or less)</span><span class="stat-value num">${usdSigned(stG + stL)}</span><span class="stat-note">${usdSigned(stG)} gains · ${usdSigned(stL)} losses · taxed like income</span></div>
        <div class="stat"><span class="stat-label">Long-term (held over 1 year)</span><span class="stat-value num">${usdSigned(ltG + ltL)}</span><span class="stat-note">${usdSigned(ltG)} gains · ${usdSigned(ltL)} losses · usually a lower rate</span></div>
      </div>
      ${losers.length ? `<div class="eyebrow">Losses you could realise before Dec 31</div>
      <ul class="taxlist">${losers.map((l) => `<li><strong>${esc(l.tk)}</strong> bought ${esc(fmtDate(l.date))}: ${usdSigned(l.gain)} (${l.term}-term)${M.washSaleRisk(state.holdings, l.tk, t) ? ` <span class="tag bad">wash-sale risk</span> you bought ${esc(l.tk)} in the last 30 days, so a loss sold now may not count yet` : ''}</li>`).join('')}</ul>
      <p class="rule">Selling at a loss can offset gains you have realised this year, and up to $3,000 of other income; unused losses carry forward. If you buy the same security within 30 days before or after the sale, it is a “wash sale” and the loss is deferred. The sale must happen by Dec 31 to count for this year.</p>` : '<p>No holdings are at a loss, so there is nothing to harvest.</p>'}
      ${soon.length ? `<div class="eyebrow">Turning long-term soon</div><ul class="taxlist">${soon.map((l) => `<li><strong>${esc(l.tk)}</strong> (${usdSigned(l.gain)} gain) becomes long-term on ${esc(fmtDay(l.ltDate))}, in ${l.daysToLong} days. Selling before then means the gain is taxed as ordinary income.</li>`).join('')}</ul>` : ''}
      <p class="src">For information only, using simplified US federal rules and the latest closing prices. It ignores state tax, gains you already realised, and other accounts. Confirm with your tax software or an accountant before acting.</p>`;
  }

  $('pf-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await ensureIndex();
    const tk = $('pf-tk').value.trim().toUpperCase();
    const shares = parseFloat($('pf-shares').value), cost = parseFloat($('pf-cost').value), date = $('pf-date').value;
    const msg = $('pf-msg');
    if (!(D.searchIndex || []).some((r) => r[0] === tk)) { msg.textContent = `“${tk || '(blank)'}” isn’t a US-listed ticker we know. Check the symbol, e.g. NVDA or VOO.`; return; }
    if (!(shares > 0)) { msg.textContent = 'Enter how many shares you bought (more than 0).'; return; }
    if (!(cost > 0)) { msg.textContent = 'Enter the price you paid per share.'; return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > iso(today)) { msg.textContent = 'Enter the date you bought it (not in the future).'; return; }
    state.holdings.push({ tk, shares, cost, date });
    state.holdings.sort((a, b) => a.tk.localeCompare(b.tk) || a.date.localeCompare(b.date));
    save(); msg.textContent = `Added ${shares} ${tk}.`; $('pf-form').reset(); $('pf-date').max = iso(today);
    renderPortfolio(); renderBriefing(); renderCode();
  });
  $('pf-body').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pf-rm]'); if (!b) return;
    state.holdings.splice(+b.dataset.pfRm, 1); save(); renderPortfolio(); renderBriefing(); renderCode();
  });
  $('pf-date').max = iso(today);

  // ---------- your briefing ----------
  async function personalItems() {
    const items = [];
    const lots = await portfolioLots();
    const priced = lots.filter((l) => l.value != null);
    const t = iso(today);
    if (priced.length) {
      const total = priced.reduce((a, l) => a + l.value, 0);
      const wk = priced.filter((l) => l.weekAgo != null);
      const ago = wk.reduce((a, l) => a + l.weekAgo, 0), now = wk.reduce((a, l) => a + l.value, 0);
      const chg = now - ago;
      const movers = Object.values(priced.reduce((m, l) => { const k = l.tk; m[k] = m[k] || { tk: k, d: 0 }; if (l.weekAgo != null) m[k].d += l.value - l.weekAgo; return m; }, {})).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
      let text = `Your portfolio is worth ${usd(total)}` + (wk.length ? `, ${chg >= 0 ? 'up' : 'down'} ${usd(Math.abs(chg))} (${ago ? ((chg / ago) * 100).toFixed(1) : '0.0'}%) over the last week.` : '.');
      if (movers[0] && Math.abs(movers[0].d) >= 1) text += ` The biggest mover was ${movers[0].tk} (${usdSigned(movers[0].d)}).`;
      items.push({ title: 'Your portfolio', text, tone: chg < 0 ? 'caution' : 'good', personal: true });
      const losses = priced.filter((l) => l.gain < 0);
      if (losses.length && today.getMonth() >= 9) {
        const amt = losses.reduce((a, l) => a + l.gain, 0);
        items.push({ title: 'Before year end', text: `You have ${usd(Math.abs(amt))} of unrealised losses across ${losses.length} holding${losses.length > 1 ? 's' : ''}. Selling a losing position by Dec 31 can reduce this year’s tax on gains; see the tax check in Your portfolio for the details and the wash-sale rule.`, tone: 'neutral', personal: true });
      }
      const soon = priced.filter((l) => l.term === 'short' && l.gain > 0 && l.daysToLong <= 30);
      if (soon.length) items.push({ title: 'Holding period', text: soon.map((l) => `${l.tk} turns long-term on ${fmtDate(l.ltDate)} (${l.daysToLong} days)`).join('; ') + '. Selling a gain after that date usually means a lower tax rate.', tone: 'neutral', personal: true });
      const byTk = {}; priced.forEach((l) => { byTk[l.tk] = (byTk[l.tk] || 0) + l.value; });
      const top = Object.entries(byTk).sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] / total > 0.3 && Object.keys(byTk).length > 1) items.push({ title: 'Concentration', text: `${top[0]} is ${((top[1] / total) * 100).toFixed(0)}% of your portfolio, so its swings drive most of your results.`, tone: 'caution', personal: true });
    }
    const docs = await Promise.all(state.watch.map((w) => loadPrice(w.tk)));
    const watched = state.watch.map((w, i) => ({ tk: w.tk, p: docs[i] })).filter((x) => x.p && x.p.chg_1w != null && !state.holdings.some((h) => h.tk === x.tk));
    const mover = watched.sort((a, b) => Math.abs(b.p.chg_1w) - Math.abs(a.p.chg_1w))[0];
    if (mover && Math.abs(mover.p.chg_1w) >= 5) {
      const h = headline(mover.p);
      items.push({ title: 'Your watchlist', text: `${mover.tk} moved ${mover.p.chg_1w > 0 ? '+' : ''}${mover.p.chg_1w.toFixed(1)}% this week and is ${Math.abs(mover.p.from_high).toFixed(0)}% below its 52-week high${h ? ` (${h.text.toLowerCase()})` : ''}.`, tone: mover.p.chg_1w < 0 ? 'caution' : 'neutral', personal: true });
    }
    return items;
  }

  async function renderBriefing() {
    const doc = D.briefing; const box = $('briefing-panel');
    const mine = await personalItems();
    const market = doc ? doc.data : [];
    if (!mine.length && !market.length) { box.hidden = true; return; }
    box.hidden = false;
    $('src-briefing').textContent = doc ? 'as of ' + fmtDate(doc.as_of) : '';
    const li = (it) => `<li class="bi ${esc(it.tone)}${it.personal ? ' mine' : ''}"><strong>${esc(it.title)}.</strong> ${esc(it.text)}</li>`;
    const hint = state.holdings.length ? '' : `<li class="bi hint">Add what you own under <a href="#pf">Your portfolio</a> to see what this means for your own money.</li>`;
    $('briefing').innerHTML = mine.map(li).join('') + hint + market.map(li).join('');
    box.dataset.ready = '1';
  }

  // ---------- move the list between devices ----------
  function renderCode() {
    const payload = { w: state.watch.map((w) => [w.tk, w.alert]), i: state.ipos, n: state.inds, h: state.holdings.map((h) => [h.tk, h.shares, h.cost, h.date]) };
    $('code').value = 'TR1.' + btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  }
  $('copy').addEventListener('click', () => {
    const v = $('code').value;
    const done = () => { $('move-msg').textContent = 'Copied. Paste it on your other device.'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(done, () => { $('code').select(); $('move-msg').textContent = 'Select and copy the code above.'; });
    else { $('code').select(); $('move-msg').textContent = 'Select and copy the code above.'; }
  });
  $('import').addEventListener('click', () => {
    const raw = $('paste').value.trim();
    try {
      if (!raw.startsWith('TR1.')) throw new Error('prefix');
      const p = JSON.parse(decodeURIComponent(escape(atob(raw.slice(4)))));
      if (!Array.isArray(p.w)) throw new Error('shape');
      state.watch = p.w.filter((x) => typeof x[0] === 'string').map((x) => ({ tk: x[0].toUpperCase().slice(0, 12), alert: [2, 3, 5, 8, 10].includes(x[1]) ? x[1] : 5 }));
      state.ipos = Array.isArray(p.i) ? p.i.map(String) : [];
      state.inds = Array.isArray(p.n) ? p.n.map(String) : null;
      state.holdings = Array.isArray(p.h) ? p.h.filter((x) => typeof x[0] === 'string' && x[1] > 0 && x[2] > 0 && /^\d{4}-\d{2}-\d{2}$/.test(x[3]))
        .map((x) => ({ tk: x[0].toUpperCase().slice(0, 12), shares: +x[1], cost: +x[2], date: x[3] })) : state.holdings;
      save(); $('paste').value = ''; $('move-msg').textContent = `Loaded ${state.watch.length} tickers and ${state.holdings.length} holdings.`;
      renderCards(); renderAlerts(); renderIpos(); renderInds(); renderCode(); renderPortfolio(); renderBriefing();
    } catch (e) { $('move-msg').textContent = 'That code was not recognised. Copy it again from the other device; it starts with TR1.'; }
  });

  // ---------- boot ----------
  async function boot() {
    const names = ['bills', 'curve', 'auctions', 'indicators', 'ipos', 'filings', 'calendar', 'health', 'glance', 'gist', 'briefing', 'signals'];
    const docs = await Promise.all(names.map((n) => getJSON('data/' + n + '.json')));
    names.forEach((n, i) => { D[n] = docs[i]; });
    ensureIndex().then(renderCards);
    allPrices().then((doc) => { $('src-prices').innerHTML = 'Saved in this browser only · ' + srcLabel(doc); });
    const health = D.health;
    if (health) {
      const s = health.sources || {}; const bad = Object.keys(s).filter((k) => s[k] && s[k].ok === false);
      $('asof').textContent = 'Updated ' + new Date(health.built_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      $('health').textContent = bad.length ? 'Sources down on the last refresh: ' + bad.join(', ') : 'All sources refreshed normally';
      if (daysOld(health.built_at.slice(0, 10)) > 3) { $('banner').hidden = false; $('banner').innerHTML = '<b>Stale.</b><span>This page has not refreshed for a few days. The numbers below may be out of date.</span>'; }
    } else {
      $('asof').textContent = 'No data yet';
      $('banner').hidden = false; $('banner').innerHTML = '<b>No data yet.</b><span>The data refresh has not run. Numbers will appear after the next scheduled refresh.</span>';
    }
    for (const fn of [renderBriefing, renderGist, renderSignals, renderPortfolio, renderGlance, renderCards, renderRates, renderIpos, renderInds, renderCal, renderCode, renderAlerts]) {
      try { await fn(); } catch (e) { console.error('ticker-radar: ' + fn.name + ' failed', e); }
    }
    state.lastVisit = iso(today); save();
    document.body.dataset.ready = '1';
  }
  boot();
})();
