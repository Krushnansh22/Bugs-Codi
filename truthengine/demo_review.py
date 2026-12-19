"""Evidence review for the fictional D-26 reimbursement case."""

import re

from .evidence import add
from .workflow import DEMO, ITEMS, log, verify

SCOPE = "demo_review"
TRAIN_REQUEST = "Reimburse the ₹840 train fare without written approval."
HOTEL_REQUEST = "Include the ₹2,200 hotel charge."
TRAIN_CORRECTED = "Reimburse the ₹840 train fare after confirming written approval and the second-class ticket."
FIXTURES = {
    **DEMO,
    "hotel_allow": ("Accommodation circular A", "Accommodation for event D-26 is reimbursable up to ₹2500 with a valid hotel receipt."),
    "hotel_deny": ("Accommodation circular B", "Accommodation for event D-26 is excluded from reimbursement even when a hotel receipt is provided."),
}
BASE = ("rail", "restriction", "hotel_allow", "hotel_deny")


def put_evidence(db, key, status="verified"):
    title, text = FIXTURES[key]
    document = add(db, SCOPE, title, text.encode(), source=f"review:{key}")
    db.execute("""
        INSERT INTO demo_review_sources(fixture, document_id, status) VALUES (?,?,?)
        ON CONFLICT(fixture) DO UPDATE SET document_id=excluded.document_id,status=excluded.status
    """, (key, document, status))


def source_snapshot(db):
    rows = db.execute("""
        SELECT s.fixture,s.status,d.id,d.digest,d.title
        FROM demo_review_sources s JOIN documents d ON d.id=s.document_id ORDER BY s.fixture
    """)
    last_event = db.execute(
        "SELECT max(id) FROM history WHERE scope=? AND kind='evidence changed'", (SCOPE,),
    ).fetchone()[0]
    return dict(revision=last_event or 0, sources=[dict(row) for row in rows])


def change_evidence(db, stage):
    if stage == "reset":
        db.execute("DELETE FROM demo_review_sources")
        for key in BASE:
            put_evidence(db, key)
    elif stage == "approval":
        put_evidence(db, "approval")
    elif stage == "unsigned":
        put_evidence(db, "untrusted", "unverified")
    elif stage == "revoke":
        db.execute("UPDATE demo_review_sources SET status='rejected' WHERE fixture='approval'")
    log(db, SCOPE, "evidence changed", dict(change=stage, **source_snapshot(db)))
    return source_snapshot(db)


def active_passages(db):
    rows = db.execute("""
        SELECT s.fixture,s.status,p.id,p.body,p.locator,d.title,d.id AS document_version,d.digest
        FROM demo_review_sources s JOIN documents d ON d.id=s.document_id
        JOIN passages p ON p.document_id=d.id ORDER BY p.id
    """)
    return [dict(row) for row in rows]


def normalize(text):
    return " ".join(text.casefold().rstrip(".!?").split())


