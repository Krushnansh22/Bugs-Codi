import React, { useState } from 'react';
import { shortDigest } from '../api';
import type {
  DocumentRecord,
  ExpenseCheckResult,
  HistoryEntry,
  InvestigationProgress,
  InvestigationResult,
  ProvidersStatus,
  SearchResult,
} from '../types';
import { CitationsList, SourcesList } from './SourcesList';

const policyUrl =
  'https://stvincentngp.edu.in/documents/R%26D/Students-R%26D-policy-2025-2026.pdf#page=2';

interface ExpenseWorkflowProps {
  expense: ExpenseCheckResult | null;
  collegeResult: InvestigationResult | null;
  answerText: string;
  provider: string;
  providersStatus: ProvidersStatus;
  progress: InvestigationProgress | null;
  documents: DocumentRecord[];
  history: HistoryEntry[];
  searchQuery: string;
  searchLinks: SearchResult[];
  importUrl: string;
  busy: boolean;
  onExpenseChange: () => void;
  onSubmitExpense: (payload: Record<string, unknown>) => void;
  onChangeAnswerText: (val: string) => void;
  onChangeProvider: (val: string) => void;
  onInvestigate: () => void;
  onUploadFile: (form: HTMLFormElement) => void;
  onChangeImportUrl: (val: string) => void;
  onImportPage: (url: string) => void;
  onChangeSearchQuery: (val: string) => void;
  onSearchWeb: () => void;
  onSelectAudit: (entry: HistoryEntry) => void;
  onOpenSources: () => void;
}

