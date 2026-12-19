import React from 'react';
import type { DocumentRecord, HistoryEntry, InvestigationResult } from '../types';
import { CitationsList } from './SourcesList';

const exampleClaim =
  'All competition travel expenses, including the ₹840 train fare and ₹2,200 hotel bill for event D-26, are automatically reimbursable.';

const money = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const SAMPLE_STAGES = [
  { key: 'start', label: '1. Base rules' },
  { key: 'approval', label: '2. Approval & ticket' },
  { key: 'untrusted', label: '3. Unsigned note' },
  { key: 'hotel', label: '4. Hotel policy & receipt' },
] as const;

const sampleSteps: Record<string, { button: string; explanation: string; whatChanged?: string }> = {
  approval: {
    button: 'Add approval and ticket',
    explanation:
      'Both expenses are held because the amendment requires written event approval. Add written approval for event D-26 and the ₹840 train ticket to see the train fare released.',
    whatChanged: 'Loaded base travel circular and written-approval amendment.',
  },
  untrusted: {
    button: 'Add unsigned note',
    explanation:
      'The ₹840 train fare can now enter a simulated draft. The ₹2,200 hotel bill stays held without an accommodation policy and receipt. Test what happens when an unsigned note claims everything is approved.',
    whatChanged: 'Added written event approval and second-class train ticket for D-26.',
  },
  hotel: {
    button: 'Add hotel policy and receipt',
    explanation:
      'The unsigned note did not verify hotel eligibility, so the hotel stayed held and prior draft decisions were invalidated. Now add the applicable accommodation policy and receipt.',
    whatChanged: 'Added unverified unsigned note — rejected as insufficient evidence.',
  },
};

function currentStageIndex(result: InvestigationResult | null): number {
  if (!result) return -1;
  if (result.next_step === 'approval') return 0;
  if (result.next_step === 'untrusted') return 1;
  if (result.next_step === 'hotel') return 2;
  return 3;
}

interface SampleWorkflowProps {
  result: InvestigationResult | null;
  documents: DocumentRecord[];
  history: HistoryEntry[];
  authorized: boolean;
  busy: boolean;
  onSetAuthorized: (value: boolean) => void;
  onStage: (name: string) => void;
  onPrepareDraft: () => void;
  onSelectAudit: (entry: HistoryEntry) => void;
}

