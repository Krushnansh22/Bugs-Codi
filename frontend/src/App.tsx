import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  approveSourceSnapshot,
  approveClaimManually,
  createSimulatedDraft,
  closeStudentClaim,
  fetchClaimDetail,
  requestClaimInformation,
  fetchAuditDetail,
  fetchDocuments,
  fetchStudentClaims,
  fetchDemoRole,
  switchDemoRole,
  fetchSourcesOverview,
  formatRecoveryMessage,
  importOfficialUrl,
  reviewDemoRecommendation,
  updateDemoEvidence,
  uploadDocument,
} from './api';
import { AuditDrawer } from './components/AuditDrawer';
import { ArrowRightIcon, BrandMarkIcon, ShieldCheckIcon, SparklesIcon } from './components/Icons';
import type { ClaimTimelineEntry, DemoRole, StudentClaim } from './api';
import { MyClaims } from './components/MyClaims';
import { StudentChat } from './components/StudentChat';
import { SampleWorkflow } from './components/SampleWorkflow';
import { SourceReviewView } from './components/SourceReviewView';
import type {
  AuditDetail,
  HistoryEntry,
  InvestigationResult,
  SourceSnapshot,
  SourcesOverview,
} from './types';

const DOCUMENTS_URL = import.meta.env.VITE_DOCUMENTS_URL || '/documents';

function RoleEntry() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function enter(role: DemoRole) {
    setBusy(true);
    setError('');
    try {
      const session = await switchDemoRole(role);
      window.location.assign(`/${session.role}`);
    } catch (failure) {
      setError(formatRecoveryMessage(failure));
      setBusy(false);
    }
  }

  return (
    <main className="role-entry">
      <h1><BrandMarkIcon size={24} /> TruthEngine</h1>
      <h2>Choose your role</h2>
      <div className="role-options">
        <button className="role-option" type="button" disabled={busy} onClick={() => enter('viewer')}>
          <SparklesIcon size={22} />
          <span><strong>Viewer</strong><small>Ask questions and inspect cited evidence.</small></span>
          <ArrowRightIcon size={17} />
        </button>
        <button className="role-option" type="button" disabled={busy} onClick={() => enter('reviewer')}>
          <ShieldCheckIcon size={22} />
          <span><strong>Reviewer</strong><small>Review claims and authorize simulated drafts.</small></span>
          <ArrowRightIcon size={17} />
        </button>
      </div>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
    </main>
  );
}

const INITIAL_SOURCES: SourcesOverview = {
  live: false,
  snapshots: [],
};

type Page = 'login' | DemoRole | 'staff';

export function App({ page }: { page: Page }) {
  if (page === 'login') return <RoleEntry />;
  return <Dashboard key={page} page={page} />;
}

