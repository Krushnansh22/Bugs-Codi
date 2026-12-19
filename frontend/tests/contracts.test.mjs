import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ES2022,
}}).outputText;
const {
  ApiError,
  adaptDocumentsToSnapshots,
  buildAnswerFromKnowledge,
  comparePortalLinks,
  extractAcademicYear,
  fetchAuditDetail,
  fetchCollegeAnswer,
  fetchProvidersStatus,
  fetchSourcesOverview,
  formatRecoveryMessage,
  shortDigest,
  previewStudentClaim,
  submitStudentClaim,
  replyToClaim,
} = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockJsonResponse(status, payload, contentType = 'application/json') {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': contentType },
  });
}

describe('academic year extraction & formatting', () => {
  it('normalizes 4-digit and 2-digit academic years', () => {
    assert.equal(extractAcademicYear('UG_PG_Academic-Regulations-SVPCET-2026-2027.pdf'), '2026–27');
    assert.equal(extractAcademicYear('Students R&D Policy 2025–26 page 2'), '2025–26');
    assert.equal(extractAcademicYear('2023-24 rules'), '2023–24');
    assert.equal(extractAcademicYear('No year mentioned here'), null);
  });

  it('shortens SHA-256 digests safely', () => {
    assert.equal(shortDigest('abcdef0123456789abcdef'), 'abcdef012345…');
    assert.equal(shortDigest('short'), 'short');
    assert.equal(shortDigest(''), '—');
  });
});