export function SampleWorkflow({
  result,
  documents,
  history,
  authorized,
  busy,
  onSetAuthorized,
  onStage,
  onPrepareDraft,
  onSelectAudit,
}: SampleWorkflowProps) {
  const stageIdx = currentStageIndex(result);
  const demoDocs = documents.filter((d) => d.scope === 'demo');
  const demoHistory = history.filter((h) => h.scope === 'demo');
  const allowedCount = result?.items?.filter((i) => i.allowed).length ?? 0;

  return (
    <div className="layout">
      <div className="stack">
        <section className="card">
          <div className="card-header">
            <h2>The fictional case</h2>
            {result && <span className="meta-pill">Evidence rev #{result.revision}</span>}
          </div>

          <ol className="stepper" aria-label="Sample progress">
            {SAMPLE_STAGES.map((step, i) => {
              const state = i < stageIdx ? 'done' : i === stageIdx ? 'current' : 'upcoming';
              return (
                <li key={step.key} className={`step-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                  <span className="step-dot" aria-hidden="true">
                    {state === 'done' ? '✓' : i + 1}
                  </span>
                  <span>{step.label}</span>
                </li>
              );
            })}
          </ol>

          <blockquote className="case-quote">{exampleClaim}</blockquote>

          {result?.next_step && sampleSteps[result.next_step]?.whatChanged && (
            <p className="change-note" role="status">
              <strong>What changed:</strong> {sampleSteps[result.next_step].whatChanged}
            </p>
          )}
          {result && !result.next_step && (
            <p className="change-note" role="status">
              <strong>What changed:</strong> Added the accommodation amendment and ₹2,200 hotel receipt. Both expenses now meet their evidence rules.
            </p>
          )}

          <p>
            {result
              ? sampleSteps[result.next_step ?? '']?.explanation ??
                'Both expenses are supported by verified evidence. You can authorize a simulated draft.'
              : 'Start with the base travel policy and an amendment requiring written event approval. No API key is needed.'}
          </p>

          <div className="actions">
            {!result && (
              <button className="primary" disabled={busy} onClick={() => onStage('restart')}>
                Start sample
              </button>
            )}
            {result?.next_step && (
              <button className="primary" disabled={busy} onClick={() => onStage(result.next_step!)}>
                {sampleSteps[result.next_step].button}
              </button>
            )}
            {result && (
              <button type="button" disabled={busy} onClick={() => onStage('restart')}>
                Restart sample
              </button>
            )}
          </div>
          {busy && (
            <p role="status" className="working-text">
              Updating sample evidence and re-checking claims…
            </p>
          )}
        </section>

        {result && (
          <section className="card" aria-label="Claim review">
            <h2>Claim review</h2>
            {result.stale && (
              <div role="alert" className="alert-box">
                <p>The evidence changed after this investigation. Re-run it before preparing a draft.</p>
                <button type="button" disabled={busy} onClick={() => onStage('recheck')}>
                  Re-check claims now
                </button>
              </div>
            )}
            {result.verdicts.map((v, i) => (
              <article key={v.key ?? i} className="claim">
                <div className="claim-header">
                  <span className={'status ' + v.status.split(' ')[0]}>{v.status}</span>
                </div>
                <h3>{v.claim}</h3>
                <p>{v.reason}</p>
                <CitationsList citations={v.citations} />
              </article>
            ))}
          </section>
        )}
      </div>

      <aside className="stack">
        {result && (
          <section className="card" aria-label="Expense decisions">
            <h2>Expense decisions</h2>
            <p>
              {allowedCount > 0
                ? `${allowedCount} of ${result.items?.length ?? 0} verified expense${allowedCount === 1 ? '' : 's'} can enter a simulated draft.`
                : 'Hold the draft until written event approval and the required expense evidence are available.'}
            </p>
            <ul className="expenses">
              {(result.items ?? []).map((item) => (
                <li key={item.item}>
                  <strong>{item.item === 'train' ? 'Train fare' : 'Hotel'}</strong>
                  <span>{money.format(item.amount)}</span>
                  <span className={'status ' + (item.allowed ? 'supported' : 'insufficient')}>
                    {item.allowed ? 'Allowed' : 'Held'}
                  </span>
                  {item.next_steps && item.next_steps.length > 0 && (
                    <small className="expense-step">
                      <strong>Why held / next step:</strong> {item.next_steps.join(' ')}
                    </small>
                  )}
                  {item.allowed && (
                    <small className="expense-step supported-note">
                      Dependencies satisfied: {item.dependencies.join(', ')}.
                    </small>
                  )}
                </li>
              ))}
            </ul>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={authorized}
                disabled={allowedCount === 0}
                onChange={(e) => onSetAuthorized(e.target.checked)}
              />{' '}
              I authorize this simulated draft
            </label>
            <button
              className="primary"
              disabled={busy || !authorized || allowedCount === 0}
              onClick={onPrepareDraft}
            >
              Prepare draft
            </button>
            {allowedCount === 0 && (
              <small className="muted-note">
                At least one item must be Allowed before a draft can be prepared.
              </small>
            )}
          </section>
        )}

        <section className="card">
          <h2>Sample evidence library</h2>
          <p className="muted-note">Fictional fixtures used only for this walkthrough. Separate from real college sources.</p>
          {demoDocs.length ? (
            <ul>
              {demoDocs.map((d) => (
                <li key={d.id}>{d.title}</li>
              ))}
            </ul>
          ) : (
            <p className="muted-note">Start the sample to load the fictional circulars.</p>
          )}
        </section>

        <section className="card">
          <h2>Audit history</h2>
          {demoHistory.length ? (
            <ul className="audit-list">
              {demoHistory.map((entry) => (
                <li key={entry.id}>
                  <button type="button" className="audit-btn" onClick={() => onSelectAudit(entry)}>
                    <span>
                      <strong>#{entry.id}</strong> · {entry.kind}
                    </span>
                    <small>{entry.added} UTC</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted-note">No sample audit events yet.</p>
          )}
        </section>
      </aside>
    </div>
  );
}
