# stocks-race-bot-20261202

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/miuoas47-gif/stocks-race-bot-20261202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/miuoas47-gif/stocks-race-bot-20261202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A Donchian breakout bot that trades four tokenized US stocks and ETFs on Solana (NVDAx, QQQx, SPYx and TSLAx) on 1-minute on-chain bars, with $1,000 of paper money, for the highest net PnL over 24 hours. It only buys a genuine 4-hour breakout — a close above the highest close of the previous 240 bars — in two slices sized to 30% of equity, banks half at +2% over cost, and sells when the close breaks below the trailing 240-bar low or the position falls 1.5% under cost. On the published dev window it made +$7.64 net PnL over 26 trades with a 0.7% maximum drawdown, clearing the dev gate and the race window's 20-trade bar.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1: newline-delimited JSON on stdin and stdout, one reply per batch, echoing its seq. It needs nothing but the Node 22 standard library — no network, no wall clock, no files outside the repository, no randomness — so two runs on the same bars answer alike.

---

<sub>Entered on [make.fun](https://make.fun/?ref=6gvkzysc&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
