# TruthEngine for Pallotti College, Nagpur

Local reviewer dashboard for checking AI-generated student travel reimbursement recommendations against evidence. The fictional demo prepares simulated drafts. College evidence investigations produce advisory claim verdicts.

## Run locally

Requires Python 3.10+, Node.js 22.12+, and Poppler's `pdftotext` for PDF uploads.

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm ci --prefix frontend
npm run build --prefix frontend
.venv/bin/uvicorn truthengine.api:app --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000 and choose a workflow:

- **Try a sample** walks through the fictional case and the evidence it needs. **Restart sample** resets the active case and keeps previous audit entries.
- **Ask about Pallotti** searches the built-in college directory and locally uploaded evidence. It works without an LLM API key. Olostep can find and import additional official pages.
- **Check an expense** returns an evidence checklist for the event and expense. The advanced recommendation check uses the chosen model and uploaded evidence.

The default database is `.truthengine/workspace.db`.

## College evidence

Download the college's [2025–26 Students’ R&D Policy](https://stvincentngp.edu.in/documents/R%26D/Students-R%26D-policy-2025-2026.pdf) and upload it to preserve PDF page citations. Its conference rules apply to particular presenters and event categories. Check the policy applicable to the student's dates and case.

For web pages, enter a known official URL or search for a public policy and select a result to import. Olostep reads `OLOSTEP_API_KEY` from the server environment or local `.env`. Search queries are sent to Olostep. Use public policy terms and keep receipts and personal case data in the local evidence library.

College investigations require a configured model. Groq is selected by default. Select a provider in the dashboard:

- Groq uses `GROQ_API_KEY` and optional `GROQ_MODEL` (default `llama-3.3-70b-versatile`). Add the key to the local `.env`.
- Ollama uses `OLLAMA_URL` and `OLLAMA_MODEL`. Defaults are `http://127.0.0.1:11434` and `qwen2.5:1.5b`. Start Ollama and pull your selected model first.
- Hosted inference uses `HOSTED_MODEL_URL` (the API base ending in `/v1` when required), `HOSTED_MODEL_NAME`, and optionally `HOSTED_MODEL_KEY`. A hosted provider receives the recommendation and retrieved passages. Use Ollama for sensitive evidence.

The offline demo uses fixed, cited fixtures and needs neither provider. The college workflow currently uses full-text retrieval and reviewer-driven web imports. Model verdicts cannot authorize drafts.

## Verify

```bash
.venv/bin/python -m unittest discover -s tests
npm run build --prefix frontend
```

## Project documents

- [Pallotti College knowledge base](docs/PALLOTTI_KNOWLEDGE_BASE.md)
- [Usability and product roadmap](docs/ROADMAP.md)
- [Next sprint · Three-developer handoff](docs/NEXT_SPRINT.md)
