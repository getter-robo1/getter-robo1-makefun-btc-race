# BUILD_NOTES — BTC scalp race (btc-race-4h-20261129-1500)

## Strategy

One asset (CBBTC, cbBTC/USDC), long only, $1,000 starting capital. Three trade
kinds share a single position slot (max 1 open position); priority is
core > filler > clock, and a higher-priority signal always switches out of a
lower-priority position (sell + buy in one reply; the buy is sized from the cash
held *before* the sell, because a sell in the same reply never funds a buy).

### Core — the money-maker (rare, big)
- Entry (flat only, or by switching out of filler/clock): 30-bar range
  (31 bars incl. current: max high / min low − 1) ≥ **48 bps** AND close above
  the high of the previous **18 bars** → buy `min($1,000, cash)`.
- Exits: **30 bps** trailing stop below the peak close, **25 bps** stop below
  the entry close (the close of the fill bar), or **60 bars** max hold.
- On the dev window: **3 round trips, +$10.47** (harness: +$10.23 in the
  trending window). The core only fires in a trending regime — it is the only
  part of the bot with a real edge.

### Filler — small, frequent ($100)
- Entry: a **fresh 10-bar breakout** — close above the high of the previous
  10 bars, and the break did NOT already happen on both of the previous
  2 bars (so the signal is only live on the break bar and the next one).
- Exits: **+25 bps** take-profit, **−20 bps** stop, or **12 bars** max hold.
- On the dev window: **44 round trips, −$5.73** (backtest). A $100 round trip
  pays ~15 bps in fee (4 bps) + slippage (2 bps) + pool impact, so the filler
  is structurally near-breakeven; its job is guardrail fills, not profit.

### Clock — the rate keeper ($100)
- The race guardrail needs **≥ 20 filled orders per 4 h**. The clock fires
  when the bot is flat and the fill count is behind:
  - **Soft** (fewer than 5 buys in the last 60 bars): buy $100 if the 1-min
    return is **> +5 bps** while the price is above its 60-bar EMA, or the
    5-min return is **< −15 bps** while below the EMA (buy the dip).
  - **Hard** (fewer than 2 buys in the last 60 bars): buy $100
    unconditionally, so a dead-flat stretch can never starve the fill count.
- Same exits as the filler (TP +25 / SL −20 / max hold 12).
- On the dev window: **27 round trips, −$3.65** (backtest).

### Common
- `max_slippage_bps = 100` on every order. Minimum buy $100 (the harness
  minimum). No wall clock, no randomness, no network: every decision is a pure
  function of the bars and the account, so two runs on the same data produce
  byte-identical action logs.
- EMA(60) is seeded on the first close, k = 2/61. No orders before bar 61.
- Position tracking resets on a switch: after a sell, the next batch's
  position (if any) is treated as a *new* position with fresh entry/peak/kind.
  (An earlier version kept the old position's tracking after a switch and sold
  the new core position one bar later — that bug cost −$23.95 on the dev
  grade; fixed and re-verified.)

## Parameters (final)

| Parameter | Value |
|---|---|
| Core range (31 bars) | ≥ 48 bps |
| Core breakout lookback | 18 bars |
| Core size | $1,000 (all cash) |
| Core trail / stop / max hold | 30 bps / 25 bps / 60 bars |
| Filler lookback (fresh breakout) | 10 bars |
| Filler / clock size | $100 |
| Filler / clock TP / SL / max hold | +25 bps / −20 bps / 12 bars |
| Clock soft need / window | < 5 buys / 60 bars |
| Clock hard need / window | < 2 buys / 60 bars |
| Clock soft condition | 1-min ret > +5 bps (above EMA60) or 5-min ret < −15 bps (below EMA60) |
| EMA span | 60 |
| max_slippage_bps | 100 |

## Dev-window grade (harness, `grade-local --driver process`)

- **Net PnL: +$2.22** (net_pnl_quote_units 2,221,077) — passes the dev gate (> 0).
- **Trades: 149 fills** → 24.8 per 4 h (guardrail needs ≥ 20). In *every*
  240-bar sliding window of the dev data the bot makes **≥ 21 fills**
  (p10 22, median 25), so the guardrail holds even in the flattest stretch.
