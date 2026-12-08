// Token Launch Radar — board, filters and detail view. Renders fully offline
// from window.RADAR_DATA (data.js, written by main.ts beside this page).

const DATA = window.RADAR_DATA;
const rows = DATA.rows;
const bySlug = new Map(rows.map((r) => [r.slug, r]));

const fmtUsd = (v) => {
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return '$' + v;
};
const fmtPct = (v) => (v === null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + '%');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = { q: '', category: '', chain: '', watch: false, sort: 'rank', dir: 1 };

function parseHash() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const [path, query] = hash.split('?');
  const params = new URLSearchParams(query || '');
  return { path, params };
}

function syncStateFromHash() {
  const { path, params } = parseHash();
  if (path === '/' || path === '') {
    state.category = params.get('category') || '';
    state.chain = params.get('chain') || '';
    state.q = params.get('q') || '';
    state.watch = params.get('watch') === '1';
    state.sort = params.get('sort') || 'rank';
    state.dir = params.get('dir') === '-1' ? -1 : 1;
  }
  return path;
}

function pushHash() {
  const params = new URLSearchParams();
  if (state.category) params.set('category', state.category);
  if (state.chain) params.set('chain', state.chain);
  if (state.q) params.set('q', state.q);
  if (state.watch) params.set('watch', '1');
  if (state.sort !== 'rank') params.set('sort', state.sort);
  if (state.dir === -1) params.set('dir', '-1');
  const qs = params.toString();
  history.replaceState(null, '', '#/' + (qs ? '?' + qs : ''));
}

function filteredRows() {
  let out = rows.filter((r) =>
    (!state.category || (r.category || '') === state.category) &&
    (!state.chain || r.chains.includes(state.chain)) &&
    (!state.watch || r.watchlist) &&
    (!state.q || (r.name + ' ' + r.slug).toLowerCase().includes(state.q.toLowerCase())));
  const key = state.sort;
  out = [...out].sort((a, b) => {
    const av = a[key]; const bv = b[key];
    if (typeof av === 'string') return state.dir * av.localeCompare(bv);
    return state.dir * ((av ?? -Infinity) - (bv ?? -Infinity));
  });
  return out;
}

