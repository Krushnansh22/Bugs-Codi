import React, { useEffect, useRef } from 'react';
import type { AuditDetail } from '../types';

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
          <h2 id="audit-dialog-title">
            {detail ? `Audit event #${detail.id}` : 'Loading audit detail…'}
          </h2>
          <button ref={closeBtnRef} type="button" onClick={onClose} aria-label="Close audit detail">
            Close
          </button>
        </div>

        {loading && <p role="status">Fetching audit event details…</p>}

        {detail && !loading && (
          <>
            <dl className="meta-grid">
              <div>
                <dt>Kind</dt>
                <dd>{detail.kind}</dd>
              </div>
              <div>
                <dt>Scope</dt>
                <dd>{detail.scope}</dd>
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
            </dl>

            {(detail.stale || detail.needs_reassessment) && (
              <p role="alert" className="alert-inline">
                Evidence has changed since this event. Reassess prior verdicts before acting on it.
              </p>
            )}

            {detail.reason && (
              <p>
                <strong>Reason:</strong> {detail.reason}
              </p>
            )}

            {detail.items && detail.items.length > 0 && (
              <div className="section-divider">
                <h3>Expense decisions</h3>
                <ul className="expenses">
                  {detail.items.map((item) => (
                    <li key={item.item}>
                      <strong>{item.item === 'train' ? 'Train fare' : item.item === 'hotel' ? 'Hotel' : item.item}</strong>
                      <span>{money.format(item.amount)}</span>
                      <span className={'status ' + (item.allowed ? 'supported' : 'insufficient')}>
                        {item.allowed ? 'Allowed' : 'Held'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detail.verdicts && detail.verdicts.length > 0 && (
              <div className="section-divider">
                <h3>Claim verdicts ({detail.verdicts.length})</h3>
                {detail.verdicts.map((v, i) => (
                  <article key={v.key ?? i} className="claim">
                    <span className={'status ' + v.status.split(' ')[0]}>{v.status}</span>
                    <h4>{v.claim}</h4>
                    <p>{v.reason}</p>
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

            {!detail.live && detail.message && (
              <p className="muted-note section-divider">{detail.message}</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
