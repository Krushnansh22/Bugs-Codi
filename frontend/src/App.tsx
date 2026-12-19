import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_PROVIDERS,
  approveSourceSnapshot,
  buildAnswerFromKnowledge,
  fetchCollegeAnswer,
  fetchKnowledge,
  createSimulatedDraft,
  fetchAuditDetail,
  fetchDocuments,
  fetchHistory,
  fetchDemoRole,
  switchDemoRole,
  fetchProvidersStatus,
  fetchSourcesOverview,
  formatRecoveryMessage,
  importOfficialUrl,
  reviewDemoRecommendation,
  updateDemoEvidence,
  uploadDocument,
} from './api';
import { AuditDrawer } from './components/AuditDrawer';
import {
  ActivityIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  BrandMarkIcon,
  BriefcaseIcon,
  BuildingIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  FlaskIcon,
  GraduationCapIcon,
  LayersIcon,
  LockIcon,
  PhoneIcon,
  PlaneIcon,
  ShieldCheckIcon,
  SparklesIcon,
  WalletIcon,
} from './components/Icons';
import type { DemoRole } from './api';
import { StudentChat } from './components/StudentChat';
import { QuestionsWorkflow } from './components/QuestionsWorkflow';
import { DEFAULT_RECOMMENDATION, SampleWorkflow } from './components/SampleWorkflow';
import { SourceReviewView } from './components/SourceReviewView';
import { StatusStrip } from './components/StatusStrip';
import type {
  AuditDetail,
  CollegeAnswerResponse,
  DraftResponse,
  HistoryEntry,
  InvestigationResult,
  ProvidersStatus,
  SourceSnapshot,
  SourcesOverview,
  WorkflowId,
} from './types';

interface WorkflowDef {
  id: WorkflowId;
  code: string;
  title: string;
  badge: string;
  badgeTone: 'supported' | 'neutral' | 'insufficient';
  icon: React.ComponentType<{ size?: number; className?: string }>;
  accent: 'emerald' | 'navy' | 'teal' | 'amber';
  description: string;
  highlights: string[];
  cta: string;
}

const WORKFLOWS: ReadonlyArray<WorkflowDef> = [
  {
    id: 'sample',
    code: '01 · Guided walkthrough',
    title: 'Try a sample',
    badge: 'Offline · No key needed',
    badgeTone: 'supported',
    icon: FlaskIcon,
    accent: 'emerald',
    description:
      'Step through fictional event D-26 to see why a ₹840 train fare is released while a ₹2,200 hotel bill stays on hold.',
    highlights: [
      'Review an editable reimbursement recommendation',
      'Compare cited corrections and conflicting policies',
      'Create a simulated draft from supported expenses',
    ],
    cta: 'Start walkthrough',
  },
  {
    id: 'questions',
    code: '02 · Knowledge & citations',
    title: 'Ask Pallotti',
    badge: 'Cited student answers',
    badgeTone: 'supported',
    icon: SparklesIcon,
    accent: 'navy',
    description:
      'Get answers about college rules, scholarships, and student services.',
    highlights: [
      'Academic year matching & mismatch warnings',
      'Inline official excerpts and direct source links',
      'Clear next steps whenever evidence is missing',
    ],
    cta: 'Ask a question',
  },
];

const QUICK_START_TOPICS = [
  {
    label: 'On-campus hostels',
    query: 'Does the college have on-campus hostels?',
    icon: BuildingIcon,
    tag: 'Campus',
  },
  {
    label: 'Conference train fare',
    query: 'What does the policy say about conference train fare reimbursement?',
    icon: PlaneIcon,
    tag: 'R&D Policy',
  },
  {
    label: '2026–27 attendance & exams',
    query: 'Where are the 2026–27 attendance and examination regulations?',
    icon: GraduationCapIcon,
    tag: 'Academics',
  },
  {
    label: 'Admissions & fees',
    query: 'Where can I check published fee structures?',
    icon: WalletIcon,
    tag: 'Disclosures',
  },
  {
    label: 'Placements & CDC',
    query: 'Who manages internships and placements?',
    icon: BriefcaseIcon,
    tag: 'Careers',
  },
  {
    label: 'Office contacts & grievances',
    query: 'How do I contact Accounts or the Grievance Redressal Cell?',
    icon: PhoneIcon,
    tag: 'Support',
  },
];