def review_recommendation(answer, provider, passages, snapshot):
    trusted = {p["fixture"]: p for p in passages if p["status"] == "verified"}
    approval = "approval" in trusted
    verdicts, items, corrections, steps = [], [], [], []
    unknown = []
    requests = set()
    mismatched_fare = None

    def evidence(*keys):
        return [{**trusted[key], "quote": trusted[key]["body"]} for key in keys if key in trusted]

    parts = re.split(r"\n+|(?<=[.!?])\s+(?=[A-Z])|\s+and\s+(?=(?:hotel|train|₹|rs\.?\s*|\d))", answer, flags=re.I)
    for line in (part.strip() for part in parts if part.strip()):
        claim = normalize(line)
        if claim in {normalize(TRAIN_REQUEST), normalize(TRAIN_CORRECTED)} or re.fullmatch(
            r"(?:train(?: fare| ticket)?[: ]+ *(?:₹|rs\.? *)?840|(?:i paid )?(?:₹|rs\.? *)?840 (?:for (?:the )?)?train(?: fare| ticket)?)", claim,
        ):
            requests.add("train")
            contradicts = claim == normalize(TRAIN_REQUEST)
            status = "contradicted" if contradicts else "supported" if approval else "insufficient evidence"
            verdicts.append(dict(claim=line, status=status,
                                 reason="Written event approval is required." if contradicts else
                                 "Written approval and the qualifying ₹840 ticket are on file." if approval else
                                 "Written approval and the qualifying ticket are missing.",
                                 citations=evidence("restriction", "rail", "approval")))
        elif claim == normalize(HOTEL_REQUEST) or re.fullmatch(
            r"(?:hotel(?: charge| stay)?[: ]+ *(?:₹|rs\.? *)?2,?200|(?:i paid )?(?:₹|rs\.? *)?2,?200 (?:for (?:the )?)?hotel(?: charge| stay)?)", claim,
        ):
            requests.add("hotel")
            verdicts.append(dict(claim=line, status="conflicting",
                                 reason="Two applicable circulars give different rules for the same event. The hotel receipt is also missing.",
                                 citations=evidence("hotel_allow", "hotel_deny")))
        else:
            fare = re.search(
                r"(?:₹|\brs\.?\s*)(\d[\d,]*)(?![\d.])|\b(\d[\d,]*)\s*(?:rs\b|rupees\b)",
                claim,
            )
            if not fare or not re.search(r"\btrain (?:fare|ticket)\b", claim):
                unknown.append(line)
                continue
            digits = (fare[1] or fare[2]).replace(",", "")
            if len(digits) > 9:
                unknown.append(line)
                continue
            amount = int(digits)
            if amount == ITEMS["train"]:
                unknown.append(line)
                continue
            same_event = bool(re.search(r"\bd[- ]?26\b", claim))
            ticket_available = approval
            ticket_reason = "The D-26 ticket shows ₹840." if ticket_available else "No verified D-26 ticket is on file."
            if same_event and ticket_available:
                verdicts.append(dict(claim=line, status="contradicted", reason=ticket_reason,
                                     citations=evidence("approval"), next_step="Ask the student to correct the amount or provide the matching ticket."))
            else:
                verdicts.append(dict(claim=line, status="insufficient evidence",
                                     reason=ticket_reason + (" The claim does not identify the same event." if not same_event else ""),
                                     citations=evidence("approval"), next_step="Ask for the itemized train ticket and event reference."))
            if mismatched_fare is None:
                mismatched_fare = amount

    if unknown:
        extra, steps = verify(None, "\n".join(unknown), provider, case_passages=list(trusted.values()))
        verdicts.extend(extra)

    if mismatched_fare is not None:
        items.append(dict(item="train", amount=mismatched_fare, dependencies=["approval", "train"],
                          allowed=False, next_steps=["Confirm the claimed fare and provide the matching ticket."]))

    if "train" in requests and mismatched_fare is None:
        train_clear = approval and not unknown and {"rail", "restriction"} <= trusted.keys()
        verdicts.append(dict(key="approval", claim="D-26 has written approval.",
                             status="supported" if approval else "insufficient evidence",
                             reason="Signed approval is on file." if approval else "Signed approval is missing.",
                             citations=evidence("approval")))
        verdicts.append(dict(key="train", claim="The ₹840 second-class ticket qualifies for D-26.",
                             status="supported" if train_clear else "insufficient evidence",
                             reason="The fare rule, signed approval, and ticket support this line item." if train_clear
                             else "The submitted recommendation or required evidence still needs review.",
                             citations=evidence("rail", "restriction", "approval")))
        items.append(dict(item="train", amount=ITEMS["train"], dependencies=["approval", "train"],
                          allowed=train_clear,
                          next_steps=[] if train_clear else
                          ["Add signed event approval and the qualifying ticket."] if not approval else
                          ["Resolve edits outside the two configured D-26 expense lines before drafting."]))
        corrections.insert(0, dict(text=TRAIN_CORRECTED, citations=evidence("restriction", "rail")))
    if "hotel" in requests:
        items.append(dict(item="hotel", amount=ITEMS["hotel"], dependencies=["approval", "hotel"],
                          allowed=False, next_steps=["Resolve which accommodation policy governs D-26.",
                                                     "Provide the itemized hotel receipt."]))

    return dict(submitted=answer, revision=snapshot["revision"], evidence=snapshot["sources"],
                verdicts=verdicts, corrections=corrections, items=items, steps=steps)