function renderStats() {
  const c = DATA.coverage;
  const top = rows[0];
  document.getElementById('stats').innerHTML = [
    [c.board_rows, 'protocols ranked'],
    [c.watchlist_covered + '/' + c.watchlist_size, 'watchlist covered'],
    [fmtUsd(top.implied_value_usd), 'top implied value'],
    [c.with_token, 'already have a token'],
    [c.excluded, 'excluded by house rule'],
  ].map(([v, k]) => `<div class="stat"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
}

function renderBoard() {
  markSortHeaders();
  const list = filteredRows();
  document.getElementById('count').textContent = list.length + ' of ' + rows.length + ' protocols';
  document.getElementById('rows').innerHTML = list.map((r) => `
    <tr data-slug="${esc(r.slug)}">
      <td class="num">${r.rank}</td>
      <td class="name">${esc(r.name)}${r.watchlist ? '<span class="badge">watchlist</span>' : ''}</td>
      <td>${esc(r.category || '—')}</td>
      <td class="chains">${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ' +' + (r.chains.length - 3) : ''}</td>
      <td class="num">${fmtUsd(r.tvl_usd)}</td>
      <td class="num ${r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'}">${fmtPct(r.change_7d)}</td>
      <td class="num"><strong>${fmtUsd(r.implied_value_usd)}</strong></td>
      <td class="num"><span class="oddsbar"><i style="width:${Math.round(r.launch_odds * 100)}%"></i></span>${Math.round(r.launch_odds * 100)}%</td>
      <td class="num">${fmtUsd(r.expected_value_usd)}</td>
    </tr>`).join('');
  for (const tr of document.querySelectorAll('#rows tr')) {
    tr.addEventListener('click', () => { location.hash = '#/protocol/' + tr.dataset.slug; });
  }
}

function renderLeaders() {
  const top = rows.slice(0, 10);
  const max = top[0].implied_value_usd;
  document.getElementById('leaders').innerHTML = top.map((r) => `
    <div class="leader" data-slug="${esc(r.slug)}">
      <span class="lname"><span class="lrank">${r.rank}</span>${esc(r.name)}</span>
      <span class="lbar"><i style="width:${Math.max(3, Math.round((r.implied_value_usd / max) * 100))}%"></i></span>
      <span class="lval">${fmtUsd(r.implied_value_usd)}</span>
    </div>`).join('');
  for (const el of document.querySelectorAll('.leader')) {
    el.addEventListener('click', () => { location.hash = '#/protocol/' + el.dataset.slug; });
  }
}

function markSortHeaders() {
  for (const th of document.querySelectorAll('th[data-sort]')) {
    const active = th.dataset.sort === state.sort;
    th.classList.toggle('sorted', active);
    th.classList.toggle('asc', active && state.dir === 1);
  }
}

function renderModel() {
  const f = DATA.model.fit;
  const mults = f.category_multiples.slice(0, 8)
    .map((c) => `${esc(c.category)} ${c.median_multiple.toFixed(2)}x (n=${c.samples})`).join(' · ');
  const odds = DATA.model.odds_buckets
    .map((b) => `${esc(b.label)}: ${Math.round(b.rate * 100)}% of ${b.protocols}`).join(' · ');
  document.getElementById('model-body').innerHTML = `
    <p>The model is fitted only on this snapshot. For the ${f.sample_size} protocols whose token already
    trades, a log-log regression of market cap on TVL gives log(mcap) = ${f.regression_intercept.toFixed(2)}
    + ${f.regression_slope.toFixed(2)} x log(TVL), R-squared ${f.regression_r2.toFixed(2)}. Categories with at
    least five fitted peers use their own median mcap/TVL multiple instead (global median
    ${f.global_median_multiple.toFixed(2)}x): ${mults}.</p>
    <p>Each pre-token protocol is priced off the same regression line, shifted by its category's own log
    offset (the median residual of that category's traded peers, for categories with at least five of them),
    then adjusted by 7-day TVL growth clamped to -40%..+60% and by a maturity factor that rises with the
    years it has run with no token. Launch odds are empirical: among
    dated protocols in the same age bucket, the share that already record a token (${odds}). Expected value
    is implied value times those odds; the board ranks by implied value.</p>`;
}

function renderDetail(slug) {
  const r = bySlug.get(slug);
  const box = document.getElementById('detail');
  if (!r) { box.innerHTML = '<p>Unknown protocol.</p>'; return; }
  const age = r.age_days === null ? 'not dated' : (r.age_days / 365).toFixed(1) + ' years';
  const stats = [
    ['Rank', '#' + r.rank], ['Category', r.category || '—'], ['Chains', r.chains.join(', ')],
    ['TVL', fmtUsd(r.tvl_usd)], ['7d change', fmtPct(r.change_7d)], ['Tracked for', age],
    ['Implied value', fmtUsd(r.implied_value_usd)], ['Launch odds', Math.round(r.launch_odds * 100) + '%'],
    ['Expected value', fmtUsd(r.expected_value_usd)], ['Watchlist', r.watchlist ? 'yes' : 'no'],
  ];
  box.innerHTML = `
    <div class="detail-head"><h2>${esc(r.name)}${r.watchlist ? '<span class="badge">watchlist</span>' : ''}</h2>
    <p class="chains">${esc(r.slug)} · records no token in the snapshot</p></div>
    <div class="detail-grid">${stats.map(([k, v]) => `<div class="stat"><div class="v" style="font-size:17px">${esc(v)}</div><div class="k">${k}</div></div>`).join('')}</div>
    <div class="breakdown">Why this value: TVL ${fmtUsd(r.tvl_usd)} priced at a <strong>${r.base_multiple.toFixed(3)}x</strong>
    fitted multiple for its category and size, then a growth factor of <strong>${r.growth_mult.toFixed(2)}x</strong>
    (7-day TVL change, clamped) and a maturity factor of <strong>${r.maturity_mult.toFixed(2)}x</strong>
    (time tracked with no token). Launch odds of <strong>${Math.round(r.launch_odds * 100)}%</strong> are the
    snapshot's own rate for its age cohort, giving an expected value of ${fmtUsd(r.expected_value_usd)}.</div>
    <h3>How to farm it</h3>
    <ol class="steps">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
}

function fillFilters() {
  const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
  const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
  const catSel = document.getElementById('f-category');
  const chainSel = document.getElementById('f-chain');
  for (const c of cats) catSel.insertAdjacentHTML('beforeend', `<option>${esc(c)}</option>`);
  for (const c of chains) chainSel.insertAdjacentHTML('beforeend', `<option>${esc(c)}</option>`);
}

function applyControls() {
  document.getElementById('q').value = state.q;
  document.getElementById('f-category').value = state.category;
  document.getElementById('f-chain').value = state.chain;
  document.getElementById('f-watch').checked = state.watch;
}

function route() {
  const path = syncStateFromHash();
  const board = document.getElementById('board-view');
  const detail = document.getElementById('detail-view');
  if (path.startsWith('/protocol/')) {
    board.hidden = true; detail.hidden = false;
    renderDetail(decodeURIComponent(path.slice('/protocol/'.length)));
  } else {
    detail.hidden = true; board.hidden = false;
    applyControls(); renderBoard();
  }
}

function init() {
  document.getElementById('asof').textContent = 'Snapshot ' + DATA.as_of + ' · ' + DATA.coverage.total + ' protocols';
  fillFilters(); renderStats(); renderLeaders(); renderModel();
  const onFilter = () => {
    state.q = document.getElementById('q').value;
    state.category = document.getElementById('f-category').value;
    state.chain = document.getElementById('f-chain').value;
    state.watch = document.getElementById('f-watch').checked;
    pushHash(); renderBoard();
  };
  for (const id of ['q', 'f-category', 'f-chain', 'f-watch']) {
    document.getElementById(id).addEventListener('input', onFilter);
    document.getElementById(id).addEventListener('change', onFilter);
  }
  for (const th of document.querySelectorAll('th[data-sort]')) {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'rank' || key === 'name' ? 1 : -1; }
      pushHash(); renderBoard();
    });
  }
  window.addEventListener('hashchange', route);
  route();
}
init();
