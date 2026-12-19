import type {
  AuditDetail,
  Citation,
  CollegeAnswerResponse,
  DocumentRecord,
  DraftResponse,
  ExpenseItem,
  ExpenseCheckResult,
  GapAction,
  HistoryEntry,
  InvestigationResult,
  Passage,
  ProviderInfo,
  ProvidersStatus,
  SearchResult,
  SnapshotStatus,
  SourceSnapshot,
  SourcesOverview,
  Topic,
} from './types';

export function comparePortalLinks(before?: string, after?: string) {
  if (!before || !after || before === after) return null;
  return { before, after };
}

export const KNOWN_ACADEMIC_YEARS = ['2026–27', '2025–26', '2024–25', '2023–24'] as const;

export const DEFAULT_PROVIDERS: ProviderInfo[] = [
  {
    id: 'groq',
    label: 'Groq',
    configured: false,
    local: false,
    hint: 'Add GROQ_API_KEY to the server .env file for fast cloud verification.',
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    configured: false,
    local: true,
    hint: 'Start Ollama locally (http://127.0.0.1:11434) and pull your model for private checks.',
  },
  {
    id: 'hosted',
    label: 'Hosted model',
    configured: false,
    local: false,
    hint: 'Set HOSTED_MODEL_URL and HOSTED_MODEL_NAME in the server environment.',
  },
  {
    id: 'olostep',
    label: 'Olostep web search',
    configured: false,
    local: false,
    hint: 'Add OLOSTEP_API_KEY to search and import official Pallotti web pages.',
  },
];

export class ApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = message;
  }
}

export async function apiFetch<T = any>(path: string, body?: object | FormData, method?: string): Promise<T> {
  const init: RequestInit = body
    ? {
        method: method ?? 'POST',
        headers: body instanceof FormData ? {} : { 'Content-Type': 'application/json' },
        body: body instanceof FormData ? body : JSON.stringify(body),
      }
    : { method: method ?? 'GET' };

  let response: Response;
  try {
    response = await fetch('/api' + path, init);
  } catch {
    throw new ApiError(
      0,
      'Cannot reach the TruthEngine server. Confirm the local backend is running on port 8000, then retry.',
    );
  }

  let data: any = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const validation = Array.isArray(data?.detail) ? data.detail.find(
      (issue: unknown) => issue && typeof issue === 'object' && 'msg' in issue && typeof issue.msg === 'string',
    ) : null;
    const rawDetail =
      typeof data?.detail === 'string'
        ? data.detail
        : typeof data?.message === 'string'
          ? data.message
          : validation?.msg || response.statusText || 'Request failed.';
    throw new ApiError(response.status, rawDetail);
  }
  return data as T;
}

export function formatRecoveryMessage(error: unknown, context?: string): string {
  const raw = error instanceof Error ? error.message : 'Something went wrong.';
  const lower = raw.toLowerCase();

  if (context === 'claim-intake' && error instanceof ApiError && (error.status === 404 || error.status === 405)) {
    return 'The local server is running an older version of the claim workflow. Restart TruthEngine, then retry your last message.';
  }
  if (lower.includes('groq_api_key')) {
    return 'Groq is not configured yet. Add GROQ_API_KEY to the server .env file, or switch to Local · Ollama. The directory and sample still work without keys.';
  }
  if (lower.includes('olostep_api_key') || lower.includes('olostep')) {
    return `${raw} You can still upload official PDFs directly or search the built-in college directory offline.`;
  }
  if (lower.includes('hosted_model')) {
    return 'Hosted model is not configured. Set HOSTED_MODEL_URL and HOSTED_MODEL_NAME, or choose another provider.';
  }
  if (lower.includes('fresh investigation') || lower.includes('evidence changed')) {
    return 'The evidence changed after that run, so the draft was held for safety. Recheck evidence on the claim before preparing a draft.';
  }
  if (lower.includes('reviewer and at least one verified item')) {
    return 'Check the authorization box and make sure at least one expense item shows Allowed before preparing a draft.';
  }
  if (lower.includes('cannot reach the truthengine server')) {
    return raw;
  }
  if (context === 'source-approve' && error instanceof ApiError && (error.status === 404 || error.status === 405)) {
    return 'The source approval endpoint (/api/sources/{id}/approve) is not enabled on this server yet. Once Developer 2 & 3 connect it, this button will approve the snapshot.';
  }
  if (error instanceof ApiError && error.status === 503) {
    return `${raw} You can keep using the college directory and guided sample without a model key.`;
  }
  return raw;
}