export function ExpenseWorkflow({
  expense,
  collegeResult,
  answerText,
  provider,
  providersStatus,
  progress,
  documents,
  history,
  searchQuery,
  searchLinks,
  importUrl,
  busy,
  onExpenseChange,
  onSubmitExpense,
  onChangeAnswerText,
  onChangeProvider,
  onInvestigate,
  onUploadFile,
  onChangeImportUrl,
  onImportPage,
  onChangeSearchQuery,
  onSearchWeb,
  onSelectAudit,
  onOpenSources,
}: ExpenseWorkflowProps) {
  const [hasApproval, setHasApproval] = useState(false);
  const [hasReceipt, setHasReceipt] = useState(false);

  const collegeDocs = documents.filter((doc) => doc.scope === 'college');
  const collegeHistory = history.filter((entry) => entry.scope === 'college');
  const supported = collegeResult?.verdicts.filter((v) => v.status === 'supported') ?? [];
  const selectedProviderInfo = providersStatus.providers.find((p) => p.id === provider);

  const labelForProvider = (id: string, fallback: string) => {
    const info = providersStatus.providers.find((p) => p.id === id);
    if (!providersStatus.live || !info) return fallback;
    return `${fallback} (${info.configured ? 'ready' : 'not configured'})`;
  };

  return (
    <div className="layout">
      <div className="stack">
        <section className="card">
          <div className="card-header">
            <h2>Expense evidence checklist</h2>
            <span className="meta-pill">Advisory only</span>
          </div>
          <p className="muted-note">
            Check what policy evidence, written approval, and itemized receipts you need before submitting a reimbursement request.
          </p>

          <div className="readiness-bar" aria-label="Document readiness summary">
            <span className={'readiness-pill ' + (hasApproval ? 'ready' : 'missing')}>
              {hasApproval ? '✓ Written approval attached' : '○ Written approval missing'}
            </span>
            <span className={'readiness-pill ' + (hasReceipt ? 'ready' : 'missing')}>
              {hasReceipt ? '✓ Receipt / ticket ready' : '○ Receipt / ticket missing'}
            </span>
            <span className={'readiness-pill ' + (collegeDocs.length > 0 ? 'ready' : 'missing')}>
              {collegeDocs.length > 0
                ? `✓ ${collegeDocs.length} college doc${collegeDocs.length === 1 ? '' : 's'} indexed`
                : '○ No policy PDFs uploaded'}
            </span>
          </div>

          <form
            onChange={onExpenseChange}
            onSubmit={(e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              onSubmitExpense({
                ...Object.fromEntries(fields),
                has_approval: fields.has('has_approval'),
                has_receipt: fields.has('has_receipt'),
              });
            }}
          >
            <div className="form-grid">
              <label>
                Event name
                <input name="event" maxLength={120} required placeholder="e.g. Student research conference" />
              </label>
              <label>
                Event date
                <input name="event_date" type="date" required />
              </label>
              <label>
                Event type
                <select name="event_type" defaultValue="conference">
                  <option value="conference">conference</option>
                  <option value="competition">competition</option>
                  <option value="hackathon">hackathon</option>
                  <option value="other">other</option>
                </select>
              </label>
              <label>
                Expense category
                <select name="category" defaultValue="train fare">
                  <option value="train fare">train fare</option>
                  <option value="hotel">hotel</option>
                  <option value="registration">registration</option>
                  <option value="other">other</option>
                </select>
              </label>
              <label>
                Amount (₹)
                <input type="number" name="amount" min="0.01" max="9999999.99" step="0.01" required placeholder="840" />
              </label>
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                name="has_approval"
                checked={hasApproval}
                onChange={(e) => setHasApproval(e.target.checked)}
              />{' '}
              I have written event approval naming the student and event
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                name="has_receipt"
                checked={hasReceipt}
                onChange={(e) => setHasReceipt(e.target.checked)}
              />{' '}
              I have an itemized receipt or ticket showing the amount
            </label>
            <button className="primary" disabled={busy}>
              Check what I need
            </button>
          </form>

          {expense && (
            <article className="claim result-callout">
              <div className="claim-header">
                <span className="status insufficient">{expense.status}</span>
                <span className="meta-pill">
                  {expense.next_steps.length} action item{expense.next_steps.length === 1 ? '' : 's'}
                </span>
              </div>
              <h3>What to do next</h3>
              <ol className="action-checklist">
                {expense.next_steps.map((step, i) => {
                  const tag = step.toLowerCase().includes('policy')
                    ? 'Policy'
                    : step.toLowerCase().includes('reviewer')
                      ? 'Review'
                      : 'Required';
                  return (
                    <li key={step}>
                      <span className="meta-pill">{tag}</span>
                      <span>
                        <strong>Step {i + 1}:</strong> {step}
                      </span>
                    </li>
                  );
                })}
              </ol>
              <SourcesList topics={expense.topics} passages={expense.passages} />
            </article>
          )}

          <details className="advanced">
            <summary>Check a written recommendation with an AI model</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onInvestigate();
              }}
            >
              <p className="muted-note">
                TruthEngine extracts up to 6 atomic claims, runs up to 3 retrieval rounds, and rejects any citation whose quote does not appear verbatim in the retrieved passage.
              </p>

              <p className="inline-tip">
                <span>
                  <strong>Privacy note:</strong> Hosted providers (Groq / Hosted model) receive your recommendation text and retrieved passages. Use <strong>Local · Ollama</strong> for sensitive receipts.
                </span>
              </p>

              {collegeDocs.length === 0 && (
                <p className="alert-inline">
                  Your college evidence library is empty. Upload an official PDF or import a policy page first so claims can be verified with citations.
                </p>
              )}

              {providersStatus.live && selectedProviderInfo && !selectedProviderInfo.configured && (
                <p className="alert-inline">
                  {selectedProviderInfo.label} is not configured.{' '}
                  {selectedProviderInfo.hint ?? 'Check your server configuration or pick another provider.'}
                </p>
              )}

              <label htmlFor="recommendation">Recommendation to check</label>
              <textarea
                id="recommendation"
                maxLength={5000}
                value={answerText}
                onChange={(e) => onChangeAnswerText(e.target.value)}
                placeholder="Paste a reimbursement recommendation or claim to check against uploaded evidence…"
                required
              />
              <div className="actions">
                <select
                  aria-label="Model provider"
                  value={provider}
                  onChange={(e) => onChangeProvider(e.target.value)}
                >
                  <option value="groq">{labelForProvider('groq', 'Groq')}</option>
                  <option value="ollama">{labelForProvider('ollama', 'Local · Ollama')}</option>
                  <option value="hosted">{labelForProvider('hosted', 'Hosted model')}</option>
                </select>
                <button className="primary" disabled={busy}>
                  Investigate
                </button>
              </div>
            </form>

            {progress?.active && (
              <div className="progress-card" role="status" aria-live="polite">
                <strong>Investigation in progress ({progress.provider ?? provider})</strong>
                <p>{progress.message}</p>
                <ol className="progress-steps">
                  <li className={progress.stage === 'extracting' ? 'active' : 'done'}>Extract claims</li>
                  <li className={progress.stage === 'retrieving' ? 'active' : progress.stage === 'verifying' ? 'done' : ''}>
                    Retrieve evidence
                  </li>
                  <li className={progress.stage === 'verifying' ? 'active' : ''}>Check citations</li>
                </ol>
              </div>
            )}
          </details>

          {busy && !progress?.active && (
            <p role="status" className="working-text">
              Checking your expense requirements…
            </p>
          )}
        </section>

        {collegeResult && (
          <section className="card" aria-label="Claim review">
            <div className="card-header">
              <h2>Claim review ({collegeResult.verdicts.length} verdicts)</h2>
              <span className="meta-pill">Evidence rev #{collegeResult.revision}</span>
            </div>
            {collegeResult.stale && (
              <div role="alert" className="alert-box">
                <p>The evidence changed during this investigation. Run it again before relying on these verdicts.</p>
              </div>
            )}
            {collegeResult.verdicts.map((v, i) => (
              <article key={i} className="claim">
                <div className="claim-header">
                  <span className={'status ' + v.status.split(' ')[0]}>{v.status}</span>
                  {v.needs_reassessment && <span className="status conflicting">Needs reassessment</span>}
                </div>
                <h3>{v.claim}</h3>
                <p>{v.reason}</p>
                <CitationsList citations={v.citations} defaultOpen={v.status !== 'supported'} />
              </article>
            ))}
            {collegeResult.steps && collegeResult.steps.length > 0 && (
              <details className="section-divider" open>
                <summary>Investigation trace ({collegeResult.steps.length} retrieval rounds)</summary>
                <div className="table-wrap">
                  <table className="detail-table">
                    <thead>
                      <tr>
                        <th>Round</th>
                        <th>Query</th>
                        <th>Passages</th>
                      </tr>
                    </thead>
                    <tbody>
                      {collegeResult.steps.map((step, i) => (
                        <tr key={i}>
                          <td>{step.round}</td>
                          <td>{step.query}</td>
                          <td>{step.passages.length}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </section>
        )}
      </div>

      <aside className="stack">
        {collegeResult && (
          <section className="card">
            <div className="card-header">
              <h2>Supported claims</h2>
              <span className={'status ' + (supported.length ? 'supported' : 'insufficient')}>
                {supported.length} / {collegeResult.verdicts.length}
              </span>
            </div>
            {supported.length ? (
              <ul>
                {supported.map((v, i) => (
                  <li key={i}>{v.claim}</li>
                ))}
              </ul>
            ) : (
              <p>The available evidence did not establish any of the extracted claims.</p>
            )}
            <small className="muted-note">Real college expense checks stay advisory in this release.</small>
          </section>
        )}

        <section className="card">
          <div className="card-header">
            <h2>Evidence library</h2>
            <button type="button" className="inline-link-btn" onClick={onOpenSources}>
              Review versions →
            </button>
          </div>
          <p>
            <a href={policyUrl} target="_blank" rel="noreferrer">
              Official Students’ R&amp;D Policy 2025–26 · page 2 ↗
            </a>
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onUploadFile(e.currentTarget);
            }}
          >
            <label htmlFor="file">Upload a PDF or text document</label>
            <input id="file" type="file" name="file" accept=".pdf,.txt,.md" required />
            <button disabled={busy}>Upload</button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onImportPage(importUrl);
            }}
          >
            <label htmlFor="url">Official page URL</label>
            <input
              id="url"
              type="url"
              value={importUrl}
              onChange={(e) => onChangeImportUrl(e.target.value)}
              placeholder="https://stvincentngp.edu.in/..."
              required
            />
            <button disabled={busy}>Import with Olostep</button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSearchWeb();
            }}
          >
            <label htmlFor="search">Find official policy pages</label>
            <input
              id="search"
              value={searchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              maxLength={240}
              placeholder="e.g. R&D policy travel"
              required
            />
            <button disabled={busy}>Search with Olostep</button>
          </form>
          {searchLinks.map((link) => (
            <div className="search-result" key={link.url}>
              <a href={link.url} target="_blank" rel="noreferrer">
                {link.title}
              </a>
              <button type="button" disabled={busy} onClick={() => onImportPage(link.url)}>
                Import
              </button>
            </div>
          ))}
          {collegeDocs.length ? (
            <ul className="doc-detail-list doc-list">
              {collegeDocs.map((d) => (
                <li key={d.id}>
                  <div className="doc-detail-head">
                    {d.source ? (
                      <a href={d.source} target="_blank" rel="noreferrer">
                        <strong>{d.title}</strong> ↗
                      </a>
                    ) : (
                      <strong>{d.title}</strong>
                    )}
                  </div>
                  <small>
                    Doc #{d.id} · Hash <code>{shortDigest(d.digest)}</code> · {d.added} UTC
                  </small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted-note">No documents indexed yet.</p>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <h2>Audit history</h2>
            <span className="meta-pill">{collegeHistory.length} events</span>
          </div>
          {collegeHistory.length ? (
            <ul className="audit-list">
              {collegeHistory.map((entry) => (
                <li key={entry.id}>
                  <button type="button" className="audit-btn" onClick={() => onSelectAudit(entry)}>
                    <span>
                      <strong>#{entry.id}</strong> · {entry.kind}
                    </span>
                    <small>{entry.added} UTC · Inspect →</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted-note">No college investigation events yet.</p>
          )}
        </section>
      </aside>
    </div>
  );
}
