"""The briefing: a few plain sentences on what the numbers mean for an ordinary person's money.

Built only from data already on the page (the gist dials, T-bill yields, indicators, market
funds and the calendar), so every number in it can be checked against the section it came
from. It explains and gives context; it never says to buy or sell anything.
"""
from __future__ import annotations

import datetime as dt

GOOD, NEUTRAL, CAUTION = "good", "neutral", "caution"


def _pct(v: float, d: int = 1) -> str:
    return f"{v:.{d}f}%"


def _signed(v: float, d: int = 1) -> str:
    return f"{v:+.{d}f}%"


def _dial(gist: dict, key: str) -> dict | None:
    return next((d for d in gist.get("dials", []) if d["key"] == key), None)


def _part(dial: dict | None, label: str) -> str | None:
    if not dial:
        return None
    return next((p["value"] for p in dial["parts"] if p["label"] == label), None)


def _num(s: str | None) -> float | None:
    if s is None:
        return None
    try:
        return float(s.replace("%", "").replace("+", "").replace(",", "").replace("k", "").split()[0])
    except (ValueError, IndexError):
        return None


def _lc(label: str) -> str:
    """Lower-case a label for mid-sentence use, keeping acronyms ("US bonds") and proper nouns."""
    first, _, rest = label.partition(" ")
    keep = first.isupper() or first in ("Treasuries",)
    words = [first if keep else first.lower()] + [w if w[:1].isupper() and w in ("Treasuries", "US") else w for w in rest.split()]
    return " ".join(w for w in words if w)


def week(glance: list[dict]) -> dict | None:
    """How the main markets did over the last five trading days."""
    rows = [g for g in glance if g.get("chg_1w") is not None]
    spy = next((g for g in rows if g["ticker"] == "SPY"), None)
    if not spy:
        return None
    others = sorted((g for g in rows if g["ticker"] != "SPY"), key=lambda g: g["chg_1w"])
    w = round(spy["chg_1w"], 1)
    verb = "rose" if w > 0 else "fell" if w < 0 else "was flat"
    text = f"US stocks (S&P 500) {verb} {abs(spy['chg_1w']):.1f}% over the last week" if verb != "was flat" else "US stocks (S&P 500) were flat over the last week"
    if others:
        best, worst = others[-1], others[0]
        low = "worst" if worst["chg_1w"] < 0 else "least"
        text += f"; {_lc(best['label'])} did best ({_signed(best['chg_1w'])}) and {_lc(worst['label'])} {low} ({_signed(worst['chg_1w'])})"
    text += "."
    tone = GOOD if spy["chg_1w"] >= 1 else CAUTION if spy["chg_1w"] <= -2 else NEUTRAL
    return {"topic": "week", "title": "This week", "text": text, "tone": tone}


def cash(bill_yield: float | None, inflation: float | None) -> dict | None:
    """Is cash keeping up with prices?"""
    if bill_yield is None or inflation is None:
        return None
    gap = bill_yield - inflation
    if gap >= 0.25:
        text = (f"Short-term US Treasury bills pay {_pct(bill_yield, 2)}, more than inflation ({_pct(inflation)}), so cash held in "
                f"T-bills or a money-market fund is growing in real terms. A savings account paying much less than "
                f"{_pct(inflation)} is losing buying power.")
        tone = GOOD
    elif gap > -0.25:
        text = (f"Short-term US Treasury bills pay {_pct(bill_yield, 2)}, about the same as inflation ({_pct(inflation)}), so cash "
                f"in T-bills or a money-market fund roughly keeps its buying power. A savings account paying much less "
                f"is losing value.")
        tone = NEUTRAL
    else:
        text = (f"Inflation ({_pct(inflation)}) is higher than what short-term Treasury bills pay ({_pct(bill_yield, 2)}), so "
                f"even the safest cash is slowly losing buying power.")
        tone = CAUTION
    return {"topic": "cash", "title": "Your cash", "text": text, "tone": tone}