describe('question results & evidence gaps', () => {
  it('builds a directory answer when official topics match', () => {
    const result = buildAnswerFromKnowledge('Does the college have hostels?', {
      topics: [
        {
          topic: 'Student hostels',
          summary: 'The college lists on-campus boys and girls hostels.',
          source: 'https://www.stvincentngp.edu.in/hostels',
        },
      ],
      passages: [],
    });
    assert.equal(result.mode, 'directory');
    assert.equal(result.citations.length, 1);
    assert.equal(result.academic_year, null);
    assert.equal(result.next_steps?.some((a) => a.kind === 'select_year'), true);
  });

  it('returns an evidence gap with next steps when no sources match', () => {
    const result = buildAnswerFromKnowledge('weather forecast tomorrow', {
      topics: [],
      passages: [],
    });
    assert.equal(result.mode, 'gap');
    assert.equal(result.next_steps?.some((a) => a.kind === 'select_year'), true);
    assert.equal(result.next_steps?.some((a) => a.kind === 'search_circular'), true);
    assert.equal(result.next_steps?.some((a) => a.kind === 'upload_document'), true);
  });

  it('flags an academic year mismatch gap when requested year is unavailable', () => {
    const result = buildAnswerFromKnowledge(
      'conference train fare',
      {
        topics: [
          {
            topic: 'Conference travel and student research',
            summary: 'The 2025–26 Students R&D Policy describes travel support.',
            source: 'https://stvincentngp.edu.in/documents/R%26D/Students-R%26D-policy-2025-2026.pdf#page=2',
          },
        ],
        passages: [],
      },
      '2026–27',
    );
    assert.equal(result.mode, 'gap');
    assert.equal(result.academic_year, '2026–27');
    assert.deepEqual(result.available_years, ['2025–26']);
    assert.match(result.answer, /2026–27/);
  });

  it('uses /api/ask when available and falls back to /api/knowledge on 404', async () => {
    globalThis.fetch = async (url) => {
      if (String(url).startsWith('/api/ask')) {
        return mockJsonResponse(404, { detail: 'Not found' });
      }
      if (String(url).startsWith('/api/knowledge')) {
        return mockJsonResponse(200, {
          topics: [
            {
              topic: 'Student hostels',
              summary: 'Boys and girls hostels are on campus.',
              source: 'https://www.stvincentngp.edu.in/hostels',
            },
          ],
          passages: [],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };
    const res = await fetchCollegeAnswer('hostels');
    assert.equal(res.mode, 'directory');
    assert.equal(res.topics[0].topic, 'Student hostels');
  });

  it('handles grounded /api/ask response with evidence revision and citations', async () => {
    globalThis.fetch = async () =>
      mockJsonResponse(200, {
        answer: 'Yes, the college provides on-campus boys and girls hostels.',
        academic_year: '2026–27',
        evidence_revision: 4,
        citations: [
          {
            id: 12,
            title: 'Hostels page',
            locator: 'Section 1',
            quote: 'On-campus boys and girls hostels are available.',
            source: 'https://www.stvincentngp.edu.in/hostels',
          },
        ],
      });
    const res = await fetchCollegeAnswer('hostels', '2026–27');
    assert.equal(res.mode, 'answer');
    assert.equal(res.academic_year, '2026–27');
    assert.equal(res.evidence_revision, 4);
    assert.equal(res.citations.length, 1);
  });
});

describe('provider status & recovery messages', () => {
  it('never fails offline when /api/providers/status returns 404', async () => {
    globalThis.fetch = async () => mockJsonResponse(404, { detail: 'Not found' });
    const status = await fetchProvidersStatus();
    assert.equal(status.live, false);
    assert.equal(status.providers.length, 4);
    assert.match(status.message ?? '', /offline/i);
  });

  it('normalizes configured providers without leaking credentials', async () => {
    globalThis.fetch = async () =>
      mockJsonResponse(200, {
        providers: [
          { id: 'groq', label: 'Groq', configured: true, model: 'llama-3.3-70b-versatile', api_key: 'SECRET' },
          { id: 'ollama', configured: false },
          { id: 'olostep', configured: true },
        ],
      });
    const status = await fetchProvidersStatus();
    assert.equal(status.live, true);
    const groq = status.providers.find((p) => p.id === 'groq');
    assert.equal(groq?.configured, true);
    assert.equal(groq?.model, 'llama-3.3-70b-versatile');
    assert.equal('api_key' in (groq ?? {}), false);
  });

  it('turns backend errors into student-friendly recovery instructions', () => {
    assert.match(
      formatRecoveryMessage(new ApiError(503, 'Add GROQ_API_KEY to the server .env file')),
      /Ollama/i,
    );
    assert.match(
      formatRecoveryMessage(new ApiError(409, 'Run a fresh investigation before preparing this draft.')),
      /evidence changed/i,
    );
    assert.match(
      formatRecoveryMessage(new ApiError(404, 'Not Found'), 'source-approve'),
      /\/api\/sources/,
    );
  });
});

describe('source review & audit detail contracts', () => {
  it('separates college documents from demo fixtures in fallback snapshots', () => {
    const snapshots = adaptDocumentsToSnapshots([
      {
        id: 1,
        title: 'Demo rail circular',
        source: '',
        digest: '1111111111111111',
        metadata: '{}',
        added: '2026-12-01',
        scope: 'demo',
      },
      {
        id: 2,
        title: 'R&D Policy 2025-26',
        source: 'https://stvincentngp.edu.in/documents/R%26D/Students-R%26D-policy-2025-2026.pdf',
        digest: 'abcdef0123456789abcdef',
        metadata: JSON.stringify({ status: 'awaiting_review', version: 2 }),
        added: '2026-12-02',
        scope: 'college',
      },
    ]);
    assert.equal(snapshots.length, 1);
    assert.equal(snapshots[0].status, 'awaiting_review');
    assert.equal(snapshots[0].academic_year, '2025–26');
    assert.equal(snapshots[0].version, 2);
    assert.equal(snapshots[0].review_supported, false);
  });

  it('reads live /api/sources snapshot list with approval enabled', async () => {
    globalThis.fetch = async () =>
      mockJsonResponse(200, {
        snapshots: [
          {
            id: 7,
            title: 'Hostels page snapshot',
            source_url: 'https://www.stvincentngp.edu.in/hostels',
            capture_date: '2026-12-18',
            academic_year: '2026-27',
            content_hash: 'deadbeef12345678',
            version: 1,
            status: 'awaiting_review',
          },
        ],
      });
    const overview = await fetchSourcesOverview();
    assert.equal(overview.live, true);
    assert.equal(overview.snapshots.length, 1);
    assert.equal(overview.snapshots[0].review_supported, true);
    assert.equal(overview.snapshots[0].academic_year, '2026–27');
  });

  it('falls back gracefully when /api/history/{id} is unavailable', async () => {
    globalThis.fetch = async () => mockJsonResponse(404, { detail: 'Not Found' });
    const detail = await fetchAuditDetail({
      id: 9,
      scope: 'demo',
      kind: 'investigation',
      added: '2026-12-19 10:00:00',
    });
    assert.equal(detail.live, false);
    assert.equal(detail.id, 9);
    assert.match(detail.message ?? '', /not connected/i);
  });

  it('returns live audit detail verdicts and evidence revision', async () => {
    globalThis.fetch = async () =>
      mockJsonResponse(200, {
        id: 10,
        scope: 'demo',
        kind: 'investigation',
        added: '2026-12-19 10:05:00',
        payload: {
          revision: 3,
          verdicts: [{ claim: 'Train fare qualifies', status: 'supported', reason: 'Rule and ticket present.', citations: [] }],
          items: [{ item: 'train', amount: 840, dependencies: ['approval', 'train'], allowed: true }],
        },
      });
    const detail = await fetchAuditDetail({
      id: 10,
      scope: 'demo',
      kind: 'investigation',
      added: '2026-12-19 10:05:00',
    });
    assert.equal(detail.live, true);
    assert.equal(detail.evidence_revision, 3);
    assert.equal(detail.verdicts?.length, 1);
    assert.equal(detail.items?.[0].allowed, true);
  });
});

it('shows a before and after comparison only when the scholarship destination changed', () => {
  const before = 'https://mahadbt2.maharashtra.gov.in/';
  const after = 'https://stvincentngp.edu.in/test-scholarship-portal';
  assert.equal(comparePortalLinks(undefined, after), null);
  assert.equal(comparePortalLinks(before, before), null);
  assert.deepEqual(comparePortalLinks(before, after), {before, after});
});

describe('claim intake', () => {
  it('explains that the backend needs a restart when the preview route responds with 405', async () => {
    globalThis.fetch = async (url, request) => {
      assert.equal(url, '/api/demo/claims/preview');
      assert.equal(request.method, 'POST');
      assert.deepEqual(JSON.parse(request.body), {text: 'Bus fare ₹650'});
      return mockJsonResponse(405, {detail: 'Method Not Allowed'});
    };
    await assert.rejects(previewStudentClaim('Bus fare ₹650'), error => {
      assert.match(formatRecoveryMessage(error, 'claim-intake'), /Restart TruthEngine/);
      return true;
    });
  });

  it('streams lookup activity and updates the existing claim version in chat', async () => {
    const event = {operation: 'search', state: 'succeeded'};
    const claim = {id: 42, version: 73};
    const updated = {...claim, version: 74};
    globalThis.fetch = async (url, request) => {
      assert.equal(url, '/api/demo/claims/42/intake?stream=true');
      assert.equal(request.method, 'PATCH');
      assert.equal(request.body.get('version'), '73');
      assert.equal(request.body.get('evidence_note'), 'New details');
      return new Response([
        JSON.stringify({type: 'activity', event}),
        JSON.stringify({type: 'reply', reply: updated}),
      ].join('\n') + '\n', {headers: {'Content-Type': 'application/x-ndjson'}});
    };
    const events = [];
    assert.deepEqual(await replyToClaim(claim, 'Train fare ₹400', 'New details', [], false, 'groq',
      entry => events.push(entry)), updated);
    assert.deepEqual(events, [event]);
  });

  it('submits the no-evidence reply as multipart without a file and keeps the retry identifier', async () => {
    globalThis.fetch = async (url, request) => {
      assert.equal(url, '/api/demo/claims/intake');
      assert.equal(request.method, 'POST');
      assert.equal(request.body.get('evidence_note'), 'None reported');
      assert.equal(request.body.get('submission_id'), 'retryable-id');
      assert.equal(request.body.getAll('files').length, 0);
      return mockJsonResponse(200, {id: 9});
    };
    assert.deepEqual(await submitStudentClaim('Bus fare ₹650', 'None reported', [], 'groq', 'retryable-id'), {id: 9});
  });
});
