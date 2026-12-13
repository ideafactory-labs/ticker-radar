"""Weekly digest: the page's story as one short email-sized note.

    python3 -m radar.digest --base https://ideafactory-labs.github.io/ticker-radar/ [--previous prev.md] > digest.md

Reads the published data files, compares them with the state hidden at the bottom of the
previous digest, and writes Markdown for a GitHub issue (GitHub emails issue creation to
people watching the repository). It contains market-wide information only: nothing about
anyone's watchlist or portfolio exists outside their browser, so nothing can leak here.

Layered like the site: the top section is the whole story in a few lines; everything
after it sits in collapsed sections.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
import urllib.request

STATUS_WORD = {"green": "OK", "amber": "Watch", "red": "Alert"}
STATUS_ICON = {"green": "🟢", "amber": "🟡", "red": "🔴"}
RANK = {"green": 0, "amber": 1, "red": 2}
STATE_WORD = {"falling": "still falling", "stabilising": "stabilising", "uptrend": "uptrend"}
STATE_RANK = {"falling": 0, "stabilising": 1, "uptrend": 2}
MARK = "<!-- ticker-radar-digest-state:"


def state_of(gist: dict, signals: dict | None) -> dict:
    """What we remember from one digest to the next."""
    sig = signals or {}
    return {
        "dials": {d["key"]: d["status"] for d in gist.get("dials", [])},
        "tech": {g["key"]: g["state"] for g in sig.get("tech", [])},
        "dips": {r["ticker"]: r["state"] for r in (sig.get("scan") or {}).get("dips", [])},
    }


def read_state(previous_markdown: str | None) -> dict | None:
    if not previous_markdown:
        return None
    m = re.search(re.escape(MARK) + r"\s*(\{.*?\})\s*-->", previous_markdown, re.S)
    if not m:
        return None
    try:
        raw = json.loads(m.group(1))
    except json.JSONDecodeError:
        return None
    # Keep only values of the shapes we write, so nothing from an old issue body can put
    # arbitrary text into a new digest.
    tick = re.compile(r"^[A-Z][A-Z0-9.\-]{0,6}$")
    key = re.compile(r"^[a-z_]{1,20}$")
    def pick(d, ok_key, ok_val):
        return {k: v for k, v in (d or {}).items() if isinstance(k, str) and ok_key.match(k) and v in ok_val} if isinstance(d, dict) else {}
    return {"dials": pick(raw.get("dials"), key, RANK), "tech": pick(raw.get("tech"), key, STATE_RANK),
            "dips": pick(raw.get("dips"), tick, STATE_RANK)}


def changes(now: dict, prev: dict | None, gist: dict, signals: dict | None) -> list[str]:
    """Plain sentences for what changed since the last digest. Empty on the first run."""
    if not prev:
        return []
    out = []
    names = {d["key"]: d["name"] for d in gist.get("dials", [])}
    for k, st in now["dials"].items():
        old = prev.get("dials", {}).get(k)
        if old and old != st:
            verb = "worsened" if RANK[st] > RANK[old] else "improved"
            out.append(f"**{names.get(k, k)}** {verb}: {STATUS_WORD[old]} → {STATUS_WORD[st]}.")
    gnames = {g["key"]: g["name"] for g in (signals or {}).get("tech", [])}
    for k, st in now["tech"].items():
        old = prev.get("tech", {}).get(k)
        if old and old != st:
            verb = "weakened" if STATE_RANK[st] < STATE_RANK[old] else "strengthened"
            out.append(f"**{gnames.get(k, k)}** {verb}: {STATE_WORD[old]} → {STATE_WORD[st]}.")
    old_dips = prev.get("dips", {})
    new = sorted(t for t in now["dips"] if t not in old_dips)
    turned = sorted(t for t, st in now["dips"].items() if old_dips.get(t) == "falling" and st != "falling")
    recovered = sorted(t for t in old_dips if t not in now["dips"])
    if new:
        out.append(f"Newly 30% or more below their 52-week high: {', '.join(new)}.")
    if turned:
        out.append(f"Stopped falling (back above their 50-day average): {', '.join(turned)}.")
    if recovered:
        out.append(f"No longer 30% below their high: {', '.join(recovered)}.")
    return out


def _pct(v, d=0):
    return "n/a" if v is None else f"{v:+.{d}f}%"


def build(gist: dict, briefing: list[dict], signals: dict | None, calendar: list[dict], today: dt.date,
          previous: str | None, site: str) -> tuple[str, str]:
    """(title, markdown body)."""
    now = state_of(gist, signals)
    prev = read_state(previous)
    ch = changes(now, prev, gist, signals)
    lines: list[str] = []
    title = f"Weekly digest · {today.strftime('%b %-d, %Y')}"

    lines.append(f"**{gist.get('summary', '').strip()}**")
    lines.append("")
    dial_bits = [f"{STATUS_ICON[d['status']]} {d['name']} {d['value']}" for d in gist.get("dials", [])]
    lines.append(" · ".join(dial_bits))
    lines.append("")
    lines.append("### What changed this week")
    if prev is None:
        lines.append("This is the first digest, so there is nothing to compare with yet. From next week this section lists every dial, tech area and large company that changed state.")
    elif ch:
        lines += [f"- {c}" for c in ch]
    else:
        lines.append("No dial or tech area changed state, and no large company newly fell 30% below its high.")
    lines.append("")

    end = (today + dt.timedelta(days=7)).isoformat()
    week = [e for e in calendar if today.isoformat() <= e["date"] <= end]
    key = [e for e in week if e["kind"] in ("fed", "data")]
    lines.append("### This week")
    if key:
        lines += [f"- **{dt.date.fromisoformat(e['date']).strftime('%a %b %-d')}:** {e['title']}" for e in key]
    else:
        lines.append("No Fed meetings or major data releases are scheduled in the next seven days.")
    lines.append("")

    if briefing:
        lines.append("<details><summary><b>What it means for your money</b></summary>\n")
        lines += [f"- **{b['title']}.** {b['text']}" for b in briefing if b.get("topic") != "coming"]
        lines.append("\n</details>\n")

    if gist.get("dials"):
        lines.append("<details><summary><b>The six dials</b></summary>\n")
        lines.append("| Dial | State | Reading |")
        lines.append("|---|---|---|")
        for d in gist["dials"]:
            lines.append(f"| {d['name']} | {STATUS_ICON[d['status']]} {STATUS_WORD[d['status']]} | {d['headline']} |")
        lines.append("\n</details>\n")

    if signals:
        cards = signals.get("cards", [])
        if cards:
            lines.append("<details><summary><b>Signals by area</b></summary>\n")
            for c in cards:
                lines.append(f"- **{c['title']}: {c['headline']}.** {c['shows']}")
            lines.append("\n</details>\n")
        tech = signals.get("tech", [])
        if tech:
            lines.append("<details><summary><b>Inside tech</b></summary>\n")
            lines.append("| Area | Trend | Above 50-day average | Typical stock vs its high | Month |")
            lines.append("|---|---|---|---|---|")
            for g in tech:
                lines.append(f"| {g['name']} | {STATE_WORD[g['state']].capitalize()} | {g['above_50d']} of {g['count']} | "
                             f"{_pct(g['median']['from_high'])} | {_pct(g['median']['chg_1m'])} |")
            lines.append("\n</details>\n")
        sc = signals.get("scan") or {}
        if sc.get("dips"):
            lines.append(f"<details><summary><b>Large companies far below their highs ({len(sc['dips'])})</b></summary>\n")
            lines.append("| Company | From high | Month | Trend |")
            lines.append("|---|---|---|---|")
            for r in sc["dips"][:25]:
                lines.append(f"| {r['ticker']} {r.get('name', '')} | {_pct(r['from_high'])} | {_pct(r['chg_1m'])} | {STATE_WORD[r['state']].capitalize()} |")
            lines.append("\nA list of what has moved, for awareness. A large fall is not by itself a reason to buy.\n\n</details>\n")

    other = [e for e in week if e["kind"] not in ("fed", "data")]
    if other:
        lines.append("<details><summary><b>Also on the calendar</b></summary>\n")
        lines += [f"- {dt.date.fromisoformat(e['date']).strftime('%a %b %-d')}: {e['title']}" for e in other]
        lines.append("\n</details>\n")

    lines.append(f"[Open the site]({site}) for your own watchlist and portfolio, which stay in your browser and are never part of this digest.")
    lines.append("")
    lines.append("General information built by fixed rules from public data. It is not advice for your situation.")
    lines.append("")
    lines.append(f"{MARK} {json.dumps(now, separators=(',', ':'), sort_keys=True)} -->")
    return title, "\n".join(lines) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True, help="published site URL")
    ap.add_argument("--previous", help="file holding the previous digest's Markdown")
    ap.add_argument("--today")
    ap.add_argument("--title-out", help="write the title to this file")
    a = ap.parse_args(argv)
    base = a.base.rstrip("/") + "/"

    def get(name):
        try:
            with urllib.request.urlopen(urllib.request.Request(base + f"data/{name}.json", headers={"User-Agent": "ticker-radar-digest"}), timeout=30) as r:
                return json.loads(r.read())["data"]
        except Exception as e:
            print(f"digest: could not read {name}: {e}", file=sys.stderr)
            return None

    gist = get("gist")
    if not gist:
        print("digest: no gist data; not writing a digest", file=sys.stderr)
        return 1
    previous = None
    if a.previous:
        try:
            previous = open(a.previous).read()
        except OSError:
            previous = None
    today = dt.date.fromisoformat(a.today) if a.today else dt.date.today()
    title, body = build(gist, get("briefing") or [], get("signals"), get("calendar") or [], today, previous, base)
    if a.title_out:
        open(a.title_out, "w").write(title)
    sys.stdout.write(body)
    return 0


if __name__ == "__main__":
    sys.exit(main())
