import React from 'react';
import { claimIsFinal, claimStatusLabel, expenseName } from '../api';
import type { ClaimTimelineEntry, StudentClaim } from '../api';
import type { HistoryEntry, InvestigationResult } from '../types';
import { CitationsList } from './SourcesList';

const money = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 2,
});

const dateLabel = (timestamp: string) => new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata',
}).format(new Date(timestamp.replace(' ', 'T') + 'Z'));

function statusLabel(status: string) {
  return status === 'insufficient evidence' ? 'Needs evidence' : status[0].toUpperCase() + status.slice(1);
}

function readableReason(reason: string) {
  return reason.replace(/\b(?:the )?passage (?:with id |id |#)?\d+/gi, 'The cited document')
    .replace(/\s*\(passage (?:id |#)?\d+\)/gi, '');
}

function ClaimStatus({ claim }: { claim: StudentClaim }) {
  return <span className={`ticket-status ticket-status-${claim.status.replaceAll(' ', '-')}`}>
    {claimStatusLabel(claim)}
  </span>;
}

interface SampleWorkflowProps {
  result: InvestigationResult | null;
  timeline: ClaimTimelineEntry[];
  claims: StudentClaim[];
  selectedClaim: StudentClaim | null;
  authorized: boolean;
  busy: boolean;
  onOpenClaim: (claim: StudentClaim) => void;
  onRefreshClaims: () => void;
  onCloseClaim: (reason: string) => void;
  onRequestInformation: (reason: string) => void;
  onReview: () => void;
  onEvidence: (stage: 'approval' | 'unsigned' | 'revoke' | 'reset') => void;
  onSetAuthorized: (value: boolean) => void;
  onPrepareDraft: () => void;
  onApproveManually: (reason: string) => void;
  onSelectAudit: (entry: HistoryEntry) => void;
}

export function SampleWorkflow({
  result, timeline, claims, selectedClaim, authorized, busy,
  onOpenClaim, onRefreshClaims, onCloseClaim, onRequestInformation, onReview, onEvidence, onSetAuthorized, onPrepareDraft, onApproveManually, onSelectAudit,
}: SampleWorkflowProps) {
  const current = Boolean(result && result.submitted === selectedClaim?.text && result.claim_version === selectedClaim?.version && !result.stale);
  const allowed = current ? (result?.items ?? []).filter(item => item.allowed).length : 0;
  const general = selectedClaim?.workflow === 'general';
  const approval = result?.evidence?.find(source => source.fixture === 'approval');

  const [approvalReason, setApprovalReason] = React.useState('');
  const [closeReason, setCloseReason] = React.useState('');
  const [requested, setRequested] = React.useState('');
  const [action, setAction] = React.useState<'approve' | 'reject' | 'request' | null>(null);
  const [filter, setFilter] = React.useState<'open' | 'decided' | 'all'>('open');
  const [query, setQuery] = React.useState('');
  const open = claims.filter(claim => !claimIsFinal(claim));
  const completed = claims.filter(claimIsFinal);
  const options = [
    { value: 'open', label: 'Open', claims: open },
    { value: 'decided', label: 'Decided', claims: completed },
    { value: 'all', label: 'All', claims },
  ] as const;
  const visible = (options.find(option => option.value === filter)?.claims ?? []).filter(claim =>
    `#${claim.id} ${claim.text} ${claim.status}`.toLowerCase().includes(query.trim().toLowerCase()));
  const active = selectedClaim && !claimIsFinal(selectedClaim);
  const waiting = selectedClaim?.status === 'needs information';
  const canReview = active && !waiting;
  const needsReview = canReview && (!current || result?.same_session === false || selectedClaim?.status === 'needs recheck');
  const canDraft = Boolean(canReview && current && !needsReview && allowed > 0);
  const needsApproval = !general && result?.items?.some(item => item.item === 'train' && !item.allowed) && approval?.status !== 'verified';

  return (
    <div className="ticket-workspace">
      <aside className="card ticket-queue" aria-label="Claim queue">
        <div className="card-header">
          <h2>Claim queue</h2>
          <button type="button" className="btn-subtle" disabled={busy} onClick={onRefreshClaims}>Refresh</button>
        </div>
        <div className="ticket-filters" role="group" aria-label="Filter claim status">
          {options.map(option => <button key={option.value} type="button" aria-pressed={filter === option.value}
            onClick={() => setFilter(option.value)}>
            {option.label} <span>{option.claims.length}</span>
          </button>)}
        </div>
        <label htmlFor="ticket-search">Search claims</label>
        <input id="ticket-search" type="search" value={query} placeholder="Claim # or keyword"
          onChange={event => setQuery(event.target.value)} />
        {visible.length ? <ul className="ticket-list">{visible.map(claim => (
          <li key={claim.id}>
            <button className="ticket-row" type="button" disabled={busy}
              aria-pressed={selectedClaim?.id === claim.id}
              onClick={() => { setCloseReason(''); setRequested(''); setApprovalReason(''); setAction(null); onOpenClaim(claim); }}>
              <span className="ticket-row-meta">
                <span>#{claim.id}</span>
                <time dateTime={claim.added.replace(' ', 'T') + 'Z'}>{dateLabel(claim.added)}</time>
              </span>
              <span className="ticket-title">{claim.text}</span>
              <ClaimStatus claim={claim} />
            </button>
          </li>
        ))}</ul> : <p className="ticket-empty">{query.trim() ? 'No matching claims.' : `No ${filter === 'all' ? '' : filter + ' '}claims.`}</p>}
      </aside>

      <div className="stack ticket-detail">
      {!selectedClaim && <section className="card ticket-placeholder">
        <h2>Select a claim</h2>
        <p>Choose a claim from the queue to see the submitted expenses, supporting evidence, and review actions.</p>
      </section>}
      {selectedClaim && <section className="card ticket-overview">
        <div className="card-header">
          <div>
            <h2>Claim #{selectedClaim.id}</h2>
            <p className="muted-note">Submitted {dateLabel(selectedClaim.added)}</p>
          </div>
          <ClaimStatus claim={selectedClaim} />
        </div>
        <div className="ticket-fields">
          <div>
            <h3>Requested expenses</h3>
            <p className="ticket-body">{selectedClaim.text}</p>
          </div>
          <div>
            <h3>Evidence reported by student</h3>
            <p className="ticket-body">{selectedClaim.evidence_note || 'None provided.'}</p>
            {!!selectedClaim.attachments?.length && <ul className="claim-attachments">
              {selectedClaim.attachments.map(file => <li key={file.id}>
                <a href={`/api/demo/claims/attachments/${file.id}`}>{file.title}</a>
              </li>)}
            </ul>}
          </div>
        </div>
        {claimIsFinal(selectedClaim) && (
          <div className="answer-box">
            <h3>Final decision</h3>
            {selectedClaim.draft_id && <p>Simulated draft #{selectedClaim.draft_id}</p>}
            {selectedClaim.manual_approval && <p>Reviewer approval recorded. No draft was created.</p>}
            {selectedClaim.approved_items?.map(item => <p key={item.item}>
              <strong>Approved:</strong> {expenseName(item.item)} · {money.format(item.amount)}
            </p>)}
            {selectedClaim.held_items?.map(item => <p key={item.item}>
              <strong>Excluded:</strong> {expenseName(item.item)} · {money.format(item.amount)}. {item.next_steps?.join(' ')}
            </p>)}
            {selectedClaim.note && <p><strong>Reviewer note:</strong> {selectedClaim.note}</p>}
          </div>
        )}
        {waiting && <div className="answer-box">
          <h3>Waiting for the student</h3>
          <p>{selectedClaim.note}</p>
        </div>}
        {needsReview && <div className="actions">
          <button type="button" className="primary" disabled={busy} onClick={onReview}>
            {result ? 'Recheck evidence' : 'Review evidence'}
          </button>
        </div>}
        {active && <div className="ticket-actions">
          <div className="actions" aria-label="Claim decision actions">
            <button className="primary" type="button" aria-expanded={action === 'approve'}
              disabled={busy}
              onClick={() => {onSetAuthorized(false); setAction(action === 'approve' ? null : 'approve');}}>Approve</button>
            <button type="button" aria-expanded={action === 'reject'} disabled={busy}
              onClick={() => setAction(action === 'reject' ? null : 'reject')}>Reject</button>
            <button type="button" aria-expanded={action === 'request'} disabled={busy || waiting}
              onClick={() => setAction(action === 'request' ? null : 'request')}>Request information</button>
          </div>
          {action === 'approve' && !canDraft && <form className="draft-box"
            onSubmit={event => {event.preventDefault(); onApproveManually(approvalReason);}}>
            <p>This records your final decision. A reimbursement draft requires a current report with supported expenses.</p>
            <label htmlFor="manual-approval-reason">Reason for approving</label>
            <textarea id="manual-approval-reason" rows={2} required maxLength={500}
              value={approvalReason} onChange={event => setApprovalReason(event.target.value)} />
            <button className="primary" type="submit" disabled={busy || !approvalReason.trim()}>Record approval without draft</button>
          </form>}
          {action === 'approve' && canDraft && <div className="draft-box">
            <p>Approval finalizes this claim and creates a simulated draft.</p>
            <ul>
              {result?.items?.map(item => <li key={item.item}>
                {item.allowed ? 'Include' : 'Exclude'} {expenseName(item.item)} · {money.format(item.amount)}
              </li>)}
            </ul>
            <label className="checkbox">
              <input type="checkbox" checked={authorized} disabled={busy}
                onChange={event => onSetAuthorized(event.target.checked)} />
              {general ? 'I checked that the evidence belongs to this student and event' : 'Confirm this final decision'}
            </label>
            <button className="primary" type="button" disabled={busy || !authorized} onClick={onPrepareDraft}>
              {result?.items?.some(item => !item.allowed) ? 'Confirm partial approval' : 'Confirm approval'}
            </button>
          </div>}
          {action === 'request' && !waiting && <form onSubmit={event => { event.preventDefault(); onRequestInformation(requested); }}>
            <label htmlFor="claim-information">What should the student provide?</label>
            <textarea id="claim-information" rows={2} required maxLength={500} value={requested}
              onChange={event => setRequested(event.target.value)} />
            {current && result?.follow_up && <button type="button" className="btn-subtle" disabled={busy}
              onClick={() => setRequested(result.follow_up!.slice(0, 500))}>Use suggested question</button>}
            <button type="submit" className="primary" disabled={busy || !requested.trim()}>Send request</button>
          </form>}
          {action === 'reject' && <form onSubmit={event => { event.preventDefault(); onCloseClaim(closeReason); }}>
            <label htmlFor="claim-close-reason">Reason shown to the student</label>
            <textarea id="claim-close-reason" required rows={2} maxLength={500}
              value={closeReason} onChange={event => setCloseReason(event.target.value)} />
            <button type="submit" disabled={busy || !closeReason.trim()}>Confirm rejection</button>
          </form>}
        </div>}
        {busy && <p role="status">Updating this claim…</p>}
        {active && result && !current && <p role="status">The saved report needs a recheck before a decision.</p>}
      </section>}

      {result && (
        <section className="card ticket-decision">
          <div className="card-header">
            <h2>{active && current ? 'Review decision' : 'Saved review'}</h2>
            {active && <span className={'status ' + (allowed ? 'supported' : 'insufficient')}>
              {!current ? 'Needs recheck' : allowed ? `${allowed} eligible` : 'No eligible expenses'}
            </span>}
          </div>
          {result.items?.length ? (
            <ul className="review-summary">
              {result.items.map(item => <li key={item.item}>
                <div>
                  <strong>{expenseName(item.item)} · {money.format(item.amount)}</strong>
                  {!!item.next_steps?.length && <p>{item.next_steps.join(' ')}</p>}
                </div>
                <span className={'status ' + (item.allowed ? 'supported' : 'insufficient')}>
                  {item.allowed ? active ? 'Eligible' : 'Eligible at review' : 'Held at review'}
                </span>
              </li>)}
            </ul>
          ) : <p>{result.verdicts[0]?.reason || 'No expense lines qualify for a draft.'}</p>}

          {canReview && current && !needsReview && needsApproval && <div className="actions">
            <button type="button" disabled={busy} onClick={() => onEvidence('approval')}>Add signed approval and ticket</button>
          </div>}

          {general && current && active && result.follow_up && <p className="muted-note">{result.follow_up}</p>}
          {general && ((result.checks?.length ?? 0) > 0 || (result.activity?.length ?? 0) > 0) && (
            <details className="review-details">
              <summary>Agent activity</summary>
              <ul>
                {result.activity?.map((event, index) => <li key={index}>
                  {event.method === 'direct' ? 'Documents lookup' : 'Olostep'} · {event.operation} · {event.state}
                  {event.url && <> · <a href={event.url} target="_blank" rel="noreferrer">Open source</a></>}
                </li>)}
                {result.checks?.map(check => <li key={check}>{check}</li>)}
              </ul>
            </details>
          )}
          <details className="review-details ticket-report" key={result.id}>
            <summary>View detailed report</summary>
            {!!result.corrections?.some(correction =>
              !correction.citations.some(citation => (citation.quote || citation.body)?.trim() === correction.text.trim())
            ) && (
              <div className="answer-box">
                <h3>Recommended correction</h3>
                {result.corrections.filter(correction =>
                  !correction.citations.some(citation => (citation.quote || citation.body)?.trim() === correction.text.trim())
                ).map((correction, index) => <p key={index}>{correction.text}</p>)}
              </div>
            )}
            {result.verdicts.map((verdict, index) => (
              <article className="claim" key={index}>
                <span className={'status ' + verdict.status.split(' ')[0]}>{statusLabel(verdict.status)}</span>
                <h3>{verdict.claim}</h3>
                <p>{readableReason(verdict.reason)}</p>
                {verdict.next_step && <p><strong>Next step:</strong> {verdict.next_step}</p>}
                <CitationsList citations={verdict.citations.map(({ locator, body, quote, ...citation }) => ({
                  ...citation, locator: locator.startsWith('Character ') ? '' : locator,
                  body, quote: quote || body,
                }))} />
              </article>
            ))}
            {!general && <details className="review-details">
              <summary>Case evidence library</summary>
              <ul className="doc-detail-list">
                {result.evidence?.map(source => <li key={source.id}>
                  <strong>{source.title}</strong>
                  <small>{source.status}</small>
                </li>)}
              </ul>
            </details>}
            <div className="actions">
              {canReview && current && !needsReview && <button type="button" disabled={busy}
                onClick={onReview}>Recheck evidence</button>}
              {canReview && approval?.status === 'verified' && <button type="button" disabled={busy}
                onClick={() => onEvidence('revoke')}>Reject approval</button>}
              {!general && canReview && !result.evidence?.some(source => source.fixture === 'untrusted') && (
                <button type="button" disabled={busy} onClick={() => onEvidence('unsigned')}>Add unsigned note</button>
              )}
            </div>
          </details>
        </section>
      )}

      {!!timeline.length && <section className="card">
        <h2>Ticket timeline</h2>
        <ol className="review-summary">
          {timeline.map(event => <li key={event.id}>
            <div><strong>{event.label}</strong>{event.note && <p>{event.note}</p>}</div>
            <div className="ticket-event-meta">
              <time dateTime={event.added.replace(' ', 'T') + 'Z'}>{dateLabel(event.added)}</time>
              <button className="btn-subtle" type="button" onClick={() => onSelectAudit({
                id: event.id, added: event.added, scope: 'demo_review', kind: event.label,
              })}>View record</button>
            </div>
          </li>)}
        </ol>
      </section>}
      </div>
    </div>
  );
}