/** Extract an academic year such as "2026–27" from free text or URL. */
export function extractAcademicYear(text?: string | null): string | null {
  if (!text) return null;
  const full = text.match(/\b(20\d{2})\s*[–—-]\s*(20)?(\d{2})\b/);
  if (!full) return null;
  const start = full[1];
  const endTwo = full[3];
  return `${start}–${endTwo}`;
}

export function normalizeAcademicYear(year?: string | null): string | null {
  if (!year) return null;
  return extractAcademicYear(year) ?? (year.trim() || null);
}

export function shortDigest(digest?: string | null): string {
  if (!digest) return '—';
  return digest.length > 12 ? `${digest.slice(0, 12)}…` : digest;
}

export function safeJsonParse(raw?: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function buildGapActions(query: string, academicYear?: string | null): GapAction[] {
  const actions: GapAction[] = [];
  if (!academicYear) {
    actions.push({
      kind: 'select_year',
      label: 'Select an academic year',
      description: 'Match circulars and regulations to the right cohort (e.g. 2026–27 or 2025–26).',
      year: '2026–27',
    });
  }
  actions.push({
    kind: 'search_circular',
    label: 'Find an official circular',
    description: 'Search stvincentngp.edu.in with Olostep for the latest public notice or policy.',
    query: query || 'official notice circular',
  });
  actions.push({
    kind: 'upload_document',
    label: 'Upload an official document',
    description: 'Add a downloaded PDF or text circular to get page-level citations.',
  });
  return actions;
}

/** Normalize raw directory + passage response into a consistent question result view. */
export function buildAnswerFromKnowledge(
  query: string,
  knowledge: { topics?: Topic[]; passages?: Passage[]; evidence_revision?: number | null },
  academicYear?: string | null,
): CollegeAnswerResponse {
  const topics = Array.isArray(knowledge.topics) ? knowledge.topics : [];
  const passages = Array.isArray(knowledge.passages) ? knowledge.passages : [];
  const requestedYear = normalizeAcademicYear(academicYear);

  const detectedYears = new Set<string>();
  for (const t of topics) {
    const y = normalizeAcademicYear(t.academic_year) ?? extractAcademicYear(`${t.summary} ${t.source}`);
    if (y) detectedYears.add(y);
  }
  for (const p of passages) {
    const y = normalizeAcademicYear(p.academic_year) ?? extractAcademicYear(`${p.title} ${p.body} ${p.source ?? ''}`);
    if (y) detectedYears.add(y);
  }

  const citations: Citation[] = [
    ...passages.map((p) => ({
      id: p.id,
      title: p.title,
      locator: p.locator,
      body: p.body,
      source: p.source,
      academic_year:
        normalizeAcademicYear(p.academic_year) ?? extractAcademicYear(`${p.title} ${p.body} ${p.source ?? ''}`) ?? undefined,
      document_version: p.document_version,
    })),
    ...topics.map((t) => ({
      title: t.topic,
      locator: 'Official directory',
      body: t.summary,
      source: t.source,
      academic_year:
        normalizeAcademicYear(t.academic_year) ?? extractAcademicYear(`${t.summary} ${t.source}`) ?? undefined,
    })),
  ];

  // Year mismatch gap: user asked for a specific year, and none of the returned evidence matches it.
  if (requestedYear && query.trim() && (topics.length > 0 || passages.length > 0) && detectedYears.size > 0 && !detectedYears.has(requestedYear)) {
    return {
      mode: 'gap',
      query,
      answer: `We found related Pallotti sources, but none are tagged for academic year ${requestedYear}.`,
      academic_year: requestedYear,
      available_years: Array.from(detectedYears).sort().reverse(),
      evidence_revision: knowledge.evidence_revision ?? null,
      citations,
      topics,
      passages,
      gap_reason: `Available evidence covers ${Array.from(detectedYears).join(', ')}. Verify whether the ${requestedYear} circular has been published before relying on an older version.`,
      next_steps: buildGapActions(query, requestedYear),
    };
  }

  if (!topics.length && !passages.length) {
    return {
      mode: 'gap',
      query,
      answer: 'No verified Pallotti evidence matched this question yet.',
      academic_year: requestedYear,
      available_years: Array.from(detectedYears).sort().reverse(),
      evidence_revision: knowledge.evidence_revision ?? null,
      citations: [],
      topics: [],
      passages: [],
      gap_reason:
        'The offline directory and indexed library do not contain a source covering this question. Pick an academic year, search for an official circular, or upload a PDF.',
      next_steps: buildGapActions(query, requestedYear),
    };
  }

  const primarySummary = passages.length
    ? `Found ${passages.length} indexed passage${passages.length === 1 ? '' : 's'}${topics.length ? ` and ${topics.length} official directory source${topics.length === 1 ? '' : 's'}` : ''}. Open the cited passages below to confirm applicability.`
    : topics[0].summary;

  const yearToShow =
    requestedYear ?? (detectedYears.size === 1 ? Array.from(detectedYears)[0] : null);

  return {
    mode: passages.length ? 'answer' : 'directory',
    query,
    answer: primarySummary,
    academic_year: yearToShow,
    available_years: Array.from(detectedYears).sort().reverse(),
    evidence_revision: knowledge.evidence_revision ?? null,
    citations,
    topics,
    passages,
    next_steps: yearToShow ? [] : [
      {
        kind: 'select_year',
        label: 'Filter by academic year',
        description: 'Some rules change each academic year. Select yours to double-check applicability.',
      },
    ],
  };
}

/** Normalize raw document records into SourceSnapshot objects for the fallback review view. */
export function adaptDocumentsToSnapshots(docs: DocumentRecord[]): SourceSnapshot[] {
  return docs
    .filter((doc) => doc.scope === 'college')
    .map((doc) => {
      const meta = safeJsonParse(doc.metadata);
      const rawStatus = typeof meta.status === 'string' ? meta.status.toLowerCase() : '';
      let status: SnapshotStatus = 'approved';
      if (rawStatus === 'awaiting_review' || rawStatus === 'pending' || rawStatus === 'awaiting review') {
        status = 'awaiting_review';
      } else if (rawStatus === 'superseded' || rawStatus === 'archived') {
        status = 'superseded';
      }
      const year =
        normalizeAcademicYear(typeof meta.academic_year === 'string' ? meta.academic_year : null) ??
        extractAcademicYear(`${doc.title} ${doc.source}`);
      return {
        id: doc.id,
        document_id: doc.id,
        title: doc.title,
        source_url: doc.source || '',
        capture_date: (typeof meta.capture_date === 'string' && meta.capture_date) || doc.added,
        effective_date: typeof meta.effective_date === 'string' ? meta.effective_date : null,
        academic_year: year,
        digest: doc.digest,
        version:
          typeof meta.version === 'number' || typeof meta.version === 'string' ? meta.version : null,
        status,
        change_summary: typeof meta.change_summary === 'string' ? meta.change_summary : null,
        previous_version_id:
          typeof meta.previous_version_id === 'number' ? meta.previous_version_id : null,
        scope: doc.scope,
        review_supported: false,
      };
    });
}

function normalizeProviderPayload(raw: any): ProviderInfo[] {
  const source = Array.isArray(raw?.providers)
    ? raw.providers
    : Array.isArray(raw)
      ? raw
      : raw?.providers && typeof raw.providers === 'object'
        ? Object.entries(raw.providers).map(([id, value]: [string, any]) => ({ id, ...value }))
        : null;

  if (!source) return DEFAULT_PROVIDERS;

  const byId = new Map<string, Partial<ProviderInfo>>();
  for (const item of source) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || item.name || '').toLowerCase();
    if (!id) continue;
    byId.set(id, {
      id: id as ProviderInfo['id'],
      label: item.label || item.name,
      configured: Boolean(item.configured ?? item.enabled ?? item.ready),
      available: typeof item.available === 'boolean' ? item.available : undefined,
      model: typeof item.model === 'string' ? item.model : undefined,
      local: typeof item.local === 'boolean' ? item.local : id === 'ollama',
      hint: typeof item.hint === 'string' ? item.hint : undefined,
      note: typeof item.note === 'string' ? item.note : undefined,
    });
  }

  return DEFAULT_PROVIDERS.map((def) => {
    const patch = byId.get(def.id);
    return patch ? { ...def, ...patch, id: def.id, label: patch.label || def.label } : def;
  });
}

