"""Signals board: what is happening across asset classes and inside tech, in layers.

Layer 1: one card per area (cash, bonds, US stocks, tech, international, gold).
Layer 2: what the data shows, what disciplined investors often consider, and the risk.
Layer 3: the detail behind it (tech groups and their members, dips and highs, regions).

Pure functions over data already built for the page. Every sentence is produced by a rule
in this file from a number on the page; nothing here says to buy or sell a security.
"""
from __future__ import annotations

from statistics import median

FALLING, STABILISING, UPTREND = "falling", "stabilising", "uptrend"

# Tech, split the way the industry is: who makes the chips, who builds and powers the data
# centres, who trains and serves the models, and who sells the software. Public companies
# only: leading model labs such as OpenAI and Anthropic are private, so the "AI platforms"
# group holds the listed companies that build models and rent out the computing for them.
TECH_GROUPS = [
    {"key": "chips", "name": "Chips", "plural": True, "what": "Companies that design or make semiconductors and the machines that make them.",
     "tickers": ["NVDA", "AMD", "AVGO", "TSM", "ASML", "AMAT", "LRCX", "KLAC", "MU", "INTC", "QCOM", "ARM", "MRVL", "TXN"]},
    {"key": "infra", "name": "AI infrastructure", "what": "Servers, networking, data centres and the power they run on.",
     "tickers": ["SMCI", "DELL", "ANET", "VRT", "EQIX", "DLR", "CEG", "VST", "HPE", "PSTG", "NTAP", "CSCO"]},
    {"key": "platforms", "name": "AI platforms", "plural": True, "what": "Listed companies that build AI models and rent out the computing to run them. "
     "The leading model labs (OpenAI, Anthropic) are private and cannot be tracked here.",
     "tickers": ["MSFT", "GOOGL", "AMZN", "META", "ORCL", "IBM", "BABA"]},
    {"key": "software", "name": "Software", "what": "Companies that sell business and data software, mostly by subscription.",
     "tickers": ["CRM", "NOW", "ADBE", "INTU", "WDAY", "SNOW", "DDOG", "PLTR", "TEAM", "MDB", "ADSK"]},
    {"key": "security", "name": "Cybersecurity", "what": "Companies that protect networks, devices and cloud systems.",
     "tickers": ["CRWD", "PANW", "ZS", "NET", "FTNT", "OKTA", "S"]},
]

REGIONS = [("SPY", "United States", "S&P 500"), ("VXUS", "All international", "every market outside the US"),
           ("VEA", "Developed markets", "Europe, Japan, Canada, Australia"), ("VWO", "Emerging markets", "China, India, Taiwan, Brazil"),
           ("VGK", "Europe", ""), ("EWJ", "Japan", ""), ("MCHI", "China", ""), ("INDA", "India", "")]

STATE_WORD = {FALLING: "still falling", STABILISING: "stabilising", UPTREND: "in an uptrend"}


def member_state(p: dict) -> str | None:
    """Where one stock is in its trend. Below its 50-day average: still falling. Back above the
    50-day but below the 200-day: stabilising. Above both: uptrend."""
    a50, a200 = p.get("vs_ma50"), p.get("vs_ma200")
    if a50 is None:
        return None
    if a50 < 0:
        return FALLING
    if a200 is None or a200 < 0:
        return STABILISING
    return UPTREND


def _row(t: str, p: dict, name: str = "") -> dict:
    return {"ticker": t, "name": name, "close": p["close"], "state": member_state(p),
            **{k: p.get(k) for k in ("change_pct", "chg_1w", "chg_1m", "chg_3m", "chg_ytd", "chg_1y", "from_high", "vs_ma50", "vs_ma200")}}


