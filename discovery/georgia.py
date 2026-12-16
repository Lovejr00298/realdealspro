"""Read Georgia tax commissioner excess-funds lists (DeKalb, Gwinnett, Cobb, Clayton, Chatham) into source-linked review candidates."""
from datetime import datetime
from io import BytesIO
from html.parser import HTMLParser
from urllib.parse import quote, unquote, urljoin, urlsplit
import json
import re
from urllib.request import Request, urlopen

from pypdf import PdfReader

DEKALB = "https://dekalbtaxga.gov/wp-content/uploads/Excess-Funds-List.pdf"
DEKALB_PAGE = "https://www.dekalbtax.org/excess-funds"
GWINNETT = "https://www.gwinnetttaxcommissioner.com/documents/d/egov/excess-funds-all-years?download=true"
GWINNETT_PAGE = "https://www.gwinnetttaxcommissioner.com/property-tax/tax-sale-excess-funds"
COBB_PAGE = "https://www.cobbtax.gov/property/delinquent_taxes/index.php"
CLAYTON = "https://publicaccess.claytoncountyga.gov/content/PDF/DQ759GA.PDF"
CHATHAM_PAGE = "https://tax.chathamcountyga.gov/ExcessFunds"
AGENT = {"User-Agent": "Mozilla/5.0 (RealDealsPro county discovery)"}
AMOUNT = r"\$([\d,]+\.\d{2})"


def fetch(url):
    with urlopen(Request(url, headers=AGENT), timeout=30) as response:
        return response.read()


def pdf_text(data):
    if not data.startswith(b"%PDF"):
        raise ValueError("Source did not return a PDF")
    return "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(data)).pages)


def money(text):
    return round(float(text.replace(",", "")), 2)


def parse_dekalb(text, source=DEKALB):
    as_of = re.search(r"As of (\d{1,2}/\d{1,2}/\d{4})", text)
    report = datetime.strptime(as_of[1], "%m/%d/%Y").date().isoformat() if as_of else None
    rows = re.findall(r"^(\d{2} \d{3} \d{2} \d{3}[A-Z]?) " + AMOUNT + r" (\d{1,2}/\d{1,2}/\d{4}) (.+?)$", text, re.M)
    return [{"county": "DeKalb, GA", "taxDeedId": parcel, "parcelId": parcel, "reportedBalance": money(amount),
             "saleDate": datetime.strptime(sale, "%m/%d/%Y").date().isoformat(), "formerOwnerAndSitus": rest.strip(),
             "reportDate": report, "source": source} for parcel, amount, sale, rest in rows if money(amount) > 0]


def parse_gwinnett(text, source=GWINNETT_PAGE):
    updated = re.search(r"Updated (\d{1,2}/\d{1,2}/\d{4})", text)
    report = datetime.strptime(updated[1], "%m/%d/%Y").date().isoformat() if updated else None
    rows = re.findall(r"^(.+?) (R\d{4} ?[A-Z]?\d{3}[A-Z]?) (.+?) " + AMOUNT + r" ([A-Z][a-z]+ \d{4})\s*$", text, re.M)
    return [{"county": "Gwinnett, GA", "taxDeedId": parcel, "parcelId": parcel, "reportedBalance": money(amount),
             "saleMonth": sale, "formerOwnerAndSitus": rest.strip(), "reportDate": report, "source": source}
            for _, parcel, rest, amount, sale in rows if money(amount) > 0]


def parse_cobb(text, source=COBB_PAGE):
    dated = re.search(r"Excess Funds\s*\n(\d{1,2}/\d{1,2}/\d{4})", text)
    report = datetime.strptime(dated[1], "%m/%d/%Y").date().isoformat() if dated else None
    rows = re.findall(r"^(\d{1,2}/\d{1,2}/\d{4}) (.+?)(\d{2}-\d{4}-\d-\d{3}-\d) " + AMOUNT + r"\s+(Yes|No|Y|N)(?=\s|$)", text, re.M)
    return [{"county": "Cobb, GA", "taxDeedId": parcel, "parcelId": parcel, "reportedBalance": money(amount),
             "saleDate": datetime.strptime(sale, "%m/%d/%Y").date().isoformat(), "pendingClaim": (pending or "").startswith("Y"),
             "reportDate": report, "source": source} for sale, _, parcel, amount, pending in rows if money(amount) > 0]


