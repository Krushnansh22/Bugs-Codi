import React, { useState } from 'react';
import { shortDigest } from '../api';
import type { SnapshotStatus, SourceSnapshot, SourcesOverview } from '../types';

type FilterTab = 'awaiting_review' | 'approved' | 'superseded' | 'all';

const STATUS_LABELS: Record<SnapshotStatus, string> = {
  awaiting_review: 'Awaiting review',
  approved: 'Approved',
  superseded: 'Superseded',
};

const STATUS_CLASS: Record<SnapshotStatus, string> = {
  awaiting_review: 'insufficient',
  approved: 'supported',
  superseded: 'neutral',
};

interface SourceReviewViewProps {
  overview: SourcesOverview;
  busy: boolean;
  importUrl: string;
  onChangeImportUrl: (val: string) => void;
  onImportPage: (url: string) => void;
  onUploadFile: (form: HTMLFormElement) => void;
  onApprove: (snapshot: SourceSnapshot) => void;
  onRefresh: () => void;
}

export function SourceReviewView({
  overview,
  busy,
  importUrl,
  onChangeImportUrl,
  onImportPage,
  onUploadFile,
  onApprove,
  onRefresh,
}: SourceReviewViewProps) {
  const [filter, setFilter] = useState<FilterTab>('awaiting_review');

  const counts = {
    awaiting_review: overview.snapshots.filter((s) => s.status === 'awaiting_review').length,
    approved: overview.snapshots.filter((s) => s.status === 'approved').length,
    superseded: overview.snapshots.filter((s) => s.status === 'superseded').length,
    all: overview.snapshots.length,
  };

  // Default to showing 'all' if awaiting_review is empty on a fallback view? Keep user-selected tab explicit.
  const visible =
    filter === 'all'
      ? overview.snapshots
      : overview.snapshots.filter((s) => s.status === filter);

  const tabs: Array<{ id: FilterTab; label: string }> = [
    { id: 'awaiting_review', label: `Awaiting review (${counts.awaiting_review})` },
    { id: 'approved', label: `Approved (${counts.approved})` },
    { id: 'superseded', label: `History (${counts.superseded})` },
    { id: 'all', label: `All (${counts.all})` },
  ];

  return (
    <div className="layout">
      <div className="stack">
        <section className="card">
          <div className="card-header">
            <h2>Source version review</h2>
            <button type="button" disabled={busy} onClick={onRefresh}>
              Refresh sources
            </button>
          </div>
          <p className="muted-note">
            Inspect newly captured or changed official documents before approving them for student answers. Case receipts stay separate from the public college index.
          </p>

          {!overview.live && (
            <p className="alert-inline" role="status">
              {overview.message ??
                'Backend review API (/api/sources) is not connected yet. Showing indexed college documents from /api/documents.'}
            </p>
          )}

          <div className="tab-row" role="tablist" aria-label="Filter snapshots by review status">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                className={filter === tab.id ? 'tab-btn active' : 'tab-btn'}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {visible.length === 0 ? (
            <div className="empty-state">
              <p>
                {filter === 'awaiting_review'
                  ? 'No new or changed snapshots are waiting for review.'
                  : filter === 'approved'
                    ? 'No approved college sources yet. Upload an official PDF or import a Pallotti page to get started.'
                    : filter === 'superseded'
                      ? 'No earlier document versions recorded yet.'
                      : 'No college source snapshots indexed yet.'}
              </p>
              {filter === 'awaiting_review' && counts.all > 0 && (
                <button type="button" onClick={() => setFilter('all')}>
                  Show all {counts.all} source{counts.all === 1 ? '' : 's'}
                </button>
              )}
            </div>
          ) : (
            <div className="snapshot-list">
              {visible.map((snap) => (
                <article key={snap.id} className="snapshot-card">
                  <div className="snapshot-head">
                    <div>
                      <h3>{snap.title}</h3>
                      <div className="badge-row">
                        <span className={'status ' + STATUS_CLASS[snap.status]}>
                          {STATUS_LABELS[snap.status]}
                        </span>
                        {snap.version !== null && snap.version !== undefined && (
                          <span className="version-pill">Version {snap.version}</span>
                        )}
                        {snap.academic_year && (
                          <span className="year-pill">{snap.academic_year}</span>
                        )}
                        {snap.previous_version_id && (
                          <span className="meta-pill">
                            Replaces #{snap.previous_version_id}
                          </span>
                        )}
                      </div>
                    </div>
                    {snap.status === 'awaiting_review' && (
                      <button
                        type="button"
                        className="primary"
                        disabled={busy || !snap.review_supported}
                        title={
                          snap.review_supported
                            ? 'Approve this snapshot for student college questions'
                            : 'Connect /api/sources/{id}/approve to enable snapshot approval'
                        }
                        onClick={() => onApprove(snap)}
                      >
                        Approve snapshot
                      </button>
                    )}
                  </div>

                  {snap.change_summary && (
                    <p className="change-note">
                      <strong>What changed:</strong> {snap.change_summary}
                    </p>
                  )}

                  <dl className="meta-grid">
                    <div>
                      <dt>Source URL</dt>
                      <dd>
                        {snap.source_url ? (
                          <a href={snap.source_url} target="_blank" rel="noreferrer">
                            {snap.source_url} ↗
                          </a>
                        ) : (
                          <span>Local upload</span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Capture date</dt>
                      <dd>{snap.capture_date || 'Unknown'}</dd>
                    </div>
                    <div>
                      <dt>Effective date</dt>
                      <dd>{snap.effective_date || snap.academic_year || 'Not stated'}</dd>
                    </div>
                    <div>
                      <dt>Content hash</dt>
                      <dd>
                        <code title={snap.digest}>{shortDigest(snap.digest)}</code>
                      </dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      <aside className="stack">
        <section className="card">
          <h2>Add an official source</h2>
          <p className="muted-note">
            Upload a downloaded Pallotti PDF for page-level citations, or import a public web page.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onUploadFile(e.currentTarget);
            }}
          >
            <label htmlFor="source-file">Upload PDF, text, or Markdown</label>
            <input id="source-file" type="file" name="file" accept=".pdf,.txt,.md" required />
            <button className="primary" disabled={busy}>
              Upload document
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onImportPage(importUrl);
            }}
          >
            <label htmlFor="source-url">Official Pallotti URL</label>
            <input
              id="source-url"
              type="url"
              value={importUrl}
              onChange={(e) => onChangeImportUrl(e.target.value)}
              placeholder="https://stvincentngp.edu.in/hostels"
              required
            />
            <button disabled={busy}>Import with Olostep</button>
          </form>
        </section>

        <section className="card">
          <h2>Review checklist</h2>
          <ul className="checklist">
            <li>Verify the URL belongs to <code>stvincentngp.edu.in</code>.</li>
            <li>Check the stated academic year or effective date.</li>
            <li>Compare against any superseded snapshot before approving.</li>
            <li>Keep personal receipts out of the public college index.</li>
          </ul>
        </section>
      </aside>
    </div>
  );
}
