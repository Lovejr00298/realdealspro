"""Wave 2A: Ohio Clerk of Courts excess-funds lists and Tennessee Clerk & Master tax-sale excess proceeds."""
from datetime import datetime
from io import BytesIO
import re
from urllib.parse import urljoin

from openpyxl import load_workbook

from excess_lists import pdf_layout
from georgia import fetch

CUYAHOGA_PAGE = "https://cuyahogacounty.gov/coc/excess-funds"
HAMILTON_OH = "https://www.courtclerk.org/forms/excess_funds_list.pdf"
MONTGOMERY_OH = "https://montgomerycountyclerkoh.gov/Downloads/Excess-Funds.pdf"
DAVIDSON_PAGE = "https://chanceryclerkandmaster.nashville.gov/fees/property-tax-schedule/"
KNOX_PAGE = "https://trustee.knoxcounty.org/services/tax-sale/"
MONEY = r"([\d,]+\.\d{2})"
DATE = r"(\d{1,2}/\d{1,2}/\d{4})"


def amount(text):
    return round(float(str(text).replace(",", "")), 2)


def iso(text):
    if isinstance(text, datetime):
        return text.date().isoformat()
    try:
        return datetime.strptime(str(text).strip(), "%m/%d/%Y").date().isoformat()
    except ValueError:
        return None


def as_of(text):
    found = re.search(r"as of\s+([A-Z][a-z]+ \d{1,2}, \d{4})", text, re.I)
    return datetime.strptime(found[1].title(), "%B %d, %Y").date().isoformat() if found else None


def squash(text):
    return " ".join(str(text or "").split())


def record(county, deed, balance, source, owner="", parcel=None, sale=None, report=None, **extra):
    return {"county": county, "taxDeedId": deed, "parcelId": parcel, "reportedBalance": balance, "saleDate": sale,
            "formerOwner": squash(owner), "reportDate": report, "source": source, **extra}


def merged(records):
    """One row per case: several deposits on the same case are summed."""
    out = {}
    for r in records:
        if r["taxDeedId"] in out:
            out[r["taxDeedId"]]["reportedBalance"] = round(out[r["taxDeedId"]]["reportedBalance"] + r["reportedBalance"], 2)
        else:
            out[r["taxDeedId"]] = dict(r)
    return list(out.values())


def linked(page, pattern):
    html = fetch(page).decode("utf-8", "replace")
    links = [urljoin(page, h.replace("&amp;", "&")) for h in re.findall(r'href="([^"]+)"', html) if re.search(pattern, h, re.I)]
    if not links:
        raise ValueError(f"No list link matching {pattern} on {page}")
    return links[0]


def parse_cuyahoga(rows, source):
    """Cuyahoga Clerk of Courts foreclosure excess-funds workbook; only nonzero deposits are funds held."""
    rows = iter(rows)
    header = [squash(c).upper() for c in next(rows)]
    col = {name: header.index(name) for name in header}
    out = []
    for row in rows:
        get = lambda name: row[col[name]] if name in col and col[name] < len(row) else None
        case, deposit = squash(get("CASE NUMBER")), get("DEPOSIT")
        if not case or not isinstance(deposit, (int, float)) or deposit <= 0:
            continue
        last, first, middle, suffix = (squash(get(f"DEFENDANT/{p}")) for p in ("LAST", "FIRST", "MIDDLE", "SUFFIX"))
        owner = " ".join(filter(None, [first, middle, last, suffix])) if first else last
        out.append(record("Cuyahoga, OH", case, round(float(deposit), 2), source, owner, sale=iso(get("DISP DATE")),
                          plaintiff=squash(get("PLAINTIFF/LAST"))))
    return merged(out)


def parse_hamilton_oh(text, source):
    """Hamilton County (Ohio) Clerk of Courts DEPS docket-code report: plaintiff and defendant are 23-character columns."""
    pattern = re.compile(rf"^([A-Z]{{1,2}}\s?\d{{7}})\s+(.{{23}}) (.+?)\s+DEPS\s+{DATE}\s+{MONEY}-?\s")
    out = []
    for line in text.splitlines():
        found = pattern.match(line.strip() + " ")
        if found and amount(found[5]) > 0:
            out.append(record("Hamilton, OH", squash(found[1]), amount(found[5]), source, found[3], sale=iso(found[4]),
                              plaintiff=squash(found[2])))
    return merged(out)