- **Max drawdown: 0.95%** (guardrail 25%; my own limit 15%).
- **Fees: $7.91.** Win rate 14.7% (round trips; the core's few big wins carry it).
- **Determinism: two separate grade runs give byte-identical action logs**
  (action_log_sha256 `326761505b2b8ef21eb4c86e61b62e8a7da57a8d3a2452e56e9df9191e28b0a9`)
  and identical result hashes; the harness's internal double run also reports
  `l1.reproduced: true`.
- Per 1-hour block (USDC): `[0, −0.48, −0.33, −0.33, −0.55, −0.40, −0.44,
  −0.05, −0.58, −0.47, −0.53, −0.20, −0.23, −0.43, +0.01, −0.61, −0.41, −0.67,
  −0.36, −0.95, +4.85, −3.12, +6.45, +2.05]`.
- Per 6-hour window (USDC): **w0 −$2.09, w1 −$2.27, w2 −$2.34, w3 +$8.92.**
  Only 1 of 4 windows is positive — see Limits.

## Baselines on the dev window (same harness)

| Entry | Net PnL | Trades | Action log |
|---|---|---|---|
| **This bot** | **+$2.22** | **149** | `32676150…` |
| buy-and-hold | +$6.39 | 1 | `37d441a0…` |
| momentum | +$6.06 | 1 | `50468a9c…` |
| hold-cash | $0.00 | 0 | `47d26c24…` |
| rsi-bollinger | −$41.12 | 20 | `7d19e802…` |
| adx-momentum | −$43.26 | 31 | `448a6bf3…` |
| ema-cross | −$91.37 | 55 | `5299b77f…` |

The action log differs from all six baselines (different sha256 each). Note
buy-and-hold and momentum earn more on the dev window but make only 1 trade,
so they **fail the 20-trade guardrail** and would rank below every
guardrail-meeting entry. Among entries that meet the guardrail, this bot is
the only one with a positive dev PnL (ema-cross −$91, rsi-bollinger −$41,
adx-momentum −$43).

## Kit check (without bundle)

`node cli/makefun.mjs check --repo . --worktree`:
- **pass**: competition_open, snapshot, entrypoint (main.ts → node22).
- **FAIL license_osi** — fixed by adding the root LICENSE (MIT, SPDX line).
- **FAIL transcripts_present** — expected: no bundle was built (build-only task;
  the bundle is made at submit time by the parent agent).
- Everything else is `skip` (transcript-dependent) or `at submission`
  (repo_public, repo_owner, repo_created_after_open, commit_in_repo,
  duplicate_snapshot — checked against the real GitHub repo at submit).

## Edge tests

- **Flat bars**: the dev window contains 440 flat bars (30.6%). The bot
  trades through them (the clock's hard floor fires when the rate falls
  behind); no crash, no malformed reply. The grade run completed with 0
  rejected orders.
- **Missing CBBTC bars**: the bot returns an empty order list for a batch
  with no CBBTC bar (the shim still sends the one required reply). The dev
  window has 0 gaps; the code path is the `bar === undefined → return []`
  branch.
- **Last batch**: orders decided on the last batch are rejected by the
  harness (they would fill after the window ends). The bot still sends its
  one reply per batch; the grade completed with 0 rejected orders and the
  final flatten is done by the harness.
- **One reply per batch**: guaranteed by the kit's `runBars` shim (it writes
  exactly one reply JSON per batch, echoing `seq`). 1,440 replies sent, 1,440
  batches, 0 protocol violations.

## Limits and risks (honest)

1. **Thin dev margin.** +$2.22 passes the dev gate but is far from the +$5
   target I set. The harness grade is ~$1.23 better than my offline backtest
   (+$0.99), so the number is real, but a few bad fills on the race window
   could flip a race-day loss — the dev gate only cares about the dev window.
2. **Profit is concentrated in one regime.** Only the trending 6-hour window
   (w3) is positive (+$8.92); the flat/down windows each bleed ~$2.10–$2.34
   from filler/clock costs. If the 4-hour race window is flat or downtrending,
   the bot will likely lose ~$2–$3 there and rank on that (possibly still in
   the top 50, since prizes pay the top 50 even when net PnL is negative —
   but only if it meets the guardrails, which it should: ≥ 21 fills in any
   240-bar slice of dev).
3. **Core threshold sensitivity.** The core's edge depends on the 48 bps
   range filter: at 52 bps the core's dev profit collapses (+$10.47 → +$2.13
   in the backtest). 48–50 bps both work; 52 does not. The race window may
   not contain a single qualifying breakout — then the bot is just the
   filler/clock and loses ~$2–$3.
4. **All-in core.** The core buys up to $1,000 (100% of equity) on a rare
   signal. The stop (−25 bps) bounds a single core loss at ~$2.50 + costs,
   and observed max drawdown is 0.95%, but a fast gap down past the stop
   would cost more.
5. **Backtest ≠ harness.** My offline backtest understates the harness by
   ~$1.23 (fill-model details: exact integer depths vs my single-depth
   float approximation). All reported grade numbers above are from the
   harness itself, not the backtest.
