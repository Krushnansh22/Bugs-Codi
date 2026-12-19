import json
import re
from typing import NamedTuple

from fastapi import APIRouter, HTTPException
from fastapi.responses import PlainTextResponse

from .evidence import database
from .providers import HOSTS, SCHOLARSHIP_HOSTS, official_url
from .public_sources import PUBLIC_SCOPE

router = APIRouter(prefix="/api")
YEARS = re.compile(r"\b((?:20)?\d{2})\s*[-–—/]\s*(?:20)?(\d{2})\b")
OFFICIAL_HOSTS = HOSTS | SCHOLARSHIP_HOSTS


def academic_year(text):
    for first, last in reversed(YEARS.findall(text)):
        start = int(first) if len(first) == 4 else 2000 + int(first)
        if (start + 1) % 100 == int(last):
            return f"{start}–{last}"
    return None


class PortalCandidate(NamedTuple):
    passage_id: int
    passage: str
    year: str
    url: str


def portal_candidate(passages):
    content = "\n".join(p["body"] for p in passages)
    years = {academic_year(match[0]) for match in YEARS.finditer(content)} - {None}
    application_words = set(re.findall(r"\bfresh\b|\brenewals?\b", content.casefold()))
    if (len(years) != 1 or not re.search(r"scholarship|mahadbt|freeship", content, re.I)
            or not re.search(r"\b(?:new|now|use|only|replac\w*|changed|apply|updated)\b", content, re.I)
            or (application_words and len({"renewal" if word == "renewals" else word for word in application_words}) != 2)):
        return None
    # Require an explicit instruction to use a portal, and prefer a labeled new URL
    # when a notice also gives the previous website.
    ranked = {}
    for passage in passages:
        text = passage["body"]
        if not re.search(r"portal|website|apply|application|https://", text, re.I):
            continue
        for match in re.finditer(r"https://[^\s<>\[\]\"')]+", text):
            label = text[max(0, match.start() - 85):match.start()].split("\n")[-1]
            if re.search(r"\b(?:old|previous|former)\b", label, re.I) and not re.search(r"\bnew\b", label, re.I):
                continue
            try:
                url = official_url(match[0].rstrip(".,;"), OFFICIAL_HOSTS)
            except ValueError:
                continue
            score = int(bool(re.search(r"\b(?:new|now|use|only|replac\w*|changed)\b", label, re.I)))
            current_score = ranked.get(url, (-1, None))[0]
            if score > current_score:
                ranked[url] = (score, PortalCandidate(passage["id"], text, next(iter(years)), url))
    if not ranked:
        return None
    top_score = max(score for score, _ in ranked.values())
    best = [candidate for score, candidate in ranked.values() if score == top_score]
    return best[0] if len(best) == 1 else None


def document_passages(db, document_id):
    return list(db.execute("SELECT id,body FROM passages WHERE document_id=? ORDER BY id", (document_id,)))


@router.get("/sources")
def list_sources():
    with database() as db:
        rows = db.execute("""
            SELECT d.*, h.document_id AS active_id, n.id AS notice_id, n.year, n.url AS portal_url,
                n.passage_id, n.previous_id, n.approved_at, p.body AS published_passage,
                EXISTS(SELECT 1 FROM scholarship_portal_notices later WHERE later.previous_id=n.id) AS superseded
            FROM documents d
            LEFT JOIN public_source_heads h ON h.source=d.source AND d.scope=?
            LEFT JOIN scholarship_portal_notices n ON n.document_id=d.id
            LEFT JOIN passages p ON p.id=n.passage_id
            WHERE d.scope IN (?, 'staff_review') ORDER BY d.id DESC
        """, (PUBLIC_SCOPE, PUBLIC_SCOPE))
        snapshots = []
        for row in rows:
            metadata = json.loads(row["metadata"])
            public = row["scope"] == PUBLIC_SCOPE
            candidate = (portal_candidate(document_passages(db, row["id"]))
                         if not public and not row["notice_id"] else None)
            if public:
                status = "approved" if row["active_id"] == row["id"] else "superseded"
            elif row["notice_id"]:
                status = "superseded" if row["superseded"] else "approved"
            else:
                status = "awaiting_review"
            snapshots.append(dict(
                id=row["id"], title=row["title"], source_url=row["source"], capture_date=row["added"],
                digest=row["digest"], status=status, scope=row["scope"],
                academic_year=row["year"] or (candidate.year if candidate else metadata.get("academic_year")),
                review_supported=bool(candidate), portal_url=row["portal_url"] or (candidate.url if candidate else None),
                review_excerpt=row["published_passage"] or (candidate.passage if candidate else None),
                change_summary=("Scholarship portal update" if row["notice_id"] or candidate else None),
            ))
        return {"snapshots": snapshots}


@router.post("/sources/{document_id}/approve")
def approve_source(document_id: int):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        source = db.execute("SELECT id FROM documents WHERE id=? AND scope='staff_review'", (document_id,)).fetchone()
        if not source:
            raise HTTPException(404, "Staff upload not found.")
        existing = db.execute("SELECT id FROM scholarship_portal_notices WHERE document_id=?", (document_id,)).fetchone()
        if existing:
            return {"notice_id": existing["id"]}
        candidate = portal_candidate(document_passages(db, document_id))
        if not candidate:
            raise HTTPException(400, "The notice needs one academic year and a clear new HTTPS scholarship URL on an approved official domain.")
        previous = db.execute(
            "SELECT id FROM scholarship_portal_notices WHERE year=? ORDER BY id DESC LIMIT 1", (candidate.year,)
        ).fetchone()
        notice = db.execute("""
            INSERT INTO scholarship_portal_notices(document_id,passage_id,year,url,previous_id)
            VALUES(?,?,?,?,?)
        """, (document_id, candidate.passage_id, candidate.year, candidate.url, previous["id"] if previous else None))
        return {"notice_id": notice.lastrowid}


@router.get("/sources/{document_id}/notice", response_class=PlainTextResponse)
def approved_notice(document_id: int):
    with database() as db:
        row = db.execute("""
            SELECT p.body FROM scholarship_portal_notices n JOIN passages p ON p.id=n.passage_id
            WHERE n.document_id=?
        """, (document_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Published notice not found.")
        return row["body"]


def published_portal(year):
    with database() as db:
        row = db.execute("""
            SELECT n.*, d.title,d.digest,p.body,p.locator FROM scholarship_portal_notices n
            JOIN documents d ON d.id=n.document_id JOIN passages p ON p.id=n.passage_id
            WHERE n.year=? ORDER BY n.id DESC LIMIT 1
        """, (year,)).fetchone()
        return dict(row) if row else None
