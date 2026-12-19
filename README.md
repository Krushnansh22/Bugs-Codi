# TruthEngine for Pallotti College, Nagpur

Student chatbot for college rules, scholarships, and student services. It cites public Pallotti and MahaDBT sources. The fictional travel reimbursement demo shows how the evidence gateway controls a simulated draft.

## Run locally

Requires Python 3.10+, Node.js 22.12+, and Poppler's `pdftotext` for PDF uploads.

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm ci --prefix frontend
npm run build --prefix frontend
.venv/bin/python -m truthengine.public_sources
.venv/bin/uvicorn truthengine.api:app --host 127.0.0.1 --port 8000 --reload --reload-dir truthengine
```

Open http://127.0.0.1:8000 to ask about college rules, scholarships, and student services. Chat grounds answers in the separate public library. If a model is unavailable, the chat answers supported common questions with exact excerpts or returns matching source passages. Choose **Local · Ollama** in the chat's model menu to use local inference. Choose **Viewer** for Ask Pallotti or **Reviewer** for the evidence walkthrough. Open **Curriculum documents** to manage curriculum uploads.

Choose a role on the local sign-in page. **Reviewer** can inspect evidence and audit records, request information, and record simulated decisions. **Switch role** returns to the sign-in page. The simulated sign-in requires no user credentials.

In **Ask Pallotti**, describe the sample expense, amount in INR, and event or purpose. Attach up to three text-based PDFs as supporting evidence and submit after checking the preview. The receipt comparison runs locally. The policy check uses verified, indexed circulars and public policy sources. Claims with missing or conflicting evidence stay pending for human review.

Open the claim in the **Reviewer** dashboard. **Agent activity** shows which catalogs and sources the agent checked, and **View detailed report** shows the findings with citations. Choose **Approve**, **Reject**, or **Request information**. Reviewers can record a final approval with a reason while evidence is pending. The simulated reimbursement draft still requires supported expenses and reviewer confirmation. A partial draft includes only supported expenses.

Students can track submissions in **My Claims** or ask for status in chat from the same browser. In **Ask Pallotti**, say “update claim #123” using your claim number to see the open question and reply or attach new evidence to the same claim. They can also edit an open claim and add or replace PDFs. Changes trigger a fresh evidence check. Use sample receipts with the simulated roles.

Ask Pallotti shows a live Olostep lookup indicator when Olostep is called and lists the outcome beneath the answer. PDF review status remains visible separately from how the PDF was found.

Run the same preload command to refresh the curated public sources. PDFs retain page numbers. Pages are fetched with Olostep when configured, with a direct official-page fallback during setup. Repeating an unchanged snapshot updates its last checked time without creating another version. Sources that fail to refresh keep their earlier snapshots. Use the same database path for setup and the server.

The default database is `.truthengine/workspace.db`.

## College evidence

Download the college's [2025–26 Students’ R&D Policy](https://stvincentngp.edu.in/documents/R%26D/Students-R%26D-policy-2025-2026.pdf) and upload it to preserve PDF page citations. Its conference rules apply to particular presenters and event categories. Check the policy applicable to the student's dates and case.

For web pages, enter a known official URL or search for a public policy and select a result to import. Olostep reads `OLOSTEP_API_KEY` from the server environment or local `.env`. Search queries are sent to Olostep. Use public policy terms and keep receipts and personal case data in the local evidence library.

College investigations require a configured model. Groq is selected by default. Select a provider in the dashboard:

- Groq uses `GROQ_API_KEY` and optional `GROQ_MODEL` (default `openai/gpt-oss-120b`). Add the key to the local `.env`.
- Ollama uses `OLLAMA_URL` and `OLLAMA_MODEL`. Defaults are `http://127.0.0.1:11434` and `qwen2.5:1.5b`. Start Ollama and pull your selected model first.
- Hosted inference uses `HOSTED_MODEL_URL` (the API base ending in `/v1` when required), `HOSTED_MODEL_NAME`, and optionally `HOSTED_MODEL_KEY`. A hosted provider receives the recommendation and retrieved passages. Use Ollama for sensitive evidence.

The offline demo uses fixed, cited fixtures and needs neither provider. The college workflow currently uses full-text retrieval and reviewer-driven web imports. Model verdicts cannot authorize drafts.

## Update a scholarship application website

1. In **Ask Pallotti**, ask for the scholarship application website and keep the conversation open.
2. In **Curriculum documents → Scholarship notice review**, upload an official PDF or text notice that identifies one academic year and clearly states the new HTTPS application URL on a Pallotti or MahaDBT domain.
3. Check the extracted website and notice passage, then select **Approve for chat**. The approved notice applies to that year, and earlier staff notices stay in the history.
4. Return to **Ask Pallotti** and select **Ask again**, or re-enter the same question. A changed link is shown alongside the earlier link. Other academic years keep their own sources.

This is a single-user local workspace. Only publish a real notice after confirming its source and that it is in force. Use a disposable database for test notices.

## Verify

```bash
.venv/bin/python -m unittest discover -s tests
npm run build --prefix frontend
```

## Project documents

- [Pallotti College knowledge base](docs/PALLOTTI_KNOWLEDGE_BASE.md)
- [Usability and product roadmap](docs/ROADMAP.md)
- [Next sprint · Three-developer handoff](docs/NEXT_SPRINT.md)

Chat checks at most two Olostep search results when it needs newer or missing evidence. It uses only approved public domains and predefined topic terms for those searches. A matching official passage can still be shown if the model is unavailable. A staff-approved scholarship portal notice retains priority for its stated year.

## Scholarship discovery

Ask **List scholarship schemes for OBC students**, or use SC, ST, VJNT, SBC, or EWS. The chat lists potential matches with published category criteria and official scheme links. It asks for the category if missing and uses Olostep implicitly when fewer than two matching pages are stored or a fresh lookup is requested. Lists are bounded to six schemes and do not imply complete coverage. Personal eligibility and deadlines require separate verification.

## Curriculum documents demo

1. Open [Documents](http://127.0.0.1:8000/documents) on the running TruthEngine server. Upload a text-based curriculum PDF with a course name and academic year.
2. Once it imports, ask a course question in **Ask Pallotti**, for example “How many credits is Data Structures in 2026–27?” A PDF containing `Credits: 3` supports this question even without a model. The citation starts **Unverified**.
3. Select **Verify** on that version in Documents, then click **Ask again** to see the **Verified** citation.
4. Upload a revision for the same course and year with `Credits: 4`. Ask again to see the new answer with an **Unverified** citation. Select **Reject** to restore the last verified version. If there is no verified version, chat reports that no usable curriculum source is available. Rejected versions stay in the document history.

For the live Olostep curriculum demo, configure `OLOSTEP_API_KEY` and `CURRICULUM_PUBLIC_ORIGIN` on the server. The origin must be a public HTTPS endpoint that forwards GET requests for `/curriculum/catalog` and `/curriculum/files/*.pdf` to the same running instance. Keep the passwordless Documents management page and its write routes on the local demo instance. Use sample PDFs intended for public viewing. With no public origin configured, the local demo imports uploaded bytes directly. With a public origin configured, a failed Olostep sync appears in Documents and can be retried.

Uploads trigger a background sync. A curriculum question can retry pending imports after five minutes. General government scheme questions can also trigger an automatic Olostep lookup against approved sites such as myScheme and MahaDBT. The chatbot links to the original source.

### Standalone Vercel Documents site

Deploy [`documents-site`](documents-site/README.md) as a separate Vercel project with its own database. Set `CURRICULUM_SITE_ORIGIN` locally so TruthEngine pulls from the hosted catalog.