def group_stats(group: dict, prices: dict, names: dict | None = None, min_members: int = 3) -> dict | None:
    """Summary of one tech group from its members' prices. Medians, so one stock cannot swing it."""
    rows = [_row(t, prices[t], (names or {}).get(t, "")) for t in group["tickers"] if t in prices and member_state(prices[t])]
    if len(rows) < min_members:
        return None
    n = len(rows)
    above50 = sum(1 for r in rows if r["vs_ma50"] >= 0)
    above200 = sum(1 for r in rows if r["vs_ma200"] is not None and r["vs_ma200"] >= 0)
    # Uptrend needs both: most members above their long-term average and at least half above
    # the short-term one. Above the 200-day but below the 50-day is a group rolling over.
    if above200 / n >= 0.6 and above50 / n >= 0.5:
        state = UPTREND
    elif above50 / n >= 0.5:
        state = STABILISING
    else:
        state = FALLING

    def med(k):
        vals = [r[k] for r in rows if r[k] is not None]
        return round(median(vals), 1) if vals else None
    rows.sort(key=lambda r: r["from_high"])
    return {"key": group["key"], "name": group["name"], "plural": bool(group.get("plural")), "what": group["what"], "state": state, "count": n,
            "above_50d": above50, "above_200d": above200,
            "median": {k: med(k) for k in ("chg_1m", "chg_3m", "chg_ytd", "from_high")}, "members": rows}


def scan(tickers: list[str], prices: dict, names: dict | None = None, dip: float = -30.0, near_high: float = -3.0) -> dict:
    """Large companies far below their 52-week high, and those at or near it."""
    dips, highs = [], []
    for t in tickers:
        p = prices.get(t)
        if not p or p.get("from_high") is None or member_state(p) is None:
            continue
        if p["from_high"] <= dip:
            dips.append(_row(t, p, (names or {}).get(t, "")))
        elif p["from_high"] >= near_high:
            highs.append(_row(t, p, (names or {}).get(t, "")))
    dips.sort(key=lambda r: r["from_high"])
    highs.sort(key=lambda r: -r["from_high"])
    counted = sum(1 for t in tickers if t in prices)
    return {"dips": dips, "highs": highs, "counted": counted,
            "dips_falling": sum(1 for r in dips if r["state"] == FALLING),
            "dips_turning": sum(1 for r in dips if r["state"] != FALLING)}


def dollar_trend(series: list[tuple[str, float]]) -> dict | None:
    """Broad US dollar index: change over about three months (63 trading days) and a year."""
    if len(series) < 70:
        return None
    last = series[-1][1]
    m3 = (last / series[-64][1] - 1) * 100
    y1 = (last / series[-253][1] - 1) * 100 if len(series) >= 253 else None
    direction = "weaker" if m3 <= -1 else "stronger" if m3 >= 1 else "little changed"
    return {"as_of": series[-1][0], "chg_3m": round(m3, 1), "chg_1y": round(y1, 1) if y1 is not None else None, "direction": direction}


def international(prices: dict, dollar: dict | None) -> dict | None:
    rows = [{"label": label, "note": note, **_row(t, prices[t])} for t, label, note in REGIONS if t in prices]
    us = next((r for r in rows if r["ticker"] == "SPY"), None)
    intl = next((r for r in rows if r["ticker"] in ("VXUS", "VEA")), None)
    if not us or not intl:
        return None
    return {"rows": rows, "dollar": dollar, "vs_us_ytd": _diff(intl["chg_ytd"], us["chg_ytd"]), "vs_us_3m": _diff(intl["chg_3m"], us["chg_3m"]),
            "benchmark": intl["ticker"]}


def _diff(a, b):
    return round(a - b, 1) if a is not None and b is not None else None


def _s(v: float | None, d: int = 1) -> str:
    return "n/a" if v is None else f"{v:+.{d}f}%"


# ---------------------------------------------------------------- cards
def card(key, title, tone, headline, shows, consider, risk, **extra) -> dict:
    return {"key": key, "title": title, "tone": tone, "headline": headline, "shows": shows, "consider": consider, "risk": risk, **extra}


