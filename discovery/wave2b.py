"""Wave 2B: Indiana county tax-sale surplus (overbid) on parcels still marked Sold on the official status list."""
import re

from excess_lists import pdf_layout
from georgia import fetch
from wave2a import amount, merged, record, squash

# Marion County Treasurer parcel status lists, linked from https://www.indy.gov/activity/tax-sale-reports
MARION_STATUS = {
    2025: "https://us-east-1-indy.graphassets.com/ActDBC5rvRWeCZlNNnLrDz/cmirh1egw3f1q06lpezlzfy5c",
    2024: "https://us-east-1-indy.graphassets.com/ActDBC5rvRWeCZlNNnLrDz/AhtzsL81QkadRnhJkQe0",
}
NOTE = ("Overbid at the tax sale; the parcel was still marked Sold on the county status list. Surplus is payable to the owner "
        "only if the parcel is not redeemed and a tax deed issues. Confirm with the County Auditor (Ind. Code 6-1.1-24-7.5 "
        "limits recovery fees to 10%).")
ROW = re.compile(r"^\s*(A\d+)\s+(\d{7})\s+(.+?\S)\s+(Sold(?: - [A-Za-z]+)?)\s+\$?\s*([\d,]+\.\d{2})\s+\$?\s*([\d,]+\.\d{2}|-)\s")
LAST_UPDATED = re.compile(r"(\d{1,2})/(\d{1,2})/(\d{2,4})\s*(?:\d{1,2}:\d{2}:\d{2}\s*[AP]M\s*[A-Z]{3})?\s*$")


def parse_marion_status(text, source, year):
    """Marion County parcel status list: one row per sale lot; keep Sold lots with a positive overbid."""
    out = []
    for line in text.splitlines():
        found = ROW.match(line)
        if not found or found[6] == "-" or amount(found[6]) <= 0:
            continue
        updated = LAST_UPDATED.search(line)
        report = None
        if updated:
            y = int(updated[3]) + (2000 if len(updated[3]) == 2 else 0)
            report = f"{y:04d}-{int(updated[1]):02d}-{int(updated[2]):02d}"
        out.append(record("Marion, IN", f"{year}-{found[1]}", amount(found[6]), source, squash(found[3]), parcel=found[2],
                          report=report, saleYear=year, saleLot=found[1], parcelStatus=found[4],
                          faceValue=amount(found[5]), note=NOTE))
    return merged(out)


def fetch_marion_in():
    rows = []
    for year, url in MARION_STATUS.items():
        rows += parse_marion_status(pdf_layout(fetch(url)), url, year)
    return rows


SOURCES = {"Marion, IN": fetch_marion_in}

if __name__ == "__main__":
    import json
    print(json.dumps({county: len(fetch()) for county, fetch in SOURCES.items()}, indent=2))
