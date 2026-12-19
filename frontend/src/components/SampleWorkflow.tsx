import React from 'react';
import type { DraftResponse, HistoryEntry, InvestigationResult } from '../types';
import { CitationsList } from './SourcesList';

export const DEFAULT_RECOMMENDATION =
  'Reimburse the ₹840 train fare without written approval.\nInclude the ₹2,200 hotel charge.';

const money = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 0,
});

const expenseName = (item: string) => item === 'train' ? 'Train fare' : 'Hotel stay';

interface SampleWorkflowProps {
  result: InvestigationResult | null;
  recommendation: string;
  draft: DraftResponse | null;
  history: HistoryEntry[];
  authorized: boolean;
  reviewer: boolean;
  busy: boolean;
  onEdit: (value: string) => void;
  onReview: () => void;
  onEvidence: (stage: 'approval' | 'unsigned' | 'revoke' | 'reset') => void;
  onSetAuthorized: (value: boolean) => void;
  onPrepareDraft: () => void;
  onSelectAudit: (entry: HistoryEntry) => void;
}

export function SampleWorkflow({
  result, recommendation, draft, history, authorized, reviewer, busy, onEdit, onReview, onEvidence,
  onSetAuthorized, onPrepareDraft, onSelectAudit,
}: SampleWorkflowProps) {
  const current = Boolean(result && result.submitted === recommendation && !result.stale);
  const canDraft = current && Boolean(result?.items?.some(item => item.allowed));
  const approval = result?.evidence?.find(source => source.fixture === 'approval');
  const audit = history.filter(entry => entry.scope === 'demo_review');

  return (
    <div className="layout">
      <div className="stack">
        <section className="card">
          <h2>Review a reimbursement recommendation</h2>
          <p className="muted-note">Fictional case D-26. Put each expense request on its own line.</p>
          <form onSubmit={event => { event.preventDefault(); onReview(); }}>
            <label htmlFor="recommendation">Recommendation</label>
            <textarea id="recommendation" rows={4} maxLength={5000} value={recommendation}
              required disabled={busy} onChange={event => onEdit(event.target.value)} />
            <div className="actions">
              <button className="primary" disabled={busy || !recommendation.trim()}>Review claims</button>
              {reviewer && <button type="button" disabled={busy} onClick={() => onEvidence('reset')}>Reset case</button>}
            </div>
          </form>
          {busy && <p role="status">Checking the recommendation and case evidence…</p>}
          {result && !current && <p role="status">Run a fresh review before preparing a draft.</p>}
        </section>

        {result && current && (
          <section className="card">
            <div className="card-header">
              <h2>Claim review</h2>
              <span className="meta-pill">Review #{result.id}</span>
            </div>
            <div className="case-claim-box">
              <h3>Submitted recommendation</h3>
              <blockquote className="case-quote" style={{ whiteSpace: 'pre-wrap' }}>{result.submitted}</blockquote>
            </div>
            {!!result.corrections?.length && (
              <div className="answer-box">
                <h3>Evidence-backed correction</h3>
                {result.corrections.map((correction, index) => (
                  <div key={index}>
                    <p>{correction.text}</p>
                    <CitationsList citations={correction.citations} defaultOpen />
                  </div>
                ))}
              </div>
            )}
            {result.verdicts.map((verdict, index) => (
              <article className="claim" key={index}>
                <span className={'status ' + verdict.status.split(' ')[0]}>{verdict.status}</span>
                <h3>{verdict.claim}</h3>
                <p>{verdict.reason}</p>
                <CitationsList citations={verdict.citations} defaultOpen={verdict.status !== 'supported'} />
              </article>
            ))}
          </section>
        )}
      </div>

      <aside className="stack">
        {result && (
          <section className="card">
            <h2>Case evidence</h2>
            <ul className="doc-detail-list">
              {result.evidence?.map(source => (
                <li key={source.id}>
                  <strong>{source.title}</strong>
                  <small>Version {source.id} · {source.status}</small>
                </li>
              ))}
            </ul>
            {reviewer && <div className="actions">
              {approval?.status === 'verified' ? (
                <button type="button" disabled={busy || !recommendation.trim()}
                  onClick={() => onEvidence('revoke')}>Reject approval</button>
              ) : (
                <button type="button" disabled={busy || !recommendation.trim()}
                  onClick={() => onEvidence('approval')}>Add signed approval and ticket</button>
              )}
              {!result.evidence?.some(source => source.fixture === 'untrusted') && (
                <button type="button" disabled={busy || !recommendation.trim()}
                  onClick={() => onEvidence('unsigned')}>Add unsigned note</button>
              )}
            </div>}
          </section>
        )}

        {result && current && (
          <section className="card">
            <h2>Simulated draft</h2>
            {result.items?.length ? result.items.map(item => (
              <div key={item.item} className={'expense-card ' + (item.allowed ? 'exp-ok' : 'exp-held')}>
                <div className="expense-card-head">
                  <strong>{expenseName(item.item)} · {money.format(item.amount)}</strong>
                  <span className={'status ' + (item.allowed ? 'supported' : 'insufficient')}>
                    {item.allowed ? 'Eligible' : 'Held'}
                  </span>
                </div>
                <ul className="dep-list">{item.next_steps?.map(step => <li key={step}>{step}</li>)}</ul>
              </div>
            )) : <p>No configured expense lines are eligible for this draft.</p>}
            {reviewer ? <div className="draft-box">
              <label className="checkbox">
                <input type="checkbox" checked={authorized} disabled={busy || !canDraft || Boolean(draft)}
                  onChange={event => onSetAuthorized(event.target.checked)} />
                I authorize a simulated draft for the corrected, eligible expenses.
              </label>
              <button className="primary" type="button" disabled={busy || !canDraft || !authorized || Boolean(draft)}
                onClick={onPrepareDraft}>Prepare simulated draft</button>
            </div> : <p className="muted-note">Reviewer mode is required to authorize a draft.</p>}
          </section>
        )}

        {draft && (
          <section className="card" role="status">
            <h2>Draft #{draft.id} created</h2>
            <p>Included {draft.items.map(item => `${expenseName(item.item)} (${money.format(item.amount)})`).join(', ')}.</p>
            {!!draft.held_items?.length && <p>Still held {draft.held_items.map(item => expenseName(item.item)).join(', ')}.</p>}
          </section>
        )}

        {reviewer && audit.length > 0 && (
          <section className="card">
            <h2>Audit history</h2>
            <ul className="audit-list">
              {audit.map(entry => (
                <li key={entry.id}>
                  <button type="button" className="audit-btn" onClick={() => onSelectAudit(entry)}>
                    #{entry.id} · {entry.kind}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}
