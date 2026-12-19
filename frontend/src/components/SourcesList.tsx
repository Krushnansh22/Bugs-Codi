import React from 'react';
import type { Citation, Passage, Topic } from '../types';

export function CitationsList({ citations }: { citations: Citation[] }) {
  if (!citations.length) return null;
  return (
    <div className="citations-block">
      {citations.map((c, idx) => (
        <details key={c.id ? `p-${c.id}-${idx}` : `c-${c.title}-${idx}`} className="citation-item">
          <summary>
            <span>
              {c.title} · {c.locator}
            </span>
            {c.academic_year && <span className="year-pill">{c.academic_year}</span>}
            {c.document_version && <span className="version-pill">v{c.document_version}</span>}
          </summary>
          <blockquote>{c.quote || c.body}</blockquote>
          {c.source && (
            <a href={c.source} target="_blank" rel="noreferrer">
              Open official source ↗
            </a>
          )}
        </details>
      ))}
    </div>
  );
}

export function SourcesList({ topics, passages }: { topics: Topic[]; passages: Passage[] }) {
  return (
    <>
      {topics.map((topic) => (
        <article className="claim" key={topic.topic}>
          <div className="claim-header">
            <h3>{topic.topic}</h3>
            {topic.academic_year && <span className="year-pill">{topic.academic_year}</span>}
          </div>
          <p>{topic.summary}</p>
          <a href={topic.source} target="_blank" rel="noreferrer">
            Read the official source ↗
          </a>
        </article>
      ))}
      {passages.length > 0 && (
        <details open className="passages-group">
          <summary>Passages from your evidence library ({passages.length})</summary>
          {passages.map((p) => (
            <details key={p.id} className="citation-item">
              <summary>
                <span>
                  {p.title} · {p.locator}
                </span>
                {p.academic_year && <span className="year-pill">{p.academic_year}</span>}
              </summary>
              <blockquote>{p.body}</blockquote>
              {p.source && (
                <a href={p.source} target="_blank" rel="noreferrer">
                  Open source ↗
                </a>
              )}
            </details>
          ))}
        </details>
      )}
    </>
  );
}