def parse_clayton(text, source=CLAYTON):
    rows = re.findall(r"^(.+?) (\d{5}[A-Z]?(?: +[A-Z0-9]+)*) ([\d,]+\.\d{2})\$\s+(\d{2}/\d{2}/\d{2})\s*$", text, re.M)
    return [{"county": "Clayton, GA", "taxDeedId": re.sub(r" +", " ", parcel), "parcelId": re.sub(r" +", " ", parcel),
             "reportedBalance": money(amount), "saleDate": datetime.strptime(sale, "%m/%d/%y").date().isoformat(),
             "formerOwner": owner.strip(), "reportDate": None, "source": source}
            for owner, parcel, amount, sale in rows if money(amount) > 0]


def parse_chatham(text, source=CHATHAM_PAGE):
    dated = re.search(r"Excess Funds as of ([A-Z][a-z]+ \d{1,2}, \d{4})", text)
    report = datetime.strptime(dated[1], "%B %d, %Y").date().isoformat() if dated else None
    records = []
    for chunk in re.split(r"^(?=\d{5} \d{5} )", text, flags=re.M)[1:]:
        found = re.match(r"(\d{5} \d{5}) (.+?)\s*(\d{1,2}/\d{1,2}/\d{4})\s+(.+?)\s*\$([\d,]+\.\d{2})", chunk, re.S)
        if not found or money(found[5]) <= 0:
            continue
        pin, owner, sale, bidder, amount = found.groups()
        records.append({"county": "Chatham, GA", "taxDeedId": pin, "parcelId": pin, "reportedBalance": money(amount),
                        "saleDate": datetime.strptime(sale, "%m/%d/%Y").date().isoformat(),
                        "formerOwner": " ".join(owner.split()).rstrip("*"), "bidder": " ".join(bidder.split()),
                        "reportDate": report, "source": source})
    return records


def chatham_pdf_url():
    page = fetch(CHATHAM_PAGE).decode("utf-8", errors="replace")
    found = re.search(r'href="(https://cms\.chathamcountyga\.gov/api/assets/taxcommissioner/[^"]+)"[^>]*>\s*Excess Funds Report', page)
    if not found:
        raise ValueError("No Chatham excess funds report linked on the tax commissioner page")
    return found[1].replace("&amp;", "&")


def fetch_clayton():
    return parse_clayton(pdf_text(fetch(CLAYTON)))


def fetch_chatham():
    return parse_chatham(pdf_text(fetch(chatham_pdf_url())))


class CobbLinks(HTMLParser):
    """Use the current official link, not a previously named monthly file."""
    def __init__(self):
        super().__init__()
        self.links = set()
        self.href = None
        self.label = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.href = dict(attrs).get("href")
            self.label = []

    def handle_data(self, data):
        if self.href:
            self.label.append(data)

    def handle_endtag(self, tag):
        if tag != "a" or not self.href:
            return
        label = " ".join(" ".join(self.label).lower().split())
        raw = self.href
        self.href = None
        if "current excess funds list" not in label:
            return
        url = urljoin(COBB_PAGE, raw)
        parts = urlsplit(url)
        if parts.scheme == "https" and parts.hostname == "www.cobbtax.gov" and unquote(parts.path).lower().endswith(".pdf"):
            self.links.add(quote(url, safe=":/?&=%+;#-._~"))


def cobb_pdf_url():
    parser = CobbLinks()
    parser.feed(fetch(COBB_PAGE).decode("utf-8", errors="replace"))
    if len(parser.links) != 1:
        raise ValueError("Expected one current Cobb excess funds report link")
    return parser.links.pop()


def fetch_dekalb():
    return parse_dekalb(pdf_text(fetch(DEKALB)))


def fetch_gwinnett():
    return parse_gwinnett(pdf_text(fetch(GWINNETT)))


def fetch_cobb():
    data = fetch(cobb_pdf_url())
    return parse_cobb(pdf_text(data))


def checked(records, county):
    if not records:
        raise ValueError(f"No {county} excess-funds rows recognized; the list format may have changed")
    return records


if __name__ == "__main__":
    print(json.dumps({"DeKalb, GA": fetch_dekalb(), "Gwinnett, GA": fetch_gwinnett(), "Cobb, GA": fetch_cobb()}, indent=2))

