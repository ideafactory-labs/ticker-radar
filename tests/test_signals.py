"""Signals board rules, on hand-built prices with known answers."""
import unittest

from radar import signals


def px(from_high=-5.0, vs50=2.0, vs200=5.0, **kw):
    base = {"close": 100.0, "as_of": "2026-12-04", "change_pct": 0.5, "chg_1w": 1.0, "chg_1m": 2.0, "chg_3m": 3.0, "chg_ytd": 10.0,
            "chg_1y": 12.0, "from_high": from_high, "from_low": 20.0, "vs_ma50": vs50, "vs_ma200": vs200}
    base.update(kw)
    return base


GROUP = {"key": "g", "name": "Chips", "plural": True, "what": "x", "tickers": ["A", "B", "C", "D", "E"]}


class States(unittest.TestCase):
    def test_member_state(self):
        self.assertEqual(signals.member_state(px(vs50=-1, vs200=10)), "falling")       # below the 50-day, whatever the 200-day says
        self.assertEqual(signals.member_state(px(vs50=1, vs200=-10)), "stabilising")
        self.assertEqual(signals.member_state(px(vs50=1, vs200=1)), "uptrend")
        self.assertIsNone(signals.member_state(px(vs50=None)))                         # too little history: no label

    def test_group_needs_both_averages_for_uptrend(self):
        # The live case that exposed the bug: most above the 200-day, most below the 50-day.
        rolling = {t: px(vs50=-3, vs200=4) for t in "ABCD"} | {"E": px(vs50=2, vs200=6)}
        self.assertEqual(signals.group_stats(GROUP, rolling)["state"], "falling")
        healthy = {t: px(vs50=3, vs200=4) for t in "ABCDE"}
        self.assertEqual(signals.group_stats(GROUP, healthy)["state"], "uptrend")
        turning = {t: px(vs50=3, vs200=-8) for t in "ABC"} | {t: px(vs50=-3, vs200=-8) for t in "DE"}
        g = signals.group_stats(GROUP, turning)
        self.assertEqual((g["state"], g["above_50d"], g["above_200d"], g["count"]), ("stabilising", 3, 0, 5))

    def test_group_uses_medians_and_sorts_worst_first(self):
        p = {"A": px(from_high=-60), "B": px(from_high=-10), "C": px(from_high=-20), "D": px(from_high=-30), "E": px(from_high=-40)}
        g = signals.group_stats(GROUP, p)
        self.assertEqual(g["median"]["from_high"], -30.0)
        self.assertEqual([m["ticker"] for m in g["members"]], ["A", "E", "D", "C", "B"])

    def test_small_group_is_dropped_not_guessed(self):
        self.assertIsNone(signals.group_stats(GROUP, {"A": px(), "B": px()}))


class Scan(unittest.TestCase):
    def test_dips_and_highs(self):
        p = {"A": px(from_high=-45, vs50=-9), "B": px(from_high=-31, vs50=2, vs200=-5), "C": px(from_high=-29), "D": px(from_high=-1), "E": px(from_high=-3.0)}
        sc = signals.scan(["A", "B", "C", "D", "E", "ZZ"], p)
        self.assertEqual([r["ticker"] for r in sc["dips"]], ["A", "B"])
        self.assertEqual((sc["dips_falling"], sc["dips_turning"], sc["counted"]), (1, 1, 5))
        self.assertEqual([r["ticker"] for r in sc["highs"]], ["D", "E"])


class Cards(unittest.TestCase):
    def test_cash_real_yield(self):
        c = signals.cash_card(4.32, 4.1)
        self.assertEqual((c["tone"], c["headline"]), ("neutral", "T-bills pay 4.32%"))
        self.assertIn("earns about +0.2% a year", c["shows"])
        self.assertEqual(signals.cash_card(5.0, 2.0)["tone"], "good")
        self.assertEqual(signals.cash_card(2.0, 4.0)["tone"], "caution")
        self.assertIsNone(signals.cash_card(None, 4.0))

    def test_tech_card_grammar_and_tone(self):
        groups = [signals.group_stats(GROUP, {t: px(from_high=-41, vs50=-5, vs200=-9) for t in "ABCDE"}),
                  signals.group_stats({**GROUP, "key": "s", "name": "Software", "plural": False}, {t: px(from_high=-8) for t in "ABCDE"})]
        c = signals.tech_card(groups)
        self.assertEqual((c["tone"], c["headline"]), ("caution", "1 of 2 areas falling"))
        self.assertEqual(c["shows"], "Chips are still falling (typical stock -41% from its high); Software is in an uptrend "
                                     "(typical stock -8% from its high). Chips have fallen furthest; Software has held up best.")

    def test_international_card_and_dollar(self):
        d = signals.dollar_trend([(f"d{i}", 120 - i * 0.05) for i in range(260)])
        self.assertEqual((d["direction"], d["chg_3m"]), ("weaker", -2.9))
        self.assertEqual(signals.dollar_trend([(f"d{i}", 100.0) for i in range(260)])["direction"], "little changed")
        self.assertIsNone(signals.dollar_trend([("d", 1.0)] * 10))
        prices = {"SPY": px(chg_ytd=6.8, chg_3m=-5.5), "VEA": px(chg_ytd=8.7, chg_3m=-7.5), "VWO": px(chg_ytd=0.9)}
        intl = signals.international(prices, d)
        self.assertEqual((intl["vs_us_ytd"], intl["vs_us_3m"], intl["benchmark"]), (1.9, -2.0, "VEA"))
        c = signals.intl_card(intl)
        self.assertEqual(c["headline"], "Ahead of the US by 1.9 pts this year")
        self.assertEqual(c["tone"], "neutral")      # ahead this year but behind over three months
        self.assertIn("The US dollar is weaker (-2.9% in three months)", c["shows"])
        self.assertIsNone(signals.international({"SPY": px()}, None))

    def test_gold_and_bonds(self):
        g = signals.gold_card({"GLD": px(from_high=-30, vs200=-13, chg_ytd=-12.5, from_low=7.5)})
        self.assertEqual((g["tone"], g["headline"]), ("caution", "-30% from its high"))
        b = signals.bonds_card({"AGG": px(chg_ytd=-4.3, vs200=-2), "TLT": px(chg_ytd=-7.6)}, 5.08, 4.1)
        self.assertEqual(b["tone"], "caution")
        self.assertIn("A 10-year Treasury now yields 5.08%. With inflation at 4.1%", b["shows"])

    def test_no_card_tells_you_to_trade(self):
        prices = {t: px() for t in ["SPY", "VEA", "GLD", "AGG", "TLT"] + [t for g in signals.TECH_GROUPS for t in g["tickers"]]}
        gist = {"dials": [{"key": "market", "status": "red", "headline": "The stock market is in a downtrend."}]}
        data = signals.build(prices, gist, 4.3, 5.0, 4.1, ["NVDA", "MSFT"], None)
        self.assertEqual([c["key"] for c in data["cards"]], ["cash", "bonds", "us", "tech", "intl", "gold"])
        self.assertEqual([g["key"] for g in data["tech"]], ["chips", "infra", "platforms", "software", "security"])
        for c in data["cards"]:
            text = (c["shows"] + c["consider"] + c["risk"]).lower()
            for banned in ("you should", "buy now", "sell now", "we recommend", "guaranteed"):
                self.assertNotIn(banned, text, c["key"])
            self.assertTrue(c["consider"] and c["risk"])


if __name__ == "__main__":
    unittest.main()
