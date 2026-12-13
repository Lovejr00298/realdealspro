import unittest
from datetime import datetime
from unittest import mock

import wave2a

HAMILTON = """CASE NO.         PLAINTIFF               DEFENDANT               DOCKET   DATE    AMOUNT   CREATE ID
A 1501748       ROBERT A GOERING TREASU BROWN GIRL PROPERTY MAN DEPS 05/10/2024       920.63-   CPIS
A 2001281       US BANK NA TRUSTEE      TAMERRA L GROENE        DEPS 02/24/2022     1,663.83-   CPIS
A 2001281       US BANK NA TRUSTEE      TAMERRA L GROENE        DEPS 03/01/2022       100.00-   CPIS
                                                                 TOTAL AMOUNT:     2,684.46-
"""
MONTGOMERY = """                                 Montgomery County Clerk of Courts
                                          As of November 1, 2026
Case Number     Caption                                                                  Excess Funds
2010 CV 00106   COMMUNITY RESTORATION CORPORATION vs MICHAEL T SALUNGA                       $6,232.74
2012 CV 08977   PNC BANK NA SUCCESSOR BY MERGER WITH NATIONAL CITY BANK vs MARJORIE L          $407.47
                MOEHL DECEASED
2015 CV 04319   TAX EASE OHIO LLC vs FRANK P MASSINOPLE                                         $61.00
                Total:                                                                   $6,701.21
"""
DAVIDSON = """                                                                                      as of November 18, 2026
25-0490-II       053120B03500CO        Amin, Siddharth                                        $       61,953.44        6/25/2026          9/2/2026            9/1/2026
24-0388-I        02200014100           Davidson, Genevieve Ann                                $         6,455.83          7/17/2025       10/7/2025           9/29/2025*
19-360-IV        05307008300           Weatherford, Harry Jr.                                 $        48,009.02          7/17/2019       8/27/2019           8/26/2019
                                                                                                    116,418.29
"""
KNOX = """     No.           Tax ID No.    Property Address              Defendants                                            Instrument No.   No. Winning Bidder               Winning Bid Minimum Bid Proceeds              (Years)      P
         3            004-050       9010 Welch Rd                 Zaccone Curtis Gabriel Jr                           200101090045284    203 Stephen Nelson Sr               $17,000.00    $4,215.98     $12,784.02        12       90
        688           124AC-007    Mccall Ln                 Williams Patricia                               000019720000459    1    Knox County                   $3,732.33     $3,732.34         -$0.01        12       90
         99           095AB-011    Thomas St                Reynolds John % Mrs James Kennedy                        00000N-10000286   264 Derek William                     $1,500.00   $1,000.00       $500.00        12       90
"""


class Wave2A(unittest.TestCase):
    def test_cuyahoga_uses_deposits_not_bonds(self):
        rows = [("Case Number", "Disp Date", "Deposit", "Bond", "Plaintiff/Last", "Plaintiff/First", "Plaintiff/Middle",
                 "Defendant/Last", "Defendant/First", "Defendant/Middle", "Defendant/Suffix"),
                ("CV14836154", datetime(2024, 10, 21), 145.8, 0, "REOVEST LLC", None, None, "MANNION", "ZANDRA", None, None),
                ("CV10000001", datetime(2024, 1, 2), 0, 1000, "BANK", None, None, "BOND ONLY", None, None, None),
                ("CV11762880", "09/09/2025", 103, 0, "CAPITALSOURCE BANK FBO", None, None, "BANCO GROUP INC", None, None, None)]
        out = wave2a.parse_cuyahoga(rows, "src")
        self.assertEqual([r["taxDeedId"] for r in out], ["CV14836154", "CV11762880"])
        self.assertEqual(out[0]["formerOwner"], "ZANDRA MANNION")
        self.assertEqual(out[0]["reportedBalance"], 145.8)
        self.assertEqual(out[1]["saleDate"], "2025-09-09")

    def test_hamilton_ohio_sums_deposits_per_case(self):
        out = wave2a.parse_hamilton_oh(HAMILTON, "src")
        self.assertEqual([(r["taxDeedId"], r["reportedBalance"], r["formerOwner"]) for r in out],
                         [("A 1501748", 920.63, "BROWN GIRL PROPERTY MAN"), ("A 2001281", 1763.83, "TAMERRA L GROENE")])

    def test_montgomery_wrapped_caption(self):
        out = wave2a.parse_montgomery_oh(MONTGOMERY, "src")
        self.assertEqual(len(out), 3)
        self.assertEqual(round(sum(r["reportedBalance"] for r in out), 2), 6701.21)
        self.assertEqual(out[1]["formerOwner"], "MARJORIE L MOEHL DECEASED")
        self.assertEqual(out[0]["reportDate"], "2026-11-01")

    def test_davidson_case_and_parcel(self):
        out = wave2a.parse_davidson(DAVIDSON, "src")
        self.assertEqual(round(sum(r["reportedBalance"] for r in out), 2), 116418.29)
        self.assertEqual(out[0]["taxDeedId"], "25-0490-II 053120B03500CO")
        self.assertEqual(out[1]["saleDate"], "2025-09-29")
        self.assertEqual(out[2]["caseNo"], "19-360-IV")
        self.assertEqual(out[0]["reportDate"], "2026-11-18")

    def test_knox_positive_excess_only(self):
        out = wave2a.parse_knox(KNOX, "src")
        self.assertEqual([(r["parcelId"], r["reportedBalance"], r["formerOwner"], r["address"]) for r in out],
                         [("004-050", 12784.02, "Zaccone Curtis Gabriel Jr", "9010 Welch Rd"),
                          ("095AB-011", 500.0, "Reynolds John % Mrs James Kennedy", "Thomas St")])

    def test_current_list_link_is_read_from_the_county_page(self):
        page = b'<a href="https://chanceryclerkandmaster.nashville.gov/wp-content/uploads/Excess-Proceeds-11-18-26.pdf">List</a>'
        with mock.patch("wave2a.fetch", return_value=page):
            self.assertTrue(wave2a.linked(wave2a.DAVIDSON_PAGE, r"Excess-Proceeds[^\"]*\.pdf$").endswith("11-18-26.pdf"))
        with mock.patch("wave2a.fetch", return_value=b"<html></html>"), self.assertRaises(ValueError):
            wave2a.linked(wave2a.DAVIDSON_PAGE, r"Excess-Proceeds")


if __name__ == "__main__":
    unittest.main()
