"""Preload the student knowledge base with python -m truthengine.public_sources."""

import json
import re
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .evidence import MAX_BYTES, add, database
from .providers import GOVERNMENT_HOSTS, HOSTS, official_url, scrape_policy, setting

from .source_activity import source_activity

PUBLIC_HOSTS = HOSTS | GOVERNMENT_HOSTS
PUBLIC_SCOPE = "student_public"

SOURCES = (
    ("rules", "Academic regulations 2026–27.pdf", "https://stvincentngp.edu.in/documents/pages/UG_PG_Academic-Regulations-SVPCET-2026-2027.pdf", "2026–27"),
    ("rules", "Academic regulations 2025–26.pdf", "https://stvincentngp.edu.in/documents/pages/UG_PG_Academic-Regulations-SVPCET-2025-2026.pdf", "2025–26"),
    ("scholarships", "MahaDBT application notices", "https://mahadbt.maharashtra.gov.in/home/index", None),
    ("scholarships", "MahaDBT post-matric application guide", "https://mahadbt.maharashtra.gov.in/registrationlogin/registrationlogin", None),
    ("scholarships", "MahaDBT 2.0 portal", "https://mahadbt2.maharashtra.gov.in/", None),
    ("scholarships", "MahaDBT technical education tuition fee scheme", "https://mahadbt.maharashtra.gov.in/SchemeData/SchemeData?str=E9DDFA703C38E51A7F4D327BDEB7125DE0BA4AE1C51180C272281017EBEF6F7C", None),
    ("scholarships", "MahaDBT post-matric tuition and examination fee freeship", "https://mahadbt.maharashtra.gov.in/SchemeData/SchemeData?str=E9DDFA703C38E51AE0CB048159E784170A4F3BD768B3A64E4772B0EF7B9990B2", None),
    ("services", "Pallotti office contacts", "https://stvincentngp.edu.in/pages/facility-contact-information", None),
    ("services", "Pallotti Grievance Redressal Cell", "https://www.stvincentngp.edu.in/pages/grievance-redressal-cell", None),
)


class OfficialRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        official_url(newurl, PUBLIC_HOSTS)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class PageText(HTMLParser):
    BLOCKS = {"div", "p", "br", "li", "tr", "section", "article", "h1", "h2", "h3", "h4", "dt", "dd"}
    IGNORE = {"head", "script", "style", "nav", "footer", "noscript", "svg"}

    def __init__(self):
        super().__init__()
        self.parts = []
        self.skip = []

    def handle_starttag(self, tag, attrs):
        if tag in self.IGNORE:
            self.skip.append(tag)
        if not self.skip and tag in self.BLOCKS:
            self.parts.append("\n\n")

    def handle_endtag(self, tag):
        if self.skip and tag == self.skip[-1]:
            self.skip.pop()
        if not self.skip and tag in self.BLOCKS:
            self.parts.append("\n\n")

    def handle_data(self, data):
        if not self.skip and data.strip():
            self.parts.append(re.sub(r"\s+", " ", data))


def source_is_stale(checked_at):
    try:
        checked = datetime.fromisoformat(checked_at)
        if checked.tzinfo is None:
            checked = checked.replace(tzinfo=timezone.utc)
        return datetime.now(timezone.utc) - checked > timedelta(days=1)
    except (TypeError, ValueError):
        return True


def is_pdf(url):
    return urlsplit(url).path.lower().endswith(".pdf")


def download(url, timeout=12):
    url = official_url(url, PUBLIC_HOSTS)
    req = Request(url, headers={"User-Agent": "TruthEngine public policy reader/1.0"})
    with build_opener(OfficialRedirect).open(req, timeout=timeout) as response:
        final = official_url(response.geturl(), PUBLIC_HOSTS)
        data = response.read(MAX_BYTES + 1)
        encoding = response.headers.get_content_charset() or "utf-8"
        media = response.headers.get_content_type()
    if len(data) > MAX_BYTES:
        raise ValueError("Official document exceeds the upload limit.")
    if is_pdf(url):
        if not data.startswith(b"%PDF-"):
            raise ValueError("The official PDF URL did not return a PDF.")
        return final, data
    if media not in {"text/html", "text/plain", "application/xhtml+xml"}:
        raise ValueError("The public page did not return readable text.")
    text = data.decode(encoding, errors="replace")
    if media != "text/plain":
        parser = PageText()
        parser.feed(text)
        text = "\n\n".join(part.strip() for part in "".join(parser.parts).split("\n\n") if part.strip())
    if len(text.strip()) < 40:
        raise ValueError("The public page did not contain enough readable text.")
    return final, text.encode()


def save_snapshot(area, title, url, data, year=None, *, method, requested_url=None, provider_id=None):
    url = official_url(url, PUBLIC_HOSTS)
    fetched = datetime.now(timezone.utc).isoformat(timespec="seconds")
    metadata = dict(area=area, academic_year=year, fetched_at=fetched, method=method,
                    requested_url=requested_url or url, provider_id=provider_id)
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        doc_id = add(db, PUBLIC_SCOPE, title, data, url, json.dumps(metadata))
        db.execute("""
            INSERT INTO public_source_heads(source,document_id,checked_at) VALUES (?,?,?)
            ON CONFLICT(source) DO UPDATE SET document_id=excluded.document_id, checked_at=excluded.checked_at
        """, (url, doc_id, fetched))
    return doc_id


def refresh_source(area, title, url, year=None, *, timeout=8):
    if is_pdf(url):
        final, data = download(url, timeout)
        if not title.lower().endswith(".pdf"):
            title += ".pdf"
        doc_id = save_snapshot(area, title, final, data, year, method="official PDF", requested_url=url)
        source_activity("index", "succeeded", url=final, method="direct")
        return doc_id
    final, body, request_id = scrape_policy(url, PUBLIC_HOSTS, timeout=timeout, refresh=True)
    return save_snapshot(area, title, final, body.encode(), year, method="Olostep",
                         requested_url=url, provider_id=request_id)


def preload():
    count = 0
    for area, title, url, year in SOURCES:
        try:
            if not is_pdf(url) and setting("OLOSTEP_API_KEY"):
                try:
                    refresh_source(area, title, url, year)
                except (ValueError, OSError, TypeError, AttributeError):
                    final, data = download(url)
                    save_snapshot(area, title, final, data, year, method="official page", requested_url=url)
            else:
                final, data = download(url)
                save_snapshot(area, title, final, data, year, method="official download", requested_url=url)
        except (ValueError, OSError, TypeError, AttributeError, LookupError):
            print(f"Unavailable: {title} ({url})")
        else:
            count += 1
            print(f"Indexed: {title}")
    print(f"Indexed {count}/{len(SOURCES)} official sources. Existing snapshots remain available.")
    return 0 if count == len(SOURCES) else 1


if __name__ == "__main__":
    raise SystemExit(preload())
