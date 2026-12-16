"""Fetch clerk reports and write one review batch to standard output."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import sys

from hillsborough import fetch_candidates
from pasco import fetch_latest
from marion import fetch_marion
from georgia import checked, fetch_chatham, fetch_clayton, fetch_cobb, fetch_dekalb, fetch_gwinnett
from volusia import fetch_volusia
from excess_lists import SOURCES as EXCESS_LISTS, TABLES, fetch_list, fetch_douglas
from wave2a import SOURCES as WAVE2A
from wave2b import SOURCES as WAVE2B


def run(only=None):
    sources = {
        "Pasco": fetch_latest, "Hillsborough": fetch_candidates, "Marion": fetch_marion,
        "DeKalb, GA": lambda: checked(fetch_dekalb(), "DeKalb"),
        "Gwinnett, GA": lambda: checked(fetch_gwinnett(), "Gwinnett"),
        "Cobb, GA": lambda: checked(fetch_cobb(), "Cobb"),
        "Clayton, GA": lambda: checked(fetch_clayton(), "Clayton"),
        "Chatham, GA": lambda: checked(fetch_chatham(), "Chatham"),
        "Volusia": lambda: checked(fetch_volusia(), "Volusia"),
        "Douglas, GA": lambda: checked(fetch_douglas(), "Douglas"),
    }
    sources.update({county: (lambda c=county: checked(fetch_list(c), c)) for county in [*EXCESS_LISTS, *TABLES]})
    sources.update({county: (lambda c=county, f=fetch: checked(f(), c)) for county, fetch in {**WAVE2A, **WAVE2B}.items()})
    if only:
        sources = {county: fetch for county, fetch in sources.items() if county in only}
    results = {}
    with ThreadPoolExecutor(max_workers=len(sources)) as pool:
        jobs = {county: pool.submit(fetch) for county, fetch in sources.items()}
        for county, job in jobs.items():
            try:
                results[county] = {"status": "ok", "records": job.result()}
            except Exception as error:
                results[county] = {"status": "error", "error": str(error)}
    return {"fetchedAt": datetime.now(timezone.utc).isoformat(), "counties": results}


if __name__ == "__main__":
    batch = run()
    print(json.dumps(batch, indent=2))
    sys.exit(any(result["status"] == "error" for result in batch["counties"].values()))

