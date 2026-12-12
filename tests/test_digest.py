"""Weekly digest: what it says, what it remembers, and what it refuses to carry over."""
import datetime as dt
import unittest

from radar import digest

TODAY = dt.date(2026, 12, 14)
GIST = {"summary": "In the US, stocks are very expensive and jobs are steady.",
        "dials": [{"key": "valuation", "name": "Valuation", "status": "red", "value": "255%", "headline": "Stocks are worth 255% of GDP."},
                  {"key": "jobs", "name": "Jobs", "status": "green", "value": "4.0%", "headline": "The job market is steady."}]}


def sig(chips="falling", dips=(("NVDA", "falling"),)):
    return {"cards": [{"title": "Tech", "headline": "1 of 1 areas falling", "shows": "Chips are still falling."}],
            "tech": [{"key": "chips", "name": "Chips", "state": chips, "above_50d": 0, "count": 14, "median": {"from_high": -41.0, "chg_1m": -9.0}}],
            "scan": {"dips": [{"ticker": t, "name": "", "state": st, "from_high": -42.0, "chg_1m": -30.0} for t, st in dips]}}


CAL = [{"date": "2026-12-15", "title": "6-Week Bill auction", "kind": "auction"},
       {"date": "2026-12-16", "title": "Consumer Price Index", "kind": "data"},
       {"date": "2027-01-26", "title": "FOMC meeting begins", "kind": "fed"}]
BRIEF = [{"topic": "cash", "title": "Your cash", "text": "T-bills pay 4.36%."}, {"topic": "coming", "title": "Coming up", "text": "x"}]


class Digest(unittest.TestCase):
    def make(self, previous=None, gist=GIST, signals=None):
        return digest.build(gist, BRIEF, signals if signals is not None else sig(), CAL, TODAY, previous, "https://example.test/")

    def test_first_digest_has_story_on_top_and_detail_collapsed(self):
        title, body = self.make()
        self.assertEqual(title, "Weekly digest · Dec 14, 2026")
        top = body.split("<details>")[0]
        self.assertIn("**In the US, stocks are very expensive and jobs are steady.**", top)
        self.assertIn("🔴 Valuation 255% · 🟢 Jobs 4.0%", top)
        self.assertIn("This is the first digest", top)
        self.assertIn("- **Wed Dec 16:** Consumer Price Index", top)       # market-moving events up top
        self.assertNotIn("Bill auction", top)                              # auctions sit in a collapsed section
        self.assertNotIn("FOMC", body)                                     # more than a week away
        self.assertEqual(body.count("<details>"), body.count("</details>"))
        self.assertGreaterEqual(body.count("<details>"), 5)
        self.assertNotIn("Coming up", body)                                # not repeated from the briefing

    def test_state_round_trips_and_changes_are_reported(self):
        _, first = self.make()
        self.assertEqual(digest.read_state(first), {"dials": {"valuation": "red", "jobs": "green"}, "tech": {"chips": "falling"}, "dips": {"NVDA": "falling"}})
        worse = {**GIST, "dials": [GIST["dials"][0], {**GIST["dials"][1], "status": "amber"}]}
        _, body = self.make(first, worse, sig(chips="stabilising", dips=(("NVDA", "stabilising"), ("ORCL", "falling"))))
        ch = body.split("### What changed this week")[1].split("###")[0]
        self.assertIn("- **Jobs** worsened: OK → Watch.", ch)
        self.assertIn("- **Chips** strengthened: still falling → stabilising.", ch)
        self.assertIn("- Newly 30% or more below their 52-week high: ORCL.", ch)
        self.assertIn("- Stopped falling (back above their 50-day average): NVDA.", ch)
        _, calm = self.make(first)
        self.assertIn("No dial or tech area changed state", calm)
        _, gone = self.make(first, GIST, sig(dips=()))
        self.assertIn("No longer 30% below their high: NVDA.", gone)

    def test_previous_issue_text_cannot_inject_content(self):
        evil = digest.MARK + ' {"dials":{"jobs":"<b>pwn</b>"},"tech":{"chips":"falling"},"dips":{"SEE http://x.test NOW":"falling","nvda":"falling","GOOD":"falling"}} -->'
        st = digest.read_state(evil)
        self.assertEqual(st, {"dials": {}, "tech": {"chips": "falling"}, "dips": {"GOOD": "falling"}})
        _, body = self.make(evil)
        self.assertNotIn("pwn", body)
        self.assertNotIn("x.test", body)
        self.assertIsNone(digest.read_state("no marker here"))
        self.assertIsNone(digest.read_state(digest.MARK + " {broken -->"))

    def test_works_without_signals_and_never_gives_trade_instructions(self):
        _, body = digest.build(GIST, [], None, [], TODAY, None, "https://example.test/")
        self.assertIn("No Fed meetings or major data releases", body)
        self.assertIn("not advice for your situation", body)
        _, full = self.make()
        for banned in ("you should", "buy now", "sell now", "we recommend"):
            self.assertNotIn(banned, full.lower())


if __name__ == "__main__":
    unittest.main()
