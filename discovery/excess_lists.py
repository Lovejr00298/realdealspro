"""Read column-style excess-funds PDFs published by Georgia tax commissioners and other county offices."""
from datetime import date, datetime, timedelta
import html
from io import BytesIO
import re
import subprocess

from georgia import fetch

MONEY = re.compile(r"\$?\s*((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})\b")
DATES = [(re.compile(r"\b(\d{1,2}/\d{1,2}/\d{4})\b"), "%m/%d/%Y"), (re.compile(r"\b(\d{1,2}-\d{1,2}-\d{4})\b"), "%m-%d-%Y"),
         (re.compile(r"\b([A-Z][a-z]+ \d{1,2}, \d{4})\b"), "%B %d, %Y"), (re.compile(r"\b([A-Z]{3})\.? (\d{1,2}), (\d{4})\b"), "MON"),
         (re.compile(r"\b([A-Z][a-z]{2}-\d{2})\b"), "%b-%y")]

# owner/parcel are column positions after splitting a row on runs of 2+ spaces.
SOURCES = {
    "Camden, GA": {"url": "https://www.camdencountyga.gov/DocumentCenter/View/11718/Excess-Funds-List", "owner": 0, "parcel": 1},
    "Catoosa, GA": {"url": "https://images-governmentwindow.s3.amazonaws.com/resources/sites/catoosacountyga/docs/Excess_Funds_Public_Information.pdf", "owner": 0, "parcel": 1},
    "Chattooga, GA": {"url": "https://chattoogacountytax.com/wp-content/uploads/2026/08/EXCESS-FUNDS8.7.pdf", "owner": 4, "parcel": (1, 2)},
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
    cell = re.sub(r"\b\d{1,2}/\d{1,2}/\d{4}\b", "", MONEY.sub("", cell.replace("\u200b", "")))
    return " ".join(re.sub(r"^\d{1,3}\s+(?=[A-Za-z])|\*+", "", cell.strip()).split()).strip(" ,$")


def parse_rows(text, county, owner, parcel=None, source="", dated=True):
    records = []
    for line in text.splitlines():
        amounts = MONEY.findall(line)
        sale = first_date(line)
        cells = [c for c in re.split(r"\s{2,}", line.replace("\u200b", "").strip()) if c.strip(" $")]
        parts = parcel if isinstance(parcel, tuple) else () if parcel is None else (parcel,)
        if not amounts or (dated and not sale) or len(cells) <= max([owner, *[p for p in parts if p >= 0]]):
            continue
        name = clean(cells[owner])
        amount = float(amounts[-1].replace(",", ""))
        if amount <= 0 or not re.search(r"[A-Za-z]{2}", name) or first_date(name):
            continue
        pid = " ".join(clean(cells[p]) for p in parts)
        records.append({"county": county, "taxDeedId": pid or None, "parcelId": pid or None, "reportedBalance": amount,
                        "saleDate": sale, "formerOwner": name, "reportDate": None, "source": source})
    return records


def pdf_layout(data):
    if not data.startswith(b"%PDF"):
        raise ValueError("Source did not return a PDF")
    return subprocess.run(["pdftotext", "-layout", "-", "-"], input=data, capture_output=True, check=True).stdout.decode("utf-8", "replace")


TABLES = {
    "Carroll, GA": {"url": "https://carrollcountygatax.com/wp-content/uploads/2026/09/EXCESS_FUNDS_LIST-1.xls", "kind": "xls"},
    "Pickens, GA": {"url": "https://pickensgatax.com/wp-content/uploads/2026/10/excess_funds.xlsx", "kind": "xlsx"},
    "Ware, GA": {"url": "https://images-governmentwindow.s3.us-east-1.amazonaws.com/resources/sites/warecounty/docs/WARE%20COUNTY%20EXCESS%20FUNDS%20LIST.xls",
                 "kind": "xls", "columns": {"date": 0, "owner": 1, "parcel": 2, "amount": 3}},
    "Forsyth, GA": {"url": "https://forsythcountytax.com/excess-funds-listing-2/", "kind": "html"},
    "Manatee": {"url": "https://www.manateeclerk.com/departments/tax-deeds/list-of-unclaimed-funds/", "kind": "html"},
    "Leon": {"url": "https://lforms.leonclerk.com/tax_deeds/tax_deed_surplus.asp", "kind": "html"},
    "Taylor": {"url": "https://taylorclerk.com/departments/tax-deeds-surplus/", "kind": "html"},
}
HEADERS = [("case", r"CASE|TDA|CERTIFICATE"), ("owner", r"OWNER|DEFENDANT|^NAME$"), ("parcel", r"PARCEL|^PID$|MAP"), ("date", r"SALE|SOLD|AUCTION"),
           ("amount", r"SURPLUS|EXCESS|OVERAGE|REMAINING"), ("amount", r"AMOUNT"), ("status", r"^PAID$|NOTE|STATUS")]


def html_rows(data):
    text = data.decode("utf-8", "replace")
    return [[" ".join(html.unescape(re.sub(r"<[^>]+>", " ", c)).split()) for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, re.S | re.I)]
            for row in re.findall(r"<tr.*?</tr>", text, re.S | re.I)]


