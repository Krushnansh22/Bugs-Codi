import React from 'react';
import type { ProvidersStatus, SourcesOverview } from '../types';

interface StatusStripProps {
  providersStatus: ProvidersStatus;
  sourcesOverview: SourcesOverview;
  onOpenSources: () => void;
  onRefreshStatus: () => void;
  busy: boolean;
}

export function StatusStrip({
  providersStatus,
  sourcesOverview,
  onOpenSources,
  onRefreshStatus,
  busy,
}: StatusStripProps) {
  const awaitingCount = sourcesOverview.snapshots.filter((s) => s.status === 'awaiting_review').length;
  const approvedCount = sourcesOverview.snapshots.filter((s) => s.status === 'approved').length;
  const configuredModels = providersStatus.providers.filter((p) => p.id !== 'olostep' && p.configured);
  const olostep = providersStatus.providers.find((p) => p.id === 'olostep');

  return (
    <section className="status-strip" aria-label="Workspace status">
      <div className="status-row">
        <div className="status-pills">
          <span className="status-chip chip-ok">
            <span className="dot" aria-hidden="true" />
            Directory &amp; sample ready offline
          </span>

          {providersStatus.live ? (
            <span
              className={'status-chip ' + (configuredModels.length > 0 ? 'chip-ok' : 'chip-warn')}
            >
              <span className="dot" aria-hidden="true" />
              {configuredModels.length > 0
                ? `AI ready: ${configuredModels.map((p) => p.label).join(', ')}`
                : 'No AI model configured'}
            </span>
          ) : (
            <span className="status-chip chip-muted">
              <span className="dot" aria-hidden="true" />
              Provider status unavailable
            </span>
          )}

          {providersStatus.live && olostep && (
            <span className={'status-chip ' + (olostep.configured ? 'chip-ok' : 'chip-muted')}>
              <span className="dot" aria-hidden="true" />
              {olostep.configured ? 'Web search ready' : 'Web search needs key'}
            </span>
          )}

          <button
            type="button"
            className={'status-chip chip-button ' + (awaitingCount > 0 ? 'chip-warn' : 'chip-muted')}
            onClick={onOpenSources}
          >
            <span className="dot" aria-hidden="true" />
            {approvedCount} approved · {awaitingCount} awaiting review
          </button>
        </div>

        <details className="status-details">
          <summary>Setup &amp; status details</summary>
          <div className="status-drawer">
            <p className="muted-note">
              You can use <strong>Ask about Pallotti</strong> (official directory) and{' '}
              <strong>Try a sample</strong> without any API keys. Credentials stay on the server and are never shown here.
            </p>
            {providersStatus.message && <p className="muted-note">{providersStatus.message}</p>}
            <ul className="provider-list">
              {providersStatus.providers.map((p) => (
                <li key={p.id}>
                  <div className="provider-head">
                    <strong>{p.label}</strong>
                    <span
                      className={
                        'status ' +
                        (providersStatus.live
                          ? p.configured
                            ? 'supported'
                            : 'insufficient'
                          : 'neutral')
                      }
                    >
                      {providersStatus.live
                        ? p.configured
                          ? 'Configured'
                          : 'Not configured'
                        : 'Status unknown'}
                    </span>
                  </div>
                  {p.model && <small>Model: {p.model}</small>}
                  {p.local && <small>Local inference — keeps sensitive documents on this device.</small>}
                  {(!p.configured || !providersStatus.live) && p.hint && (
                    <small className="recovery-hint">How to enable: {p.hint}</small>
                  )}
                  {p.note && <small>{p.note}</small>}
                </li>
              ))}
            </ul>
            <div className="status-actions">
              <button type="button" disabled={busy} onClick={onRefreshStatus}>
                Refresh status
              </button>
              <button type="button" onClick={onOpenSources}>
                Review evidence sources
              </button>
            </div>
          </div>
        </details>
      </div>
    </section>
  );
}