export async function fetchDocuments(): Promise<DocumentRecord[]> {
  return apiFetch<DocumentRecord[]>('/documents');
}

export async function fetchHistory(): Promise<HistoryEntry[]> {
  return apiFetch<HistoryEntry[]>('/history');
}

export async function fetchProvidersStatus(): Promise<ProvidersStatus> {
  try {
    const data = await apiFetch<any>('/providers/status');
    return {
      live: true,
      providers: normalizeProviderPayload(data),
      message: typeof data?.message === 'string' ? data.message : undefined,
    };
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
      return {
        live: false,
        providers: DEFAULT_PROVIDERS,
        message: 'Live provider status endpoint is not connected yet. Directory and guided sample work offline without keys.',
      };
    }
    return {
      live: false,
      providers: DEFAULT_PROVIDERS,
      message: formatRecoveryMessage(err),
    };
  }
}

export async function fetchKnowledge(query = ''): Promise<{ topics: Topic[]; passages: Passage[] }> {
  const qs = query.trim() ? `?query=${encodeURIComponent(query.trim())}` : '';
  return apiFetch<{ topics: Topic[]; passages: Passage[] }>(`/knowledge${qs}`);
}

export async function fetchCollegeAnswer(
  query: string,
  academicYear?: string,
): Promise<CollegeAnswerResponse> {
  const trimmed = query.trim();
  const year = academicYear?.trim() || undefined;

  // Try Developer 3's grounded answer endpoint first when available.
  if (trimmed) {
    try {
      const data = await apiFetch<any>('/ask', {
        question: trimmed,
        academic_year: year ?? null,
      });
      if (data && typeof data === 'object' && ('answer' in data || 'gap' in data || 'citations' in data)) {
        const citations: Citation[] = Array.isArray(data.citations) ? data.citations : [];
        const topics: Topic[] = Array.isArray(data.topics) ? data.topics : [];
        const passages: Passage[] = Array.isArray(data.passages) ? data.passages : [];
        const isGap = Boolean(data.gap || data.mode === 'gap' || data.status === 'evidence gap');
        return {
          mode: isGap ? 'gap' : 'answer',
          query: trimmed,
          answer:
            typeof data.answer === 'string' && data.answer.trim()
              ? data.answer
              : isGap
                ? 'Insufficient verified evidence for this question.'
                : 'Answer generated from official sources.',
          academic_year: normalizeAcademicYear(data.academic_year) ?? year ?? null,
          available_years: Array.isArray(data.available_years) ? data.available_years : undefined,
          evidence_revision:
            typeof data.evidence_revision === 'number'
              ? data.evidence_revision
              : typeof data.revision === 'number'
                ? data.revision
                : null,
          citations,
          topics,
          passages,
          gap_reason: typeof data.gap_reason === 'string' ? data.gap_reason : typeof data.reason === 'string' ? data.reason : undefined,
          next_steps: isGap ? buildGapActions(trimmed, year) : [],
        };
      }
    } catch (err) {
      if (!(err instanceof ApiError && (err.status === 404 || err.status === 405))) {
        throw err;
      }
    }
  }

  // Fallback to the always-available offline directory + indexed passages route.
  const knowledge = await fetchKnowledge(trimmed);
  return buildAnswerFromKnowledge(trimmed, knowledge, year);
}

