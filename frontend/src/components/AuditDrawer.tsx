import React, { useEffect, useRef } from 'react';
import type { AuditDetail } from '../types';
import { CitationsList } from './SourcesList';

const money = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

interface AuditDrawerProps {
  detail: AuditDetail | null;
  loading: boolean;
  onClose: () => void;
}

export function AuditDrawer({ detail, loading, onClose }: AuditDrawerProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!detail && !loading) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detail, loading, onClose]);

  if (!detail && !loading) return null;
  const submitted = detail?.raw_payload?.submitted;
  const heldItems = detail?.raw_payload?.held_items;
  const auditedItems = [...(detail?.items ?? []), ...(Array.isArray(heldItems) ? heldItems : [])];

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="card-header">
          <div>
            <span className="tile-label">Audit trail record</span>
            <h2 id="audit-dialog-title">
              {detail ? `Event #${detail.id} · ${detail.kind}` : 'Loading audit detail…'}
            </h2>
          </div>
          <button ref={closeBtnRef} type="button" onClick={onClose} aria-label="Close audit detail">
            Close
          </button>
        </div>

        {loading && <p role="status">Fetching audit event details…</p>}

        {detail && !loading && (
          <>
            <dl className="meta-grid audit-meta">
              <div>
                <dt>Event ID</dt>
                <dd>#{detail.id}</dd>
              </div>
              <div>
                <dt>Kind</dt>
                <dd>{detail.kind}</dd>
              </div>
              <div>
                <dt>Scope</dt>
                <dd>
                  <span className="scope-tag">{detail.scope}</span>
                </dd>
              </div>
              <div>
                <dt>Timestamp</dt>
                <dd>{detail.added} UTC</dd>
              </div>
              <div>
                <dt>Evidence revision</dt>
                <dd>
                  {typeof detail.evidence_revision === 'number'
                    ? `#${detail.evidence_revision}`
                    : 'Not reported'}
                </dd>
              </div>
              <div>
                <dt>Detail source</dt>
                <dd>{detail.live ? 'Live audit API' : 'History summary only'}</dd>
              </div>
            </dl>

            {(detail.stale || detail.needs_reassessment) && (
              <p role="alert" className="alert-inline">
                Evidence has changed since this event. Reassess prior verdicts before acting on it.
              </p>
            )}

            {detail.reason && (
              <p className="change-note">
                <strong>Recorded reason:</strong> {detail.reason}
              </p>
            )}

            {typeof submitted === 'string' && (
              <div className="section-divider">
                <h3>Submitted recommendation</h3>
                <p style={{ whiteSpace: 'pre-wrap' }}>{submitted}</p>
              </div>
            )}

            {auditedItems.length > 0 && (
              <div className="section-divider">
                <h3>Expense decisions</h3>
                <div className="table-wrap">
                  <table className="detail-table">
                    <thead>
                      <tr>
                        <th>Expense</th>
                        <th>Amount</th>
                        <th>Status</th>
                        <th>Dependencies</th>
                      </tr>
                    </thead>
                    <tbody>
                      {auditedItems.map((item) => (
                        <tr key={item.item}>
                          <td>
                            <strong>
                              {item.item === 'train'
                                ? 'Train fare'
                                : item.item === 'hotel'
                                  ? 'Hotel stay'
                                  : item.item}
                            </strong>
                          </td>
                          <td>{money.format(item.amount)}</td>
                          <td>
                            <span className={'status ' + (item.allowed ? 'supported' : 'insufficient')}>
                              {item.allowed ? 'Allowed' : 'Held'}
                            </span>
                          </td>
                          <td>{item.dependencies.join(', ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {detail.verdicts && detail.verdicts.length > 0 && (
              <div className="section-divider">
                <h3>Claim verdicts ({detail.verdicts.length})</h3>
                {detail.verdicts.map((v, i) => (
                  <article key={v.key ?? i} className="claim">
                    <div className="claim-header">
                      <span className={'status ' + v.status.split(' ')[0]}>{v.status}</span>
                      {v.key && <span className="meta-pill">Rule key: {v.key}</span>}
                    </div>
                    <h4>{v.claim}</h4>
                    <p>{v.reason}</p>
                    {v.citations && v.citations.length > 0 && (
                      <CitationsList citations={v.citations} />
                    )}
                  </article>
                ))}
              </div>
            )}

            {detail.passages_used && detail.passages_used.length > 0 && (
              <div className="section-divider">
                <h3>Passages used</h3>
                <ul>
                  {detail.passages_used.map((p, i) => (
                    <li key={p.id ?? i}>
                      {p.title ?? `Passage #${p.id}`} {p.locator ? `· ${p.locator}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detail.raw_payload && (
              <details className="section-divider">
                <summary>Inspect raw audit payload (JSON)</summary>
                <pre className="json-pre">{JSON.stringify(detail.raw_payload, null, 2)}</pre>
              </details>
            )}

            {!detail.live && detail.message && (
              <p className="muted-note section-divider">{detail.message}</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
