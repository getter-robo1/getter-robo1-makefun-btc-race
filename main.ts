// Scalp bot for make.fun "BTC scalp race on 1-minute bars" (btc-race-4h-20261129-1500).
//
// Strategy (designed from scratch on the kit's 1,440-bar dev window; see BUILD_NOTES.md):
//   * CORE (rare, big): when the 30-bar range is >= 48 bps AND the close breaks the
//     18-bar high, buy up to $1,000 (all cash). Exits: 30 bps trailing stop below the
//     peak, 25 bps stop from the entry close, or 60 bars max hold. The core is the
//     only money-maker: on the dev window it earned +$10.47 over 3 round trips.
//   * FILLER (small, frequent): on a FRESH 10-bar breakout (close above the 10-bar
//     high, and the break did not already happen on both of the previous 2 bars),
//     buy $100. Exits: +25 bps take-profit, -20 bps stop, or 12 bars max hold.
//   * CLOCK (rate keeper): the race guardrail needs >= 20 filled orders per 4 h.
//     When fewer than 5 buys happened in the last 60 bars, buy $100 if the 1-min
//     return is > +5 bps (price above its 60-bar EMA) or the 5-min return is
//     < -15 bps (price below its EMA: buy the dip). Same $100 exits as the filler.
//     When fewer than 2 buys happened in the last 60 bars, buy $100 unconditionally
//     so a dead-flat stretch can never starve the fill count.
//   * Priority: a core signal always wins. Holding a filler/clock position when the
//     core fires sells it and buys the core (the buy is sized from the cash held
//     BEFORE the sell, because a sell in the same reply never funds a buy). A filler
//     signal while holding a clock position switches to the filler.
//   * Every order caps slippage at 100 bps. No wall clock, no randomness, no network:
//     every decision is a pure function of the bars and the account, so two runs on
//     the same data produce identical action logs.
//
// Costs: a $100 round trip pays ~15 bps in fee + slippage + pool impact, so the
// filler/clock trades are structurally near-breakeven (they exist to buy guardrail
// fills, not to profit). Harness grade on the dev window: net PnL +$2.22 (149
// trades, max drawdown 0.95%). The profit is concentrated in the one trending
// 6-hour window; flat/down windows each bleed ~$2.30. That is the honest limit
// of this design: the race outcome is regime-dependent.

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const MAX_SLIPPAGE_BPS = 100;
const MIN_BARS = 61; // need 61 bars before any signal (matches the dev backtest)

// Sizes in micro-USDC (quote units, 1 USDC = 1_000_000).
const CORE_SIZE = 1_000_000_000n; // $1,000
const SMALL_SIZE = 100_000_000n; // $100 (the minimum buy)

// Core (trend) parameters, in basis points / bars.
const CORE_RANGE_BPS = 48; // 30-bar range (31 bars incl. current) must be >= 48 bps
const CORE_LOOKBACK = 18; // close must break the high of the previous 18 bars
const CORE_TRAIL_BPS = 30;
const CORE_STOP_BPS = 25;
const CORE_MAXHOLD = 60;

// Filler / clock (small) parameters.
const FILL_LOOKBACK = 10; // fresh breakout of the previous 10-bar high
const SMALL_TP_BPS = 25;
const SMALL_SL_BPS = 20;
const SMALL_MAXHOLD = 12;

// Clock (rate keeper) parameters.
const CLOCK_WINDOW = 60; // look back this many bars for the fill count
const CLOCK_SOFT_NEED = 5; // below this many buys in the window: conditional buy
const CLOCK_HARD_NEED = 2; // below this many buys in the window: unconditional buy
const CLOCK_UP_BPS = 5; // 1-min return must exceed this (above EMA)
const CLOCK_DIP_BPS = 15; // 5-min return must be below -this (below EMA)
const EMA_SPAN = 60;

type Kind = 'core' | 'filler' | 'clock';

interface HistBar {
  o: number;
  h: number;
  l: number;
  c: number;
}

interface Held {
  kind: Kind;
  entryBar: number;
  entryClose: number;
  peak: number;
}

const hist: HistBar[] = [];
let ema: number | null = null;
let pos: Held | null = null;
let pendingKind: Kind | null = null;
let pendingBar = -1;
const fills: number[] = []; // bar indices of buy decisions (for the clock's rate)
// Position tracking across a sell: a sell sent in one reply fills at the next
// bar's open, so on the next batch the old position is gone and any position
// present is the new one from the buy sent with that sell. Without this, a
// switch (sell + buy) would keep the OLD position's entry/peak/kind and the new
// position would be sold on the next bar by the old position's exit rules.
let soldLast = false;
let lastQty: bigint | null = null;

function maxHigh(from: number, to: number): number {
  // max high of hist[from..to] inclusive; indices are relative to hist (0-based).
  let m = -Infinity;
  for (let i = from; i <= to; i++) if (hist[i].h > m) m = hist[i].h;
  return m;
}

function minLow(from: number, to: number): number {
  let m = Infinity;
  for (let i = from; i <= to; i++) if (hist[i].l < m) m = hist[i].l;
  return m;
}