const INITIAL_STATUS: ProvidersStatus = {
  live: false,
  providers: DEFAULT_PROVIDERS,
};

const INITIAL_SOURCES: SourcesOverview = {
  live: false,
  snapshots: [],
};

export function App({ staffReviewPage = false }: { staffReviewPage?: boolean }) {
  const [mode, setMode] = useState<WorkflowId | null>('questions');
  const [showDirectory, setShowDirectory] = useState(false);
  const [question, setQuestion] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [answerResult, setAnswerResult] = useState<CollegeAnswerResponse | null>(null);
  const [demoResult, setDemoResult] = useState<InvestigationResult | null>(null);
  const [recommendation, setRecommendation] = useState(DEFAULT_RECOMMENDATION);
  const [draft, setDraft] = useState<DraftResponse | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [providersStatus, setProvidersStatus] = useState<ProvidersStatus>(INITIAL_STATUS);
  const [sourcesOverview, setSourcesOverview] = useState<SourcesOverview>(INITIAL_SOURCES);
  const [importUrl, setImportUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [role, setRole] = useState<DemoRole>('viewer');
  const [auditDetail, setAuditDetail] = useState<AuditDetail | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const session = await fetchDemoRole();
    const [docs, entries, status] = await Promise.all([
      staffReviewPage ? fetchDocuments() : Promise.resolve([]),
      session.role === 'reviewer' ? fetchHistory() : Promise.resolve([]),
      fetchProvidersStatus(),
    ]);
    const overview = staffReviewPage ? await fetchSourcesOverview(docs) : null;
    if (!mountedRef.current) return;
    setRole(session.role);
    setHistory(entries);
    setProvidersStatus(status);
    if (overview) setSourcesOverview(overview);
  }, [staffReviewPage]);

  useEffect(() => {
    refresh().catch((error) => {
      setNotice({ kind: 'error', text: formatRecoveryMessage(error) });
    });
  }, [refresh]);

  async function run(action: () => Promise<void>, context?: string) {
    setNotice(null);
    setBusy(true);
    try {
      await action();
      await refresh().catch(() => {
        /* Keep primary action result visible if background refresh fails */
      });
    } catch (error) {
      setNotice({ kind: 'error', text: formatRecoveryMessage(error, context) });
    } finally {
      setBusy(false);
    }
  }

  function handleRoleChange() {
    return run(async () => {
      const session = await switchDemoRole(role === 'reviewer' ? 'viewer' : 'reviewer');
      setRole(session.role);
      setAuthorized(false);
      setDraft(null);
      setDemoResult(null);
      setAuditDetail(null);
      setAuditLoading(false);
      setHistory([]);
    });
  }

  function navigate(next: WorkflowId | null) {
    setMode(next);
    setShowDirectory(false);
    setNotice(null);
    window.requestAnimationFrame(() => headingRef.current?.focus());
  }

  function launchTopicQuestion(query: string) {
    setQuestion(query);
    setMode('questions');
    setShowDirectory(true);
    setNotice(null);
    run(async () => {
      setAnswerResult(await fetchCollegeAnswer(query, academicYear || undefined));
    });
    window.requestAnimationFrame(() => headingRef.current?.focus());
  }

  function handleReview() {
    setDraft(null);
    setAuthorized(false);
    setDemoResult(null);
    return run(async () => setDemoResult(await reviewDemoRecommendation(recommendation)));
  }

  function handleEvidence(stage: 'approval' | 'unsigned' | 'revoke' | 'reset') {
    setDraft(null);
    setAuthorized(false);
    setDemoResult(null);
    const input = stage === 'reset' ? DEFAULT_RECOMMENDATION : recommendation;
    if (stage === 'reset') setRecommendation(input);
    return run(async () => {
      await updateDemoEvidence(stage);
      setDemoResult(await reviewDemoRecommendation(input));
    });
  }

  function handlePrepareDraft() {
    if (role !== 'reviewer' || !demoResult || demoResult.submitted !== recommendation) return;
    return run(async () => {
      const created = await createSimulatedDraft(demoResult.id, authorized, recommendation);
      setDraft(created);
      setAuthorized(false);
      setNotice({ kind: 'info', text: `Simulated draft #${created.id} created.` });
    });
  }

  function handleAsk(overrideQuery?: string, overrideYear?: string) {
    const q = (overrideQuery ?? question).trim();
    const yr = (overrideYear ?? academicYear).trim();
    if (!q) return;
    return run(async () => {
      setAnswerResult(await fetchCollegeAnswer(q, yr || undefined));
    });
  }

  function handleBrowseAll() {
    setQuestion('');
    return run(async () => {
      const data = await fetchKnowledge('');
      setAnswerResult(buildAnswerFromKnowledge('', data, academicYear));
    });
  }

  function handleImportPage(pageUrl: string) {
    return run(async () => {
      await importOfficialUrl(pageUrl, staffReviewPage);
      setImportUrl('');
      setNotice({ kind: 'info', text: 'Official page saved to the evidence library for review.' });
    });
  }

  function handleUploadFile(form: HTMLFormElement) {
    const body = new FormData(form);
    return run(async () => {
      await uploadDocument(body, true);
      form.reset();
      setNotice({ kind: 'info', text: 'Notice uploaded. Review the website and approve it to update chat.' });
    });
  }

  function handleApproveSnapshot(snapshot: SourceSnapshot) {
    return run(async () => {
      await approveSourceSnapshot(snapshot.id);
      setNotice({
        kind: 'info',
        text: `Approved "${snapshot.title}". It is now eligible for student college questions.`,
      });
    }, 'source-approve');
  }

  async function handleSelectAudit(entry: HistoryEntry) {
    setAuditLoading(true);
    setAuditDetail(null);
    try {
      const detail = await fetchAuditDetail(entry);
      setAuditDetail(detail);
    } finally {
      setAuditLoading(false);
    }
  }

  const activeWorkflow = WORKFLOWS.find((flow) => flow.id === mode);
  const recentHistory = history.slice(0, 5);

  if (staffReviewPage) {
    return (
      <div className="app-shell">
        <main id="main-content">
          <section className="page-intro">
            <h1>Scholarship notice review</h1>
            <a href="/documents">Back to Curriculum documents</a>
          </section>
          {notice && (
            <p role={notice.kind === 'error' ? 'alert' : 'status'}
              className={notice.kind === 'error' ? 'notice notice-error' : 'notice'}>
              {notice.text}
            </p>
          )}
          <SourceReviewView
            overview={sourcesOverview}
            busy={busy}
            importUrl={importUrl}
            onChangeImportUrl={setImportUrl}
            onImportPage={handleImportPage}
            onUploadFile={handleUploadFile}
            onApprove={handleApproveSnapshot}
            onRefresh={() => run(async () => undefined)}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className="ambient-backdrop" aria-hidden="true" />
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header className="site-header">
        <div className="site-header-inner">
          <div className="brand-block">
            <button type="button" className="brand-button" onClick={() => navigate(null)}>
              <span className="brand-mark" aria-hidden="true">
                <BrandMarkIcon size={17} />
              </span>
              <span className="brand-name">TruthEngine</span>
            </button>
            <span className="header-divider" aria-hidden="true" />
            <span className="college">
              St. Vincent Pallotti College of Engineering &amp; Technology · Nagpur
            </span>
          </div>

          <div className="header-meta">
            <a className="curriculum-link" href={import.meta.env.VITE_DOCUMENTS_URL || '/documents'} target="_blank" rel="noreferrer">Curriculum documents ↗</a>
            <button type="button" className="btn-subtle" onClick={handleRoleChange} disabled={busy}>
              {role === 'reviewer' ? 'Exit Reviewer mode' : 'Simulate Reviewer sign-in'}
            </button>
            <span className="env-pill">
              <span className="live-dot" aria-hidden="true" />
              {role === 'reviewer' ? 'Reviewer · Demo' : 'Viewer'}
            </span>
          </div>
        </div>
      </header>

      <main id="main-content">
        {!mode ? (
          <section className="hero-panel">
            <div className="hero-eyebrow-pill">
              <ShieldCheckIcon size={14} />
              <span>Evidence-First Verification · SVPCET Nagpur</span>
            </div>
            <h1 ref={headingRef} tabIndex={-1} className="hero-title">
              Ask with clarity.{' '}
              <span className="hero-accent">Verify every claim.</span>
            </h1>
            <p className="hero-lead">
              Ask questions about Pallotti and follow citations to their sources. Try the guided sample
              to see how TruthEngine checks evidence.
            </p>
            <div className="hero-cta-row">
              <button
                type="button"
                className="btn-hero-primary"
                onClick={() => navigate('sample')}
              >
                <FlaskIcon size={16} />
                <span>Try guided sample</span>
                <ArrowRightIcon size={15} />
              </button>
              <button
                type="button"
                className="btn-hero-secondary"
                onClick={() => navigate('questions')}
              >
                <SparklesIcon size={16} />
                <span>Ask about Pallotti</span>
              </button>
            </div>

            <div className="hero-stats" aria-label="Workspace overview">
              <div className="hero-stat">
                <div className="hero-stat-icon icon-emerald">
                  <LayersIcon size={16} />
                </div>
                <div>
                  <strong>{WORKFLOWS.length}</strong>
                  <span>Guided workflows</span>
                </div>
              </div>
              <div className="hero-stat">
                <div className="hero-stat-icon icon-navy">
                  <SparklesIcon size={16} />
                </div>
                <div>
                  <strong>8</strong>
                  <span>Official directory topics</span>
                </div>
              </div>
              <div className="hero-stat">
                <div className="hero-stat-icon icon-slate">
                  <ActivityIcon size={16} />
                </div>
                <div>
                  <strong>{history.length}</strong>
                  <span>Recorded audit events</span>
                </div>
              </div>
            </div>
          </section>
        ) : (
          <section className="page-intro">
            <div className="eyebrow">{activeWorkflow?.code}</div>
            <h1 ref={headingRef} tabIndex={-1}>
              {activeWorkflow?.title}
            </h1>
            <p className="intro-lead">{activeWorkflow?.description}</p>
          </section>
        )}

        {mode && (
          <nav className="workspace-nav" aria-label="Workspace">
            <button type="button" className="nav-home" disabled={busy} onClick={() => navigate(null)}>
              <ArrowLeftIcon size={15} />
              <span>Home</span>
            </button>
            <div className="nav-pills">
              {WORKFLOWS.map((flow) => {
                const Icon = flow.icon;
                return (
                  <button
                    key={flow.id}
                    type="button"
                    className="nav-pill"
                    aria-pressed={mode === flow.id}
                    aria-current={mode === flow.id ? 'page' : undefined}
                    disabled={busy}
                    onClick={() => navigate(flow.id)}
                  >
                    <Icon size={15} />
                    <span>{flow.title}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {mode !== 'questions' && <StatusStrip
          providersStatus={providersStatus}
          history={history}
          onRefreshStatus={() => run(async () => undefined)}
          onSelectAudit={handleSelectAudit}
          busy={busy}
        />}

        {notice && (
          <p
            role={notice.kind === 'error' ? 'alert' : 'status'}
            className={notice.kind === 'error' ? 'notice notice-error' : 'notice'}
          >
            {notice.text}
          </p>
        )}

        {!mode && (
          <div className="home-sections">
            <section aria-label="Available workflows">
              <div className="section-heading-row">
                <div>
                  <span className="section-kicker">Core Workspace</span>
                  <h2>Choose a workflow</h2>
                </div>
                <span className="muted-note">
                  No walkthrough required — every card shows what to expect.
                </span>
              </div>
              <div className="workflow-grid">
                {WORKFLOWS.map((flow) => {
                  const Icon = flow.icon;
                  return (
                    <button
                      key={flow.id}
                      type="button"
                      className={`workflow-card accent-${flow.accent}`}
                      onClick={() => navigate(flow.id)}
                    >
                      <div className="workflow-card-top">
                        <span className={`workflow-icon icon-${flow.accent}`}>
                          <Icon size={19} />
                        </span>
                        <span className={'status ' + flow.badgeTone}>{flow.badge}</span>
                      </div>
                      <span className="workflow-code">{flow.code}</span>
                      <strong className="workflow-title">{flow.title}</strong>
                      <span className="workflow-desc">{flow.description}</span>
                      <ul className="workflow-points">
                        {flow.highlights.map((pt) => (
                          <li key={pt}>
                            <CheckCircleIcon size={14} className="point-icon" />
                            <span>{pt}</span>
                          </li>
                        ))}
                      </ul>
                      <span className="open-label">
                        <span>{flow.cta}</span>
                        <ArrowRightIcon size={15} className="open-arrow" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="card pipeline-card" aria-label="How TruthEngine verifies claims">
              <div className="card-header">
                <div>
                  <span className="section-kicker">Architecture</span>
                  <h2>How TruthEngine works</h2>
                </div>
                <span className="meta-pill">Evidence-first pipeline</span>
              </div>
              <ol className="pipeline-grid">
                <li>
                  <div className="pipeline-step-head">
                    <span className="pipeline-num">01</span>
                    <span className="pipeline-line" aria-hidden="true" />
                  </div>
                  <div>
                    <strong>Ground in official evidence</strong>
                    <p className="muted-note">
                      Answers link to official Pallotti pages and PDF page numbers. Personal receipts stay separate from public college answers.
                    </p>
                  </div>
                </li>
                <li>
                  <div className="pipeline-step-head">
                    <span className="pipeline-num">02</span>
                    <span className="pipeline-line" aria-hidden="true" />
                  </div>
                  <div>
                    <strong>Verify claims, quotes &amp; academic year</strong>
                    <p className="muted-note">
                      Every claim is checked against exact quotes and applicable dates. When a year or circular is missing, you see an explicit gap and next step.
                    </p>
                  </div>
                </li>
                <li>
                  <div className="pipeline-step-head">
                    <span className="pipeline-num">03</span>
                  </div>
                  <div>
                    <strong>Hold or release with an audit trail</strong>
                    <p className="muted-note">
                      Expense drafts stay blocked if approval, receipts, or policy rules are missing—or if evidence changed after the last check.
                    </p>
                  </div>
                </li>
              </ol>
            </section>

            <div className="layout">
              <section className="card">
                <div className="card-header">
                  <div>
                    <span className="section-kicker">Instant Answers</span>
                    <h2>Quick-ask Pallotti topics</h2>
                  </div>
                  <button
                    type="button"
                    className="inline-link-btn"
                    onClick={() => {
                      setMode('questions');
                      setShowDirectory(true);
                      handleBrowseAll();
                    }}
                  >
                    Browse all 8 topics →
                  </button>
                </div>
                <p className="muted-note">
                  Jump directly into a cited answer from the built-in offline directory:
                </p>
                <div className="quick-topic-grid">
                  {QUICK_START_TOPICS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        className="quick-topic-card"
                        disabled={busy}
                        onClick={() => launchTopicQuestion(item.query)}
                      >
                        <div className="quick-topic-head">
                          <span className="quick-topic-icon">
                            <Icon size={15} />
                          </span>
                          <span className="quick-topic-tag">{item.tag}</span>
                        </div>
                        <strong>{item.label}</strong>
                        <span className="quick-topic-query">{item.query}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <aside className="stack">
                {role === 'reviewer' && <section className="card">
                  <div className="card-header">
                    <div>
                      <span className="section-kicker">Traceability</span>
                      <h2>Recent audit activity</h2>
                    </div>
                    <span className="meta-pill">{history.length} total</span>
                  </div>
                  {recentHistory.length > 0 ? (
                    <ul className="audit-list">
                      {recentHistory.map((entry) => (
                        <li key={entry.id}>
                          <button
                            type="button"
                            className="audit-btn"
                            onClick={() => handleSelectAudit(entry)}
                          >
                            <div className="audit-btn-main">
                              <span className="audit-id">#{entry.id}</span>
                              <div className="audit-btn-copy">
                                <span className="audit-kind">
                                  {entry.kind}
                                  <span className="scope-tag">{entry.scope}</span>
                                </span>
                                <small>{entry.added} UTC</small>
                              </div>
                            </div>
                            <ChevronRightIcon size={15} className="audit-chevron" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="empty-state compact-empty">
                      <ActivityIcon size={20} className="empty-icon" />
                      <p className="muted-note">
                        No events recorded yet. Open <strong>Try a sample</strong> to create your first audit entry.
                      </p>
                    </div>
                  )}
                </section>}

                <section className="card boundaries-card">
                  <div className="card-header">
                    <div>
                      <span className="section-kicker">Transparency</span>
                      <h2>Coverage &amp; boundaries</h2>
                    </div>
                    <LockIcon size={16} className="muted-icon" />
                  </div>
                  <ul className="checklist-rich">
                    <li>
                      <span className="boundary-dot dot-ok" aria-hidden="true" />
                      <div>
                        <strong>Covered offline</strong>
                        <span>Campus address, 2026–27 regulations link, fees disclosure guide, library, hostels, placements, 2025–26 R&amp;D travel rules, and office contacts.</span>
                      </div>
                    </li>
                    <li>
                      <span className="boundary-dot dot-navy" aria-hidden="true" />
                      <div>
                        <strong>Safety boundary</strong>
                        <span>Draft authorization is simulated for the sample event D-26.</span>
                      </div>
                    </li>
                  </ul>
                </section>
              </aside>
            </div>
          </div>
        )}

        <div hidden={mode !== 'questions' || showDirectory}><StudentChat /></div>
        {mode === 'questions' && showDirectory && (
          <>
          <div className="actions">
            <button type="button" onClick={() => setShowDirectory(false)}>Back to chat</button>
          </div>
          <QuestionsWorkflow
            question={question}
            academicYear={academicYear}
            answerResult={answerResult}
            busy={busy}
            onChangeQuestion={setQuestion}
            onChangeAcademicYear={setAcademicYear}
            onAsk={handleAsk}
            onBrowseAll={handleBrowseAll}
          />
          </>
        )}

        {mode === 'sample' && (
          <SampleWorkflow
            result={demoResult}
            recommendation={recommendation}
            reviewer={role === 'reviewer'}
            draft={draft}
            history={history}
            authorized={authorized}
            busy={busy}
            onEdit={(value) => {
              setRecommendation(value);
              setAuthorized(false);
              setDraft(null);
            }}
            onReview={handleReview}
            onEvidence={handleEvidence}
            onSetAuthorized={setAuthorized}
            onPrepareDraft={handlePrepareDraft}
            onSelectAudit={handleSelectAudit}
          />
        )}

        <footer className="site-footer">
          <div className="footer-brand">
            <BrandMarkIcon size={14} />
            <span>TruthEngine · Local Student Workspace</span>
          </div>
          <span>St. Vincent Pallotti College of Engineering &amp; Technology, Nagpur · Credentials stay server-side.</span>
        </footer>

        {role === 'reviewer' && <AuditDrawer
          detail={auditDetail}
          loading={auditLoading}
          onClose={() => {
            setAuditDetail(null);
            setAuditLoading(false);
          }}
        />}
      </main>
    </div>
  );
}
