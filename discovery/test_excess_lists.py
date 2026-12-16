import unittest

from excess_lists import first_date, html_rows, parse_rows, parse_table


class ExcessListParsers(unittest.TestCase):
    def test_columns_last_amount_and_date(self):
        text = ("Sale Date     Map #           Property Owner             Buyer              Minimum Bid    Sale Amt     Overage\n"
                "10/6/2020     087C-068        THOMPSON J T REV ESTATE    BARNETT, SCOTT     $ 687.42       $ 8,500.00   $ 7,812.58   Claim Filed 8/24/26\n")
        [row] = parse_rows(text, "Coweta, GA", 2, 1, "https://example.gov/list.pdf")
        self.assertEqual((row["formerOwner"], row["parcelId"], row["saleDate"], row["reportedBalance"]),
                         ("THOMPSON J T REV ESTATE", "087C-068", "2020-10-06", 7812.58))

    def test_owner_cell_with_amount_and_row_number(self):
        text = "  3/3/2020    $6,374.41 Bonnie Hubbard    656 Omer Bond Rd, Royston Ga. 30662     C35-073\n  2 Michael J. Rumke **     005E-280    $   66,065.33    Jul-24\n"
        rows = parse_rows(text, "Hart, GA", 1, -1)
        self.assertEqual(rows[0]["formerOwner"], "Bonnie Hubbard")
        self.assertEqual(rows[0]["parcelId"], "C35-073")
        self.assertEqual(parse_rows(text.splitlines()[1], "White, GA", 0, 1)[0]["formerOwner"], "Michael J. Rumke")

    def test_undated_lists(self):
        text = "202300005     Adams, Robert Jr.      167-00-00-039     $    982.02\n"
        self.assertEqual(parse_rows(text, "Calhoun, SC", 1, 2), [])
        self.assertEqual(parse_rows(text, "Calhoun, SC", 1, 2, dated=False)[0]["reportedBalance"], 982.02)

    def test_dates(self):
        self.assertEqual(first_date("AUG. 2, 2022"), "2022-08-02")
        self.assertEqual(first_date("November 1, 2016"), "2016-11-01")
        self.assertEqual(first_date("04-11-2025"), "2025-04-11")

    def test_html_table_headers(self):
        page = (b"<table><tr><th>Certificate Number</th><th>Parcel Number</th><th>Previous Owner Name</th><th>Mailing Address</th>"
                b"<th>Remaining Surplus Balance</th><th>Auction Date</th><th>Date Surplus Was Determined</th></tr>"
                b"<tr><td>1497 of 2018</td><td>210678 E0121</td><td>MATHESON LINDA A</td><td>5400 DAWN CT</td><td>48437.03</td><td>12/17/2020</td><td>1/5/2021</td></tr></table>")
        [row] = parse_table(html_rows(page), "Leon")
        self.assertEqual((row["taxDeedId"], row["parcelId"], row["formerOwner"], row["reportedBalance"], row["saleDate"]),
                         ("1497 of 2018", "210678 E0121", "MATHESON LINDA A", 48437.03, "2020-12-17"))

    def test_sheet_skips_paid_and_reads_serial_dates(self):
        rows = [["PID", "DEFENDANT IN FI.FA", "DEFENDANT ADDRESS", "SALE DATE", "STARTING BID", "SELLING AMOUNT", "EXCESS FUNDS", "PAID"],
                ["038 064 002", "BANK OF NEW YORK", "1790 BRYANT RD", 40941.0, 685.09, 950, 264.91, "STATE"],
                ["061B 019", "WHITE JEFF TODD", "1 MAIN ST", 43774.0, 100.0, 2457.67, 2357.67, None]]
        [row] = parse_table(rows, "Pickens, GA")
        self.assertEqual((row["formerOwner"], row["reportedBalance"], row["saleDate"]), ("WHITE JEFF TODD", 2357.67, "2019-11-05"))

    def test_positional_sheet(self):
        rows = [["EXCESS FUNDS COLLECTED", "", "", ""], [43711.0, "Bailey, Neal ", "WA07-09-028", 481.5]]
        [row] = parse_table(rows, "Ware, GA", columns={"date": 0, "owner": 1, "parcel": 2, "amount": 3})
        self.assertEqual((row["parcelId"], row["saleDate"]), ("WA07-09-028", "2019-09-03"))


class StaleFallback(unittest.TestCase):
    def test_failed_county_reuses_last_published_records(self):
        import publish
        publish.osceola_report = lambda: {"status": "ok", "records": []}
        publish.foreclosure_sales = lambda: []
        publish.gather = lambda sources: {}
        last = {"fetchedAt": "2026-12-15T13:00:00Z", "counties": {"Henry, GA": {"status": "ok", "records": [{"parcelId": "1", "reportedBalance": 5.0}]}}}
        batch = {"fetchedAt": "x", "counties": {"Henry, GA": {"status": "error", "error": "404"}, "Pasco": {"status": "ok", "records": [{"parcelId": "2", "reportedBalance": 1.0}]}}}
        out = publish.public_batch(batch, last)["counties"]
        self.assertEqual(out["Henry, GA"], {"status": "ok", "records": [{"parcelId": "1", "reportedBalance": 5.0}], "stale": True, "lastVerifiedAt": "2026-12-15T13:00:00Z"})
        self.assertEqual(publish.public_batch({**batch, "counties": {**batch["counties"], "White, GA": {"status": "error", "error": "x"}}}, last)["counties"]["White, GA"], {"status": "error"})


if __name__ == "__main__":
    unittest.main()

