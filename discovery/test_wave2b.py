import unittest
from unittest import mock

import wave2b

STATUS_2025 = """ 2025 TAX SALE PARCEL STATUS LIST REPORT
 #          Parcel # Owner Name                               Parcel Status           Face Value      Overbid         Purchase Amount Last Updated
 A1         1000182 VGM CAPITAL HOLDINGS LLC                  Sold                           6,441.79      59,001.00         65,442.79 07/18/2025 11:18:43 AM CDT
 A2         1000213 HOWSER BOGGS GROUP LLC                    Paid                             165.00             -             165.00 10/01/2025 12:02:02 PM CDT
 A422       1040605 AEC CAPITAL LLC                           Sold - Nonprofit              12,998.93             -          12,998.93 10/06/2025 08:55:15 AM CDT
 A779       1072020 MURPHY HOLDINGS LLC S LLC                 Owner Redeemed                 9,176.92      60,001.00         69,177.92 08/27/2025 02:02:05 PM CDT
 A1395      5013900 PRIMERA IGLESIA BAUTISTA HISPANA, INC Sold                                 595.28      40,202.00         40,797.28 12/01/2025 09:00:00 AM CST
"""
STATUS_2024 = """                                          2024 TAX SALE PARCEL STATUS LIST REPORT
#       Parcel #   Owner Name                                   Parcel Status      Face Value          Overbid               Purchase Amount      Last Updated
A3      1000249    SORENSEN, EDWARD                             Sold                $         2,217.02 $         40,001.00    $         42,218.02       9/23/24
A4      1000267    GIBSON, JAMES E & WANDA L PATTON             Sold - Combination $          2,063.26 $               -      $          2,063.26       9/25/24
A5      1000268    GIBSON, JAMES E & WANDA L PATTON             Sold - Combination $          1,270.96 $         40,103.00    $         43,437.22       9/25/24
A23     1001779    DIANA-WITTHAUS, PATRICIA                     Owner Redeemed      $         2,158.63 $         61,001.00   $         63,159.63        9/23/24
"""


class Wave2B(unittest.TestCase):
    def test_marion_2025_keeps_sold_lots_with_an_overbid(self):
        rows = wave2b.parse_marion_status(STATUS_2025, "src", 2025)
        self.assertEqual([r["taxDeedId"] for r in rows], ["2025-A1", "2025-A1395"])
        first, overflow = rows
        self.assertEqual((first["county"], first["parcelId"], first["reportedBalance"], first["formerOwner"], first["reportDate"]),
                         ("Marion, IN", "1000182", 59001.0, "VGM CAPITAL HOLDINGS LLC", "2025-07-18"))
        self.assertEqual((first["faceValue"], first["saleYear"], first["parcelStatus"]), (6441.79, 2025, "Sold"))
        self.assertEqual(overflow["formerOwner"], "PRIMERA IGLESIA BAUTISTA HISPANA, INC")
        self.assertIn("6-1.1-24-7.5", first["note"])

    def test_marion_2024_dollar_layout_and_combinations(self):
        rows = wave2b.parse_marion_status(STATUS_2024, "src", 2024)
        self.assertEqual([(r["taxDeedId"], r["reportedBalance"], r["parcelStatus"]) for r in rows],
                         [("2024-A3", 40001.0, "Sold"), ("2024-A5", 40103.0, "Sold - Combination")])
        self.assertEqual(rows[0]["reportDate"], "2024-09-23")

    def test_fetch_reads_every_status_list(self):
        pages = {wave2b.MARION_STATUS[2025]: STATUS_2025, wave2b.MARION_STATUS[2024]: STATUS_2024}
        with mock.patch.object(wave2b, "fetch", side_effect=lambda url: url), \
             mock.patch.object(wave2b, "pdf_layout", side_effect=lambda url: pages[url]):
            rows = wave2b.fetch_marion_in()
        self.assertEqual(len(rows), 4)
        self.assertEqual({r["source"] for r in rows}, set(pages))
        self.assertIn("Marion, IN", wave2b.SOURCES)


if __name__ == "__main__":
    unittest.main()
