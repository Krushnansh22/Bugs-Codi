import React from 'react';
import { KNOWN_ACADEMIC_YEARS } from '../api';
import type { CollegeAnswerResponse, GapAction } from '../types';
import { CitationsList, SourcesList } from './SourcesList';

const QUICK_QUESTIONS = [
  { label: 'On-campus hostels', query: 'Does the college have on-campus hostels?' },
  { label: 'Conference travel', query: 'What does the policy say about conference train fare reimbursement?' },
  { label: 'Attendance & exams', query: 'Where are the 2026–27 attendance and examination regulations?' },
  { label: 'Fees & disclosures', query: 'Where can I check published fee structures?' },
  { label: 'Placements & internships', query: 'Who manages internships and placements?' },
  { label: 'Grievance cell', query: 'How do I reach the Grievance Redressal Cell or Accounts?' },
];

const COVERAGE_ITEMS = [
  { topic: 'Academic regulations', status: 'Covered', note: '2026–27 UG/PG ordinances & library rules' },
  { topic: 'Student R&D travel', status: 'Covered', note: '2025–26 second-class conference rail fare clause' },
  { topic: 'Admissions & fees', status: 'Guide', note: 'Official mandatory disclosure links (no personal amounts)' },
  { topic: 'Hostels & placements', status: 'Covered', note: 'Room types, CDC overview & campus facilities' },
];

interface QuestionsWorkflowProps {
  question: string;
  academicYear: string;
  answerResult: CollegeAnswerResponse | null;
  busy: boolean;
  onChangeQuestion: (val: string) => void;
  onChangeAcademicYear: (val: string) => void;
  onAsk: (overrideQuery?: string, overrideYear?: string) => void;
  onBrowseAll: () => void;
}