def parse_montgomery_oh(text, source):
    """Montgomery County (Ohio) Clerk of Courts excess-funds list; long captions wrap onto the next line."""
    report, out, last = as_of(text), [], None
    for line in text.splitlines():
        found = re.match(rf"^(\d{{4}} CV \d{{5}})\s+(.+?)\s+\${MONEY}\s*$", line.strip())
        if found:
            last = {"case": found[1], "caption": found[2], "amount": amount(found[3])}
            out.append(last)
        elif last and line.startswith(" ") and line.strip() and not re.search(r"Total:|Page \d", line):
            last["caption"] += " " + line.strip()
            last = None
        else:
            last = None
    rows = [record("Montgomery, OH", r["case"], r["amount"], MONTGOMERY_OH if source is None else source,
                   re.split(r"\s+vs\.?\s+", r["caption"], maxsplit=1, flags=re.I)[-1], report=report, caption=squash(r["caption"]))
            for r in out if r["amount"] > 0]
    return merged(rows)


def parse_davidson(text, source):
    """Davidson County Chancery Court Clerk and Master delinquent tax sale excess proceeds being held."""
    report = as_of(text)
    pattern = re.compile(rf"^(\d{{2}}-\d{{3,4}}-[IVX]+)\s+(\S+)\s+(.+?)\s+\$\s*{MONEY}\s+{DATE}\s+{DATE}\s+{DATE}\*?")
    out = []
    for line in text.splitlines():
        found = pattern.match(line.strip())
        if found and amount(found[4]) > 0:
            out.append(record("Davidson, TN", f"{found[1]} {found[2]}", amount(found[4]), source, found[3], parcel=found[2],
                              sale=iso(found[7]), report=report, caseNo=found[1], fundsHeldSince=iso(found[5])))
    return merged(out)


def parse_knox(text, source):
    """Knox County Clerk & Master Report of Sale: excess proceeds at sale for each parcel with a positive excess."""
    pattern = re.compile(rf"^\s*(\d+)\s+(\S+)\s+(.*?)\s{{2,}}(.*?)\s+(?=\S*\d)\S{{12,}}\s+\d+\s.*\${MONEY}\s+\${MONEY}\s+\${MONEY}\s+\d+\s+\d+")
    out = []
    for line in text.splitlines():
        found = pattern.match(line)
        if found and amount(found[7]) > 0:
            out.append(record("Knox, TN", found[2], amount(found[7]), source, found[4], parcel=found[2], address=squash(found[3]),
                              trusteeFile=found[1], winningBid=amount(found[5])))
    return merged(out)


def fetch_cuyahoga():
    url = linked(CUYAHOGA_PAGE, r"excessfunds-foreclosure\.xlsx")
    sheet = load_workbook(BytesIO(fetch(url)), read_only=True, data_only=True).worksheets[0]
    return parse_cuyahoga(sheet.iter_rows(values_only=True), url)


def fetch_hamilton_oh():
    return parse_hamilton_oh(pdf_layout(fetch(HAMILTON_OH)), HAMILTON_OH)


def fetch_montgomery_oh():
    return parse_montgomery_oh(pdf_layout(fetch(MONTGOMERY_OH)), MONTGOMERY_OH)


def fetch_davidson():
    url = linked(DAVIDSON_PAGE, r"Excess-Proceeds[^\"]*\.pdf$")
    return parse_davidson(pdf_layout(fetch(url)), url)


def fetch_knox():
    url = linked(KNOX_PAGE, r"FINAL_RESULTS[^\"]*\.pdf$")
    return parse_knox(pdf_layout(fetch(url)), url)


SOURCES = {"Cuyahoga, OH": fetch_cuyahoga, "Hamilton, OH": fetch_hamilton_oh, "Montgomery, OH": fetch_montgomery_oh,
           "Davidson, TN": fetch_davidson, "Knox, TN": fetch_knox}

if __name__ == "__main__":
    import json
    print(json.dumps({county: len(fetch()) for county, fetch in SOURCES.items()}, indent=2))
