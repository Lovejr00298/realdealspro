import unittest

from excess_lists import first_date, parse_rows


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


if __name__ == "__main__":
    unittest.main()