def cash_card(bill: float | None, inflation: float | None) -> dict | None:
    if bill is None or inflation is None:
        return None
    real = bill - inflation
    tone = "good" if real >= 0.25 else "neutral" if real > -0.25 else "caution"
    head = f"T-bills pay {bill:.2f}%"
    shows = (f"A 3-month US Treasury bill pays {bill:.2f}% a year. Inflation is {inflation:.1f}%, so after inflation cash in "
             f"T-bills earns about {real:+.1f}% a year.")
    consider = ("Keeping an emergency fund and any money needed in the next one to three years in T-bills or a money-market "
                "fund, rather than in a bank account paying much less. The yield moves with Federal Reserve decisions.")
    risk = ("If the Fed cuts rates, this yield falls within weeks. Over many years, cash has returned far less than stocks, so "
            "holding too much of it has its own cost.")
    return card("cash", "Cash", tone, head, shows, consider, risk)


def bonds_card(prices: dict, ten_year: float | None, inflation: float | None) -> dict | None:
    agg, tlt = prices.get("AGG"), prices.get("TLT")
    if not agg:
        return None
    falling = (agg.get("vs_ma200") or 0) < 0
    tone = "caution" if falling else "neutral"
    head = f"Bond funds {_s(agg.get('chg_ytd'))} this year"
    shows = f"The broad US bond market fund (AGG) is {_s(agg.get('chg_ytd'))} this year"
    if tlt:
        shows += f" and long-dated Treasuries (TLT) are {_s(tlt.get('chg_ytd'))}"
    shows += "."
    if ten_year is not None:
        shows += f" A 10-year Treasury now yields {ten_year:.2f}%."
    if inflation is not None and inflation > 3:
        shows += f" With inflation at {inflation:.1f}%, bond prices have been under pressure."
    consider = ("Matching bond length to when the money is needed. When inflation is above target, many investors favour "
                "short-term bonds and T-bills, which lose little when rates rise; longer bonds pay off most if inflation "
                "and rates come down. Higher yields today also mean more income for new money.")
    risk = "If inflation stays high and rates rise further, longer bonds fall more. If the economy weakens, they usually rise."
    return card("bonds", "Bonds", tone, head, shows, consider, risk)


def us_stocks_card(gist: dict, sc: dict) -> dict | None:
    val = next((d for d in gist.get("dials", []) if d["key"] == "valuation"), None)
    mkt = next((d for d in gist.get("dials", []) if d["key"] == "market"), None)
    if not mkt:
        return None
    tone = {"red": "caution", "amber": "neutral", "green": "good"}[mkt["status"]]
    head = {"red": "Downtrend", "amber": "Mixed trend", "green": "Uptrend"}[mkt["status"]]
    shows = mkt["headline"]
    if val:
        shows += f" {val['headline']}"
    if sc["counted"]:
        shows += (f" Of the {sc['counted']} largest US companies tracked here, {len(sc['dips'])} {'is' if len(sc['dips']) == 1 else 'are'} 30% or more below their "
                  f"52-week high ({sc['dips_falling']} still falling, {sc['dips_turning']} stabilising) and {len(sc['highs'])} are "
                  f"within 3% of their high.")
    consider = ("Holding to a mix of stocks, bonds and cash chosen in calmer times and rebalancing back to it, rather than "
                "making large moves on headlines. Continuing regular contributions through falls. Keeping money needed within "
                "a few years out of stocks.")
    risk = ("Expensive markets can stay expensive for years, and downtrends can reverse quickly; people who sell to wait for "
            "a better moment often miss the recovery.")
    return card("us", "US stocks", tone, head, shows, consider, risk)


