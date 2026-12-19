import json
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .evidence import MAX_BYTES, ROOT, add, database, revision
from .providers import groq_key, scrape_policy, search_policy
from .workflow import demo_investigation, log, seed, verify

app = FastAPI(title="TruthEngine · Pallotti")

class Investigation(BaseModel):
    answer: str = Field(min_length=1, max_length=5000)
    provider: Literal["groq", "ollama", "hosted"] = "groq"

class ImportURL(BaseModel):
    url: str = Field(max_length=2048)

class DraftRequest(BaseModel):
    investigation_id: int
    authorized: bool


@app.get("/api/documents")
def documents():
    with database() as db:
        return [dict(row) for row in db.execute("""
            SELECT id,title,source,digest,metadata,added,scope FROM documents ORDER BY id DESC
        """)]


@app.post("/api/documents")
def upload(file: UploadFile = File(...)):
    title = Path(file.filename or "").name
    if Path(title).suffix.lower() not in {".pdf", ".txt", ".md"}:
        raise HTTPException(400, "Upload a PDF, text, or Markdown file.")
    try:
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            doc = add(db, "college", title, file.file.read(MAX_BYTES + 1))
            return {"id": doc, "revision": revision(db, "college")}
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


@app.post("/api/import")
def import_url(body: ImportURL):
    try:
        url, markdown, request_id = scrape_policy(body.url)
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            doc = add(db, "college", "Official web snapshot", markdown.encode(), url,
                      json.dumps(dict(requested_url=body.url, provider_id=request_id)))
            return {"id": doc, "revision": revision(db, "college")}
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


@app.post("/api/demo/{stage}")
def demo(stage: Literal["start", "approval", "untrusted", "hotel", "recheck"]):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        if stage == "start":
            seed(db, "rail")
            seed(db, "restriction")
        elif stage != "recheck":
            seed(db, stage)
        return demo_investigation(db)


@app.post("/api/drafts")
def create_draft(body: DraftRequest):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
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
        payload = dict(investigation_id=body.investigation_id, items=items)
        return {"id": log(db, "demo", "simulated draft", payload), **payload}


@app.get("/api/history")
def history():
    with database() as db:
        return [dict(row) for row in db.execute("""
            SELECT id,scope,kind,added FROM history ORDER BY id DESC LIMIT 30
        """)]


dist = ROOT / "frontend/dist"
if dist.exists():
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

    @app.get("/")
    def dashboard():
        return FileResponse(dist / "index.html")