export async function fetchSourcesOverview(existingDocs?: DocumentRecord[]): Promise<SourcesOverview> {
  try {
    const data = await apiFetch<any>('/sources');
    const rawList: any[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.snapshots)
        ? data.snapshots
        : Array.isArray(data?.sources)
          ? data.sources
          : [];
    const snapshots: SourceSnapshot[] = rawList.map((s) => {
      const rawStatus = String(s.status || 'awaiting_review').toLowerCase();
      let status: SnapshotStatus = 'awaiting_review';
      if (rawStatus === 'approved') status = 'approved';
      else if (rawStatus === 'superseded' || rawStatus === 'archived') status = 'superseded';
      return {
        id: Number(s.id),
        document_id: typeof s.document_id === 'number' ? s.document_id : undefined,
        title: String(s.title || s.source_url || 'Untitled source'),
        source_url: String(s.source_url || s.source || ''),
        capture_date: String(s.capture_date || s.captured_at || s.added || ''),
        effective_date: s.effective_date ? String(s.effective_date) : null,
        academic_year: normalizeAcademicYear(s.academic_year),
        digest: String(s.digest || s.content_hash || ''),
        version: s.version ?? null,
        status,
        change_summary: typeof s.change_summary === 'string' ? s.change_summary : null,
        previous_version_id:
          typeof s.previous_version_id === 'number' ? s.previous_version_id : null,
        scope: typeof s.scope === 'string' ? s.scope : 'college',
        review_supported: s.review_supported ?? true,
        portal_url: typeof s.portal_url === 'string' ? s.portal_url : null,
        review_excerpt: typeof s.review_excerpt === 'string' ? s.review_excerpt : null,
      };
    });
    return { live: true, snapshots };
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
      const docs = existingDocs ?? (await fetchDocuments().catch(() => []));
      return {
        live: false,
        snapshots: adaptDocumentsToSnapshots(docs),
        message: 'Showing indexed documents from /api/documents. Version review and approval actions will activate once /api/sources is connected.',
      };
    }
    throw err;
  }
}

