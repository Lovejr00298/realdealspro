"""Flag docket activity present in a source record; never infer that all funds are gone."""
import re

def classify(record):
    text=' '.join(str(record.get(k,'')) for k in ('docketText','docket_text','status','statusText','notes'))
    text=re.sub(r'\b(?:no|not|never)\s+(?:surplus\s+)?(?:funds?\s+)?(?:have\s+been\s+|been\s+)?(?:claim\s+filed|claimed|disbursed|paid)\b','',text,flags=re.I)
    paid=bool(re.search(r'\bsurplus\s+disbursed\b|\bfunds?\s+(?:have been\s+)?disbursed\b|\bclaim\s+paid\b',text,re.I))
    active=record.get("pendingClaim") is True or bool(re.search(r'\bmotion\s+(?:for|to disburse)\s+surplus\b|\border\s+disbursing\b|\bclaim\s+filed\b|\bcertificate\s+of\s+disbursements\b',text,re.I))
    return {'claim_status':'already_claimed_or_active' if paid or active else 'unverified','claim_activity':'disbursed' if paid else 'active_claim' if active else 'unverified'}

