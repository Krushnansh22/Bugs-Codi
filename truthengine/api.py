import hashlib
import json
import re
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import Depends, FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .chat import router as chat_router
from .claim_review import attachments, claim_details, discover_policy, policy_passages, policy_snapshot, review_claim
from .curriculum import router as curriculum_router, sync_hosted_catalog
from .demo_access import DemoSession, demo_session, require_reviewer, router as demo_session_router
from .demo_review import SCOPE as REVIEW_SCOPE, active_passages, change_evidence, review_recommendation, source_snapshot
from .evidence import MAX_BYTES, ROOT, add, database, extract, retrieve, revision
from .providers import groq_key, scrape_policy, search_policy
from .source_activity import activity_sink, stream_activity
from .staff_sources import router as staff_sources_router
from .student_claims import FINAL_STATUSES, claim_detail, claim_state, claim_version, list_claims, record_closure
from .workflow import demo_floor, demo_investigation, log, seed, verify

app = FastAPI(title="TruthEngine · Pallotti")
app.include_router(chat_router)
app.include_router(demo_session_router)
app.include_router(curriculum_router)
app.include_router(staff_sources_router)

class Investigation(BaseModel):
    answer: str = Field(min_length=1, max_length=5000)
    provider: Literal["groq", "ollama", "hosted"] = "groq"

class DemoInvestigation(Investigation):
    claim_id: int | None = Field(default=None, gt=0)
    claim_version: int | None = Field(default=None, gt=0)


