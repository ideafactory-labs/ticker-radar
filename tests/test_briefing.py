"""The briefing turns page data into plain sentences. Known inputs, exact outputs."""
import datetime as dt
import unittest

from radar import briefing

TODAY = dt.date(2026, 12, 5)


def dial(key, status, value="", parts=(), **extra):
    return {"key": key, "status": status, "value": value, "parts": [{"label": l, "value": v} for l, v in parts], **extra}


GIST = {"dials": [
    dial("valuation", "red", "255%", [("Higher than this share of history", "100%")]),
    dial("market", "red", "Down"),
    dial("inflation", "red", "4.1%", [("CPI, year over year", "4.1%")]),
    dial("jobs", "green", "4.0%"),
    dial("recession", "amber", "Raised", curve={"inverted": False, "months_since_inverted": 14}),
]}
GLANCE = [{"ticker": "SPY", "label": "US stocks", "chg_1w": -0.03}, {"ticker": "GLD", "label": "Gold", "chg_1w": 3.7},
          {"ticker": "TLT", "label": "Long Treasuries", "chg_1w": -0.9}]


class Items(unittest.TestCase):
    def test_week_rounds_tiny_moves_to_flat_and_names_best_and_worst(self):
        w = briefing.week(GLANCE)
        self.assertEqual(w["text"], "US stocks (S&P 500) were flat over the last week; gold did best (+3.7%) and long Treasuries worst (-0.9%).")
        up = briefing.week([{"ticker": "SPY", "label": "US stocks", "chg_1w": 3.2}, {"ticker": "GLD", "label": "Gold", "chg_1w": 3.4},
                            {"ticker": "AGG", "label": "US bonds", "chg_1w": 3.1}])
        self.assertEqual(up["text"], "US stocks (S&P 500) rose 3.2% over the last week; gold did best (+3.4%) and US bonds least (+3.1%).")
        self.assertIn("fell 2.5%", briefing.week([{**GLANCE[0], "chg_1w": -2.5}])["text"])
        self.assertEqual(briefing.week([{**GLANCE[0], "chg_1w": -2.5}])["tone"], "caution")
        self.assertIsNone(briefing.week([]))

    def test_cash_against_inflation(self):
        self.assertEqual(briefing.cash(4.32, 4.1)["tone"], "neutral")       # within a quarter point
        self.assertIn("growing in real terms", briefing.cash(5.0, 3.0)["text"])
        self.assertIn("losing buying power", briefing.cash(2.0, 4.1)["text"])
        self.assertEqual(briefing.cash(2.0, 4.1)["tone"], "caution")
        self.assertIsNone(briefing.cash(None, 4.1))

    def test_stocks_combines_valuation_and_trend_without_telling_you_to_trade(self):
        s = briefing.stocks(GIST)
        self.assertTrue(s["text"].startswith("Stocks are expensive compared with the size of the economy, more than at any point since 1970, and the market is in a downtrend."))
        self.assertEqual(s["tone"], "caution")
        for banned in ("you should buy", "you should sell", "buy now", "sell now"):
            self.assertNotIn(banned, s["text"].lower())

    def test_economy_says_but_when_jobs_hold_up_against_a_warning(self):
        e = briefing.economy(GIST)
        self.assertEqual(e["text"].split(". ")[0], "The job market is steady (unemployment 4.0%), but the yield curve was inverted 14 months ago, an early warning that has often come a year or two before recessions")
        quiet = {"dials": [dial("jobs", "green", "4.0%"), dial("recession", "green", "Low", curve={"inverted": False, "months_since_inverted": None})]}
        self.assertEqual(briefing.economy(quiet)["text"], "The job market is steady (unemployment 4.0%), and the usual recession warnings are quiet.")

    def test_coming_up_only_lists_market_moving_events_in_the_next_week(self):
        cal = [{"date": "2026-12-08", "title": "FOMC meeting begins", "kind": "fed"},
               {"date": "2026-12-07", "title": "13-Week Bill auction", "kind": "auction"},
               {"date": "2026-12-20", "title": "CPI", "kind": "data"}]
        self.assertEqual(briefing.coming_up(cal, TODAY)["text"], "Market-moving events in the next week: FOMC meeting begins (Tue Dec 8).")
        self.assertIsNone(briefing.coming_up(cal[1:2], TODAY))

    def test_build_orders_items_and_drops_missing_inputs(self):
        bills = [{"label": "13-week bill", "yield": 4.32}]
        items = briefing.build(GIST, bills, {"MORTGAGE30US": {"latest": 7.21}}, GLANCE, [], TODAY)
        self.assertEqual([i["topic"] for i in items], ["week", "cash", "stocks", "economy", "borrowing"])
        self.assertIn("4.32%", items[1]["text"])
        self.assertIn("7.21%", items[4]["text"])
        self.assertEqual([i["topic"] for i in briefing.build(GIST, None, None, None, None, TODAY)], ["stocks", "economy"])


if __name__ == "__main__":
    unittest.main()
