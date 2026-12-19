export type WorkflowId = 'sample' | 'questions';

export type ProviderId = 'groq' | 'ollama' | 'hosted' | 'olostep';

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  configured: boolean;
  available?: boolean;
  model?: string;
  local?: boolean;
  hint?: string;
  note?: string;
}

export interface ProvidersStatus {
  /** Whether the backend status endpoint responded live (false = offline/fallback). */
  live: boolean;
  providers: ProviderInfo[];
  message?: string;
}

export interface Topic {
  topic: string;
  summary: string;
  source: string;
  terms?: string[];
  academic_year?: string;
}

export interface Passage {
  id: number;
  title: string;
  locator: string;
  body: string;
  source?: string;
  metadata?: string;
  academic_year?: string;
  document_version?: number | string;
}

export interface Citation {
  id?: number;
  title: string;
  locator: string;
  quote?: string;
  body?: string;
  source?: string;
  academic_year?: string;
  document_version?: number | string;
}

export type AnswerMode = 'answer' | 'directory' | 'gap';

export interface CollegeAnswerResponse {
  mode: AnswerMode;
  query: string;
  answer: string;
  academic_year?: string | null;
  available_years?: string[];
  evidence_revision?: number | null;
  citations: Citation[];
  topics: Topic[];
  passages: Passage[];
  gap_reason?: string;
  next_steps?: GapAction[];
}

export interface GapAction {
  kind: 'select_year' | 'search_circular' | 'upload_document' | 'browse_topics';
  label: string;
  description?: string;
  year?: string;
  query?: string;
}

export interface Verdict {
  key?: string;
  claim: string;
  status: 'supported' | 'contradicted' | 'conflicting' | 'insufficient evidence' | string;
  reason: string;
  citations: Citation[];
  needs_reassessment?: boolean;
  next_step?: string;
}

export interface ExpenseItem {
  item: string;
  amount: number;
  dependencies: string[];
  allowed: boolean;
  next_steps?: string[];
}

export interface InvestigationStep {
  round: number;
  query: string;
  passages: number[];
}

export interface InvestigationResult {
  workflow?: 'general';
  follow_up?: string | null;
  checks?: string[];
  activity?: import('./api').SourceActivity[];
  id: number;
  revision: number;
  verdicts: Verdict[];
  items?: ExpenseItem[];
  steps?: InvestigationStep[];
  next_step?: string | null;
  stale?: boolean;
  submitted?: string;
  claim_version?: number;
  same_session?: boolean;
  corrections?: { text: string; citations: Citation[] }[];
  evidence?: { id: number; fixture: string; status: string; title: string; digest: string }[];
}

export interface ExpenseCheckResult {
  status: string;
  next_steps: string[];
  topics: Topic[];
  passages: Passage[];
}

export interface DocumentRecord {
  id: number;
  title: string;
  source: string;
  digest: string;
  metadata: string;
  added: string;
  scope: 'demo' | 'college' | string;
}

export type SnapshotStatus = 'awaiting_review' | 'approved' | 'superseded';

export interface SourceSnapshot {
  id: number;
  document_id?: number;
  title: string;
  source_url: string;
  capture_date: string;
  effective_date?: string | null;
  academic_year?: string | null;
  digest: string;
  version?: number | string | null;
  status: SnapshotStatus;
  change_summary?: string | null;
  previous_version_id?: number | null;
  scope?: string;
  /** True if backed by the review API, false if adapted from /api/documents. */
  review_supported: boolean;
  portal_url?: string | null;
  review_excerpt?: string | null;
}

export interface SourcesOverview {
  live: boolean;
  snapshots: SourceSnapshot[];
  message?: string;
}

export interface HistoryEntry {
  id: number;
  scope: 'demo' | 'college' | string;
  kind: string;
  added: string;
}

export interface AuditDetail extends HistoryEntry {
  live: boolean;
  evidence_revision?: number | null;
  verdicts?: Verdict[];
  items?: ExpenseItem[];
  passages_used?: Array<{ id?: number; title?: string; locator?: string }>;
  reason?: string;
  stale?: boolean;
  needs_reassessment?: boolean;
  raw_payload?: Record<string, unknown>;
  message?: string;
}

export interface SearchResult {
  url: string;
  title: string;
}

export interface InvestigationProgress {
  active: boolean;
  stage: 'extracting' | 'retrieving' | 'verifying' | 'done' | 'error';
  message: string;
  provider?: string;
}

export interface DraftResponse {
  id: number;
  investigation_id: number;
  items: ExpenseItem[];
  held_items?: ExpenseItem[];
}
