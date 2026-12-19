import React from 'react';
import { safeJsonParse, shortDigest } from '../api';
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
  { key: 'start', label: '1. Base rules', sub: 'Travel circular & amendment' },
  { key: 'approval', label: '2. Approval & ticket', sub: 'Written approval + ₹840 ticket' },
  { key: 'untrusted', label: '3. Unsigned note', sub: 'Unverified note rejected' },
  { key: 'hotel', label: '4. Hotel proof', sub: 'Policy + ₹2,200 receipt' },
] as const;

const DEPENDENCY_LABELS: Record<string, string> = {
  approval: 'Written event approval (D-26)',
  train: 'Second-class train fare rule & ₹840 ticket',
  hotel: 'Accommodation policy & ₹2,200 hotel receipt',
};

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
  const verdictStatusByKey = new Map(
    (result?.verdicts ?? []).map((v) => [v.key ?? '', v.status]),
  );

  return (
    <div className="layout">
      <div className="stack">
        <section className="card">
          <div className="card-header">
            <h2>The fictional case (Event D-26)</h2>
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
                  <div className="step-copy">
                    <strong>{step.label}</strong>
                    <small>{step.sub}</small>
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="case-claim-box">
            <span className="tile-label">Claim under review</span>
            <blockquote className="case-quote">{exampleClaim}</blockquote>
          </div>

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
            <div className="card-header">
              <h2>Claim review ({result.verdicts.length} atomic claims)</h2>
              <span className="meta-pill">Investigation #{result.id}</span>
            </div>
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
                  {v.key && <span className="meta-pill">Rule key: {v.key}</span>}
                </div>
                <h3>{v.claim}</h3>
                <p>{v.reason}</p>
                <CitationsList citations={v.citations} defaultOpen={v.status !== 'supported'} />
              </article>
            ))}
          </section>
        )}
      </div>

      <aside className="stack">
        {result && (
          <section className="card" aria-label="Expense decisions">
            <div className="card-header">
              <h2>Expense decisions</h2>
              <span className={'status ' + (allowedCount > 0 ? 'supported' : 'insufficient')}>
                {allowedCount} / {result.items?.length ?? 0} allowed
              </span>
            </div>
            <p className="muted-note">
              {allowedCount > 0
                ? 'Verified expenses below can enter a simulated draft. Held items wait until every dependency is satisfied.'
                : 'Hold the draft until written event approval and the required expense evidence are available.'}
            </p>

            <div className="expense-matrix">
              {(result.items ?? []).map((item) => (
                <div key={item.item} className={'expense-card ' + (item.allowed ? 'exp-ok' : 'exp-held')}>
                  <div className="expense-card-head">
                    <div>
                      <strong>{item.item === 'train' ? 'Train fare' : 'Hotel stay'}</strong>
                      <span className="expense-amount">{money.format(item.amount)}</span>
                    </div>
                    <span className={'status ' + (item.allowed ? 'supported' : 'insufficient')}>
                      {item.allowed ? 'Allowed' : 'Held'}
                    </span>
                  </div>
                  <ul className="dep-list" aria-label="Required evidence">
                    {item.dependencies.map((dep) => {
                      const satisfied = verdictStatusByKey.get(dep) === 'supported';
                      return (
                        <li key={dep} className={satisfied ? 'dep-ok' : 'dep-miss'}>
                          <span aria-hidden="true">{satisfied ? '✓' : '✗'}</span>
                          <span>{DEPENDENCY_LABELS[dep] ?? dep}</span>
                        </li>
                      );
                    })}
                  </ul>
                  {item.next_steps && item.next_steps.length > 0 && (
                    <small className="expense-step">
                      <strong>Next step:</strong> {item.next_steps.join(' ')}
                    </small>
                  )}
                </div>
              ))}
            </div>

            <div className="draft-box">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={authorized}
                  disabled={allowedCount === 0}
                  onChange={(e) => onSetAuthorized(e.target.checked)}
                />{' '}
                I authorize this simulated draft (event D-26 only)
              </label>
              <button
                className="primary"
                disabled={busy || !authorized || allowedCount === 0}
                onClick={onPrepareDraft}
              >
                Prepare simulated draft
              </button>
              {allowedCount === 0 && (
                <small className="muted-note">
                  At least one expense item must show Allowed before a draft can be prepared.
                </small>
              )}
            </div>
          </section>
        )}

        <section className="card">
          <div className="card-header">
            <h2>Sample evidence library</h2>
            <span className="meta-pill">{demoDocs.length} loaded</span>
          </div>
          <p className="muted-note">
            Fictional fixtures used only for this walkthrough. Never mixed into real college answers.
          </p>
          {demoDocs.length ? (
            <ul className="doc-detail-list">
              {demoDocs.map((d) => {
                const meta = safeJsonParse(d.metadata);
                const fixture = typeof meta.fixture === 'string' ? meta.fixture : null;
                return (
                  <li key={d.id}>
                    <div className="doc-detail-head">
                      <strong>{d.title}</strong>
                      {fixture && <span className="meta-pill">{fixture}</span>}
                    </div>
                    <small>
                      Doc #{d.id} · Hash <code>{shortDigest(d.digest)}</code> · {d.added} UTC
                    </small>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted-note">Start the sample to load the fictional circulars.</p>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <h2>Audit history</h2>
            <span className="meta-pill">{demoHistory.length} events</span>
          </div>
          {demoHistory.length ? (
            <ul className="audit-list">
              {demoHistory.map((entry) => (
                <li key={entry.id}>
                  <button type="button" className="audit-btn" onClick={() => onSelectAudit(entry)}>
                    <span>
                      <strong>#{entry.id}</strong> · {entry.kind}
                    </span>
                    <small>{entry.added} UTC · Inspect →</small>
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