export function QuestionsWorkflow({
  question,
  academicYear,
  answerResult,
  busy,
  onChangeQuestion,
  onChangeAcademicYear,
  onAsk,
  onBrowseAll,
}: QuestionsWorkflowProps) {
  const yearInputRef = React.useRef<HTMLSelectElement>(null);
  const gapActions = answerResult?.next_steps?.filter(({ kind }) => kind === 'select_year' || kind === 'browse_topics') ?? [];

  function handleGapAction(action: GapAction) {
    if (action.kind === 'select_year') {
      if (action.year) {
        onChangeAcademicYear(action.year);
        if (question.trim()) onAsk(question, action.year);
      }
      yearInputRef.current?.focus();
    } else if (action.kind === 'browse_topics') {
      onBrowseAll();
    }
  }

  return (
    <div className="layout">
      <div className="stack">
        <section className="card">
          <div className="card-header">
            <h2>Ask about Pallotti</h2>
            <span className="status supported">Offline directory ready</span>
          </div>
          <p className="muted-note">
            Ask a natural-language question and filter by academic year. TruthEngine checks the built-in official directory and approved evidence library first.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onAsk();
            }}
          >
            <div className="question-controls">
              <div className="question-field">
                <label htmlFor="question">What would you like to know?</label>
                <input
                  id="question"
                  value={question}
                  maxLength={240}
                  onChange={(e) => onChangeQuestion(e.target.value)}
                  placeholder="Does the college have on-campus hostels?"
                  required
                />
              </div>
              <div className="year-field">
                <label htmlFor="academic-year">Academic year</label>
                <select
                  ref={yearInputRef}
                  id="academic-year"
                  value={academicYear}
                  onChange={(e) => onChangeAcademicYear(e.target.value)}
                >
                  <option value="">Any year</option>
                  {KNOWN_ACADEMIC_YEARS.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="actions">
              <button className="primary" disabled={busy}>
                Find answer &amp; sources
              </button>
              <button type="button" disabled={busy} onClick={onBrowseAll}>
                Browse all 8 topics
              </button>
            </div>
          </form>

          <div className="chip-row" role="group" aria-label="Example questions">
            {QUICK_QUESTIONS.map((item) => (
              <button
                key={item.label}
                type="button"
                className="suggestion-chip"
                disabled={busy}
                onClick={() => {
                  onChangeQuestion(item.query);
                  onAsk(item.query, academicYear);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          {busy && (
            <p role="status" className="working-text">
              Searching official Pallotti sources and indexed passages…
            </p>
          )}
        </section>

        {answerResult && (
          <section className="card" aria-label="Question result">
            <div className="result-header">
              <span
                className={
                  'status ' +
                  (answerResult.mode === 'gap'
                    ? 'insufficient'
                    : answerResult.mode === 'answer'
                      ? 'supported'
                      : 'neutral')
                }
              >
                {answerResult.mode === 'gap'
                  ? 'Evidence gap'
                  : answerResult.mode === 'answer'
                    ? 'Cited answer'
                    : 'Official directory'}
              </span>

              {answerResult.academic_year ? (
                <span className="year-pill">Academic year {answerResult.academic_year}</span>
              ) : (
                <span className="meta-pill">Year not specified</span>
              )}

              <span className="meta-pill">
                {answerResult.topics.length} topic{answerResult.topics.length === 1 ? '' : 's'} ·{' '}
                {answerResult.passages.length} passage{answerResult.passages.length === 1 ? '' : 's'}
              </span>

              {typeof answerResult.evidence_revision === 'number' && (
                <span className="meta-pill">Evidence rev #{answerResult.evidence_revision}</span>
              )}
            </div>

            <h2 className="result-heading">
              {answerResult.query ? answerResult.query : 'All official Pallotti topics'}
            </h2>

            {answerResult.mode === 'gap' ? (
              <div className="gap-box" role="status">
                <p>
                  <strong>{answerResult.answer}</strong>
                </p>
                {answerResult.gap_reason && <p>{answerResult.gap_reason}</p>}
                {answerResult.available_years && answerResult.available_years.length > 0 && (
                  <p className="muted-note">
                    Switch to an available year:{' '}
                    {answerResult.available_years.map((yr) => (
                      <button
                        key={yr}
                        type="button"
                        className="inline-link-btn"
                        disabled={busy}
                        onClick={() => {
                          onChangeAcademicYear(yr);
                          onAsk(answerResult.query, yr);
                        }}
                      >
                        {yr}
                      </button>
                    ))}
                  </p>
                )}
                {gapActions.length > 0 && (
                  <div className="gap-actions">
                    {gapActions.map((action) => (
                      <div key={action.kind} className="gap-action-card">
                        <button type="button" disabled={busy} onClick={() => handleGapAction(action)}>
                          {action.label}
                        </button>
                        {action.description && <small>{action.description}</small>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="answer-box">
                  <p className="answer-text">{answerResult.answer}</p>
                </div>
                {answerResult.next_steps && answerResult.next_steps.length > 0 && (
                  <div className="inline-tip">
                    <span>{answerResult.next_steps[0].description}</span>
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={() => yearInputRef.current?.focus()}
                    >
                      Choose year
                    </button>
                  </div>
                )}
              </>
            )}

            {answerResult.citations.length > 0 && answerResult.mode === 'answer' ? (
              <div className="section-divider">
                <h3>Supporting evidence &amp; direct links</h3>
                <CitationsList citations={answerResult.citations} defaultOpen />
              </div>
            ) : answerResult.topics.length > 0 || answerResult.passages.length > 0 ? (
              <div className="section-divider">
                <h3>Official sources &amp; matched excerpts</h3>
                <SourcesList topics={answerResult.topics} passages={answerResult.passages} />
              </div>
            ) : null}
          </section>
        )}
      </div>

      <aside className="stack">
        <section className="card">
          <h2>Built-in source coverage</h2>
          <ul className="coverage-list">
            {COVERAGE_ITEMS.map((item) => (
              <li key={item.topic}>
                <div className="coverage-head">
                  <strong>{item.topic}</strong>
                  <span
                    className={
                      'status ' +
                      (item.status === 'Covered'
                        ? 'supported'
                        : 'neutral')
                    }
                  >
                    {item.status}
                  </span>
                </div>
                <small>{item.note}</small>
              </li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}
