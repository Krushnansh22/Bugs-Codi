"""Versioned curriculum catalog and background imports for the demo."""
import hashlib
import html
import json
import re
import time
from pathlib import Path
from threading import Lock
from urllib.parse import urljoin, urlsplit
from urllib.request import build_opener

from fastapi import APIRouter, BackgroundTasks, File, Form, HTTPException, UploadFile
from fastapi.responses import HTMLResponse, RedirectResponse, Response

from .evidence import MAX_BYTES, add, database
from .providers import NoRedirect, official_url, scrape_policy, setting
from .source_activity import source_activity
from .staff_sources import academic_year

router = APIRouter()
SYNC_LOCK = Lock()
HOSTED_SYNC_LOCK = Lock()
STALE_SECONDS = 300
CATALOG_PATH = "/curriculum/catalog"
PDF_PATH = "/curriculum/files/{version_id}.pdf"


def course_key(text):
    return " ".join(re.findall(r"[^\W_]+", text.casefold()))


def pdf_path(version_id):
    return PDF_PATH.format(version_id=version_id)


def catalog_entries(origin=None):
    """Olostep discovers stable links. Their IDs must belong to this catalog."""
    if origin is None:
        origin = setting("CURRICULUM_PUBLIC_ORIGIN").rstrip("/")
    if not origin:
        return None
    host = urlsplit(origin).hostname
    catalog_url = origin + CATALOG_PATH
    if not host or urlsplit(origin).path or urlsplit(origin).query or urlsplit(origin).fragment:
        raise ValueError("Set CURRICULUM_PUBLIC_ORIGIN to the demo site's HTTPS origin.")
    catalog_url = official_url(catalog_url, {host})
    final, markdown, _ = scrape_policy(catalog_url, {host}, timeout=8, refresh=True)
    if final != catalog_url:
        raise ValueError("Olostep returned a different catalog URL.")
    entries = {}
    for target in re.findall(r"\]\(<?([^\s>)]+)>?\)", markdown):
        url = urljoin(catalog_url, target)
        match = re.fullmatch(r"/curriculum/files/([0-9]+)\.pdf", urlsplit(url).path)
        if match and url == origin + pdf_path(match[1]):
            entries[int(match[1])] = url
    return entries


def sync_catalog(*, force=False):
    with database() as db:
        checked = db.execute("SELECT checked_at FROM curriculum_sync WHERE id=1").fetchone()
        pending = db.execute("""
            SELECT id, title, digest FROM curriculum_versions
            WHERE document_id IS NULL AND status!='rejected'
        """).fetchall()
    if not pending and not force:
        return
    if not force and checked and time.time() - checked["checked_at"] < STALE_SECONDS:
        return
    if not SYNC_LOCK.acquire(blocking=force):
        return
    try:
        with database() as db:
            db.execute("""INSERT INTO curriculum_sync VALUES (1, ?)
                          ON CONFLICT(id) DO UPDATE SET checked_at=excluded.checked_at""", (time.time(),))
            pending = db.execute("""
                SELECT id, title, digest FROM curriculum_versions
                WHERE document_id IS NULL AND status!='rejected'
            """).fetchall()
        try:
            links = catalog_entries()
        except (ValueError, OSError, TypeError, AttributeError, KeyError):
            with database() as db:
                db.execute("""
                    UPDATE curriculum_versions SET import_error=?
                    WHERE document_id IS NULL AND status!='rejected'
                """, ("Olostep could not read the catalog. Check the public URL and try again.",))
            return
        for row in pending:
            version_id = row["id"]
            try:
                if links is None:
                    with database() as db:
                        content = db.execute("SELECT body FROM curriculum_versions WHERE id=?", (version_id,)).fetchone()["body"]
                else:
                    if version_id not in links:
                        raise ValueError("The PDF link is missing from the scraped catalog. Try again.")
                    with build_opener(NoRedirect).open(links[version_id], timeout=8) as response:
                        content = response.read(MAX_BYTES + 1)
                    if hashlib.sha256(content).hexdigest() != row["digest"]:
                        raise ValueError("The downloaded PDF differs from the uploaded version.")
                with database() as db:
                    db.execute("BEGIN IMMEDIATE")
                    current = db.execute("SELECT status, document_id FROM curriculum_versions WHERE id=?", (version_id,)).fetchone()
                    if current["status"] == "rejected" or current["document_id"] is not None:
                        continue
                    doc_id = add(db, "curriculum", row["title"], content, pdf_path(version_id), json.dumps({}))
                    db.execute("UPDATE curriculum_versions SET document_id=?, import_error=NULL WHERE id=?", (doc_id, version_id))
            except (OSError, ValueError) as error:
                message = str(error) if isinstance(error, ValueError) else "Could not download the PDF. Try again."
                with database() as db:
                    db.execute("UPDATE curriculum_versions SET import_error=? WHERE id=? AND document_id IS NULL", (message, version_id))
    finally:
        SYNC_LOCK.release()


