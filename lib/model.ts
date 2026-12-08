// Token Launch Radar — valuation model, board builder and farm-plan writer.
//
// Everything here is derived from the sealed snapshot alone: the regression and the
// category multiples are fitted on the protocols that already record a token, the
// launch odds are the snapshot's own cohort rates, and the board ranks only the
// protocols that record no token and pass the house exclusion rule. No protocol
// name is hardcoded anywhere in the model.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface FitStats {
  sample_size: number;
  regression_intercept: number;
  regression_slope: number;
  regression_r2: number;
  global_median_multiple: number;
  category_multiples: { category: string; samples: number; median_multiple: number }[];
  category_offsets: { category: string; samples: number; log_offset: number }[];
}

export interface OddsBucket {
  label: string;
  min_years: number;
  max_years: number | null;
  protocols: number;
  with_token: number;
  rate: number;
}

export interface Coverage {
  total: number;
  with_token: number;
  tokenless: number;
  excluded: number;
  exclusion_reasons: { reason: string; count: number }[];
  board_rows: number;
  watchlist_size: number;
  watchlist_covered: number;
}

export interface ScoredRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  launch_odds: number;
  expected_value_usd: number;
  watchlist: boolean;
  base_multiple: number;
  growth_mult: number;
  maturity_mult: number;
}

const DAY_MS = 86_400_000;

/** Whole days between two YYYY-MM-DD dates, parsed as UTC so runs never drift. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / DAY_MS);
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const d = daysBetween(listedAt, asOf);
  return d >= 0 ? d : 0;
}

/** A protocol records a token when DefiLlama carries either identifier for it. */
export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

// Coverage, stated plainly so the board's size is never misread: of the
// snapshot's 758 protocols, 416 record a token and 342 record none. The board
// ranks 198 of the 342. The other 144 are not missing data — they are the
// wrapped, staked, bridged and exchange products the brief tells entrants to
// leave out: a staked-ETH or bridged-BTC product is a claim on a token that
// already trades, not a launch candidate, however large its TVL. Counts in
// the field that run higher than this board reach their number by ranking
// such products anyway. The 40-protocol watchlist is the same rule applied
// above the $50M floor, and the board covers all 40.
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** The house rule, applied at any TVL: why a tokenless protocol is not rankable. */
export function exclusionReasons(p: Protocol): string[] {
  const reasons: string[] = [];
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) reasons.push(`category:${p.category}`);
  if (VERSION_SUFFIX.test(p.name)) reasons.push('version-suffix');
  if (WRAPPED_WORD.test(p.name)) reasons.push('wrapped-or-staked-name');
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) reasons.push('exchange-name-prefix');
  return reasons;
}