export async function approveSourceSnapshot(snapshotId: number): Promise<void> {
  await apiFetch(`/sources/${snapshotId}/approve`, {});
}

export async function fetchAuditDetail(entry: HistoryEntry): Promise<AuditDetail> {
  for (const path of [`/history/${entry.id}`, `/audit/${entry.id}`]) {
    try {
      const data = await apiFetch<any>(path);
      if (data && typeof data === 'object') {
        const payload = data.payload && typeof data.payload === 'object' ? data.payload : data;
        return {
          ...entry,
          live: true,
          evidence_revision:
            typeof payload.evidence_revision === 'number'
              ? payload.evidence_revision
              : typeof payload.revision === 'number'
                ? payload.revision
                : typeof data.evidence_revision === 'number'
                  ? data.evidence_revision
                  : null,
          verdicts: Array.isArray(payload.verdicts) ? payload.verdicts : undefined,
          items: Array.isArray(payload.items) ? payload.items : undefined,
          passages_used: Array.isArray(payload.passages_used) ? payload.passages_used : undefined,
          reason: typeof payload.reason === 'string' ? payload.reason : undefined,
          stale: Boolean(payload.stale ?? data.stale),
          needs_reassessment: Boolean(payload.needs_reassessment ?? data.needs_reassessment),
          raw_payload: payload,
        };
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
        continue;
      }
      return {
        ...entry,
        live: false,
        message: formatRecoveryMessage(err),
      };
    }
  }
  return {
    ...entry,
    live: false,
    message: 'Extended audit detail (/api/history/{id}) is not connected yet. Basic event metadata is shown above.',
  };
}

