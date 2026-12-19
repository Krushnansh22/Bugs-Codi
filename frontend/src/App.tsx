import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_PROVIDERS,
  approveSourceSnapshot,
  buildAnswerFromKnowledge,
  checkExpense,
  createSimulatedDraft,
  fetchAuditDetail,
  fetchCollegeAnswer,
  fetchDocuments,
  fetchHistory,
  fetchKnowledge,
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

const WORKFLOWS: ReadonlyArray<{ id: WorkflowId; title: string; description: string }> = [
  {
    id: 'sample',
    title: 'Try a sample',
    description: 'See why a train expense is released while a hotel bill stays on hold.',
  },
  {
    id: 'questions',
    title: 'Ask about Pallotti',
    description: 'Find official cited answers for fees, exams, hostels, placements, and student support.',
  },
  {
    id: 'expenses',
    title: 'Check an expense',
    description: 'Find what evidence you need for a travel reimbursement review.',
  },
  {
    id: 'sources',
    title: 'Review sources',
    description: 'Inspect new and changed college snapshots, version dates, and approve sources.',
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
  const [mode, setMode] = useState<WorkflowId | null>(null);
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
    setNotice(null);
    if (next === 'questions' && !answerResult) {
      run(async () => {
        const data = await fetchKnowledge('');
        setAnswerResult(buildAnswerFromKnowledge('', data, academicYear));
      });
    }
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
      await importOfficialUrl(pageUrl);
      setCollegeResult(null);
      setImportUrl('');
      if (mode === 'questions' && question.trim()) {
        setAnswerResult(await fetchCollegeAnswer(question, academicYear || undefined));
      }
      setNotice({ kind: 'info', text: 'Official page saved to the evidence library for review.' });
    });
  }

  function handleUploadFile(form: HTMLFormElement) {
    const body = new FormData(form);
    return run(async () => {
      await uploadDocument(body);
      setCollegeResult(null);
      form.reset();
      setNotice({ kind: 'info', text: 'Document uploaded and indexed.' });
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

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <main id="main-content">
        <header>
          <span className="brand">TruthEngine</span>
          <span className="college">
            St. Vincent Pallotti College of Engineering &amp; Technology · Nagpur
          </span>
        </header>

        <section className="intro">
          <div className="eyebrow">Student workspace</div>
          <h1 ref={headingRef} tabIndex={-1}>
            {activeWorkflow?.title ?? 'How can we help?'}
          </h1>
          <p>
            {activeWorkflow?.description ??
              'Ask a college question, see why an expense is held, or review official sources.'}
          </p>
        </section>

        {mode && (
          <nav aria-label="Workspace">
            <button type="button" disabled={busy} onClick={() => navigate(null)}>
              Home
            </button>
            {WORKFLOWS.map((flow) => (
              <button
                key={flow.id}
                type="button"
                aria-pressed={mode === flow.id}
                aria-current={mode === flow.id ? 'page' : undefined}
                disabled={busy}
                onClick={() => navigate(flow.id)}
              >
                {flow.title}
              </button>
            ))}
          </nav>
        )}

        <StatusStrip
          providersStatus={providersStatus}
          sourcesOverview={sourcesOverview}
          onOpenSources={() => navigate('sources')}
          onRefreshStatus={() => run(async () => undefined)}
          busy={busy}
        />

        {notice && (
          <p
            role={notice.kind === 'error' ? 'alert' : 'status'}
            className={notice.kind === 'error' ? 'notice notice-error' : 'notice'}
          >
            {notice.text}
          </p>
        )}

        {!mode && (
          <div className="workflow-grid">
            {WORKFLOWS.map((flow) => (
              <button
                key={flow.id}
                type="button"
                className="workflow-card"
                onClick={() => navigate(flow.id)}
              >
                <strong>{flow.title}</strong>
                <span>{flow.description}</span>
                <span className="open-label">Open workflow →</span>
              </button>
            ))}
          </div>
        )}

        {mode === 'questions' && (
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
            onUploadFile={handleUploadFile}
            onApprove={handleApproveSnapshot}
            onRefresh={() => run(async () => undefined)}
          />
        )}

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