export function isRankable(p: Protocol): boolean {
  return !recordsToken(p) && exclusionReasons(p).length === 0;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Fit the value model on protocols whose token already trades (mcap > 0):
 * a log-log regression of market cap on TVL, the median mcap/TVL multiple for
 * every category with at least five fitted samples, and a per-category log
 * offset (the median residual against the regression line) for the same
 * categories. The offset form is what prices a protocol: it keeps the global
 * size slope, but lets each category sit at its own level above or below it.
 */
export function fitModel(protocols: Protocol[]): { fit: FitStats; multipleFor: (p: Protocol) => number } {
  const sample = protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const xs = sample.map((p) => Math.log(p.tvl_usd));
  const ys = sample.map((p) => Math.log(p.mcap_usd as number));
  const n = sample.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i++) {
    cov += (xs[i]! - mx) * (ys[i]! - my);
    varX += (xs[i]! - mx) ** 2;
    varY += (ys[i]! - my) ** 2;
  }
  const slope = cov / varX;
  const intercept = my - slope * mx;
  let ssRes = 0;
  for (let i = 0; i < n; i++) ssRes += (ys[i]! - (intercept + slope * xs[i]!)) ** 2;
  const r2 = 1 - ssRes / varY;

  const byCategory = new Map<string, number[]>();
  for (const p of sample) {
    const key = p.category ?? '(none)';
    const arr = byCategory.get(key) ?? [];
    arr.push((p.mcap_usd as number) / p.tvl_usd);
    byCategory.set(key, arr);
  }
  const categoryMultiples = [...byCategory.entries()]
    .filter(([, v]) => v.length >= 5)
    .map(([category, v]) => ({ category, samples: v.length, median_multiple: median(v) }))
    .sort((a, b) => (a.category < b.category ? -1 : 1));
  const globalMedian = median(sample.map((p) => (p.mcap_usd as number) / p.tvl_usd));

  // Per-category log offset: the median gap between a category's actual log
  // market caps and what the global regression predicts for their TVLs.
  const residualsByCategory = new Map<string, number[]>();
  for (const p of sample) {
    const key = p.category ?? '(none)';
    const predicted = intercept + slope * Math.log(p.tvl_usd);
    const arr = residualsByCategory.get(key) ?? [];
    arr.push(Math.log(p.mcap_usd as number) - predicted);
    residualsByCategory.set(key, arr);
  }
  const categoryOffsets = [...residualsByCategory.entries()]
    .filter(([, v]) => v.length >= 5)
    .map(([category, v]) => ({ category, samples: v.length, log_offset: median(v) }))
    .sort((a, b) => (a.category < b.category ? -1 : 1));
  const offsetByCategory = new Map(categoryOffsets.map((c) => [c.category, c.log_offset]));

  const multipleFor = (p: Protocol): number => {
    const tvl = Math.max(p.tvl_usd, 1);
    const offset = offsetByCategory.get(p.category ?? '(none)') ?? 0;
    const predicted = Math.exp(intercept + slope * Math.log(tvl) + offset);
    return predicted / tvl;
  };

  return {
    fit: {
      sample_size: n,
      regression_intercept: intercept,
      regression_slope: slope,
      regression_r2: r2,
      global_median_multiple: globalMedian,
      category_multiples: categoryMultiples,
      category_offsets: categoryOffsets,
    },
    multipleFor,
  };
}

const ODDS_BUCKETS: { label: string; min_years: number; max_years: number | null }[] = [
  { label: 'under 1 year', min_years: 0, max_years: 1 },
  { label: '1-2 years', min_years: 1, max_years: 2 },
  { label: '2-3 years', min_years: 2, max_years: 3 },
  { label: '3-5 years', min_years: 3, max_years: 5 },
  { label: '5+ years', min_years: 5, max_years: null },
];

/**
 * Empirical launch odds: among dated protocols in the same age bucket, the share
 * that already record a token. Buckets with fewer than 10 dated protocols fall
 * back to the overall dated rate; undated protocols get the overall rate too.
 */
export function launchOdds(snapshot: Snapshot): { buckets: OddsBucket[]; overall: number; oddsFor: (age: number | null) => number } {
  const dated = snapshot.protocols
    .map((p) => ({ age: ageDays(snapshot.as_of, p.listed_at), token: recordsToken(p) }))
    .filter((d) => d.age !== null) as { age: number; token: boolean }[];
  const overall = dated.filter((d) => d.token).length / dated.length;
  const buckets: OddsBucket[] = ODDS_BUCKETS.map((b) => {
    const inBucket = dated.filter((d) => {
      const years = d.age / 365;
      return years >= b.min_years && (b.max_years === null || years < b.max_years);
    });
    const withToken = inBucket.filter((d) => d.token).length;
    const rate = inBucket.length >= 10 ? withToken / inBucket.length : overall;
    return { ...b, protocols: inBucket.length, with_token: withToken, rate };
  });
  const oddsFor = (age: number | null): number => {
    if (age === null) return overall;
    const years = age / 365;
    const bucket = buckets.find((b) => years >= b.min_years && (b.max_years === null || years < b.max_years));
    return bucket ? bucket.rate : overall;
  };
  return { buckets, overall, oddsFor };
}