def sheet_rows(data, kind):
    if kind == "xlsx":
        import openpyxl
        return [list(r) for ws in openpyxl.load_workbook(BytesIO(data), data_only=True, read_only=True).worksheets for r in ws.iter_rows(values_only=True)]
    import xlrd
    book = xlrd.open_workbook(file_contents=data)
    return [book.sheet_by_index(i).row_values(r) for i in range(book.nsheets) for r in range(book.sheet_by_index(i).nrows)]


def header_map(row):
    found = {}
    for key, pattern in HEADERS:
        for i, cell in enumerate(row):
            label = " ".join(str(cell or "").upper().replace("\u2019", "'").split())
            if key not in found and i not in found.values() and re.search(pattern, label) and not (key == "owner" and "ADDRESS" in label) \
                    and not (key == "amount" and "DATE" in label) and not (key == "date" and re.search("PRICE|AMOUNT|BID", label)):
                found[key] = i
    return found if {"owner", "amount"} <= found.keys() else None


def cell_date(value):
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, (int, float)) and 20000 < value < 80000:
        return (date(1899, 12, 30) + timedelta(days=int(value))).isoformat()
    return first_date(str(value or ""))


def cell_amount(value):
    if isinstance(value, (int, float)):
        return float(value)
    found = MONEY.search(str(value or ""))
    return float(found[1].replace(",", "")) if found else 0.0


def parse_table(rows, county, source="", columns=None):
    records, cols = [], columns
    for row in rows:
        if not columns and (found := header_map(row)):
            cols = found
            continue
        if not cols:
            continue
        if columns:
            row = [c for c in row if c not in ("", None)]
        get = lambda k: row[cols[k]] if k in cols and cols[k] < len(row) else None
        name, amount = " ".join(str(get("owner") or "").split()), cell_amount(get("amount"))
        status = str(get("status") or "")
        if amount <= 0 or not re.search(r"[A-Za-z]{2}", name) or (status and (cols.get("status") is not None and re.search(r"PAID|DISBURS|STATE", status.upper()))):
            continue
        pid = " ".join(str(get("parcel") or "").split())
        case = " ".join(str(get("case") or "").split())
        records.append({"county": county, "taxDeedId": case or pid or None, "parcelId": pid or None, "reportedBalance": amount,
                        "saleDate": cell_date(get("date")), "formerOwner": name, "reportDate": None, "source": source})
    return records


DOUGLAS_PAGE = "https://douglastax.org/excess-funds"


def parse_douglas(rows, source=DOUGLAS_PAGE):
    """Only explicit NO in the county's Claimed column is eligible for review."""
    expected = ["SALE DATE", "DELINQUENT TAXPAYER NAME", "PARCEL NUMBER",
                "YEARS OPEN", "PURCHASER", "SALE PRICE", "OVERAGE", "CLAIMED"]
    found = False
    records = {}
    for row in rows:
        headers = [" ".join(str(c).upper().split()) for c in row]
        if headers == expected:
            found = True
            continue
        if not found or not row:
            continue
        if not first_date(str(row[0])):
            continue
        if len(row) != len(expected):
            raise ValueError("Douglas excess funds table row changed")
        sale, owner, parcel, _, _, _, raw, claimed = row
        if claimed.strip().upper() != "NO":
            continue
        if not re.fullmatch(r"\$?\s*(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}", raw.strip()):
            raise ValueError("Douglas unclaimed balance is invalid")
        balance = cell_amount(raw)
        if balance <= 0:
            continue
        if not parcel.strip() or not owner.strip():
            raise ValueError("Douglas unclaimed row has no parcel or owner")
        sale_date = cell_date(sale)
        key = parcel.strip() + "/" + sale_date
        record = {"county": "Douglas, GA", "taxDeedId": key, "parcelId": parcel.strip(),
                  "reportedBalance": balance, "saleDate": sale_date, "formerOwner": owner.strip(),
                  "reportDate": None, "source": source}
        if key in records and records[key] != record:
            raise ValueError("Conflicting Douglas balances for the same parcel and sale")
        records[key] = record
    if not found:
        raise ValueError("Douglas excess funds table heading changed")
    return list(records.values())


def fetch_douglas():
    return parse_douglas(html_rows(fetch(DOUGLAS_PAGE)))


def fetch_list(county):
    if county in TABLES:
        t = TABLES[county]
        data = fetch(t["url"])
        return parse_table(html_rows(data) if t["kind"] == "html" else sheet_rows(data, t["kind"]), county, t["url"], t.get("columns"))
    s = SOURCES[county]
    return parse_rows(pdf_layout(fetch(s["url"])), county, s["owner"], s.get("parcel"), s["url"], s.get("dated", True))