@router.get(CATALOG_PATH, response_class=HTMLResponse)
def catalog():
    with database() as db:
        rows = db.execute("SELECT id, title FROM curriculum_versions WHERE status!='rejected' ORDER BY id DESC").fetchall()
    origin = setting("CURRICULUM_PUBLIC_ORIGIN").rstrip("/")
    links = "".join(f'<li><a href="{html.escape(origin + pdf_path(row["id"]))}">{html.escape(row["title"])}</a></li>' for row in rows)
    return HTMLResponse(f"<!doctype html><html lang=en><meta charset=utf-8><title>Curriculum catalog</title><h1>Curriculum catalog</h1><ul>{links}</ul>",
                        headers={"Cache-Control": "no-store"})


@router.get(PDF_PATH)
def pdf(version_id: int):
    with database() as db:
        row = db.execute("SELECT body FROM curriculum_versions WHERE id=?", (version_id,)).fetchone()
    if not row:
        raise HTTPException(404, "PDF version not found.")
    return Response(row["body"], media_type="application/pdf", headers={"X-Content-Type-Options": "nosniff"})


@router.post("/documents/upload")
def upload(background: BackgroundTasks, course: str = Form(...), year: str = Form(...), file: UploadFile = File(...)):
    course = " ".join(course.split())
    year_input = year.strip()
    year = academic_year(year_input)
    title = Path(file.filename or "").name
    content = file.file.read(MAX_BYTES + 1)
    if not course_key(course) or len(course) > 120 or not year or not re.fullmatch(r"\d{4}\s*[-–]\s*\d{2}", year_input):
        return render_documents("Enter a course and an academic year such as 2026–27.", 400)
    if len(title) > 180 or not title.lower().endswith(".pdf") or not content.startswith(b"%PDF-") or len(content) > MAX_BYTES:
        return render_documents("Choose a PDF no larger than 4 MiB.", 400)
    with database() as db:
        db.execute("""
            INSERT INTO curriculum_versions(course, course_key, academic_year, title, digest, body)
            VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(course_key, academic_year, digest) DO NOTHING
        """, (course, course_key(course), year, title, hashlib.sha256(content).hexdigest(), content))
    background.add_task(sync_catalog, force=True)
    return RedirectResponse("/documents", status_code=303)


@router.post("/documents/retry")
def retry(background: BackgroundTasks):
    with database() as db:
        db.execute("UPDATE curriculum_versions SET import_error=NULL WHERE document_id IS NULL AND status!='rejected'")
    background.add_task(sync_catalog, force=True)
    return RedirectResponse("/documents", status_code=303)


