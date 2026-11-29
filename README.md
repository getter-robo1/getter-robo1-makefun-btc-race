# getter-robo1-makefun-btc-race

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/getter-robo1/getter-robo1-makefun-btc-race/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/getter-robo1/getter-robo1-makefun-btc-race/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A cost-aware BTC scalp bot for make.fun's 4-hour race on 1-minute cbBTC/USDC bars. It trades one asset (CBBTC) long-only: a rare big "core" trend trade (30-bar range ≥ 48 bps + 18-bar breakout, up to $1,000, trailing stop 30 bps) carries the profit, while small $100 "filler" breakout trades and a "clock" rate-keeper buy the ≥ 20 fills the race guardrail demands. Every order caps slippage at 100 bps. Fully deterministic — no wall clock, no randomness, no network. Dev-window grade (harness): net PnL +$2.22, 149 trades, max drawdown 0.95%. See BUILD_NOTES.md for the strategy, the numbers, and the known limits.

## Run it

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=thf4xkts&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