class StudentClaim(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    evidence_note: str = Field(default="", max_length=1000)


class EditStudentClaim(StudentClaim):
    version: int = Field(gt=0)


class CloseStudentClaim(BaseModel):
    reason: str = Field(min_length=1, max_length=500)
    version: int | None = Field(default=None, gt=0)


class ImportURL(BaseModel):
    url: str = Field(max_length=2048)

class DraftRequest(BaseModel):
    investigation_id: int
    authorized: bool
    recommendation: str | None = Field(default=None, max_length=5000)


@app.get("/api/documents")
def documents():
    with database() as db:
        return [dict(row) for row in db.execute("""
            SELECT id,title,CASE WHEN scope='demo' THEN '' ELSE source END AS source,
              digest,metadata,added,scope FROM documents
            WHERE scope!='demo' OR id>? ORDER BY id DESC
        """, (demo_floor(db),))]


@app.post("/api/documents")
def upload(file: UploadFile = File(...), staff: bool = False):
    title = Path(file.filename or "").name
    if Path(title).suffix.lower() not in {".pdf", ".txt", ".md"}:
        raise HTTPException(400, "Upload a PDF, text, or Markdown file.")
    try:
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            scope = "staff_review" if staff else "college"
            doc = add(db, scope, title, file.file.read(MAX_BYTES + 1))
            return {"id": doc, "revision": revision(db, scope)}
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


@app.post("/api/import")
def import_url(body: ImportURL, staff: bool = False):
    try:
        url, markdown, request_id = scrape_policy(body.url)
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            scope = "staff_review" if staff else "college"
            doc = add(db, scope, "Official web snapshot", markdown.encode(), url,
                      json.dumps(dict(requested_url=body.url, provider_id=request_id)))
            return {"id": doc, "revision": revision(db, scope)}
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


@app.get("/api/search")
def search(query: str):
    if not 1 <= len(query.strip()) <= 240:
        raise HTTPException(400, "Enter a policy query up to 240 characters.")
    try:
        return search_policy(query)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


@app.post("/api/investigate")
def investigate(body: Investigation):
    if body.provider == "groq" and not groq_key():
        raise HTTPException(503, "Add GROQ_API_KEY to the server's .env file to use Groq.")
    with database() as db:
        db.execute("BEGIN")
        evidence_revision = revision(db, "college")
        verdicts, steps = verify(db, body.answer, body.provider)
        db.rollback()
        result = dict(revision=evidence_revision, verdicts=verdicts, steps=steps)
        result["id"] = log(db, "college", "investigation", result)
        result["stale"] = evidence_revision != revision(db, "college")
        return result


def submit_student_claim(body: StudentClaim, session: DemoSession, *, general=False, files=(), submission_id=None):
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Describe the reimbursement claim before submitting it.")
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        owner = session.owner_id or session.id
        note = body.evidence_note.strip()
        digests = sorted({file[1] for file in files})
        if submission_id:
            existing = db.execute("""
                SELECT id,payload FROM history WHERE scope=? AND kind='student claim submitted'
                AND json_extract(payload,'$.owner_id')=? AND json_extract(payload,'$.submission_id')=?
            """, (REVIEW_SCOPE, owner, submission_id)).fetchone()
            if existing:
                original = json.loads(existing["payload"])
                if (original["submitted"], original["evidence_note"], original["attachment_digests"]) != (text, note, digests):
                    raise HTTPException(409, "This submission was already sent with different details. Open My Claims to update it.")
                return {"id": existing["id"]}
        else:
            existing = db.execute("""
                SELECT id FROM history WHERE scope=? AND kind='student claim submitted'
                AND coalesce(json_extract(payload,'$.owner_id'),json_extract(payload,'$.actor_session'))=?
                AND json_extract(payload,'$.submitted')=? AND coalesce(json_extract(payload,'$.evidence_note'),'')=?
                AND json_extract(payload,'$.workflow')=? AND json_extract(payload,'$.submission_id') IS NULL
                ORDER BY id DESC LIMIT 1
            """, (REVIEW_SCOPE, owner, text, note, "general" if general else "fixture")).fetchone()
            if existing and [row["digest"] for row in db.execute(
                "SELECT digest FROM claim_attachments WHERE claim_id=? AND active=1 ORDER BY digest", (existing["id"],),
            )] == digests:
                return {"id": existing["id"]}
        claim_id = log(db, REVIEW_SCOPE, "student claim submitted",
                       dict(submitted=text, evidence_note=note, owner_id=owner, actor_session=session.id,
                            actor_role=session.role, workflow="general" if general else "fixture",
                            submission_id=submission_id, attachment_digests=digests))
        save_claim_files(db, claim_id, files)
        return {"id": claim_id}


def read_claim_files(files):
    if len(files) > 3:
        raise HTTPException(400, "Attach up to three PDF files per claim.")
    result = []
    for file in files:
        title = Path((file.filename or "").replace(chr(92), "/")).name[-180:]
        data = file.file.read(MAX_BYTES + 1)
        if not title.lower().endswith(".pdf") or not data.startswith(b"%PDF-"):
            raise HTTPException(400, "Claim attachments must be PDF files.")
        if len(data) > MAX_BYTES:
            raise HTTPException(400, "Each attachment must be no larger than 4 MiB.")
        try:
            passages = extract(title, data)
        except ValueError as error:
            passages = str(error)
        result.append((title, hashlib.sha256(data).hexdigest(), data, json.dumps(passages)))
    return result


def save_claim_files(db, claim_id, files):
    db.executemany("""
        INSERT INTO claim_attachments(claim_id,title,digest,body,passages) VALUES (?,?,?,?,?)
        ON CONFLICT(claim_id,digest) DO UPDATE SET active=1
    """, [(claim_id, *file) for file in files])


def refresh_claim_policies():
    sync_hosted_catalog("", policy_titles=r"reimburs|travel|expense|hackathon|competition|financial assistance|r.d policy")


def check_student_claim(claim, provider, session):
    activity = []
    parent_sink = activity_sink.get()

    def record(event):
        activity.append(event)
        if parent_sink:
            parent_sink(event)

    token = activity_sink.set(record)
    try:
        refresh_claim_policies()
        def evidence():
            with database() as db:
                db.execute("BEGIN")
                snapshot = policy_snapshot(db)
                passages = policy_passages(db, snapshot, claim["text"])
                files = attachments(db, claim["id"], contents=True)
            return snapshot, passages, files

        snapshot, passages, files = evidence()
        searched = not any(row["relevant"] for row in passages)
        if searched:
            discover_policy(claim["text"])
            snapshot, passages, files = evidence()
        result = review_claim(claim["text"], provider, files, snapshot, passages)
        if not searched and any(
            verdict["claim"].endswith(" policy") and verdict["status"] == "insufficient evidence"
            for verdict in result["verdicts"]
        ):
            discover_policy(claim["text"])
            refreshed, candidates, _ = evidence()
            if [row["id"] for row in candidates] != [row["id"] for row in passages]:
                snapshot = refreshed
                result = review_claim(claim["text"], provider, files, snapshot, candidates)
        result["activity"] = [event for event in activity if event["state"] != "started"]
    finally:
        activity_sink.reset(token)
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        result.update(
            claim_id=claim["id"], claim_version=claim["version"], actor_session=session.id, actor_role=session.role,
            stale=(claim_version(db, claim["id"]) != claim["version"] or policy_snapshot(db) != snapshot),
        )
        if result["stale"] or claim_state(db, claim["id"])["status"] in FINAL_STATUSES | {"needs information"}:
            return {**result, "id": 0, "stale": True}
        result["id"] = log(db, REVIEW_SCOPE, "claim review", result)
        return result


def intake_claim(body, session, provider, files=(), submission_id=None):
    if session.role != "viewer":
        raise HTTPException(403, "Switch to Student mode to submit a claim.")
    created = submit_student_claim(body, session, general=True, files=files, submission_id=submission_id)
    with database() as db:
        claim = list_claims(db, owner=session.owner_id or session.id, claim_id=created["id"])[0]
    if claim["status"] == "submitted":
        check_student_claim(claim, provider, session)
    return created


@app.post("/api/demo/claims")
def submit_claim_json(body: StudentClaim, session: Annotated[DemoSession, Depends(demo_session)]):
    return intake_claim(body, session, "groq")


@app.post("/api/demo/claims/preview")
def preview_claim(body: StudentClaim, session: Annotated[DemoSession, Depends(demo_session)]):
    if session.role != "viewer":
        raise HTTPException(403, "Switch to Student mode to submit a claim.")
    return claim_details(body.text)


@app.post("/api/demo/claims/intake")
def submit_claim_with_files(
    session: Annotated[DemoSession, Depends(demo_session)],
    text: Annotated[str, Form(min_length=1, max_length=5000)],
    evidence_note: Annotated[str, Form(max_length=1000)] = "",
    provider: Annotated[Literal["groq", "ollama"], Form()] = "groq",
    files: Annotated[list[UploadFile] | None, File()] = None,
    submission_id: Annotated[UUID | None, Form()] = None,
    stream: bool = False,
):
    if session.role != "viewer":
        raise HTTPException(403, "Switch to Student mode to submit a claim.")
    body = StudentClaim(text=text, evidence_note=evidence_note)
    uploads = read_claim_files(files or [])

    def submit():
        return intake_claim(body, session, provider, uploads, str(submission_id) if submission_id else None)

    return stream_activity(submit, "Claim submission could not be completed. Try again.") if stream else submit()


@app.get("/api/demo/claims/attachments/{attachment_id}")
def claim_attachment(attachment_id: int, session: Annotated[DemoSession, Depends(demo_session)]):
    with database() as db:
        row = db.execute("""
            SELECT a.title,a.body FROM claim_attachments a JOIN history h ON h.id=a.claim_id
            WHERE a.id=? AND (?='reviewer' OR json_extract(h.payload,'$.owner_id')=?)
        """, (attachment_id, session.role, session.owner_id or session.id)).fetchone()
        if not row:
            raise HTTPException(404, "Attachment not found.")
        return Response(row["body"], media_type="application/pdf", headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(row['title'], safe='')}",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        })


@app.get("/api/demo/claims", dependencies=[Depends(require_reviewer)])
def student_claims():
    with database() as db:
        return list_claims(db)


@app.get("/api/demo/claims/mine")
def own_student_claims(session: Annotated[DemoSession, Depends(demo_session)], claim_id: int | None = None):
    with database() as db:
        return list_claims(db, owner=session.owner_id or session.id, claim_id=claim_id)


def edit_student_claim(claim_id: int, body: EditStudentClaim, session: DemoSession, *, files=(), replace_files=False, provider="groq"):
    if session.role != "viewer":
        raise HTTPException(403, "Switch to Student mode to edit a claim.")
    text = body.text.strip()
    note = body.evidence_note.strip()
    if not text:
        raise HTTPException(400, "Describe the reimbursement claim before saving.")
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        claims = list_claims(db, owner=session.owner_id or session.id, claim_id=claim_id)
        if not claims:
            raise HTTPException(404, "Claim not found.")
        claim = claims[0]
        if claim["status"] in FINAL_STATUSES:
            raise HTTPException(409, "This claim already has a decision and can’t be edited.")
        if claim["version"] != body.version:
            raise HTTPException(409, "This claim was updated elsewhere. Refresh it before editing.")
        current_files = {row[0] for row in db.execute(
            "SELECT digest FROM claim_attachments WHERE claim_id=? AND active=1", (claim_id,),
        )}
        if replace_files and not files:
            raise HTTPException(400, "Select a replacement PDF.")
        if replace_files:
            current_files = set()
        new_files = {file[1] for file in files} - current_files
        if len(current_files | new_files) > 3:
            raise HTTPException(400, "Attach up to three PDF files per claim.")
        if files and claim.get("workflow") != "general":
            raise HTTPException(400, "Create a new claim in Ask Pallotti to attach evidence.")
        if new_files or (text, note) != (claim["text"], claim["evidence_note"]):
            if replace_files:
                db.execute("UPDATE claim_attachments SET active=0 WHERE claim_id=?", (claim_id,))
            save_claim_files(db, claim_id, files)
            log(db, REVIEW_SCOPE, "student claim edited", dict(
                claim_id=claim_id, submitted=text, evidence_note=note,
                actor_session=session.id, actor_role=session.role,
            ))
        updated = list_claims(db, owner=session.owner_id or session.id, claim_id=claim_id)[0]
    if updated.get("workflow") == "general" and updated["version"] != body.version:
        check_student_claim(updated, provider, session)
        with database() as db:
            return list_claims(db, owner=session.owner_id or session.id, claim_id=claim_id)[0]
    return updated


@app.get("/api/demo/claims/{claim_id}/next-step")
def claim_next_step(claim_id: int, session: Annotated[DemoSession, Depends(demo_session)]):
    with database() as db:
        claims = list_claims(db, owner=session.owner_id or session.id, claim_id=claim_id)
        if not claims:
            raise HTTPException(404, "Claim not found.")
        claim = claims[0]
        saved = claim_detail(db, claim, session)["report"]
        current = saved and not saved["stale"]
        return dict(
            claim=claim,
            question=claim.get("note") if claim["status"] == "needs information" else (
                saved.get("follow_up") if current and claim["status"] == "pending approval" else None
            ),
            activity=saved.get("activity", []) if current else [],
        )


@app.patch("/api/demo/claims/{claim_id}")
def edit_claim_json(claim_id: int, body: EditStudentClaim, session: Annotated[DemoSession, Depends(demo_session)]):
    return edit_student_claim(claim_id, body, session)


@app.patch("/api/demo/claims/{claim_id}/intake")
def edit_claim_with_files(
    claim_id: int, session: Annotated[DemoSession, Depends(demo_session)],
    version: Annotated[int, Form(gt=0)],
    text: Annotated[str, Form(min_length=1, max_length=5000)],
    evidence_note: Annotated[str, Form(max_length=1000)] = "",
    files: Annotated[list[UploadFile] | None, File()] = None,
    replace_files: Annotated[bool, Form()] = False,
    provider: Annotated[Literal["groq", "ollama"], Form()] = "groq",
    stream: bool = False,
):
    if session.role != "viewer":
        raise HTTPException(403, "Switch to Student mode to edit a claim.")
    body = EditStudentClaim(version=version, text=text, evidence_note=evidence_note)
    uploads = read_claim_files(files or [])

    def edit():
        return edit_student_claim(claim_id, body, session, files=uploads, replace_files=replace_files, provider=provider)

    return stream_activity(edit, "Claim update could not be completed. Check the current claim before retrying.") if stream else edit()


@app.get("/api/demo/claims/{claim_id}")
def review_claim_detail(claim_id: int, session: Annotated[DemoSession, Depends(require_reviewer)]):
    with database() as db:
        claims = list_claims(db, claim_id=claim_id)
        if not claims:
            raise HTTPException(404, "Submitted claim not found.")
        return claim_detail(db, claims[0], session)


@app.post("/api/demo/claims/{claim_id}/request-information")
def request_claim_information(claim_id: int, body: CloseStudentClaim,
                              session: Annotated[DemoSession, Depends(require_reviewer)]):
    reason = body.reason.strip()
    if not reason:
        raise HTTPException(400, "Describe what information the student should provide.")
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        claims = list_claims(db, claim_id=claim_id)
        if not claims:
            raise HTTPException(404, "Submitted claim not found.")
        claim = claims[0]
        if claim["status"] in FINAL_STATUSES:
            raise HTTPException(409, "This claim already has a final decision.")
        if body.version is not None and claim["version"] != body.version:
            raise HTTPException(409, "The claim was updated. Review the current version before requesting information.")
        if claim["status"] == "needs information":
            if claim["note"] == reason:
                return {"id": claim_id, "status": "needs information", "note": reason}
            raise HTTPException(409, "An information request is already waiting for a student response.")
        log(db, REVIEW_SCOPE, "information requested", dict(
            claim_id=claim_id, reason=reason, actor_role=session.role, actor_session=session.id,
        ))
        return {"id": claim_id, "status": "needs information", "note": reason}


@app.post("/api/demo/claims/{claim_id}/approve")
def approve_claim_manually(claim_id: int, body: CloseStudentClaim,
                           session: Annotated[DemoSession, Depends(require_reviewer)]):
    reason = body.reason.strip()
    if not reason or body.version is None:
        raise HTTPException(400, "Confirm the current claim and enter an approval reason.")
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        claims = list_claims(db, claim_id=claim_id)
        if not claims:
            raise HTTPException(404, "Submitted claim not found.")
        claim = claims[0]
        if claim["status"] in FINAL_STATUSES:
            raise HTTPException(409, "This claim already has a final decision.")
        if claim["version"] != body.version:
            raise HTTPException(409, "The student updated this claim. Review the current version before approving.")
        decision_id = log(db, REVIEW_SCOPE, "manual approval", dict(
            claim_id=claim_id, claim_version=claim["version"], reason=reason,
            actor_role=session.role, actor_session=session.id,
        ))
        return dict(id=decision_id, status="approved")


@app.post("/api/demo/claims/{claim_id}/close")
def close_student_claim(claim_id: int, body: CloseStudentClaim,
                        session: Annotated[DemoSession, Depends(require_reviewer)]):
    reason = body.reason.strip()
    if not reason:
        raise HTTPException(400, "Enter a reason for closing this claim.")
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        claims = list_claims(db, claim_id=claim_id)
        if not claims:
            raise HTTPException(404, "Submitted claim not found.")
        claim = claims[0]
        if claim["status"] in FINAL_STATUSES:
            raise HTTPException(409, "This claim already has a final decision.")
        if body.version is not None and claim["version"] != body.version:
            raise HTTPException(409, "The claim was updated. Review the current version before rejecting it.")
        decision = "rejected" if claim.get("workflow") == "general" else "closed"
        record_closure(db, claim, reason, session, decision=decision)
        return {"id": claim_id, "status": decision}


@app.post("/api/demo/review")
def review_demo(body: DemoInvestigation, session: Annotated[DemoSession, Depends(demo_session)]):
    if not body.answer.strip():
        raise HTTPException(400, "Enter a recommendation to review.")
    if body.claim_id is not None and session.role != "reviewer":
        raise HTTPException(403, "Reviewer mode is required to open a submitted claim.")
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        version = None
        if body.claim_id is not None:
            claims = list_claims(db, claim_id=body.claim_id)
            if not claims:
                raise HTTPException(404, "Submitted claim not found.")
            claim = claims[0]
            if claim["status"] in FINAL_STATUSES:
                raise HTTPException(409, "This claim already has a decision.")
            if claim["status"] == "needs information":
                raise HTTPException(409, "Wait for the student to update the claim before reviewing again.")
            if body.answer != claim["text"] or (body.claim_version is not None and body.claim_version != claim["version"]):
                raise HTTPException(409, "The student edited this claim. Refresh and review the current version.")
            version = claim["version"]
            if claim.get("workflow") == "general":
                db.rollback()
                return check_student_claim(claim, body.provider, session)
        snapshot = source_snapshot(db)
        if not snapshot["sources"]:
            snapshot = change_evidence(db, "reset")
        passages = active_passages(db)
    result = review_recommendation(body.answer, body.provider, passages, snapshot)
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        result["stale"] = (snapshot != source_snapshot(db) or
                           (body.claim_id is not None and claim_version(db, body.claim_id) != version))
        result["claim_version"] = version
        result["actor_session"] = session.id
        result["actor_role"] = session.role
        result["claim_id"] = body.claim_id
        result["id"] = log(db, REVIEW_SCOPE, "claim review", result)
    return result


@app.post("/api/demo/review/evidence/{stage}", dependencies=[Depends(require_reviewer)])
def update_demo_evidence(stage: Literal["approval", "unsigned", "revoke", "reset"]):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        if stage != "reset" and not source_snapshot(db)["sources"]:
            change_evidence(db, "reset")
        return change_evidence(db, stage)


@app.post("/api/demo/{stage}", dependencies=[Depends(require_reviewer)])
def demo(stage: Literal["start", "restart", "approval", "untrusted", "hotel", "recheck"]):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        if stage == "restart":
            log(db, "demo", "sample restarted", {"previous_revision": revision(db, "demo")})
        if stage in {"start", "restart"}:
            seed(db, "rail")
            seed(db, "restriction")
        elif stage != "recheck":
            seed(db, stage)
        return demo_investigation(db)


@app.post("/api/drafts")
def create_draft(body: DraftRequest, session: Annotated[DemoSession, Depends(require_reviewer)]):
    if body.recommendation is not None and body.authorized:
        with database() as db:
            general = db.execute("""
                SELECT 1 FROM history WHERE scope=? AND kind='claim review' AND id=?
                AND json_extract(payload,'$.workflow')='general'
            """, (REVIEW_SCOPE, body.investigation_id)).fetchone()
        if general:
            refresh_claim_policies()
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        if body.recommendation is not None:
            stored = db.execute(
                """SELECT id,payload FROM history WHERE scope=? AND kind='claim review' AND id=?
                AND (json_extract(payload,'$.actor_session')=? OR json_extract(payload,'$.workflow')='general')""",
                (REVIEW_SCOPE, body.investigation_id, session.id),
            ).fetchone()
            result = json.loads(stored["payload"]) if stored else {}
            if stored and body.authorized and result["submitted"] == body.recommendation:
                previous = db.execute("""
                    SELECT id,payload FROM history WHERE scope=? AND kind='simulated draft'
                    AND json_extract(payload,'$.investigation_id')=? ORDER BY id DESC LIMIT 1
                """, (REVIEW_SCOPE, body.investigation_id)).fetchone()
                if previous:
                    return {"id": previous["id"], **json.loads(previous["payload"])}
            general = result.get("workflow") == "general"
            snapshot = policy_snapshot(db) if general else source_snapshot(db)
            reason = None
            if (not stored or stored["id"] != body.investigation_id or result["submitted"] != body.recommendation
                or result["stale"] or result["revision"] != snapshot["revision"] or result["evidence"] != snapshot["sources"]):
                reason = "The recommendation or evidence changed. Review the current claims before preparing a draft."
            elif not body.authorized or not any(item["allowed"] for item in result["items"]):
                reason = "Confirm the corrected draft and verify at least one expense line before continuing."
            if reason:
                log(db, REVIEW_SCOPE, "draft held", dict(investigation_id=body.investigation_id, reason=reason, actor_role=session.role,
                                                          actor_session=session.id, **snapshot))
                db.commit()
                raise HTTPException(409, reason)
            claim_id = result.get("claim_id")
            if claim_id is None:
                latest = db.execute("""
                    SELECT max(id) FROM history WHERE scope=? AND kind='claim review'
                    AND json_extract(payload,'$.actor_session')=? AND json_extract(payload,'$.claim_id') IS NULL
                """, (REVIEW_SCOPE, session.id)).fetchone()[0]
                if latest != body.investigation_id:
                    raise HTTPException(409, "A newer review exists. Review the current recommendation.")
            if claim_id is not None:
                if result.get("claim_version", claim_id) != claim_version(db, claim_id):
                    raise HTTPException(409, "The student edited this claim. Review the new version before approving it.")
                claim = list_claims(db, claim_id=claim_id)[0]
                if claim["status"] not in {"ready to decide", "pending approval"} or (
                    claim.get("workflow") == "general" and not general
                ):
                    raise HTTPException(409, "This claim is awaiting information, needs a recheck, or already has a decision.")
                latest = db.execute("""
                    SELECT max(id) FROM history WHERE scope=? AND kind='claim review'
                    AND json_extract(payload,'$.claim_id')=?
                """, (REVIEW_SCOPE, claim_id)).fetchone()[0]
                if latest != body.investigation_id:
                    raise HTTPException(409, "A newer review exists. Open the latest report before approving.")
            items = [item for item in result["items"] if item["allowed"]]
            payload = {**result, "actor_session": session.id, "actor_role": session.role,
                       "investigation_id": body.investigation_id, "items": items,
                       "held_items": [item for item in result["items"] if not item["allowed"]]}
            return {"id": log(db, REVIEW_SCOPE, "simulated draft", payload), **payload}

        row = db.execute(
            "SELECT payload FROM history WHERE scope='demo' AND kind='investigation' AND id=?",
            (body.investigation_id,),
        ).fetchone()
        if not row or json.loads(row["payload"])["revision"] != revision(db, "demo"):
            log(db, "demo", "draft held", {"reason": "Evidence changed or investigation is missing."})
            db.commit()
            raise HTTPException(409, "Run a fresh investigation before preparing this draft.")
        items = [item for item in json.loads(row["payload"])["items"] if item["allowed"]]
        if not body.authorized or not items:
            log(db, "demo", "draft held", {"reason": "Authorization or supported items missing."})
            db.commit()
            raise HTTPException(409, "A reviewer and at least one verified item are required.")
        payload = dict(investigation_id=body.investigation_id, items=items,
                       actor_role=session.role, actor_session=session.id)
        return {"id": log(db, "demo", "simulated draft", payload), **payload}


@app.get("/api/history", dependencies=[Depends(require_reviewer)])
def history():
    with database() as db:
        return [dict(row) for row in db.execute("""
            SELECT id,scope,kind,added FROM history ORDER BY id DESC LIMIT 30
        """)]


@app.get("/api/history/{event_id}", dependencies=[Depends(require_reviewer)])
def history_detail(event_id: int):
    with database() as db:
        row = db.execute("SELECT id,scope,kind,added,payload FROM history WHERE id=?", (event_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Audit event not found.")
        result = dict(row)
        result["payload"] = json.loads(row["payload"])
        if row["scope"] == REVIEW_SCOPE and row["kind"] in {"claim review", "simulated draft"}:
            snapshot = policy_snapshot(db) if result["payload"].get("workflow") == "general" else source_snapshot(db)
            result["stale"] = (result["payload"]["revision"] != snapshot["revision"] or
                               result["payload"]["evidence"] != snapshot["sources"] or
                               (result["payload"].get("claim_id") is not None and
                                result["payload"].get("claim_version", result["payload"]["claim_id"]) !=
                                claim_version(db, result["payload"]["claim_id"])))
        return result



KNOWLEDGE = json.loads((ROOT / "truthengine/knowledge.json").read_text())


@app.get("/api/knowledge")
def knowledge(query: str = ""):
    query = query.strip()
    if len(query) > 240:
        raise HTTPException(400, "Keep college questions to 240 characters.")
    words = set(re.findall(r"[a-z]+", query.casefold()))
    generic = {"college", "pallotti", "campus"}
    ranked = [(len(words.intersection(entry["terms"]) - generic), entry) for entry in KNOWLEDGE]
    if not any(score for score, _ in ranked) and words & generic:
        ranked = [(len(words.intersection(entry["terms"])), entry) for entry in KNOWLEDGE]
    ranked.sort(key=lambda match: match[0], reverse=True)
    topics = [entry for score, entry in ranked if score][:3] if query else KNOWLEDGE
    with database() as db:
        passages = retrieve(db, "college", query)[:4] if words else []
    return {"topics": topics, "passages": passages}


class ExpenseCheck(BaseModel):
    event: str = Field(min_length=1, max_length=120)
    event_date: date
    event_type: Literal["conference", "competition", "hackathon", "other"]
    category: Literal["train fare", "hotel", "registration", "other"]
    amount: Decimal = Field(gt=0, max_digits=9, decimal_places=2)
    has_approval: bool = False
    has_receipt: bool = False


@app.post("/api/expense-check")
def expense_check(body: ExpenseCheck):
    next_steps = ["Find the policy for your event date and expense category."]
    if not body.has_approval:
        next_steps.append("Obtain written approval that names the student and event.")
    if not body.has_receipt:
        next_steps.append("Collect an itemized receipt or ticket that shows the amount.")
    if body.has_approval and body.has_receipt:
        next_steps.append("Ask a reviewer to check the approval and receipt against the applicable policy.")
    policy_topics = [] if body.category in {"hotel", "other"} else [
        entry for entry in KNOWLEDGE if entry["topic"] == "Conference travel and student research"
    ]
    with database() as db:
        passages = retrieve(db, "college", f"{body.event_type} {body.category}")[:4]
    return {"status": "Needs review", "next_steps": next_steps,
            "topics": policy_topics, "passages": passages}


dist = ROOT / "frontend/dist"
if dist.exists():
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

    @app.get("/")
    @app.get("/viewer")
    @app.get("/reviewer")
    @app.get("/staff-sources")
    def dashboard():
        return FileResponse(dist / "index.html")