def tech_card(groups: list[dict]) -> dict | None:
    if not groups:
        return None
    falling = [g for g in groups if g["state"] == FALLING]
    up = [g for g in groups if g["state"] == UPTREND]
    tone = "caution" if len(falling) >= len(groups) / 2 else "good" if len(up) > len(groups) / 2 else "neutral"
    worst = min(groups, key=lambda g: g["median"]["from_high"])
    best = max(groups, key=lambda g: g["median"]["from_high"])
    head = f"{len(falling)} of {len(groups)} areas falling" if falling else "Holding up"
    shows = "; ".join(f"{g['name']} {'are' if g['plural'] else 'is'} {STATE_WORD[g['state']]} (typical stock {_s(g['median']['from_high'], 0)} from its high)" for g in groups) + "."
    if worst is not best:
        shows += f" {worst['name']} {'have' if worst['plural'] else 'has'} fallen furthest; {best['name']} {'have' if best['plural'] else 'has'} held up best."
    consider = ("Checking how much tech you already own: broad US index funds hold a large share in these same companies. For "
                "individual stocks, waiting until the price is back above its 50-day average (“stabilising”) rather than buying "
                "while it is still falling, buying in several pieces, and keeping any single stock a small part of the total.")
    risk = ("Sharp falls can continue, and a stock that stabilises can turn down again. Results depend on company earnings, "
            "which this page does not yet track.")
    return card("tech", "Tech", tone, head, shows, consider, risk)


def intl_card(intl: dict | None) -> dict | None:
    if not intl:
        return None
    ytd, m3, d = intl["vs_us_ytd"], intl["vs_us_3m"], intl["dollar"]
    ahead = ytd is not None and ytd > 0
    tone = "good" if ahead and (m3 or 0) >= 0 else "neutral"
    head = (f"{'Ahead of' if ahead else 'Behind'} the US by {abs(ytd):.1f} pts this year" if ytd is not None else "International")
    bench = next(r for r in intl["rows"] if r["ticker"] == intl["benchmark"])
    us = next(r for r in intl["rows"] if r["ticker"] == "SPY")
    shows = (f"{bench['label']} stocks are {_s(bench['chg_ytd'])} this year against {_s(us['chg_ytd'])} for the US, and "
             f"{_s(bench['chg_3m'])} against {_s(us['chg_3m'])} over three months.")
    if d:
        shows += f" The US dollar is {d['direction']} ({_s(d['chg_3m'])} in three months); a weaker dollar lifts returns from foreign holdings."
    consider = ("Holding some stocks outside the US for diversification. The US is roughly 60% of the world’s stock market value, "
                "and many US investors hold far less abroad than the remaining 40%. A single total-international fund is the "
                "simplest route; separate developed and emerging funds give more control.")
    risk = ("International stocks lagged the US for most of the last 15 years. Returns also move with currencies and with "
            "politics in each country, and emerging markets swing more.")
    return card("intl", "International", tone, head, shows, consider, risk)


def gold_card(prices: dict) -> dict | None:
    g = prices.get("GLD")
    if not g:
        return None
    down = (g.get("vs_ma200") or 0) < 0
    tone = "caution" if down and g["from_high"] <= -15 else "neutral" if down else "good"
    head = f"{_s(g['from_high'], 0)} from its high"
    shows = (f"Gold (through the GLD fund) is {_s(g.get('chg_ytd'))} this year, {_s(g['from_high'], 0)} from its 52-week high and "
             f"{_s(g.get('from_low'), 0)} above its 52-week low. It is {'below' if down else 'above'} its 200-day average.")
    consider = ("Treating gold as a small diversifier, commonly up to about a tenth of a portfolio, held because it often moves "
                "differently from stocks and bonds. Investors who hold it tend to rebalance to their chosen share rather than "
                "buy more after rises or sell after falls.")
    risk = "Gold pays no interest or dividends, and it can fall for years at a time."
    return card("gold", "Gold", tone, head, shows, consider, risk)


def build(prices: dict, gist: dict, bill: float | None, ten_year: float | None, inflation: float | None,
          large_caps: list[str], dollar_series: list | None, names: dict | None = None) -> dict:
    groups = [g for g in (group_stats(grp, prices, names) for grp in TECH_GROUPS) if g]
    sc = scan(large_caps, prices, names)
    intl = international(prices, dollar_trend(dollar_series) if dollar_series else None)
    cards = [cash_card(bill, inflation), bonds_card(prices, ten_year, inflation), us_stocks_card(gist, sc), tech_card(groups),
             intl_card(intl), gold_card(prices)]
    return {"cards": [c for c in cards if c], "tech": groups, "scan": sc, "international": intl}
