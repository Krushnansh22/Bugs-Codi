# TruthEngine next sprint · Three-developer handoff

Deliver a local app where a Pallotti student can ask a college question, read a cited answer from official evidence, and see what to do next when that evidence is missing. The guided sample, college directory, and expense checklist are the starting point.

## Developer 1 · Student experience and integration

**Owns** the React dashboard and interaction testing in `frontend/`.

- Add provider status, evidence availability, investigation progress, and recovery messages. Keep the directory and guided sample usable without keys.
- Build the question results view around the answer, academic year when known, and direct links to evidence. In a gap, offer the relevant next step, such as selecting a year, finding a circular, or uploading an official document.
- Add a source review view for new and changed documents. Show source URL, dates, version status, and the action needed to approve a snapshot.
- Check the experience on mobile and with keyboard navigation. Run the final integrated demo with all three workflows.

**Done when** a first-time student can find a source-backed answer and explain why a sample expense was held without a walkthrough from the team.

## Developer 2 · Pallotti sources, ingestion, and retrieval

**Owns** `truthengine/evidence.py`, `truthengine/knowledge.json`, the [source guide](PALLOTTI_KNOWLEDGE_BASE.md), and a dedicated sources API module.

- Create a repeatable import path from the official source guide. Seed academic regulations, student R&D funding, fee disclosures, hostel information, office contacts, and placements first.
- Use Olostep for approved public pages and the PDF pipeline for page-level citations. Record the source URL, capture date, stated academic year or effective date, and content hash. Preserve prior snapshots when a source changes.
- Add source review states and make only approved, applicable versions eligible for college questions. Keep case documents out of the public college question index.
- Combine keyword and semantic retrieval over approved passages. Keep a keyword path for local setups without embeddings. Provide fixtures for duplicate imports, historical policies, and changed pages.

**Done when** running the seed twice avoids duplicate documents, changed sources retain their history, and questions can find the correct page or section across the initial topics.

## Developer 3 · Grounded answers and verification

**Owns** model integration in `truthengine/providers.py`, verification in `truthengine/workflow.py`, and the question and audit APIs.

- Generate short college answers using retrieved passages. Check each citation against its stored passage. Return an explicit evidence gap for unsupported questions, missing dates, or unresolved conflicts.
- Report provider configuration without returning credentials. Test the same response contract for Groq and Ollama and verify hosted calls with public sample inputs.
- Add audit detail for the evidence revision, passages used, claim verdicts, and draft decisions. Flag earlier verdicts for reassessment when their evidence changes. Keep the simulated draft gateway authoritative for the sample.
- Build end-to-end scenarios for a supported conference question, unsupported hotel reimbursement, conflicting academic years, provider failure, and an older draft decision after an evidence update.

**Done when** unsupported answers have no invented citations, changed evidence is visible in the audit trail, and a stale investigation still cannot authorize a draft.

## Integration agreement

| Interface | Producer | Consumer | Contract |
|---|---|---|---|
| Approved passage retrieval | Developer 2 | Developer 3 | Given a query and optional academic year, return ranked passage IDs, text, source title and URL, locator, applicable year if known, and document version. |
| Source review API | Developer 2 | Developer 1 | List awaiting-review and approved snapshots, expose version metadata, and approve a specific version by ID. |
| College answers and provider status | Developer 3 | Developer 1 | Return an answer or evidence gap, citations, and evidence revision. Status reports configured providers without exposing credentials. Keep the existing directory route usable offline. |
| Audit details | Developer 3 | Developer 1 | Read an event by ID and show its kind, timestamp, evidence revision, and relevant verdicts or decisions. |

1. **Start** by putting the current guided workflows on a shared baseline and agreeing on example API responses. Developer 1 can build against those examples while Developers 2 and 3 wire the backend. Developers 2 and 3 should work in separate API modules. Developer 3 owns registering both modules in the shared `api.py`.
2. **Integrate** the first official PDF and web snapshot through retrieval, answer generation, and the result screen. Then add the rest of the initial source set.
3. **Release locally** after all three developers run the same demo. Ask about hostels, check a question with a missing policy year, then run the sample from held expenses to a partial draft. Confirm the Git diff contains no credentials or private case files.

Keep real college expense checks advisory for this sprint. Reviewer-confirmed draft preparation for real cases stays in the [roadmap](ROADMAP.md).
