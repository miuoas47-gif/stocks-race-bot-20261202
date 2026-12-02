// Four-asset Donchian breakout bot for make.fun bars-replay/v1.
//
// Strategy, in one paragraph: wait for a genuine 4-hour breakout. A symbol is
// bought only when its latest 1-minute close beats the highest close of the
// previous 240 bars, in two slices (half now, the rest five bars later if the
// breakout still holds), sized to 30% of equity. The position is left alone
// while it trends: half is banked at +2% over cost, and the rest is sold when
// the close breaks below the lowest close of the previous 240 bars or the
// position falls 1.5% under cost. Slicing the exit the same way (half on the
// signal, the rest on the next bar) keeps the filled-trade count above the
// race window's 20-trade bar without churning. Everything is integer math on
// the protocol's own scales, so two runs on the same bars answer alike.
//
// Protocol: newline-delimited JSON on stdin/stdout. hello once, one batch per
// minute (each carrying that minute's bars, the previous batch's fills and the
// account), then done. One reply per batch, echoing its seq. No network, no
// wall clock, no files, no randomness: the answer is a pure function of the
// bars seen so far.

import * as readline from "node:readline";

const LOOKBACK = 240; // bars of trailing high/low for the breakout
const SIZE_BPS = 3000; // target position size, in bps of equity
const STOP_BPS = 150; // stop loss, in bps under cost
const TAKE_BPS = 200; // bank half the position, in bps over cost
const SLICE_BARS = 5; // bars between the two entry slices
const MAX_SLIPPAGE_BPS = 200; // max slippage vs the latest close
const MIN_NOTIONAL = 1_000_000n; // 1 USDC, in quote units

type Bar = { symbol: string; c: bigint };
type Position = { qty: bigint; cost: bigint };

type SymState = {
  symbol: string;
  priceScale: number;
  qtyScale: number;
  closes: bigint[];
  stage: number; // 0 flat, 1 first slice in, 2 full, 3 half banked, -1 exit half sold
  sinceEntry: number;
};

const states = new Map<string, SymState>();
let symbols: string[] = [];
let quoteScale = 6;
let cash = 0n;
let equity = 0n;
let orderNo = 0;

function quoteUnits(qty: bigint, price: bigint, st: SymState): bigint {
  // value in quote units: qty * price / 10^(qtyScale + priceScale - quoteScale)
  const shift = BigInt(st.qtyScale + st.priceScale - quoteScale);
  return (qty * price) / 10n ** shift;
}

function maxBig(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

function decide(batch: any): any[] {
  const orders: any[] = [];
  cash = BigInt(batch.account.cash_quote_units);
  equity = BigInt(batch.account.equity_quote_units);
  const held = new Map<string, Position>();
  for (const p of batch.account.positions as any[]) {
    held.set(p.symbol, {
      qty: BigInt(p.qty),
      cost: BigInt(p.cost_quote_units),
    });
  }
  let cashLeft = cash;

  for (const bar of batch.bars as any[]) {
    const st = states.get(bar.symbol);
    if (!st) continue;
    st.closes.push(BigInt(bar.c));
    if (st.closes.length > LOOKBACK + 1) {
      st.closes.splice(0, st.closes.length - (LOOKBACK + 1));
    }
  }

  for (const sym of symbols) {
    const st = states.get(sym);
    if (!st || st.closes.length < LOOKBACK + 1) continue;
    const pos = held.get(sym);
    const qty = pos ? pos.qty : 0n;
    const cost = pos ? pos.cost : 0n;
    const close = st.closes[st.closes.length - 1];
    const window = st.closes.slice(0, LOOKBACK);
    let hi = window[0];
    let lo = window[0];
    for (const v of window) {
      if (v > hi) hi = v;
      if (v < lo) lo = v;
    }

    // Reconcile the stage machine with what the account actually holds.
    if (qty === 0n) {
      st.stage = 0;
      st.sinceEntry = 0;
      continue;
    }
    if (st.stage === 0) st.stage = 2;

    // A sliced exit leaves half to sell on this bar.
    if (st.stage === -1) {
      orders.push(sell(sym, qty));
      st.stage = 0;
      continue;
    }

    const value = quoteUnits(qty, close, st);

    if (st.stage === 1) {
      st.sinceEntry += 1;
      if (st.sinceEntry >= SLICE_BARS && close > hi) {
        const target = (equity * BigInt(SIZE_BPS)) / 10000n;
        let add = target - value;
        if (add < 0n) add = 0n;
        if (add > cashLeft) add = cashLeft;
        if (add >= MIN_NOTIONAL) {
          orders.push(buy(sym, add));
          cashLeft -= add;
        }
        st.stage = 2;
      }
    }

    if (cost > 0n) {
      const retBps = ((value - cost) * 10000n) / cost;
      if (st.stage === 2 && retBps >= BigInt(TAKE_BPS)) {
        const half = qty / 2n;
        if (half > 0n) {
          orders.push(sell(sym, half));
          st.stage = 3;
        }
      } else if (close < lo || retBps <= BigInt(-STOP_BPS)) {
        const half = qty / 2n;
        if (half > 0n) {
          orders.push(sell(sym, half));
          st.stage = -1;
        } else {
          orders.push(sell(sym, qty));
          st.stage = 0;
        }
      }
    }
  }

  // Entries: only for symbols we hold nothing of, after exits are planned.
  for (const sym of symbols) {
    const st = states.get(sym);
    if (!st || st.closes.length < LOOKBACK + 1) continue;
    const pos = held.get(sym);
    const qty = pos ? pos.qty : 0n;
    if (qty !== 0n || st.stage !== 0) continue;
    const close = st.closes[st.closes.length - 1];
    const window = st.closes.slice(0, LOOKBACK);
    let hi = window[0];
    for (const v of window) if (v > hi) hi = v;
    if (close > hi) {
      const target = (equity * BigInt(SIZE_BPS)) / 10000n;
      let add = target / 2n;
      if (add > cashLeft) add = cashLeft;
      if (add >= MIN_NOTIONAL) {
        orders.push(buy(sym, add));
        cashLeft -= add;
        st.stage = 1;
        st.sinceEntry = 0;
      }
    }
  }

  return orders.slice(0, 16);
}

function buy(symbol: string, notional: bigint): any {
  orderNo += 1;
  return {
    side: "buy",
    client_id: `b${orderNo}-${symbol}`,
    symbol,
    notional_quote_units: notional.toString(),
    max_slippage_bps: MAX_SLIPPAGE_BPS,
  };
}

function sell(symbol: string, qty: bigint): any {
  orderNo += 1;
  return {
    side: "sell",
    client_id: `s${orderNo}-${symbol}`,
    symbol,
    qty: qty.toString(),
    max_slippage_bps: MAX_SLIPPAGE_BPS,
  };
}

async function main(): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.type === "hello") {
      quoteScale = msg.capital.quote_scale;
      symbols = [];
      for (const s of msg.symbols) {
        symbols.push(s.symbol);
        states.set(s.symbol, {
          symbol: s.symbol,
          priceScale: s.price_scale,
          qtyScale: s.qty_scale,
          closes: [],
          stage: 0,
          sinceEntry: 0,
        });
      }
    } else if (msg.type === "batch") {
      const orders = decide(msg);
      process.stdout.write(
        JSON.stringify({ type: "reply", seq: msg.seq, orders }) + "\n",
      );
    } else if (msg.type === "done") {
      break;
    }
  }
}

main().catch((err) => {
  process.stderr.write(String(err && (err as Error).stack || err) + "\n");
  process.exit(1);
});