@router.post("/documents/{version_id}/review")
def review(version_id: int, decision: str = Form(...)):
    if decision not in {"verified", "rejected"}:
        return render_documents("Choose Verify or Reject.", 400)
    with database() as db:
        changed = db.execute("""
            UPDATE curriculum_versions SET status=? WHERE id=? AND status='unverified'
            AND (?='rejected' OR document_id IS NOT NULL)
        """, (decision, version_id, decision)).rowcount
    if not changed:
        return render_documents("This version is no longer available for that review action.", 409)
    return RedirectResponse("/documents", status_code=303)


def version_card(row):
    version_id = row["id"]
    status = row["status"]
    error = row["import_error"] if status != "rejected" else None
    pending = row["document_id"] is None and status != "rejected"
    actions = ""
    if status == "unverified":
        verify = "" if pending else '<button name="decision" value="verified">Verify</button>'
        actions = (f'<form method="post" action="/documents/{version_id}/review">{verify}'
                   '<button class="secondary" name="decision" value="rejected">Reject</button></form>')
    details = f'<p class="error">{html.escape(error)}</p>' if error else ('<p>Importing…</p>' if pending else "")
    return (f'<article><div><h3>{html.escape(row["course"])}</h3><p>{row["academic_year"]} · Version {version_id}</p>'
            f'<a href="{pdf_path(version_id)}" target="_blank" rel="noreferrer">{html.escape(row["title"])}</a>{details}</div>'
            f'<div class="review"><span class="badge {status}">{status.title()}</span>{actions}</div></article>')


@router.get("/documents", response_class=HTMLResponse)
def documents():
    return render_documents()