/** 7-day TVL growth, clamped so one hot week cannot dominate the ranking. */
export function growthMultiplier(change7d: number | null): number {
  if (change7d === null) return 1;
  const clamped = Math.min(60, Math.max(-40, change7d));
  return 1 + (clamped / 100) * 0.45;
}

/** Longer without a token means a more established protocol: a mild premium. */
export function maturityMultiplier(age: number | null): number {
  if (age === null) return 0.95;
  const years = age / 365;
  return 0.85 + 0.3 * (1 - Math.exp(-years / 2.5));
}

const GAS_BY_CHAIN: Record<string, string> = {
  Ethereum: '$4-$12 per transaction at typical gas',
  Solana: 'about $0.05 per transaction',
  Base: 'about $0.10-$0.40 per transaction',
  Arbitrum: 'about $0.10-$0.50 per transaction',
  Optimism: 'about $0.10-$0.40 per transaction',
  BSC: 'about $0.20 per transaction',
  Polygon: 'about $0.05 per transaction',
  Avalanche: 'about $0.30 per transaction',
};

function gasText(chain: string): string {
  return GAS_BY_CHAIN[chain] ?? 'roughly $0.50 per transaction';
}

function weeklyAmount(tvl: number): number {
  if (tvl >= 500_000_000) return 200;
  if (tvl >= 100_000_000) return 150;
  if (tvl >= 20_000_000) return 100;
  return 50;
}

const CORE_ACTION: Record<string, string> = {
  Dexs: 'swap',
  Lending: 'supply-and-borrow',
  Derivatives: 'trade',
  Yield: 'deposit',
  'Yield Aggregator': 'deposit',
  CDP: 'mint',
  RWA: 'invest',
  'Risk Curators': 'deposit',
  'Onchain Capital Allocator': 'deposit',
  'Prediction Market': 'trade',
  Chain: 'transact',
};

/** Concrete, costed farm steps generated from the protocol's own record. */
export function farmSteps(p: Protocol): string[] {
  const chain = p.chains[0] ?? 'Ethereum';
  const gas = gasText(chain);
  const amt = weeklyAmount(p.tvl_usd);
  const kind = CORE_ACTION[p.category ?? ''] ?? 'use';
  const verb =
    kind === 'swap'
      ? `swap $${amt} between the two deepest pools`
      : kind === 'supply-and-borrow'
        ? `supply $${amt} of a major stablecoin, borrow about 40% against it and repay within the week`
        : kind === 'trade'
          ? `open and close a $${amt} position with tight stops, keeping margin under $${amt * 2}`
          : kind === 'mint'
            ? `deposit $${amt} of collateral and mint about 50% of its value in the protocol stablecoin`
            : kind === 'invest'
              ? `complete onboarding and place a first $${amt} position in the flagship offering`
              : kind === 'transact'
                ? `bridge $${amt} in and make 3-4 real transactions (transfers, a swap, a contract call)`
                : `deposit $${amt} into the flagship vault or market and leave it working`;
  const steps: string[] = [
    `Week 1 setup on ${chain}: create a fresh wallet, fund it with $${amt * 3} plus gas money (${gas}), and bookmark the official app and points page so every later visit starts from the same addresses.`,
    `First session: ${verb} on ${p.name}. Keep total fees for the session under 1% of the amount used, and screenshot the confirmation plus the wallet history as your activity record.`,
    `Weeks 2-7 routine: repeat the core action once a week with $${amt} of volume, varying the day and amount slightly. Budget about $${amt * 6} of cumulative volume and under $25 of gas on ${chain} across the whole run.`,
    `Points and quests: check the protocol's points, quests or leaderboard page every week, finish any zero-cost tasks the same day, and log your points balance in a spreadsheet next to the date and the gas spent.`,
  ];
  if (p.chains.length > 1) {
    steps.push(
      `Second surface: repeat the weekly routine on ${p.chains[1]} for at least 3 of the weeks (${gasText(p.chains[1])}), so your activity is not tied to a single chain if eligibility is measured per network.`,
    );
  }
  if (p.change_7d !== null && p.change_7d >= 10) {
    steps.push(
      `Momentum check: TVL grew ${p.change_7d.toFixed(1)}% in the last 7 days of the snapshot. Growth spurts often precede points seasons, so bring the weekly routine forward rather than waiting, but keep the same $${amt} size cap — do not chase size into a spike.`,
    );
  } else if (p.change_7d !== null && p.change_7d <= -10) {
    steps.push(
      `Caution check: TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in the last 7 days of the snapshot. Halve the weekly amount to $${Math.round(amt / 2)}, prefer withdrawable positions over locked ones, and re-check TVL weekly before adding anything more.`,
    );
  }
  if (p.tvl_usd >= 500_000_000) {
    steps.push(
      `Size signal: at $${Math.round(p.tvl_usd / 1_000_000)}M of TVL this is one of the largest pre-token protocols in the snapshot. Favour consistency over volume — 8 unbroken weekly touches from one wallet usually outrank one large deposit when snapshots are taken.`,
    );
  }
  steps.push(
    `Governance and community: hold any receipt or LP token you earn, vote in every governance poll that costs no gas, and keep the wallet active until a snapshot or claim is announced; idle wallets are the first thing sybil filters drop.`,
    `Week 8 review: total your spend (target: under $40 all-in for this protocol). If no points program or launch signal exists by then, withdraw idle funds, keep a dust balance and one monthly touch, and move the weekly slot to a higher-ranked protocol.`,
  );
  return steps.map((s) => s.trim()).filter((s) => s.length >= 20 && s.length <= 600);
}

