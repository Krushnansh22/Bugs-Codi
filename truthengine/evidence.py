import hashlib
import os
import re
import sqlite3
import subprocess
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAX_BYTES = 4 * 1024 * 1024

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
 id INTEGER PRIMARY KEY, scope TEXT NOT NULL, title TEXT NOT NULL,
 digest TEXT NOT NULL, source TEXT, metadata TEXT NOT NULL, body BLOB NOT NULL,
 added TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(scope, digest, source)
);
CREATE TABLE IF NOT EXISTS passages (
 id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL REFERENCES documents(id),
 locator TEXT NOT NULL, body TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS passage_search USING fts5(body);
CREATE TABLE IF NOT EXISTS public_source_heads (
 source TEXT PRIMARY KEY, document_id INTEGER NOT NULL REFERENCES documents(id), checked_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scholarship_portal_notices (
 id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL UNIQUE REFERENCES documents(id),
 passage_id INTEGER NOT NULL REFERENCES passages(id), year TEXT NOT NULL, url TEXT NOT NULL,
 previous_id INTEGER REFERENCES scholarship_portal_notices(id), approved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS scholarship_notice_year ON scholarship_portal_notices(year, id);
CREATE TABLE IF NOT EXISTS curriculum_versions (
 id INTEGER PRIMARY KEY, course TEXT NOT NULL, course_key TEXT NOT NULL,
 academic_year TEXT NOT NULL, title TEXT NOT NULL, digest TEXT NOT NULL, body BLOB NOT NULL,
 status TEXT NOT NULL DEFAULT 'unverified' CHECK(status IN ('unverified','verified','rejected')),
 document_id INTEGER UNIQUE REFERENCES documents(id), import_error TEXT,
 added TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(course_key, academic_year, digest)
);
CREATE TABLE IF NOT EXISTS hosted_curriculum_versions (
 origin TEXT NOT NULL, id INTEGER NOT NULL, course TEXT NOT NULL, course_key TEXT NOT NULL,
 academic_year TEXT NOT NULL, title TEXT NOT NULL, digest TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('unverified','verified','rejected')),
 document_id INTEGER REFERENCES documents(id), PRIMARY KEY(origin, id)
);
CREATE TABLE IF NOT EXISTS curriculum_sync (
 id INTEGER PRIMARY KEY CHECK(id=1), checked_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS demo_review_sources (
 fixture TEXT PRIMARY KEY, document_id INTEGER NOT NULL REFERENCES documents(id),
 status TEXT NOT NULL CHECK (status IN ('verified','unverified','rejected'))
);
CREATE TABLE IF NOT EXISTS claim_attachments (
 id INTEGER PRIMARY KEY, claim_id INTEGER NOT NULL REFERENCES history(id),
 title TEXT NOT NULL, digest TEXT NOT NULL, body BLOB NOT NULL, passages TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1,
 UNIQUE(claim_id, digest)
);
CREATE TABLE IF NOT EXISTS history (
 id INTEGER PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL,
 payload TEXT NOT NULL, added TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
"""


@contextmanager
def database():
    path = Path(os.environ.get("TRUTHENGINE_DB", ROOT / ".truthengine/workspace.db"))
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    try:
        db.executescript(SCHEMA)
        with db:
            yield db
    finally:
        db.close()


def extract(title, data):
    if not data or len(data) > MAX_BYTES:
        raise ValueError("Supply a nonempty document no larger than 4 MiB.")
    pdf = title.lower().endswith(".pdf")
    if pdf:
        try:
            result = subprocess.run(
                ["pdftotext", "-f", "1", "-l", "100", "-layout", "-", "-"],
                input=data, capture_output=True, timeout=10, check=True,
            )
            pages = result.stdout.decode("utf-8").split("\f")
        except (OSError, subprocess.SubprocessError, UnicodeError):
            raise ValueError("PDF extraction failed. Supply a readable text-based PDF.") from None
    else:
        pages = [data.decode("utf-8")]
    passages = []
    for page, body in enumerate(pages, 1):
        for match in re.finditer(r"\S(?:.*?)(?=\n\s*\n|\Z)", body, re.S):
            for offset in range(0, len(match[0]), 1800):
                section = match[0][offset:offset + 1800].strip()
                if section:
                    locator = f"Page {page}" if pdf else f"Character {match.start() + offset + 1}"
                    passages.append((locator, section))
    if not passages or len(passages) > 5000:
        raise ValueError("Document contains no readable text or exceeds the passage limit.")
    return passages


def add(db, scope, title, data, source="", metadata="{}"):
    digest = hashlib.sha256(data).hexdigest()
    duplicate = db.execute(
        "SELECT id FROM documents WHERE scope=? AND digest=? AND source=?",
        (scope, digest, source),
    ).fetchone()
    if duplicate:
        return duplicate["id"]
    passages = extract(title, data)
    doc_id = db.execute(
        "INSERT INTO documents(scope,title,digest,source,metadata,body) VALUES(?,?,?,?,?,?)",
        (scope, title, digest, source, metadata, data),
    ).lastrowid
    for locator, body in passages:
        pid = db.execute(
            "INSERT INTO passages(document_id,locator,body) VALUES(?,?,?)",
            (doc_id, locator, body),
        ).lastrowid
        db.execute("INSERT INTO passage_search(rowid,body) VALUES(?,?)", (pid, body))
    return doc_id


def revision(db, scope):
    return db.execute("SELECT coalesce(max(id),0) FROM documents WHERE scope=?", (scope,)).fetchone()[0]


def retrieve(db, scope, query):
    words = list(dict.fromkeys(re.findall(r"[a-z0-9]{3,}", query.lower())))[:24]
    if not words:
        return []
    return [dict(row) for row in db.execute("""
        SELECT p.id,p.locator,p.body,d.title,d.source,d.metadata
        FROM passage_search JOIN passages p ON p.id=passage_search.rowid
        JOIN documents d ON d.id=p.document_id
        WHERE passage_search MATCH ? AND d.scope=? ORDER BY rank LIMIT 8
    """, (" OR ".join(f'"{word}"' for word in words), scope))]