def render_documents(message="", status_code=200):
    with database() as db:
        rows = db.execute("""
            SELECT id, course, academic_year, title, status, document_id, import_error
            FROM curriculum_versions ORDER BY id DESC
        """).fetchall()
    cards = "".join(map(version_card, rows)) or "<p>No curriculum PDFs uploaded yet.</p>"
    error = f'<p class="error" role="alert">{html.escape(message)}</p>' if message else ""
    retry_form = ('<form action="/documents/retry" method="post"><button>Retry imports</button></form>'
                  if any(row["import_error"] and row["status"] != "rejected" for row in rows) else "")
    pending = any(row["document_id"] is None and not row["import_error"] and row["status"] != "rejected" for row in rows)
    poll = """<script>
        async function refreshVersions() {
            try {
                const response = await fetch('/documents', {cache: 'no-store'});
                if (!response.ok) throw new Error('Could not refresh versions');
                const page = new DOMParser().parseFromString(await response.text(), 'text/html');
                document.querySelector('#versions').replaceWith(page.querySelector('#versions'));
                if (!page.querySelector('script')) return;
            } catch {}
            setTimeout(refreshVersions, 2000);
        }
        setTimeout(refreshVersions, 1500);
    </script>""" if pending and not message else ""
    return HTMLResponse(f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Curriculum documents</title><style>
* {{ box-sizing:border-box }} body {{margin:0;background:#f5f4ef;color:#202722;font:16px system-ui,sans-serif}}
main {{max-width:960px;margin:auto;padding:36px 20px}} header {{display:flex;align-items:center;justify-content:space-between;gap:16px}}
h1 {{font-size:clamp(1.8rem,5vw,2.8rem);letter-spacing:-.04em}} a {{color:#225746;overflow-wrap:anywhere}}
section,article {{background:white;border:1px solid #d7ded7;border-radius:14px;padding:18px;margin-bottom:14px}}
h2,h3,p {{margin:0 0 8px}} h2 {{margin-bottom:14px}} label {{display:grid;gap:5px;font-weight:600}}
.upload {{display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin-top:14px}} input,button {{font:inherit;padding:8px;border-radius:7px}}
input {{border:1px solid #88958c;max-width:100%}} button {{border:1px solid #245745;background:#245745;color:white;cursor:pointer}}
button.secondary {{background:white;color:#842e35;border-color:#a3676d;margin-left:6px}} article {{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}}
.review {{display:grid;gap:8px;justify-items:start;align-content:start}} .badge {{background:#fff2ce;color:#634400;padding:4px 9px;border-radius:20px}}
.verified {{background:#ddf5e4;color:#20553a}} .rejected,.error {{color:#842e35}} .rejected {{background:#fce1e3}}
</style></head><body><main><header><h1>Curriculum documents</h1><a href="/">Back to TruthEngine</a></header>
<section><h2>Upload a curriculum PDF</h2>{error}<form class="upload" method="post" action="/documents/upload" enctype="multipart/form-data">
<label>Course <input name="course" required maxlength="120" placeholder="Data Structures"></label>
<label>Academic year <input name="year" required maxlength="10" placeholder="2026–27"></label>
<label>PDF <input type="file" name="file" accept="application/pdf,.pdf" required></label><button>Upload PDF</button></form></section>
<div id="versions"><h2>Document versions</h2>{retry_form}{cards}</div>
<footer><a href="/staff-sources">Scholarship notice review</a></footer>{poll}</main></body></html>""", status_code=status_code,
                        headers={"Cache-Control": "no-store"})


def hosted_origin():
    return setting("CURRICULUM_SITE_ORIGIN").rstrip("/")


def download_hosted(url, limit):
    with build_opener(NoRedirect).open(url, timeout=5) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError("Hosted document response exceeds its size limit.")
    return data


def sync_hosted_catalog(question, *, policy_titles=None):
    origin = hosted_origin()
    if not origin or not HOSTED_SYNC_LOCK.acquire(blocking=False):
        return
    try:
        target = urlsplit(origin)
        if not target.hostname or target.path or target.query or target.fragment:
            return
        url = official_url(origin + "/api/documents?route=versions", {target.hostname})
        if policy_titles:
            source_activity("catalog", "started", method="direct", url=url)
        entries = json.loads(download_hosted(url, 2 * 1024 * 1024))
        if not isinstance(entries, list) or not all(isinstance(entry, dict) for entry in entries):
            raise ValueError("The hosted catalog did not return document versions.")
        if policy_titles:
            source_activity("catalog", "succeeded", method="direct", url=url)
        with database() as db:
            db.execute("BEGIN IMMEDIATE")
            for entry in entries:
                version_id = entry.get("id")
                course = entry.get("course")
                title = entry.get("title")
                year = entry.get("academic_year")
                digest = entry.get("digest")
                status = entry.get("status")
                if (type(version_id) is not int or not 0 < version_id <= 2147483647
                    or not isinstance(course, str) or len(course) > 120 or not course_key(course)
                    or not isinstance(title, str) or len(title) > 180 or not title.lower().endswith(".pdf")
                    or not isinstance(year, str) or academic_year(year) != year
                    or not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest)
                    or status not in ("unverified", "verified", "rejected")):
                    continue
                db.execute("""
                    INSERT INTO hosted_curriculum_versions(origin,id,course,course_key,academic_year,title,digest,status)
                    VALUES (?,?,?,?,?,?,?,?)
                    ON CONFLICT(origin,id) DO UPDATE SET status=excluded.status
                    WHERE hosted_curriculum_versions.digest=excluded.digest
                """, (origin, version_id, course, course_key(course), year, title, digest, status))
            pending = db.execute("""
                SELECT id,title,digest,course_key,academic_year,status FROM hosted_curriculum_versions
                WHERE origin=? AND document_id IS NULL AND status!='rejected' ORDER BY id DESC
            """, (origin,)).fetchall()
        if policy_titles:
            pending = [row for row in pending if row["status"] == "verified"
                       and re.search(policy_titles, f"{row['title']} {row['course_key']}", re.I)]
        else:
            courses = {(row["course_key"], row["academic_year"]) for row in course_versions(question) or []}
            year = academic_year(question)
            pending = [row for row in pending if (row["course_key"], row["academic_year"]) in courses
                       and (not year or row["academic_year"] == year)]
        if not pending:
            return
        links = None
        if setting("OLOSTEP_API_KEY"):
            try:
                links = catalog_entries(origin)
            except (OSError, ValueError, TypeError, AttributeError, KeyError):
                # The authoritative version endpoint still provides the digest and verification status.
                links = None
        for row in pending[:3]:
            version_id = row["id"]
            pdf_url = origin + pdf_path(version_id)
            if links is not None and links.get(version_id) != pdf_url:
                continue
            try:
                data = download_hosted(pdf_url, MAX_BYTES)
                if hashlib.sha256(data).hexdigest() != row["digest"]:
                    continue
                with database() as db:
                    db.execute("BEGIN IMMEDIATE")
                    doc_id = add(db, "curriculum", row["title"], data, pdf_url)
                    db.execute("UPDATE hosted_curriculum_versions SET document_id=? WHERE origin=? AND id=?",
                               (doc_id, origin, version_id))
                source_activity("index", "succeeded", url=pdf_url, method="olostep" if links is not None else "direct")
            except (OSError, ValueError):
                continue
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        if policy_titles:
            source_activity("catalog", "unavailable", method="direct", url=origin + CATALOG_PATH)
        # Keep the local snapshot available when the hosted site or Olostep is unavailable.
        return
    finally:
        HOSTED_SYNC_LOCK.release()


def course_versions(question):
    key = f" {course_key(question)} "
    origin = hosted_origin()
    with database() as db:
        if origin:
            rows = db.execute("""
                SELECT DISTINCT course_key, course, academic_year FROM hosted_curriculum_versions
                WHERE origin=? ORDER BY length(course_key) DESC, academic_year DESC
            """, (origin,)).fetchall()
        else:
            rows = db.execute("""
                SELECT DISTINCT course_key, course, academic_year
                FROM curriculum_versions ORDER BY length(course_key) DESC, academic_year DESC
            """).fetchall()
    matches = [row for row in rows if f" {row['course_key']} " in key]
    if matches:
        # Keep the longest name when one course name is part of another.
        longest = matches[0]["course_key"]
        return [row for row in matches if row["course_key"] == longest]
    if not re.search(r"\b(?:curriculums?|syllab(?:us|i)|credits?)\b", key):
        return None
    if re.search(r"\b(?:scholarships?|freeship|mahadbt|government schemes?)\b", key):
        return None
    return rows if len({row["course_key"] for row in rows}) == 1 else []


def curriculum_passages(key, year, question):
    origin = hosted_origin()
    table = "hosted_curriculum_versions" if origin else "curriculum_versions"
    origin_filter = "AND origin=?" if origin else ""
    parameters = (key, year, origin) if origin else (key, year)
    with database() as db:
        versions = db.execute(f"""
            SELECT id, status, document_id FROM {table}
            WHERE course_key=? AND academic_year=? AND (document_id IS NOT NULL OR status='rejected')
            {origin_filter} ORDER BY id DESC
        """, parameters).fetchall()
        if not versions:
            return []
        selected = versions[0]
        if selected["status"] == "rejected":
            selected = next((row for row in versions if row["status"] == "verified"), None)
        if selected is None:
            return []
        words = list(dict.fromkeys(re.findall(r"[^\W_]{3,}", question.casefold())))[:24]
        return [dict(row) for row in db.execute("""
            SELECT p.id, p.body, p.locator, d.title, d.source, d.metadata,
                   d.added, d.digest, d.added AS checked_at, ? AS verification
            FROM passages p JOIN documents d ON d.id=p.document_id
            LEFT JOIN (SELECT rowid, rank AS score FROM passage_search WHERE passage_search MATCH ?) hits
                ON hits.rowid=p.id
            WHERE d.id=?
            ORDER BY hits.score IS NULL, hits.score, p.id LIMIT 8
        """, (selected["status"], " OR ".join(f'"{word}"' for word in words) or '"curriculum"', selected["document_id"]))]
