import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_PROVIDERS,
  approveSourceSnapshot,
  buildAnswerFromKnowledge,
  fetchCollegeAnswer,
  fetchKnowledge,
  checkExpense,
  createSimulatedDraft,
  fetchAuditDetail,
  fetchDocuments,
  fetchHistory,
  fetchProvidersStatus,
  fetchSourcesOverview,
  formatRecoveryMessage,
  importOfficialUrl,
  investigateRecommendation,
  runDemoStage,
  searchOfficialPages,
  uploadDocument,
} from './api';
import { AuditDrawer } from './components/AuditDrawer';
import { ExpenseWorkflow } from './components/ExpenseWorkflow';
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
  ReceiptIcon,
  ShieldCheckIcon,
  SparklesIcon,
  WalletIcon,
} from './components/Icons';
import { StudentChat } from './components/StudentChat';
import { QuestionsWorkflow } from './components/QuestionsWorkflow';
import { SampleWorkflow } from './components/SampleWorkflow';
import { SourceReviewView } from './components/SourceReviewView';
import { StatusStrip } from './components/StatusStrip';
import type {
  AuditDetail,
  CollegeAnswerResponse,
  DocumentRecord,
  ExpenseCheckResult,
  HistoryEntry,
  InvestigationProgress,
  InvestigationResult,
  ProvidersStatus,
  SearchResult,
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
      '4-step progression with live dependency checks',
      'Shows how an unsigned note gets rejected',
      'Blocks stale drafts if evidence changes',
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
  {
    id: 'expenses',
    code: '03 · Reimbursement review',
    title: 'Check an expense',
    badge: 'Advisory review',
    badgeTone: 'neutral',
    icon: ReceiptIcon,
    accent: 'teal',
    description:
      'Enter an event, date, category, and amount to build an evidence checklist—or run an AI claim check against uploaded PDFs.',
    highlights: [
      'Live readiness bar for approvals & receipts',
      'Matched policy passages and prioritized actions',
      'Optional Groq / Ollama / Hosted claim review',
    ],
    cta: 'Check expense',
  },
  {
    id: 'sources',
    code: '04 · Snapshot governance',
    title: 'Staff sources',
    badge: 'Version control',
    badgeTone: 'insufficient',
    icon: LayersIcon,
    accent: 'amber',
    description:
      'Upload official PDFs, import Pallotti web pages, inspect content hashes and dates, and review version history.',
    highlights: [
      'Filter by Awaiting review, Approved & History',
      'Shows URL, capture date, year & SHA-256 hash',
      'Keeps case receipts separate from public index',
    ],
    cta: 'Open source review',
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

export function App() {
  const [mode, setMode] = useState<WorkflowId | null>('questions');
  const [showDirectory, setShowDirectory] = useState(false);
  const [question, setQuestion] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [answerResult, setAnswerResult] = useState<CollegeAnswerResponse | null>(null);
  const [expense, setExpense] = useState<ExpenseCheckResult | null>(null);
  const [demoResult, setDemoResult] = useState<InvestigationResult | null>(null);
  const [collegeResult, setCollegeResult] = useState<InvestigationResult | null>(null);
  const [answerText, setAnswerText] = useState('');
  const [provider, setProvider] = useState('groq');
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [providersStatus, setProvidersStatus] = useState<ProvidersStatus>(INITIAL_STATUS);
  const [sourcesOverview, setSourcesOverview] = useState<SourcesOverview>(INITIAL_SOURCES);
  const [links, setLinks] = useState<SearchResult[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [importUrl, setImportUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [progress, setProgress] = useState<InvestigationProgress | null>(null);
  const [auditDetail, setAuditDetail] = useState<AuditDetail | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const mountedRef = useRef(true);
  const progressTimerRef = useRef<number[]>([]);

  const clearProgressTimers = () => {
    for (const id of progressTimerRef.current) window.clearTimeout(id);
    progressTimerRef.current = [];
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearProgressTimers();
    };
  }, []);

  const refresh = useCallback(async () => {
    const [docs, entries, status] = await Promise.all([
      fetchDocuments(),
      fetchHistory(),
      fetchProvidersStatus(),
    ]);
    const overview = await fetchSourcesOverview(docs);
    if (!mountedRef.current) return;
    setDocuments(docs);
    setHistory(entries);
    setProvidersStatus(status);
    setSourcesOverview(overview);
  }, []);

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

  function handleStage(name: string) {
    return run(async () => {
      const next = await runDemoStage(name);
      setDemoResult(next);
      setAuthorized(false);
    });
  }

  function handlePrepareDraft() {
    if (!demoResult) return;
    return run(async () => {
      const draft = await createSimulatedDraft(demoResult.id, authorized);
      setAuthorized(false);
      setNotice({ kind: 'info', text: `Simulated draft #${draft.id} created.` });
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

  function handleSearchWeb(overrideQuery?: string) {
    const q = (overrideQuery ?? searchQuery).trim();
    if (!q) return;
    return run(async () => {
      const found = await searchOfficialPages(q);
      setLinks(found);
      if (!found.length) {
        setNotice({
          kind: 'info',
          text: 'No official-domain results found. Try broader terms or upload the downloaded PDF directly.',
        });
      }
    });
  }

  function handleImportPage(pageUrl: string) {
    return run(async () => {
      await importOfficialUrl(pageUrl, mode === 'sources');
      setCollegeResult(null);
      setImportUrl('');
      setNotice({ kind: 'info', text: 'Official page saved to the evidence library for review.' });
    });
  }

  function handleUploadFile(form: HTMLFormElement, staff = false) {
    const body = new FormData(form);
    return run(async () => {
      await uploadDocument(body, staff);
      setCollegeResult(null);
      form.reset();
      setNotice({ kind: 'info', text: staff ? 'Notice uploaded. Review the website and approve it to update chat.' : 'Document uploaded and indexed.' });
    });
  }

  function handleInvestigate() {
    clearProgressTimers();
    setProgress({
      active: true,
      stage: 'extracting',
      provider,
      message: 'Breaking the recommendation into atomic factual claims…',
    });
    progressTimerRef.current.push(
      window.setTimeout(() => {
        setProgress({
          active: true,
          stage: 'retrieving',
          provider,
          message: 'Retrieving matching passages from your college evidence library…',
        });
      }, 1200),
      window.setTimeout(() => {
        setProgress({
          active: true,
          stage: 'verifying',
          provider,
          message: 'Checking quotes, dates, and exceptions against retrieved passages…',
        });
      }, 3200),
    );

    return run(async () => {
      try {
        const res = await investigateRecommendation(answerText, provider);
        setCollegeResult(res);
      } finally {
        clearProgressTimers();
        setProgress(null);
      }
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
  const collegeDocCount = documents.filter((d) => d.scope === 'college').length;
  const recentHistory = history.slice(0, 5);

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
            <span className="env-pill">
              <span className="live-dot" aria-hidden="true" />
              Local Workspace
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
              A local student workspace backed by official Pallotti policies. Find cited answers,
              inspect why an expense is held or released, prepare reimbursement checklists, and
              govern document versions—with zero invented citations.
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
                  <strong>4</strong>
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
                <div className="hero-stat-icon icon-teal">
                  <ShieldCheckIcon size={16} />
                </div>
                <div>
                  <strong>{collegeDocCount}</strong>
                  <span>Indexed college docs</span>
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
          sourcesOverview={sourcesOverview}
          history={history}
          onOpenSources={() => navigate('sources')}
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
                <section className="card">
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
                        No events recorded yet. Open <strong>Try a sample</strong> or{' '}
                        <strong>Check an expense</strong> to create your first audit entry.
                      </p>
                    </div>
                  )}
                </section>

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
                      <span className="boundary-dot dot-warn" aria-hidden="true" />
                      <div>
                        <strong>Requires upload or import</strong>
                        <span>Department circulars, academic calendars, scholarship notices, and individual approvals/receipts.</span>
                      </div>
                    </li>
                    <li>
                      <span className="boundary-dot dot-navy" aria-hidden="true" />
                      <div>
                        <strong>Safety boundary</strong>
                        <span>Draft authorization is simulated for event D-26; real college expense checks stay advisory.</span>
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
            searchQuery={searchQuery}
            searchLinks={links}
            providersStatus={providersStatus}
            busy={busy}
            onChangeQuestion={setQuestion}
            onChangeAcademicYear={setAcademicYear}
            onChangeSearchQuery={setSearchQuery}
            onAsk={handleAsk}
            onBrowseAll={handleBrowseAll}
            onSearchWeb={handleSearchWeb}
            onImportUrl={handleImportPage}
            onOpenUploadSources={() => navigate('sources')}
          />
          </>
        )}

        {mode === 'sample' && (
          <SampleWorkflow
            result={demoResult}
            documents={documents}
            history={history}
            authorized={authorized}
            busy={busy}
            onSetAuthorized={setAuthorized}
            onStage={handleStage}
            onPrepareDraft={handlePrepareDraft}
            onSelectAudit={handleSelectAudit}
          />
        )}

        {mode === 'expenses' && (
          <ExpenseWorkflow
            expense={expense}
            collegeResult={collegeResult}
            answerText={answerText}
            provider={provider}
            providersStatus={providersStatus}
            progress={progress}
            documents={documents}
            history={history}
            searchQuery={searchQuery}
            searchLinks={links}
            importUrl={importUrl}
            busy={busy}
            onExpenseChange={() => setExpense(null)}
            onSubmitExpense={(payload) =>
              run(async () => setExpense(await checkExpense(payload)))
            }
            onChangeAnswerText={(val) => {
              setAnswerText(val);
              setCollegeResult(null);
            }}
            onChangeProvider={(val) => {
              setProvider(val);
              setCollegeResult(null);
            }}
            onInvestigate={handleInvestigate}
            onUploadFile={handleUploadFile}
            onChangeImportUrl={setImportUrl}
            onImportPage={handleImportPage}
            onChangeSearchQuery={setSearchQuery}
            onSearchWeb={() => handleSearchWeb()}
            onSelectAudit={handleSelectAudit}
            onOpenSources={() => navigate('sources')}
          />
        )}

        {mode === 'sources' && (
          <SourceReviewView
            overview={sourcesOverview}
            busy={busy}
            importUrl={importUrl}
            onChangeImportUrl={setImportUrl}
            onImportPage={handleImportPage}
            onUploadFile={(form) => handleUploadFile(form, true)}
            onApprove={handleApproveSnapshot}
            onRefresh={() => run(async () => undefined)}
          />
        )}

        <footer className="site-footer">
          <div className="footer-brand">
            <BrandMarkIcon size={14} />
            <span>TruthEngine · Local Student Workspace</span>
          </div>
          <span>St. Vincent Pallotti College of Engineering &amp; Technology, Nagpur · Credentials stay server-side.</span>
        </footer>

        <AuditDrawer
          detail={auditDetail}
          loading={auditLoading}
          onClose={() => {
            setAuditDetail(null);
            setAuditLoading(false);
          }}
        />
      </main>
    </div>
  );
}
