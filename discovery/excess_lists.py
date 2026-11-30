"""Read column-style excess-funds PDFs published by Georgia tax commissioners and other county offices."""
from datetime import datetime
import re
import subprocess

from georgia import fetch

MONEY = re.compile(r"\$?\s*(\d{1,3}(?:,\d{3})*\.\d{2})\b")
DATES = [(re.compile(r"\b(\d{1,2}/\d{1,2}/\d{4})\b"), "%m/%d/%Y"), (re.compile(r"\b(\d{1,2}-\d{1,2}-\d{4})\b"), "%m-%d-%Y"),
         (re.compile(r"\b([A-Z][a-z]+ \d{1,2}, \d{4})\b"), "%B %d, %Y"), (re.compile(r"\b([A-Z]{3})\.? (\d{1,2}), (\d{4})\b"), "MON"),
         (re.compile(r"\b([A-Z][a-z]{2}-\d{2})\b"), "%b-%y")]

# owner/parcel are column positions after splitting a row on runs of 2+ spaces.
SOURCES = {
    "Ben Hill, GA": {"url": "https://www.benhillcounty-ga.gov/wp-content/uploads/2026/08/Copy-of-Excess-Funds-REVISED-TOTAL-7-21-26.pdf", "owner": 1},
    "Camden, GA": {"url": "https://www.camdencountyga.gov/DocumentCenter/View/11718/Excess-Funds-List", "owner": 0, "parcel": 1},
    "Catoosa, GA": {"url": "https://images-governmentwindow.s3.amazonaws.com/resources/sites/catoosacountyga/docs/Excess_Funds_Public_Information.pdf", "owner": 0, "parcel": 1},
    "Charlton, GA": {"url": "https://www.charltontax.com/resources/sites/charltoncountyga/docs/excess_funds_May%205%202026.pdf", "owner": 2},
    "Chattooga, GA": {"url": "https://chattoogacountytax.com/wp-content/uploads/2026/08/EXCESS-FUNDS8.7.pdf", "owner": 4},
    "Cherokee, GA": {"url": "https://images-governmentwindow.s3.amazonaws.com/resources/sites/cherokeecountyga/docs/ExcessFunds.pdf", "owner": 1, "parcel": 0},
    "Coweta, GA": {"url": "https://www.cowetataxcom.com/resources/sites/cowetacountyga/docs/Excess%20Funds%20List.pdf", "owner": 2, "parcel": 1},
    "Hall, GA": {"url": "https://hallcountytax.org/wp-content/uploads/2026/06/Website-Excess-Funds-List-06-30-2026.pdf", "owner": 1, "parcel": 2},
    "Hart, GA": {"url": "https://www.hartcountypay.com/resources/sites/hartcountyga/docs/EXCESS%20FUNDS%20WEBSITE%20%202020-2022%20LIST.pdf", "owner": 1, "parcel": -1},
    "Henry, GA": {"url": "https://henrycountytax.com/DocumentCenter/View/296", "owner": 1, "parcel": 0},
    "Lumpkin, GA": {"url": "https://images-governmentwindow.s3.dualstack.us-east-1.amazonaws.com/resources/sites/lumpkincountyga/docs/excess_funds_list.pdf", "owner": 2, "parcel": 1},
    "McDuffie, GA": {"url": "https://www.thomson-mcduffie.gov/DocumentCenter/View/1158/EXCESS-FUNDS-LIST-AS-OF-AUG-2026", "owner": 0, "parcel": 1},
    "Walker, GA": {"url": "https://walkercountytax.com/wp-content/uploads/2026/08/Tax-Sale-Overages-2017-2025-1.pdf", "owner": 1, "parcel": 0},
    "Walton, GA": {"url": "https://tax.waltoncountypay.com/resources/sites/waltoncountyga/docs/Excess_funds_current_9-2-26.pdf", "owner": 0, "parcel": 1},
    "White, GA": {"url": "https://www.whitecountyga.gov/DocumentCenter/View/3809/Excess-Fundspdf", "owner": 0, "parcel": 1},
    "Santa Rosa": {"url": "https://santarosaclerk.com/uploads/2026/09/santa-rosa-county-tax-deed-surplus-rev-09-03-2026_ADA.pdf", "owner": 3, "parcel": 0},
    "Calhoun, SC": {"url": "https://calhouncounty.sc.gov/sites/calhouncounty/files/Documents/Calhoun%20County/Departments/Tax%20Collector/Overages/CALHOUN-TaxColOvr_2023.pdf", "owner": 1, "parcel": 2, "dated": False},
}


def first_date(line):
    for pattern, fmt in DATES:
        found = pattern.search(line)
        if not found:
            continue
        try:
            if fmt == "MON":
                return datetime.strptime(f"{found[1].title()} {found[2]} {found[3]}", "%b %d %Y").date().isoformat()
            return datetime.strptime(found[1], fmt).date().isoformat()
        except ValueError:
            continue
    return None


def clean(cell):
    cell = MONEY.sub("", cell.replace("\u200b", ""))
    return " ".join(re.sub(r"^\d{1,3}\s+(?=[A-Za-z])|\*+", "", cell.strip()).split()).strip(" ,$")


def parse_rows(text, county, owner, parcel=None, source="", dated=True):
    records = []
    for line in text.splitlines():
        amounts = MONEY.findall(line)
        sale = first_date(line)
        cells = [c for c in re.split(r"\s{2,}", line.replace("\u200b", "").strip()) if c.strip(" $")]
        if not amounts or (dated and not sale) or len(cells) <= max(owner, parcel if parcel is not None and parcel >= 0 else 0):
            continue
        name = clean(cells[owner])
        amount = float(amounts[-1].replace(",", ""))
        if amount <= 0 or not re.search(r"[A-Za-z]{2}", name) or first_date(name):
            continue
        pid = clean(cells[parcel]) if parcel is not None else ""
        records.append({"county": county, "taxDeedId": pid or None, "parcelId": pid or None, "reportedBalance": amount,
                        "saleDate": sale, "formerOwner": name, "reportDate": None, "source": source})
    return records


def pdf_layout(data):
    if not data.startswith(b"%PDF"):
        raise ValueError("Source did not return a PDF")
    return subprocess.run(["pdftotext", "-layout", "-", "-"], input=data, capture_output=True, check=True).stdout.decode("utf-8", "replace")


def fetch_list(county):
    s = SOURCES[county]
    return parse_rows(pdf_layout(fetch(s["url"])), county, s["owner"], s.get("parcel"), s["url"], s.get("dated", True))