export async function uploadDocument(formData: FormData, staff = false): Promise<{ id: number; revision: number }> {
  return apiFetch(staff ? '/documents?staff=true' : '/documents', formData);
}

export async function importOfficialUrl(url: string, staff = false): Promise<{ id: number; revision: number }> {
  return apiFetch(staff ? '/import?staff=true' : '/import', { url });
}

export async function searchOfficialPages(query: string): Promise<SearchResult[]> {
  return apiFetch<SearchResult[]>(`/search?query=${encodeURIComponent(query)}`);
}

export type StudentClaim = {
  id: number;
  text: string;
  added: string;
  evidence_note: string;
  version: number;
  updated: string;
  status: 'submitted' | 'needs information' | 'needs recheck' | 'ready to decide' | 'pending approval' | 'approved' | 'partially approved' | 'closed' | 'rejected';
  workflow?: 'general' | 'fixture' | null;
  attachments?: {id: number; title: string}[];
  note?: string;
  draft_id?: number;
  eligible_count?: number;
  manual_approval?: boolean;
  approved_items?: ExpenseItem[];
  held_items?: ExpenseItem[];
};

function claimForm(text: string, evidenceNote: string, files: File[]) {
  const form = new FormData();
  form.set('text', text);
  form.set('evidence_note', evidenceNote);
  files.forEach(file => form.append('files', file));
  return form;
}

export function expenseName(item: string) {
  const names: Record<string, string> = {
    train: 'Train fare', hotel: 'Accommodation', bus: 'Bus fare', flight: 'Airfare',
    taxi: 'Taxi fare', registration: 'Registration fee', meals: 'Meals', supplies: 'Supplies',
  };
  return names[item] ?? item;
}

export function previewStudentClaim(text: string): Promise<{
  expenses: {name: string; amount: number}[]; purpose: string | null; date: string | null;
}> {
  return apiFetch('/demo/claims/preview', {text});
}

export function submitStudentClaim(text: string, evidenceNote: string, files: File[], provider: string, submissionId?: string,
  onActivity?: (event: SourceActivity) => void): Promise<{id: number}> {
  const form = claimForm(text, evidenceNote, files);
  form.set('provider', provider);
  if (submissionId) form.set('submission_id', submissionId);
  return onActivity ? streamRequest('/api/demo/claims/intake?stream=true', form, onActivity)
    : apiFetch('/demo/claims/intake', form);
}

export function fetchStudentClaims(): Promise<StudentClaim[]> {
  return apiFetch('/demo/claims');
}

export function fetchOwnStudentClaims(claimId?: number): Promise<StudentClaim[]> {
  return apiFetch('/demo/claims/mine' + (claimId ? `?claim_id=${claimId}` : ''));
}

export function editStudentClaim(
  id: number, version: number, text: string, evidenceNote: string, files: File[] = [], replace = false,
): Promise<StudentClaim> {
  if (files.length) {
    const form = claimForm(text, evidenceNote, files);
    form.set('version', String(version));
    form.set('replace_files', String(replace));
    return apiFetch(`/demo/claims/${id}/intake`, form, 'PATCH');
  }
  return apiFetch(`/demo/claims/${id}`, {version, text, evidence_note: evidenceNote}, 'PATCH');
}

export function fetchClaimNextStep(id: number): Promise<{
  claim: StudentClaim; question: string | null; activity: SourceActivity[];
}> {
  return apiFetch(`/demo/claims/${id}/next-step`);
}

export function replyToClaim(
  claim: StudentClaim, expenses: string, evidence: string, files: File[], replace: boolean,
  provider: string, onActivity: (event: SourceActivity) => void,
): Promise<StudentClaim> {
  const form = claimForm(expenses, evidence, files);
  form.set('version', String(claim.version));
  form.set('replace_files', String(replace));
  form.set('provider', provider);
  return streamRequest(`/api/demo/claims/${claim.id}/intake?stream=true`, form, onActivity, 'PATCH');
}

