import json
import re
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .chat import router as chat_router
from .curriculum import router as curriculum_router
from .demo_access import DemoSession, demo_session, require_reviewer, router as demo_session_router
from .demo_review import SCOPE as REVIEW_SCOPE, active_passages, change_evidence, review_recommendation, source_snapshot
from .evidence import MAX_BYTES, ROOT, add, database, retrieve, revision
from .providers import groq_key, scrape_policy, search_policy
from .staff_sources import router as staff_sources_router
from .workflow import demo_floor, demo_investigation, log, seed, verify

app = FastAPI(title="TruthEngine · Pallotti")
app.include_router(chat_router)
app.include_router(demo_session_router)
app.include_router(curriculum_router)
app.include_router(staff_sources_router)

class Investigation(BaseModel):
    answer: str = Field(min_length=1, max_length=5000)
    provider: Literal["groq", "ollama", "hosted"] = "groq"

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


@app.post("/api/demo/review")
def review_demo(body: Investigation, session: Annotated[DemoSession, Depends(demo_session)]):
    if not body.answer.strip():
        raise HTTPException(400, "Enter a recommendation to review.")
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        snapshot = source_snapshot(db)
        if not snapshot["sources"]:
            snapshot = change_evidence(db, "reset")
        passages = active_passages(db)
    result = review_recommendation(body.answer, body.provider, passages, snapshot)
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        result["stale"] = snapshot != source_snapshot(db)
        result["actor_session"] = session.id
        result["actor_role"] = session.role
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
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        if body.recommendation is not None:
            stored = db.execute(
                """SELECT id,payload FROM history WHERE scope=? AND kind='claim review'
                AND json_extract(payload,'$.actor_session')=? ORDER BY id DESC LIMIT 1""",
                (REVIEW_SCOPE, session.id),
            ).fetchone()
            result = json.loads(stored["payload"]) if stored else {}
            snapshot = source_snapshot(db)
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
            previous = db.execute("""
                SELECT id,payload FROM history WHERE scope=? AND kind='simulated draft'
                AND json_extract(payload,'$.investigation_id')=? ORDER BY id DESC LIMIT 1
            """, (REVIEW_SCOPE, body.investigation_id)).fetchone()
            if previous:
                return {"id": previous["id"], **json.loads(previous["payload"])}
            items = [item for item in result["items"] if item["allowed"]]
            payload = {**result, "investigation_id": body.investigation_id, "items": items,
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
            snapshot = source_snapshot(db)
            result["stale"] = (result["payload"]["revision"] != snapshot["revision"] or
                               result["payload"]["evidence"] != snapshot["sources"])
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
    @app.get("/staff-sources")
    def dashboard():
        return FileResponse(dist / "index.html")