def stocks(gist: dict) -> dict | None:
    val, mkt = _dial(gist, "valuation"), _dial(gist, "market")
    if not val and not mkt:
        return None
    bits, tone = [], NEUTRAL
    if val:
        bits.append({"red": "Stocks are expensive compared with the size of the economy, more than at any point since 1970"
                            if "100%" in (_part(val, "Higher than this share of history") or "") else
                            "Stocks are expensive compared with the size of the economy, more than at almost any point since 1970",
                     "amber": "Stocks are somewhat expensive by long-run standards",
                     "green": "Stocks are fairly valued by long-run standards"}[val["status"]])
    if mkt:
        bits.append({"red": "the market is in a downtrend", "amber": "the market trend is mixed",
                     "green": "the market is in an uptrend"}[mkt["status"]])
    text = (bits[0] + (", and " + bits[1] if len(bits) > 1 else "")) + "."
    if (val and val["status"] == "red") and (mkt and mkt["status"] == "red"):
        text += (" Periods like this have often meant bigger swings and lower returns over the following years. Money you "
                 "will need within a few years is usually kept out of stocks, and many long-term investors keep investing "
                 "a fixed amount regularly rather than putting in large sums at once.")
        tone = CAUTION
    elif val and val["status"] == "red":
        text += " High valuations have tended to mean lower long-run returns, though they can last for years."
        tone = CAUTION
    elif mkt and mkt["status"] == "green":
        tone = GOOD
    return {"topic": "stocks", "title": "Stocks", "text": text, "tone": tone}


def borrowing(mortgage: float | None, bill_yield: float | None) -> dict | None:
    if mortgage is None:
        return None
    text = f"A 30-year fixed mortgage averages {_pct(mortgage, 2)}."
    if bill_yield is not None:
        text += (f" Paying off debt that charges more than {_pct(bill_yield, 2)} (what safe T-bills pay) earns you that "
                 f"interest rate with no risk; credit-card debt, often above 20%, is the clearest case.")
    return {"topic": "borrowing", "title": "Borrowing", "text": text, "tone": NEUTRAL}


def economy(gist: dict) -> dict | None:
    jobs, rec = _dial(gist, "jobs"), _dial(gist, "recession")
    if not jobs and not rec:
        return None
    parts, tone = [], NEUTRAL
    if jobs:
        u = jobs["value"]
        parts.append({"green": f"The job market is steady (unemployment {u})",
                      "amber": f"The job market is softening (unemployment {u})",
                      "red": f"The job market is weakening fast (unemployment {u})"}[jobs["status"]])
    if rec:
        c = rec.get("curve") or {}
        if rec["status"] == "red":
            parts.append("several recession warnings are active")
            tone = CAUTION
        elif c.get("inverted"):
            parts.append("the yield curve is inverted, a classic early recession warning")
            tone = CAUTION
        elif c.get("months_since_inverted") is not None and c["months_since_inverted"] <= 18:
            parts.append(f"the yield curve was inverted {c['months_since_inverted']} months ago, an early warning that has "
                         "often come a year or two before recessions")
        else:
            parts.append("the usual recession warnings are quiet")
    warning = rec is not None and not parts[-1].startswith("the usual")
    if len(parts) == 2:
        text = parts[0] + (", but " if jobs["status"] == "green" and warning else ", and ") + parts[1] + "."
    else:
        text = parts[0][0].upper() + parts[0][1:] + "."
    if jobs and jobs["status"] == "green" and warning:
        text += " A steady job market is the main thing holding that risk off; the monthly jobs report is the one to watch."
    if jobs and jobs["status"] == "red":
        tone = CAUTION
    return {"topic": "economy", "title": "Jobs and recession risk", "text": text, "tone": tone}


def coming_up(calendar: list[dict], today: dt.date, days: int = 7) -> dict | None:
    end = (today + dt.timedelta(days=days)).isoformat()
    ev = [e for e in calendar if today.isoformat() <= e["date"] <= end and e["kind"] in ("fed", "data")]
    if not ev:
        return None
    names = []
    for e in ev:
        d = dt.date.fromisoformat(e["date"]).strftime("%a %b %-d")
        names.append(f"{e['title']} ({d})")
    return {"topic": "coming", "title": "Coming up", "text": "Market-moving events in the next week: " + "; ".join(names[:3]) + ".",
            "tone": NEUTRAL}


def build(gist: dict, bills: list[dict] | None, indicators: dict | None, glance: list[dict] | None,
          calendar: list[dict] | None, today: dt.date) -> list[dict]:
    """The briefing items, most useful first. Missing inputs drop their item, never guess."""
    bill = next((b["yield"] for b in (bills or []) if b["label"] == "13-week bill"), None)
    infl = _num(_part(_dial(gist, "inflation"), "CPI, year over year"))
    mort = (indicators or {}).get("MORTGAGE30US", {}).get("latest")
    items = [week(glance or []), cash(bill, infl), stocks(gist), economy(gist), borrowing(mort, bill),
             coming_up(calendar or [], today)]
    return [i for i in items if i]
