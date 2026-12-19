# TruthEngine usability and product roadmap

## What works today

TruthEngine has two workflows. **Fictional demo** shows why a simulated travel expense is held or released. **College evidence** checks a written recommendation against indexed sources using Groq, Ollama, or a configured hosted model. A reviewer can upload a document or use Olostep to discover and import an official web page.

The home screen now offers a guided sample, a searchable college directory, and an expense evidence checklist. The advanced model check remains available under expenses. College verdicts are advisory. Draft controls are available in the fictional workflow.

Next priorities are provider status, primary-source ingestion and version review, and cited answers grounded in imported source passages.

## P0 · Make the first workflow understandable

| Change | What the user should be able to do |
|---|---|
| Start screen | Choose **Try a sample**, **Ask about Pallotti**, or **Check an expense**. Each choice opens with one primary action and a short example. |
| Guided sample | Step through the starting case, written approval, unsigned note, and accommodation update. Show what changed after each step. Add **Restart sample** to replay the case. |
| Guided expense check | Enter an event date and type, expense category and amount, and any approval or receipt. Show which fields and documents are required as the user progresses. |
| Explain decisions in plain language | Show an outcome beside each expense, the main reason, the source passage, and a specific next step such as **Add written approval** or **Find an applicable accommodation policy**. |
| Useful setup and errors | Display whether a provider is configured, whether evidence is available, and when the investigation is still running. Explain how to recover from a missing key, empty search, or provider failure. |

Acceptance is a new student running the sample without setup instructions and explaining why the train fare can proceed while the hotel is held. Replaying the sample should reproduce the starting state and preserve past audit entries.

## P1 · Make college information searchable

- Seed the library from the [college source guide](PALLOTTI_KNOWLEDGE_BASE.md). Prioritize academic regulations, student research funding, admissions and fees, campus services, and official contacts.
- Add a question mode that returns a short answer, an academic year where relevant, and citations a student can open. Keep expense eligibility checks as a separate guided flow.
- Automatically index approved snapshots and PDF passages. Add topic labels, source and document versions, effective dates, and an evidence review screen for new or changed sources.
- Combine keyword and semantic retrieval. Keep official snapshots and case documents distinguishable in the UI. Offer scoped Olostep search when indexed evidence is insufficient, with a clear way for a reviewer to import relevant results.
- Show explicit gaps when the relevant year or policy cannot be established. Evaluate against common questions about exams, hostels, placements, and student funding, plus conflicting or missing sources.

Acceptance is a student finding a cited answer to a college question with an already seeded library, and seeing a precise evidence gap for an unsupported question.

## P2 · Improve review and reassessment

- Compare new documents with existing versions and show which prior verdicts need reassessment. Display the change in wording, applicability, and resulting outcome.
- Add an audit detail view showing past evidence snapshots, verdict explanations, and draft decisions.
- Require reviewer confirmation of the controlling policy, case eligibility, and exact amounts before enabling simulations for real college cases. Bind confirmation to the evidence revision and expense inputs.
- Test accessibility, narrow screen layout, stale decisions, and noisy or malformed sources. Smoke-test live Groq and Olostep using public policy material.
