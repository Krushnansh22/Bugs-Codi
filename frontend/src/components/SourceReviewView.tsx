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

const ELIGIBILITY_NOTES: Record<SnapshotStatus, string> = {
  awaiting_review: 'Held out of college question answers until a reviewer approves this snapshot.',
  approved: 'Eligible for college question retrieval and citation checks.',
  superseded: 'Retained for version history and reassessment only; newer snapshot governs.',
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
  const [searchText, setSearchText] = useState('');

  const counts = {
    awaiting_review: overview.snapshots.filter((s) => s.status === 'awaiting_review').length,
    approved: overview.snapshots.filter((s) => s.status === 'approved').length,
    superseded: overview.snapshots.filter((s) => s.status === 'superseded').length,
    all: overview.snapshots.length,
  };

  const term = searchText.trim().toLowerCase();
  const visible = overview.snapshots.filter((s) => {
    if (filter !== 'all' && s.status !== filter) return false;
    if (!term) return true;
    return (
      s.title.toLowerCase().includes(term) ||
      s.source_url.toLowerCase().includes(term) ||
      (s.academic_year ?? '').toLowerCase().includes(term) ||
      s.digest.toLowerCase().includes(term)
    );
  });

  const tabs: Array<{ id: FilterTab; label: string }> = [
    { id: 'awaiting_review', label: `Awaiting review (${counts.awaiting_review})` },
    { id: 'approved', label: `Approved (${counts.approved})` },
    { id: 'superseded', label: `History (${counts.superseded})` },
    { id: 'all', label: `All (${counts.all})` },
  ];

  return (
    <div className="stack">
      <div className="kpi-grid" aria-label="Source library summary">
        <div className="kpi-card">
          <span className="tile-label">Total college snapshots</span>
          <strong>{counts.all}</strong>
          <small>Demo fixtures are excluded</small>
        </div>
        <div className="kpi-card kpi-warn">
          <span className="tile-label">Awaiting review</span>
          <strong>{counts.awaiting_review}</strong>
          <small>New or changed pages needing approval</small>
        </div>
        <div className="kpi-card kpi-ok">
          <span className="tile-label">Approved &amp; eligible</span>
          <strong>{counts.approved}</strong>
          <small>Used for student college answers</small>
        </div>
        <div className="kpi-card">
          <span className="tile-label">Superseded history</span>
          <strong>{counts.superseded}</strong>
          <small>Preserved prior snapshots</small>
        </div>
      </div>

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

            {counts.all > 0 && (
              <div className="filter-search">
                <label htmlFor="snapshot-filter">Filter snapshots</label>
                <input
                  id="snapshot-filter"
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search by title, URL, academic year, or hash…"
                />
              </div>
            )}

            {visible.length === 0 ? (
              <div className="empty-state">
                <p>
                  {term
                    ? `No snapshots match “${searchText}”.`
                    : filter === 'awaiting_review'
                      ? 'No new or changed snapshots are waiting for review.'
                      : filter === 'approved'
                        ? 'No approved college sources yet. Upload an official PDF or import a Pallotti page to get started.'
                        : filter === 'superseded'
                          ? 'No earlier document versions recorded yet.'
                          : 'No college source snapshots indexed yet.'}
                </p>
                {filter === 'awaiting_review' && counts.all > 0 && !term && (
                  <button type="button" onClick={() => setFilter('all')}>
                    Show all {counts.all} source{counts.all === 1 ? '' : 's'}
                  </button>
                )}
                {term && (
                  <button type="button" onClick={() => setSearchText('')}>
                    Clear filter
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
                          <span className="meta-pill">ID #{snap.id}</span>
                          {snap.version !== null && snap.version !== undefined && (
                            <span className="version-pill">Version {snap.version}</span>
                          )}
                          {snap.academic_year && (
                            <span className="year-pill">{snap.academic_year}</span>
                          )}
                          {snap.previous_version_id && (
                            <span className="meta-pill">Replaces #{snap.previous_version_id}</span>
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
                              : 'Add one academic year and a clear official scholarship application URL'
                          }
                          onClick={() => onApprove(snap)}
                        >
                          Approve for chat
                        </button>
                      )}
                    </div>

                    <p className="muted-note eligibility-note">{ELIGIBILITY_NOTES[snap.status]}</p>

                    {snap.portal_url && (
                      <div className="change-note">
                        <strong>Application website</strong>
                        <p><a href={snap.portal_url} target="_blank" rel="noreferrer">{snap.portal_url}</a></p>
                        {snap.review_excerpt && (
                          <details><summary>Read the notice passage</summary><blockquote>{snap.review_excerpt}</blockquote></details>
                        )}
                      </div>
                    )}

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
                            <span>Local upload (no external URL)</span>
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>Capture date</dt>
                        <dd>{snap.capture_date || 'Unknown'}</dd>
                      </div>
                      <div>
                        <dt>Effective date / year</dt>
                        <dd>{snap.effective_date || snap.academic_year || 'Not stated'}</dd>
                      </div>
                      <div>
                        <dt>Content hash (SHA-256)</dt>
                        <dd>
                          <details className="hash-details">
                            <summary>
                              <code>{shortDigest(snap.digest)}</code>
                            </summary>
                            <code className="full-hash">{snap.digest || '—'}</code>
                          </details>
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
              Upload an official scholarship notice with one academic year and the new HTTPS website. Review the extracted destination, then approve it to update student chat.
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
            <h2>Reviewer checklist</h2>
            <ul className="checklist">
              <li>Confirm the application URL belongs to Pallotti or MahaDBT.</li>
              <li>Verify the stated academic year or effective date matches student queries.</li>
              <li>Check whether the content hash changed from a superseded version.</li>
              <li>Approve only official public policies here; keep personal receipts separate.</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