await runBars({
  onBatch(state: BarsState, batch: { bars: Bar[] }): (BuyInput | SellInput)[] {
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return []; // CBBTC absent this minute: still reply, order nothing.

    const o = Number(bar.o) / 1e5;
    const h = Number(bar.h) / 1e5;
    const l = Number(bar.l) / 1e5;
    const c = Number(bar.c) / 1e5;
    hist.push({ o, h, l, c });
    const idx = hist.length - 1; // this bar's index (0-based, same as the dev backtest)

    // EMA(60), seeded on the first close, k = 2 / (span + 1).
    ema = ema === null ? c : ema + (2 / (EMA_SPAN + 1)) * (c - ema);

    // Sync the position with the account the harness reports.
    const held = state.positions.get(SYMBOL);
    if (soldLast) {
      // The sell from the last reply filled at this bar's open.
      if (held !== undefined && held.qty !== lastQty) {
        // A new position from the buy sent with that sell: fresh tracking.
        pos = { kind: pendingKind ?? 'clock', entryBar: idx, entryClose: c, peak: c };
        pendingKind = null;
      } else if (held !== undefined) {
        // Same quantity: the sell did not fill; the old position is still here.
        if (pos !== null && c > pos.peak) pos.peak = c;
      } else {
        // No position: the sell filled and the buy (if any) was rejected.
        pos = null;
        if (pendingKind !== null) {
          pendingKind = null;
          const at = fills.indexOf(pendingBar);
          if (at >= 0) fills.splice(at, 1);
        }
      }
      soldLast = false;
    } else if (held !== undefined && pos === null) {
      // First bar the position shows up: this is the fill bar.
      pos = { kind: pendingKind ?? 'clock', entryBar: idx, entryClose: c, peak: c };
      pendingKind = null;
    } else if (held !== undefined && pos !== null) {
      if (c > pos.peak) pos.peak = c;
    } else if (held === undefined && pos !== null) {
      pos = null;
    }
    // A buy that never showed up was rejected: forget its kind and its fill mark.
    if (!soldLast && pos === null && pendingKind !== null && idx > pendingBar) {
      pendingKind = null;
      const at = fills.indexOf(pendingBar);
      if (at >= 0) fills.splice(at, 1);
    }
    lastQty = held !== undefined ? held.qty : null;

    if (state.warmingUp || hist.length < MIN_BARS) return [];

    const n = hist.length;
    const close = c;

    // --- indicators (all from this bar's close, exactly as in the dev backtest) ---
    const hi31 = maxHigh(n - 31, n - 1);
    const lo31 = minLow(n - 31, n - 1);
    const rangeBps = (hi31 / lo31 - 1) * 10000;
    const coreSig = rangeBps >= CORE_RANGE_BPS && close > maxHigh(n - 1 - CORE_LOOKBACK, n - 2);

    const broke = close > maxHigh(n - 1 - FILL_LOOKBACK, n - 2);
    const prev1Broke = hist[n - 2].c > maxHigh(n - 2 - FILL_LOOKBACK, n - 3);
    const prev2Broke = hist[n - 3].c > maxHigh(n - 3 - FILL_LOOKBACK, n - 4);
    const fillSig = broke && !(prev1Broke && prev2Broke);

    const ret1 = (close / hist[n - 2].c - 1) * 10000;
    const ret5 = (close / hist[n - 6].c - 1) * 10000;
    const aboveEma = ema !== null && close > ema;

    const orders: (BuyInput | SellInput)[] = [];
    const cash = state.cash; // cash held when deciding; a sell in this reply never funds a buy
    const weightRoom = state.weightRoom(SYMBOL);
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

    function buySize(target: bigint): bigint | null {
      let size = target;
      if (size > cash) size = cash;
      if (size > weightRoom) size = weightRoom;
      if (size < minNotional) return null;
      return size;
    }

    function buy(kind: Kind, target: bigint): void {
      const size = buySize(target);
      if (size === null) return;
      orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS });
      pendingKind = kind;
      pendingBar = idx;
      fills.push(idx);
    }

    function sellAll(): void {
      if (held === undefined) return;
      orders.push({ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      soldLast = true;
    }

    if (pos !== null) {
      const entry = pos.entryClose;
      if (pos.kind === 'core') {
        if (
          close < pos.peak * (1 - CORE_TRAIL_BPS / 10000) ||
          close <= entry * (1 - CORE_STOP_BPS / 10000) ||
          idx - pos.entryBar >= CORE_MAXHOLD
        ) {
          sellAll();
        }
      } else {
        // filler / clock: the core signal always wins the slot.
        if (coreSig) {
          sellAll();
          buy('core', CORE_SIZE);
        } else if (pos.kind === 'clock' && fillSig) {
          sellAll();
          buy('filler', SMALL_SIZE);
        } else if (
          close >= entry * (1 + SMALL_TP_BPS / 10000) ||
          close <= entry * (1 - SMALL_SL_BPS / 10000) ||
          idx - pos.entryBar >= SMALL_MAXHOLD
        ) {
          sellAll();
        }
      }
    } else {
      if (coreSig) {
        buy('core', CORE_SIZE);
      } else if (fillSig) {
        buy('filler', SMALL_SIZE);
      } else {
        // Clock: keep the fill rate up so the race guardrail (>= 20 fills / 4 h) holds.
        let recent = 0;
        for (const f of fills) if (f > idx - CLOCK_WINDOW) recent++;
        if (recent < CLOCK_HARD_NEED) {
          buy('clock', SMALL_SIZE);
        } else if (recent < CLOCK_SOFT_NEED) {
          const cond = aboveEma ? ret1 > CLOCK_UP_BPS : ret5 < -CLOCK_DIP_BPS;
          if (cond) buy('clock', SMALL_SIZE);
        }
      }
    }

    return orders;
  },
});
