"""Category-based scheme discovery from official, stored scheme pages."""

import json
import re

from .evidence import database, revision
from .providers import SCHOLARSHIP_HOSTS, official_url, search_official
from .public_sources import PUBLIC_SCOPE, refresh_source, source_is_stale

CATEGORIES = {
    "OBC": ("obc", "other backward class", "other backward classes"),
    "SC": ("sc", "scheduled caste", "scheduled castes"),
    "ST": ("st", "scheduled tribe", "scheduled tribes"),
    "VJNT": ("vjnt", "vj", "nt", "vimukta", "nomadic tribes"),
    "SBC": ("sbc", "special backward class"),
    "EWS": ("ews", "economically weaker section", "economically weaker sections"),
}
CATEGORY_PATTERN = {
    category: re.compile(r"\b(?:" + "|".join(re.escape(alias) for alias in aliases) + r")\b", re.I)
    for category, aliases in CATEGORIES.items()
}


def category_from(question):
    return next((category for category, pattern in CATEGORY_PATTERN.items() if pattern.search(question)), None)


def matches(db, category, year):
    rows = db.execute("""
        SELECT p.id,p.body,p.locator,d.title,d.source,d.metadata,d.digest,d.added,h.checked_at
        FROM public_source_heads h JOIN documents d ON d.id=h.document_id
        JOIN passages p ON p.document_id=d.id
        WHERE d.scope=? AND json_extract(d.metadata,'$.area')='scholarships'
          AND (? IS NULL OR json_extract(d.metadata,'$.academic_year') IS NULL
               OR json_extract(d.metadata,'$.academic_year')=?)
        ORDER BY d.id DESC,p.id
    """, (PUBLIC_SCOPE, year, year))
    grouped = {}
    for row in rows:
        if "/schemedata/" not in row["source"].lower():
            continue
        grouped.setdefault(row["source"], []).append(dict(row))
    schemes = []
    for url, passages in grouped.items():
        # Navigation may list every category. Only count a category in a heading,
        # overview or eligibility content, not in unrelated scheme links.
        title = passages[0]["title"].strip()
        evidence = []
        for passage in passages:
            body = passage["body"]
            if CATEGORY_PATTERN[category].search(body) and (
                len(body) < 1600 and
                (re.search(r"eligibility|(?:applicant|student|candidate).{0,50}(?:must|should|shall|belongs?|is required)|(?:category|caste)\s*(?:must|should|shall|:|is)|(?:belongs?|belonging)\s+to.{0,30}category", body, re.I))
            ):
                if re.search(r"\]\(https?://|^\s*[-*]\s*\[", body, re.M):
                    continue
                evidence.append(passage)
        if not evidence:
            continue
        if title.lower() in {"schemedata", "official web snapshot"}:
            heading = next((re.sub(r"^#+\s*", "", p["body"]).strip() for p in passages
                            if re.match(r"^#\s+\S", p["body"]) and len(p["body"]) < 250), None)
            if not heading:
                continue
            title = heading
        selected = evidence[0]
        meta = json.loads(selected["metadata"])
        schemes.append(dict(
            name=title, url=url, category=category, quote=selected["body"],
            passage_id=selected["id"], locator=selected["locator"],
            fetched_at=meta.get("fetched_at") or selected["added"],
            checked_at=selected["checked_at"], academic_year=meta.get("academic_year"),
            deadline="Not verified",
        ))
    return schemes[:6]


def discover(category, year, *, force=False):
    with database() as db:
        schemes = matches(db, category, year)
    freshness = "stored"
    if force or len(schemes) < 2 or any(source_is_stale(scheme["checked_at"]) for scheme in schemes):
        query = f"MahaDBT {category} post matric scholarship schemes eligibility"
        if year:
            query += f" {year}"
        try:
            links = search_official(query, SCHOLARSHIP_HOSTS, limit=3, timeout=6)
        except (ValueError, OSError, TypeError, KeyError, AttributeError):
            links = []
        refreshed = False
        for link in links[:3]:
            try:
                url = official_url(link["url"], SCHOLARSHIP_HOSTS)
                if "/schemedata/" not in url.lower():
                    continue
                refresh_source("scholarships", link["title"][:180], url, timeout=6)
                refreshed = True
            except (ValueError, OSError, TypeError, KeyError, AttributeError):
                continue
        with database() as db:
            schemes = matches(db, category, year)
        freshness = "refreshed" if refreshed else "unconfirmed"
    with database() as db:
        rev = revision(db, PUBLIC_SCOPE)
    citations = [dict(id=scheme["passage_id"], title=scheme["name"], url=scheme["url"],
                      quote=scheme["quote"], locator=scheme["locator"],
                      fetched_at=scheme["fetched_at"], checked_at=scheme["checked_at"],
                      academic_year=scheme["academic_year"]) for scheme in schemes]
    return dict(
        status="answer" if schemes else "gap", area="scholarships", academic_year=year,
        answer=(f"These official scheme pages mention {category} students. They are potential matches; eligibility depends on each scheme’s conditions."
                if schemes else f"I couldn’t establish matching {category} schemes from the official pages retrieved."),
        schemes=schemes, citations=citations, evidence_revision=rev, freshness=freshness,
        next_step="Open a scheme to review its criteria. To narrow this list, tell me your course and academic year. Deadlines and personal eligibility still need checking.",
    )
