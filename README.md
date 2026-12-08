# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/77521-bot/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/77521-bot/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for make.fun's bounty **"Build the best token launch radar"** ($1,325, deadline 2026-12-14T10:00:00Z).
A Node 22 program (`main.ts`, standard library only) reads the sealed DefiLlama snapshot, ranks every
pre-token protocol it can defend ranking by an implied launch value, gives each one a concrete farm
plan, and writes a fully offline dashboard.

## What it does

- `main.ts` reads the snapshot (`--input <path>`, default `/input/snapshot.json`), writes
  `board.json`, copies `dashboard/` and `screenshots/` into the output directory
  (`--output`, `$MAKEFUN_OUTPUT_DIR`, or `/output`), writes the dashboard's data as
  `dashboard/data.js`, and writes `dossier.json` with `buildDossier` from `vendor/makefun-board.ts`
  (`{text_max_bytes: 65536}`). The vendored file is the kit's own, byte for byte.
- The board ranks **every** protocol that records no token in the snapshot and passes the house
  exclusion rule, at any TVL — the watchlist is the floor, not the ceiling.
- The dashboard (`dashboard/index.html`, `app.css`, `app.js`) renders offline from `data.js`:
  a sortable board (rank, protocol, category, chains, TVL, 7d change, implied value, launch odds,
  expected value), filters for category, chain, watchlist-only and text search, a per-protocol
  detail view at `#/protocol/<slug>` with the model's value breakdown and the farm plan, filtered
  states in the hash (e.g. `#/?category=Lending`), and a "How the model works" section.

## Coverage (from the sealed snapshot)

| Count | Value |
| --- | --- |
| Protocols in snapshot | 758 |
| Already record a token (gecko_id or symbol present) | 416 |
| Record no token | 342 |
| Excluded by the house rule | 144 |
| **Board rows** | **198** |
| Watchlist covered | 40 / 40 |

Exclusion reasons (a protocol can carry more than one): category CEX 42, Liquid Staking 38,
Bridge 28, Canonical Bridge 15, Liquid Restaking 3, Restaked BTC 2; wrapped/staked/staking
whole word in the name 20; exchange-name prefix 14; version suffix 11.

## The model (`lib/model.ts`)

Fitted **only** on the snapshot's own figures; no protocol name is hardcoded.

- **Fit sample:** the 128 protocols with a positive recorded market cap (one further protocol,
  with `mcap_usd = -1` in the snapshot, is excluded as a sentinel value).
- **Regression:** log-log OLS of market cap on TVL: `log(mcap) = 6.965 + 0.522 × log(TVL)`,
  R² = 0.194. TVL alone explains only about a fifth of the variance in log market cap — the model
  says so rather than hiding it.
- **Category level:** for each category with ≥ 5 fitted peers, a log offset (median residual
  against the regression line) shifts the line: e.g. Canonical Bridge +1.157 (n=8), CEX +1.077
  (n=9), Basis Trading +0.607 (n=7), RWA +0.433 (n=9), Dexs +0.136 (n=11), Yield −0.232 (n=9),
  Lending −0.547 (n=15), Liquid Staking −1.000 (n=9). Median mcap/TVL multiples for the same
  categories run from 0.041× (Liquid Staking) to 0.746× (Canonical Bridge); the global median
  multiple is 0.214×.
- **Growth adjustment:** 7-day TVL change, clamped to −40%…+60%, scaled by 0.45.
- **Maturity adjustment:** 0.85 + 0.30 × (1 − e^(−years/2.5)) from `listed_at` to the snapshot's
  `as_of` (0.95 when undated).
- **Launch odds (expected value only; the board ranks by implied value):** among dated protocols
  in the same age bucket, the share that already record a token — under 1 year 32.5% (n=160),
  1–2 years 38.3% (n=183), 2–3 years 54.7% (n=139), 3–5 years 79.4% (n=155); the 5+ year bucket
  has only 8 dated protocols and falls back to the overall dated rate of 50.7%.
  Expected value = implied value × odds.
- **Farm steps:** generated per protocol from its category, main chain, TVL tier and 7-day
  momentum: weekly amounts of $50–$200, per-chain gas estimates, an 6–8 week horizon, points and
  governance steps, a second-chain step for multi-chain protocols, and a costed exit review.

Top of the board: Steakhouse Financial $87,854,824 · Sentora Curator $87,313,335 · Gauntlet
$68,015,964 · Veda $64,546,807 · USDD $53,740,590.

## How to run

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Node 22.18+ (developed on Node 24; the grader runs Node 22.23). Deterministic: two runs on the
same snapshot produce identical bytes (verified by diffing two full output trees).

## Honesty notes

- An implied value is **this entry's own claim**, fitted from the snapshot as described above.
  It is not a prediction that a token will launch, or when, and it is never a claim make.fun makes.
- A protocol on the board **records no token in DefiLlama's data**; that is not proof it has none.
- **Live cross-check (2026-12-08, informational only — the board is built solely from the sealed
  snapshot):** the live DefiLlama API then listed 9,207 protocols at all TVL levels (the snapshot
  holds the 758 at or above $5M TVL). Of the 198 board protocols, 196 were found live by slug,
  2 were not found, and **2 — `doppler-finance` and `infinifi` — now show a token symbol in the
  live API** although the sealed snapshot records none. That is exactly the drift the honesty note
  above is about; grading reads the sealed snapshot, so the board does not change.

## Layout

```
main.ts                  entry point: snapshot in, board + dashboard + dossier out
lib/model.ts             fit, exclusion rule, scoring, farm plans
vendor/makefun-board.ts  the kit's dossier library, byte for byte
dashboard/               index.html, app.css, app.js (hand-written, no network)
screenshots/             1-board.png, 2-detail.png, 3-filtered.png (1440×900)
LICENSE                  MIT
```