export function approveClaimManually(id: number, reason: string, version: number) {
  return apiFetch(`/demo/claims/${id}/approve`, {reason, version});
}

export const claimIsFinal = (claim: StudentClaim) =>
  ['approved', 'partially approved', 'closed', 'rejected'].includes(claim.status);

export function claimStatusLabel(claim: StudentClaim) {
  const label = claim.status[0].toUpperCase() + claim.status.slice(1);
  return claimIsFinal(claim) ? `Decided · ${label}` : label;
}

export interface ClaimTimelineEntry { id: number; added: string; label: string; note?: string | null }

export function fetchClaimDetail(id: number): Promise<{report: InvestigationResult | null; timeline: ClaimTimelineEntry[]}> {
  return apiFetch(`/demo/claims/${id}`);
}

export function requestClaimInformation(id: number, reason: string, version?: number) {
  return apiFetch(`/demo/claims/${id}/request-information`, {reason, version});
}

export function closeStudentClaim(claimId: number, reason: string, version?: number) {
  return apiFetch(`/demo/claims/${claimId}/close`, {reason, version});
}

export function reviewDemoRecommendation(answer: string, claimId?: number, claimVersion?: number): Promise<InvestigationResult> {
  return apiFetch<InvestigationResult>('/demo/review', {answer, claim_id: claimId, claim_version: claimVersion});
}

export function updateDemoEvidence(stage: 'approval' | 'unsigned' | 'revoke' | 'reset') {
  return apiFetch(`/demo/review/evidence/${stage}`, {});
}

export async function createSimulatedDraft(
  investigationId: number,
  authorized: boolean,
  recommendation?: string,
): Promise<DraftResponse> {
  return apiFetch<DraftResponse>('/drafts', {
    investigation_id: investigationId,
    authorized,
    recommendation,
  });
}

export async function checkExpense(payload: Record<string, unknown>): Promise<ExpenseCheckResult> {
  return apiFetch<ExpenseCheckResult>('/expense-check', payload);
}

export async function investigateRecommendation(
  answer: string,
  provider: string,
): Promise<InvestigationResult> {
  return apiFetch<InvestigationResult>('/investigate', { answer, provider });
}

export type DemoRole = 'viewer' | 'reviewer';

export function fetchDemoRole(): Promise<{role: DemoRole}> {
  return apiFetch('/demo/session');
}

export function switchDemoRole(role: DemoRole): Promise<{role: DemoRole}> {
  return role === 'reviewer' ? apiFetch('/demo/session/reviewer', {}) : apiFetch('/demo/session', undefined, 'DELETE');
}

export interface SourceActivity {
  operation: 'catalog' | 'search' | 'scrape' | 'index';
  state: 'started' | 'succeeded' | 'unavailable';
  url?: string | null;
  method?: 'olostep' | 'direct' | null;
}

type ChatMessage<T> = {type: 'activity'; event: SourceActivity} |
  {type: 'reply'; reply: T} | {type: 'error'; message: string; status?: number};

export async function streamChat<T>(body: object, onActivity: (event: SourceActivity) => void): Promise<T> {
  return streamRequest('/api/chat/stream', body, onActivity);
}

async function streamRequest<T>(
  url: string, body: object | FormData, onActivity: (event: SourceActivity) => void, method = 'POST',
): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch(url, {
    method, headers: form ? undefined : {'Content-Type': 'application/json'},
    body: form ? body : JSON.stringify(body),
  });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => null);
    throw new ApiError(response.status, typeof data?.detail === 'string' ? data.detail :
      data?.detail?.[0]?.msg || 'Could not start the request.');
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      pending += value;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (!line) continue;
        const message = JSON.parse(line) as ChatMessage<T>;
        if (message.type === 'activity') onActivity(message.event);
        if (message.type === 'reply') return message.reply;
        if (message.type === 'error') throw new ApiError(message.status ?? 502, message.message);
      }
    }
    throw new ApiError(502, 'The chat connection ended before an answer arrived.');
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