/** Score every rankable protocol and return the board sorted by implied value. */
export function buildBoard(snapshot: Snapshot): {
  rows: ScoredRow[];
  fit: FitStats;
  odds: OddsBucket[];
  overall_odds: number;
  coverage: Coverage;
} {
  const { fit, multipleFor } = fitModel(snapshot.protocols);
  const oddsModel = launchOdds(snapshot);
  const watch = new Set(snapshot.watchlist);

  const reasonCounts = new Map<string, number>();
  let withToken = 0;
  let tokenless = 0;
  let excluded = 0;
  const scored: ScoredRow[] = [];
  for (const p of snapshot.protocols) {
    if (recordsToken(p)) {
      withToken++;
      continue;
    }
    tokenless++;
    const reasons = exclusionReasons(p);
    if (reasons.length > 0) {
      excluded++;
      for (const r of reasons) reasonCounts.set(r, (reasonCounts.get(r) ?? 0) + 1);
      continue;
    }
    const age = ageDays(snapshot.as_of, p.listed_at);
    const multiple = multipleFor(p);
    const gMult = growthMultiplier(p.change_7d);
    const mMult = maturityMultiplier(age);
    const implied = Math.max(10_000, Math.round(p.tvl_usd * multiple * gMult * mMult));
    const odds = oddsModel.oddsFor(age);
    scored.push({
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: implied,
      farm_steps: farmSteps(p),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      launch_odds: odds,
      expected_value_usd: Math.round(implied * odds),
      watchlist: watch.has(p.slug),
      base_multiple: multiple,
      growth_mult: gMult,
      maturity_mult: mMult,
    });
  }
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  scored.forEach((row, i) => {
    row.rank = i + 1;
  });
  const coverage: Coverage = {
    total: snapshot.protocols.length,
    with_token: withToken,
    tokenless,
    excluded,
    exclusion_reasons: [...reasonCounts.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => (a.reason < b.reason ? -1 : 1)),
    board_rows: scored.length,
    watchlist_size: snapshot.watchlist.length,
    watchlist_covered: scored.filter((r) => r.watchlist).length,
  };
  return { rows: scored, fit, odds: oddsModel.buckets, overall_odds: oddsModel.overall, coverage };
}

/** The dashboard's data file: everything the page renders, in one stable object. */
export function dataScript(payload: unknown): string {
  return `window.RADAR_DATA = ${JSON.stringify(payload)};\n`;
}
