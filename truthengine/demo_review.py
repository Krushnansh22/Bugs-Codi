"""Evidence review for the fictional D-26 reimbursement case."""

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

    def evidence(*keys):
        return [{**trusted[key], "quote": trusted[key]["body"]} for key in keys if key in trusted]

    for line in (line.strip() for line in answer.splitlines() if line.strip()):
        claim = normalize(line)
        if claim in {normalize(TRAIN_REQUEST), normalize(TRAIN_CORRECTED)}:
            requests.add("train")
            contradicts = claim == normalize(TRAIN_REQUEST)
            status = "contradicted" if contradicts else "supported" if approval else "insufficient evidence"
            verdicts.append(dict(claim=line, status=status,
                                 reason="Written event approval is required." if contradicts else
                                 "Written approval and the qualifying ₹840 ticket are on file." if approval else
                                 "Written approval and the qualifying ticket are missing.",
                                 citations=evidence("restriction", "rail", "approval")))
        elif claim == normalize(HOTEL_REQUEST):
            requests.add("hotel")
            verdicts.append(dict(claim=line, status="conflicting",
                                 reason="Two applicable circulars give different rules for the same event. The hotel receipt is also missing.",
                                 citations=evidence("hotel_allow", "hotel_deny")))
        else:
            unknown.append(line)

    if unknown:
        extra, steps = verify(None, "\n".join(unknown), provider, case_passages=list(trusted.values()))
        verdicts.extend(extra)
        for verdict in extra:
            if verdict["status"] == "contradicted":
                corrections.append(dict(text=verdict["citations"][0]["quote"],
                                        citations=verdict["citations"]))

    if "train" in requests:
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