function Dashboard({ page }: { page: Exclude<Page, 'login'> }) {
  const staffReviewPage = page === 'staff';
  const reviewer = page === 'reviewer';
  const [viewerTab, setViewerTab] = useState<'chat' | 'claims'>('chat');
  const [ready, setReady] = useState(staffReviewPage);
  const [claims, setClaims] = useState<StudentClaim[]>([]);
  const [selectedClaimId, setSelectedClaimId] = useState<number | null>(null);
  const selectedClaim = claims.find(claim => claim.id === selectedClaimId) ?? null;
  const recommendation = selectedClaim?.text ?? '';
  const [demoResult, setDemoResult] = useState<InvestigationResult | null>(null);
  const [timeline, setTimeline] = useState<ClaimTimelineEntry[]>([]);
  const [sourcesOverview, setSourcesOverview] = useState<SourcesOverview>(INITIAL_SOURCES);
  const [importUrl, setImportUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [auditDetail, setAuditDetail] = useState<AuditDetail | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (staffReviewPage) {
      const overview = await fetchSourcesOverview(await fetchDocuments());
      if (mountedRef.current) setSourcesOverview(overview);
      return;
    }
    const { role } = await fetchDemoRole();
    if (!mountedRef.current) return;
    if (role !== page) {
      window.location.replace('/');
      return;
    }
    if (reviewer) {
      const submissions = await fetchStudentClaims();
      if (mountedRef.current) {
        setClaims(submissions);
      }
    }
    if (mountedRef.current) setReady(true);
  }, [page, reviewer, staffReviewPage]);

  useEffect(() => {
    refresh().catch((error) => {
      setNotice({ kind: 'error', text: formatRecoveryMessage(error) });
    });
  }, [refresh]);

  useEffect(() => {
    if (!reviewer || selectedClaimId === null) return;
    let active = true;
    fetchClaimDetail(selectedClaimId).then(detail => {
      if (!active) return;
      setDemoResult(detail.report);
      setAuthorized(false);
      setTimeline(detail.timeline);
    }).catch(error => {
      if (active) setNotice({ kind: 'error', text: formatRecoveryMessage(error) });
    });
    return () => { active = false; };
  }, [claims, reviewer, selectedClaimId]);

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
      await refresh().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  function returnToLogin() {
    return run(async () => {
      await switchDemoRole('viewer');
      window.location.assign('/');
    });
  }

  function handleReview() {
    setAuthorized(false);
    setDemoResult(null);
    return run(async () => setDemoResult(await reviewDemoRecommendation(recommendation, selectedClaim?.id, selectedClaim?.version)));
  }

  function handleEvidence(stage: 'approval' | 'unsigned' | 'revoke' | 'reset') {
    if (!selectedClaim) return;
    setAuthorized(false);
    setDemoResult(null);
    return run(async () => {
      await updateDemoEvidence(stage);
      setDemoResult(await reviewDemoRecommendation(recommendation, selectedClaim.id, selectedClaim.version));
    });
  }

  function handleCloseClaim(reason: string) {
    if (!selectedClaim) return;
    return run(async () => {
      await closeStudentClaim(selectedClaim.id, reason, selectedClaim.version);
      setAuthorized(false);
      setNotice({kind: 'info', text: `Claim #${selectedClaim.id} ${selectedClaim.workflow === 'general' ? 'rejected' : 'closed'}.`});
    });
  }

  function handleInformationRequest(reason: string) {
    if (!selectedClaim) return;
    return run(async () => {
      await requestClaimInformation(selectedClaim.id, reason, selectedClaim.version);
      setAuthorized(false);
      setNotice({kind: 'info', text: `Requested information for claim #${selectedClaim.id}.`});
    });
  }

  function handleManualApproval(reason: string) {
    if (!selectedClaim) return;
    return run(async () => {
      await approveClaimManually(selectedClaim.id, reason, selectedClaim.version);
      setAuthorized(false);
      setNotice({kind: 'info', text: `Claim #${selectedClaim.id} approved by reviewer. No draft was created.`});
    });
  }

  function handlePrepareDraft() {
    if (!reviewer || !demoResult || demoResult.submitted !== recommendation) return;
    return run(async () => {
      const created = await createSimulatedDraft(demoResult.id, authorized, recommendation);
      setNotice({ kind: 'info', text: `Final decision recorded in simulated draft #${created.id}.` });
      setAuthorized(false);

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

  if (staffReviewPage) {
    return (
      <div className="app-shell">
        <main id="main-content">
          <section className="page-intro">
            <h1>Scholarship notice review</h1>
            <a href={DOCUMENTS_URL}>Back to Curriculum documents</a>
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


  if (!ready) {
    return <main className="role-entry">
      {notice ? <p role="alert">{notice.text}</p> : <p role="status">Opening dashboard…</p>}
      {notice && <a href="/">Return to role selection</a>}
    </main>;
  }

  return (
    <div className={reviewer ? "app-shell reviewer-shell" : "app-shell"}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="site-header">
        <div className="site-header-inner">
          <div className="brand-block">
            <span className="brand-mark" aria-hidden="true"><BrandMarkIcon size={17} /></span>
            <span className="brand-name">TruthEngine</span>
            <span className="env-pill">{reviewer ? 'Reviewer · Demo' : 'Viewer'}</span>
          </div>
          <div className="header-meta">
            {!reviewer && <a className="curriculum-link" href={DOCUMENTS_URL} target="_blank" rel="noreferrer">
              Documents ↗
            </a>}
            <button type="button" className="btn-subtle" onClick={returnToLogin} disabled={busy}>Switch role</button>
          </div>
        </div>
      </header>
      <main id="main-content">
        {!reviewer && <nav className="workspace-nav" aria-label="Viewer dashboard">
          <button type="button" className="nav-pill" aria-pressed={viewerTab === 'chat'} onClick={() => setViewerTab('chat')}>
            Ask Pallotti
          </button>
          <button type="button" className="nav-pill" aria-pressed={viewerTab === 'claims'} onClick={() => setViewerTab('claims')}>
            My Claims
          </button>
        </nav>}
        <section className="page-intro role-dashboard-heading">
          <div>
            <h1>{reviewer ? 'Review claims' : viewerTab === 'claims' ? 'My Claims' : 'Ask Pallotti'}</h1>
            <p className="intro-lead">{reviewer
              ? 'Open a student claim, review its evidence, and record a decision.'
              : viewerTab === 'chat' ? 'Ask about Pallotti or raise a reimbursement claim in chat.' : 'Track your claims and update those awaiting a decision.'}</p>
          </div>
        </section>
        {notice && <p role={notice.kind === 'error' ? 'alert' : 'status'}
          className={notice.kind === 'error' ? 'notice notice-error' : 'notice'}>{notice.text}</p>}
        {!reviewer && <div hidden={viewerTab !== 'chat'}><StudentChat /></div>}
        {!reviewer && viewerTab === 'claims' && <MyClaims onOpenChat={() => setViewerTab('chat')} />}
        {reviewer && (
          <SampleWorkflow
            result={demoResult}
            claims={claims}
            selectedClaim={selectedClaim}
            onRefreshClaims={() => run(async () => undefined)}
            onOpenClaim={submission => {
              if (submission.id === selectedClaimId) return;
              setSelectedClaimId(submission.id);
              setDemoResult(null);
              setAuthorized(false);
              setTimeline([]);
              setNotice(null);
            }}
            timeline={timeline}
            authorized={authorized}
            busy={busy}
            onCloseClaim={handleCloseClaim}
            onRequestInformation={handleInformationRequest}
            onReview={handleReview}
            onEvidence={handleEvidence}
            onSetAuthorized={setAuthorized}
            onPrepareDraft={handlePrepareDraft}
            onApproveManually={handleManualApproval}
            onSelectAudit={handleSelectAudit}
          />
        )}
        {reviewer && <AuditDrawer detail={auditDetail} loading={auditLoading}
          onClose={() => { setAuditDetail(null); setAuditLoading(false); }} />}
      </main>
    </div>
  );
}
