import React from 'react';
import type { Citation, Passage, Topic } from '../types';

function hostOf(url?: string): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export function CitationsList({
  citations,
  defaultOpen = false,
}: {
  citations: Citation[];
  defaultOpen?: boolean;
}) {
  if (!citations.length) return null;
  return (
    <div className="citations-block">
      {citations.map((c, idx) => {
        const host = hostOf(c.source);
        return (
          <details
            key={c.id ? `p-${c.id}-${idx}` : `c-${c.title}-${idx}`}
            className="citation-item"
            open={defaultOpen}
          >
            <summary>
              <span>
                {c.title}{c.locator && ` · ${c.locator}`}
              </span>
              {c.academic_year && <span className="year-pill">{c.academic_year}</span>}
              {c.document_version && <span className="version-pill">v{c.document_version}</span>}
              {host && <span className="meta-pill">{host}</span>}
            </summary>
            <blockquote>{c.quote || c.body}</blockquote>
            {c.source && (
              <div className="citation-footer">
                <a href={c.source} target="_blank" rel="noreferrer">
                  {c.source.startsWith('/api/demo/claims/attachments/') ? 'Download submitted PDF' : 'Open source ↗'}
                </a>

              </div>
            )}
          </details>
        );
      })}
    </div>
  );
}

export function SourcesList({ topics, passages }: { topics: Topic[]; passages: Passage[] }) {
  return (
    <>
      {topics.map((topic) => {
        const host = hostOf(topic.source);
        return (
          <article className="claim source-entry" key={topic.topic}>
            <div className="claim-header">
              <h3>{topic.topic}</h3>
              <div className="badge-row">
                {topic.academic_year && <span className="year-pill">{topic.academic_year}</span>}
                {host && <span className="meta-pill">{host}</span>}
              </div>
            </div>
            <p>{topic.summary}</p>
            {topic.terms && topic.terms.length > 0 && (
              <div className="term-row" aria-label="Related keywords">
                {topic.terms.slice(0, 6).map((term) => (
                  <span key={term} className="term-chip">
                    {term}
                  </span>
                ))}
              </div>
            )}
            <a href={topic.source} target="_blank" rel="noreferrer">
              Read the official source ↗
            </a>
          </article>
        );
      })}
      {passages.length > 0 && (
        <details open className="passages-group">
          <summary>Passages from your evidence library ({passages.length})</summary>
          {passages.map((p) => (
            <details key={p.id} className="citation-item" open>
              <summary>
                <span>
                  {p.title} · {p.locator}
                </span>
                {p.academic_year && <span className="year-pill">{p.academic_year}</span>}
                {p.document_version && <span className="version-pill">v{p.document_version}</span>}
              </summary>
              <blockquote>{p.body}</blockquote>
              <div className="citation-footer">
                {p.source ? (
                  <a href={p.source} target="_blank" rel="noreferrer">
                    Open source ↗
                  </a>
                ) : (
                  <small>Local uploaded document</small>
                )}
                <small>Passage ID #{p.id}</small>
              </div>
            </details>
          ))}
        </details>
      )}
    </>
  );
}
