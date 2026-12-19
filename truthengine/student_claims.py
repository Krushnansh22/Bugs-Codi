"""Claim inbox and lifecycle backed by the demo audit trail."""

import json

from .claim_review import attachments, policy_snapshot
from .demo_review import SCOPE, source_snapshot
from .workflow import log

FINAL_STATUSES = {"approved", "partially approved", "closed", "rejected"}
CLAIM_EVENTS = ("student claim edited", "claim review", "information requested", "simulated draft", "claim closed", "manual approval")


def claim_events(db, claim_id):
    return db.execute("""
        SELECT id, added, kind, payload FROM history WHERE scope=?
        AND kind IN ('student claim edited','claim review','information requested','simulated draft','claim closed','manual approval')
        AND json_extract(payload,'$.claim_id')=? ORDER BY id DESC
    """, (SCOPE, claim_id)).fetchall()


def claim_state(db, claim_id, *, events=None, snapshot=None, general_snapshot=None):
    events = claim_events(db, claim_id) if events is None else events
    snapshot = source_snapshot(db) if snapshot is None else snapshot
    version = next((event["id"] for event in events if event["kind"] == "student claim edited"), claim_id)
    final = next((event for event in events if event["kind"] in {"claim closed", "simulated draft", "manual approval"}), None)
    if final:
        payload = json.loads(final["payload"])
        if final["kind"] == "manual approval":
            return dict(status="approved", manual_approval=True, note=payload["reason"])
        if final["kind"] == "claim closed":
            prior = next((event for event in events if event["kind"] == "simulated draft"), None)
            draft = json.loads(prior["payload"]) if prior else {}
            return dict(status=payload.get("decision", "closed"), note=payload["reason"], draft_id=prior["id"] if prior else None,
                        approved_items=payload.get("approved_items", draft.get("items", [])),
                        held_items=payload.get("held_items", draft.get("held_items", [])))
        return dict(status="partially approved" if payload.get("held_items") else "approved",
                    draft_id=final["id"], approved_items=payload["items"], held_items=payload.get("held_items", []))
    if any(event["kind"] == "information requested" and event["id"] > version for event in events):
        request = next(event for event in events if event["kind"] == "information requested" and event["id"] > version)
        return dict(status="needs information", note=json.loads(request["payload"])["reason"])
    report = next((event for event in events if event["kind"] == "claim review"), None)
    if report is None or any(
        event["kind"] == "information requested" and report["id"] < event["id"] < version
        for event in events
    ):
        return dict(status="submitted")
    review = json.loads(report["payload"])
    if review.get("workflow") == "general":
        snapshot = general_snapshot if general_snapshot is not None else policy_snapshot(db)
    if not review_is_current(review, version, snapshot):
        return dict(status="needs recheck")
    allowed = sum(item["allowed"] for item in review["items"])
    return dict(status="pending approval" if review.get("workflow") == "general" else "ready to decide", eligible_count=allowed)


def review_is_current(review, version, snapshot):
    return (not review["stale"] and review.get("claim_version") == version
            and review["revision"] == snapshot["revision"] and review["evidence"] == snapshot["sources"])


def claim_version(db, claim_id):
    events = claim_events(db, claim_id)
    return next((event["id"] for event in events if event["kind"] == "student claim edited"), claim_id)


def list_claims(db, *, owner=None, claim_id=None):
    rows = db.execute("""
        SELECT id,added,payload FROM history WHERE scope=? AND kind='student claim submitted'
        AND (? IS NULL OR coalesce(json_extract(payload,'$.owner_id'),json_extract(payload,'$.actor_session'))=?)
        AND (? IS NULL OR id=?) ORDER BY id DESC
    """, (SCOPE, owner, owner, claim_id, claim_id))
    snapshot = source_snapshot(db)
    general_snapshot = policy_snapshot(db)
    result = []
    for row in rows:
        events = claim_events(db, row["id"])
        edit = next((event for event in events if event["kind"] == "student claim edited"), None)
        payload = json.loads((edit or row)["payload"])
        mode = json.loads(row["payload"]).get("workflow")
        state = claim_state(db, row["id"], events=events, snapshot=snapshot, general_snapshot=general_snapshot)
        if mode is None and state["status"] not in FINAL_STATUSES:
            mode = "general"
            if state["status"] == "ready to decide":
                state = dict(status="needs recheck")
        result.append(dict(workflow=mode, attachments=attachments(db, row["id"]), id=row["id"], added=row["added"], text=payload["submitted"],
                           version=edit["id"] if edit else row["id"], updated=edit["added"] if edit else row["added"],
                           evidence_note=payload.get("evidence_note", ""),
                           **state))
    return result


def claim_detail(db, claim, session):
    events = claim_events(db, claim["id"])
    report = next((event for event in events if event["kind"] == "claim review"), None)
    timeline = []
    labels = {
        "student claim edited": "Student updated claim",
        "claim review": "Evidence reviewed",
        "information requested": "Information requested",
        "simulated draft": "Final decision recorded",
        "claim closed": "Claim closed",
        "manual approval": "Reviewer approval recorded without a draft",
    }
    for event in events:
        payload = json.loads(event["payload"])
        timeline.append(dict(id=event["id"], added=event["added"], label="Claim rejected" if payload.get("decision") == "rejected" else labels[event["kind"]],
                             note=payload.get("reason")))
    timeline.append(dict(id=claim["id"], added=claim["added"], label="Claim submitted"))
    saved = None
    if report:
        saved = json.loads(report["payload"])
        general = saved.get("workflow") == "general"
        snapshot = policy_snapshot(db) if general else source_snapshot(db)
        if claim.get("workflow") == "general" and not general:
            saved = None
        else:
            saved.update(id=report["id"], stale=not review_is_current(saved, claim["version"], snapshot),
                         same_session=general or saved["actor_session"] == session.id)
    return dict(report=saved, timeline=timeline)


def record_closure(db, claim, reason, session, *, decision="closed"):
    return log(db, SCOPE, "claim closed", dict(
        claim_id=claim["id"], reason=reason, decision=decision, actor_role=session.role, actor_session=session.id,
        approved_items=claim.get("approved_items", []), held_items=claim.get("held_items", []),
    ))
