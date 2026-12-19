import React from 'react';
import type { HistoryEntry, ProvidersStatus, SourcesOverview } from '../types';
import {
  ActivityIcon,
  ChevronRightIcon,
  CpuIcon,
  DatabaseIcon,
  RefreshIcon,
  ShieldCheckIcon,
} from './Icons';

interface StatusStripProps {
  providersStatus: ProvidersStatus;
  sourcesOverview: SourcesOverview;
  history: HistoryEntry[];
  onOpenSources: () => void;
  onRefreshStatus: () => void;
  onSelectAudit?: (entry: HistoryEntry) => void;
  busy: boolean;
}

export function StatusStrip({
  providersStatus,
  sourcesOverview,
  history,
  onOpenSources,
  onRefreshStatus,
  onSelectAudit,
  busy,
}: StatusStripProps) {
  const awaitingCount = sourcesOverview.snapshots.filter((s) => s.status === 'awaiting_review').length;
  const approvedCount = sourcesOverview.snapshots.filter((s) => s.status === 'approved').length;
  const supersededCount = sourcesOverview.snapshots.filter((s) => s.status === 'superseded').length;
  const configuredModels = providersStatus.providers.filter((p) => p.id !== 'olostep' && p.configured);
  const olostep = providersStatus.providers.find((p) => p.id === 'olostep');
  const latestEvent = history[0] ?? null;

  return (
    <section className="status-strip" aria-label="Workspace status">
      <div className="status-summary-grid">
        <div className="status-tile tile-ok">
          <div className="tile-head">
            <span className="tile-icon icon-emerald">
              <ShieldCheckIcon size={14} />
            </span>
            <span className="tile-label">Offline workspace</span>
          </div>
          <strong className="tile-value">Ready without keys</strong>
          <small>College directory &amp; sample run locally</small>
        </div>

        <div
          className={
            'status-tile ' +
            (providersStatus.live
              ? configuredModels.length > 0
                ? 'tile-ok'
                : 'tile-warn'
              : 'tile-muted')
          }
        >
          <div className="tile-head">
            <span className="tile-icon icon-navy">
              <CpuIcon size={14} />
            </span>
            <span className="tile-label">AI verification models</span>
          </div>
          <strong className="tile-value">
            {providersStatus.live
              ? configuredModels.length > 0
                ? `${configuredModels.length} configured (${configuredModels.map((p) => p.label).join(', ')})`
                : 'None configured'
              : 'Status endpoint pending'}
          </strong>
          <small>
            {providersStatus.live && olostep
              ? olostep.configured
                ? 'Olostep web search: ready'
                : 'Olostep needs OLOSTEP_API_KEY'
              : 'Connect /api/providers/status for live checks'}
          </small>
        </div>

        <button
          type="button"
          className={'status-tile status-tile-btn ' + (awaitingCount > 0 ? 'tile-warn' : 'tile-neutral')}
          onClick={onOpenSources}
        >
          <div className="tile-head">
            <span className="tile-icon icon-amber">
              <DatabaseIcon size={14} />
            </span>
            <span className="tile-label">Evidence library</span>
            <ChevronRightIcon size={14} className="tile-chevron" />
          </div>
          <strong className="tile-value">
            {approvedCount} approved · {awaitingCount} awaiting
          </strong>
          <small>
            {supersededCount > 0
              ? `${supersededCount} superseded version${supersededCount === 1 ? '' : 's'} · `
              : ''}
            Open source review
          </small>
        </button>

        <div className="status-tile tile-neutral">
          <div className="tile-head">
            <span className="tile-icon icon-slate">
              <ActivityIcon size={14} />
            </span>
            <span className="tile-label">Latest audit event</span>
          </div>
          {latestEvent ? (
            <>
              <strong className="tile-value">
                #{latestEvent.id} · {latestEvent.kind}
              </strong>
              <small>
                {latestEvent.scope} · {latestEvent.added} UTC
                {onSelectAudit && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={() => onSelectAudit(latestEvent)}
                    >
                      Inspect
                    </button>
                  </>
                )}
              </small>
            </>
          ) : (
            <>
              <strong className="tile-value">No events yet</strong>
              <small>Run a sample step to start the audit log</small>
            </>
          )}
        </div>
      </div>

      <details className="status-details">
        <summary>Provider configuration, evidence notes &amp; recovery instructions</summary>
        <div className="status-drawer">
          <p className="muted-note">
            You can use <strong>Ask about Pallotti</strong> (built-in directory) and{' '}
            <strong>Try a sample</strong> without any API keys. Server credentials stay in{' '}
            <code>.env</code> and are never returned to the browser.
          </p>
          {providersStatus.message && <p className="alert-inline">{providersStatus.message}</p>}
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
                <div className="provider-meta">
                  <span className="meta-pill">{p.local ? 'Local / Private' : 'Cloud / External'}</span>
                  {p.model && <span className="meta-pill mono">{p.model}</span>}
                </div>
                {p.local && (
                  <small>Recommended for sensitive student receipts and internal college records.</small>
                )}
                {(!p.configured || !providersStatus.live) && p.hint && (
                  <small className="recovery-hint">
                    <strong>How to enable:</strong> {p.hint}
                  </small>
                )}
                {p.note && <small>{p.note}</small>}
              </li>
            ))}
          </ul>
          <div className="status-actions">
            <button type="button" className="btn-subtle" disabled={busy} onClick={onRefreshStatus}>
              <RefreshIcon size={14} />
              <span>Refresh status &amp; counts</span>
            </button>
            <button type="button" className="btn-subtle" onClick={onOpenSources}>
              <DatabaseIcon size={14} />
              <span>Review evidence sources</span>
            </button>
          </div>
        </div>
      </details>
    </section>
  );
}
