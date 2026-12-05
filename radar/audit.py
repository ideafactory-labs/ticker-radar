"""Audit the price signals for a few tickers against a second view of the same data.

    python3 -m radar.audit build/probe/prices.json NVDA SPY AAPL

For each ticker it fetches the full one-year chart (with split-adjusted closes) and
compares it with what the batch endpoint gave the site, then prints the moving averages
behind the trend signals. It flags any one-day move over 40%, which on a large stock is
almost always a split or data error rather than a real move. Live network; CI only.
"""
from __future__ import annotations

import datetime as dt
import json
import sys

from . import net, parse


def chart(ticker: str) -> dict:
    sym = ticker.replace(".", "-")
    raw = json.loads(net.text(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=1y&interval=1d&events=split", tries=2))
    res = raw["chart"]["result"][0]
    ts = res["timestamp"]
    q = res["indicators"]["quote"][0]["close"]
    adj = (res["indicators"].get("adjclose") or [{}])[0].get("adjclose")
    day = lambda t: dt.datetime.fromtimestamp(t, dt.timezone.utc).date().isoformat()
    splits = [(day(int(k)), f"{v.get('numerator')}:{v.get('denominator')}") for k, v in (res.get("events", {}).get("splits") or {}).items()]
    return {"close": [(day(t), c) for t, c in zip(ts, q) if c is not None],
            "adj": [(day(t), c) for t, c in zip(ts, adj or []) if c is not None], "splits": sorted(splits)}


def describe(name: str, series) -> str:
    closes = [c for _, c in series]
    n = len(closes)
    sma = lambda k, end=None: parse._sma(closes, k, end)
    jumps = [(series[i][0], round((closes[i] / closes[i - 1] - 1) * 100, 1)) for i in range(1, n) if abs(closes[i] / closes[i - 1] - 1) > 0.4]
    out = [f"  {name}: {n} closes {series[0][0]} .. {series[-1][0]}, last {closes[-1]:.2f}"]
    if n >= 210:
        out.append(f"    50d avg {sma(50):.2f}  200d avg {sma(200):.2f}  (gap {sma(50) - sma(200):+.2f});"
                   f" 10 days ago 50d {sma(50, n - 10):.2f} 200d {sma(200, n - 10):.2f} (gap {sma(50, n - 10) - sma(200, n - 10):+.2f})")
    out.append(f"    signals: {json.dumps({k: v for k, v in parse.price_signals(series).items() if k in ('cross', 'vs_ma50', 'vs_ma200', 'from_high', 'chg_1m')})}")
    out.append(f"    one-day moves over 40%: {jumps or 'none'}")
    return "\n".join(out)


def main(argv: list[str]) -> int:
    published = json.loads(open(argv[0]).read())["data"]
    for t in argv[1:]:
        print(f"== {t}")
        p = published.get(t)
        if p:
            print(f"  published: close {p['close']} as of {p['as_of']}; cross={p.get('cross')}; vs_ma50={p.get('vs_ma50')} vs_ma200={p.get('vs_ma200')}")
        try:
            c = chart(t)
            print(f"  splits in the last year: {c['splits'] or 'none'}")
            print(describe("chart close (not split-adjusted)", c["close"]))
            if c["adj"]:
                print(describe("chart adjclose (split-adjusted)", c["adj"]))
        except Exception as e:
            print(f"  chart fetch failed: {e}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
