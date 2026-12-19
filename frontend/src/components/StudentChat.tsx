import React, { useEffect, useRef, useState } from 'react';
import { claimIsFinal, claimStatusLabel, comparePortalLinks, expenseName, fetchClaimNextStep, fetchOwnStudentClaims, formatRecoveryMessage, previewStudentClaim, replyToClaim, streamChat, submitStudentClaim } from '../api';

import type { SourceActivity, StudentClaim } from '../api';

type Provider = 'groq' | 'ollama';

interface ChatCitation {
  id: number | null;
  title: string;
  url: string;
  locator: string | null;
  quote: string | null;
  academic_year: string | null;
  fetched_at: string | null;
  checked_at?: string;
  verification?: 'verified' | 'unverified';
}

interface Reply {
  status: 'answer' | 'clarification' | 'gap';
  answer: string;
  area?: string | null;
  next_step: string | null;
  claimUpdate?: number;
  citations: ChatCitation[];
  academic_year: string | null;
  freshness: 'stored' | 'refreshed' | 'unconfirmed' | 'staff';
  clarify?: ('year' | 'application' | 'category')[];
  schemes?: {name: string; url: string; quote: string; category: string; deadline: string; checked_at: string}[];
  portal?: {url: string; label: string; notice_id?: number};
}

const SUGGESTIONS = [
  ['College rules', 'What are the attendance rules for 2026–27?'],
  ['Scholarships', 'List scholarship schemes for OBC students'],
  ['Raise a claim', 'I want to raise a reimbursement claim'],
  ['Track claims', 'What is the status of my claims?'],
];

interface Turn {
  question: string;
  fullQuestion: string;
  reply?: Reply;
  error?: string;
  activity?: SourceActivity[];
}

function activityLabel(event: SourceActivity) {
  if (event.operation === 'index') return event.method === 'olostep'
    ? 'Found via Olostep · Indexed by TruthEngine' : 'Fetched directly · Indexed by TruthEngine';
  if (event.method === 'direct' && event.operation === 'catalog') {
    return event.state === 'started' ? 'Checking the hosted Documents catalog…'
      : event.state === 'succeeded' ? 'Checked the hosted Documents catalog' : 'Hosted Documents catalog unavailable';
  }
  if (event.state === 'unavailable') return 'Olostep lookup unavailable';
  if (event.state === 'started') {
    if (event.operation === 'catalog') return 'Olostep is checking the document catalog…';
    if (event.operation === 'search') return 'Olostep is searching official sites…';
    return 'Olostep is reading an official page…';
  }
  if (event.operation === 'catalog') return 'Olostep checked the document catalog';
  if (event.operation === 'search') return 'Olostep searched official sites';
  return 'Olostep read an official page';
}

function SourceActivitySummary({activity, reply}: {activity: SourceActivity[]; reply: Reply}) {
  const outcomes = activity.filter(event => event.state !== 'started');
  const retrieved = new Set(outcomes.filter(event => event.state === 'succeeded' &&
    (event.operation === 'index' || event.operation === 'scrape')).map(event => event.url));
  const cached = reply.citations.some(citation => citation.id != null &&
    (citation.verification || citation.checked_at) && !retrieved.has(citation.url.split('#', 1)[0]));
  if (!outcomes.length && !cached) return null;
  return <div className="chat-source-activity">
    <strong>Source activity</strong>
    <ul>
      {outcomes.map((event, i) => <li key={i}>
        {event.url ? <a href={event.url} target="_blank" rel="noreferrer">{activityLabel(event)}</a> : activityLabel(event)}
      </li>)}
      {cached && <li>Used previously indexed evidence</li>}
    </ul>
  </div>;
}

function quickReplies(fields: Reply['clarify']) {
  if (fields?.includes('category')) return ['OBC', 'SC', 'ST', 'VJNT', 'SBC', 'EWS'];
  if (fields?.includes('year')) {
    const today = new Date();
    const start = today.getFullYear() - Number(today.getMonth() < 6);
    return [start, start - 1].map(year => `${year}–${String(year + 1).slice(-2)}`);
  }
  return fields?.includes('application') ? ['Fresh application', 'Renewal'] : [];
}

export function StudentChat() {
  const [draft, setDraft] = useState('');
  const [provider, setProvider] = useState<Provider>('groq');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState(false);
  const [context, setContext] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState('');
  const [replaceFiles, setReplaceFiles] = useState(false);
  const [claim, setClaim] = useState<{
    step: 'expenses' | 'evidence' | 'confirm';
    expenses: string;
    evidence: string;
    target?: StudentClaim;
  } | null>(null);
  const posting = useRef(false);
  const submissionId = useRef<string>();
  const field = useRef<HTMLInputElement>(null);
  const latest = useRef<HTMLElement>(null);

  useEffect(() => {
    if (turns.length) latest.current?.scrollIntoView({block: 'nearest'});
  }, [turns]);

  function clearClaim() {
    setClaim(null);
    setFiles([]);
    setFileError('');
    setReplaceFiles(false);
    submissionId.current = undefined;
  }

  async function claimReply(question: string, onActivity: (event: SourceActivity) => void): Promise<Reply | null> {
    const wantsClaim = /\b(?:raise|file|submit|start|open|make)\b.{0,55}\b(?:reimbursement|expense|claim)\b/i.test(question)
      || /^(?:(?:please|i want to|i need to|i would like to|i'd like to|i)\s+)?(?:claim|reimburse)\b/i.test(question)
      || /\b(?:reimbursement|reimbursed)\b.*(?:₹|\b\d+\s*(?:rs|inr)\b)/i.test(question);
    const statusRequest = /^(?:show |list |check |track )?my claims[.!]?$/i.test(question)
      || (/^(?:what|where|how|has|is|was|can|did|show|track|check|list|status|any update)\b/i.test(question)
        && /\b(?:status|track|check on|update|approved|rejected|closed)\b/i.test(question)
        && /\bclaims?\b/i.test(question));
    const update = /^(?:please\s+)?(?:update|edit|reply to|add evidence (?:to|for))\s+(?:my\s+)?claim\s*#?\s*(\d+)[.!?]?$/i.exec(question);
    if (!claim && !wantsClaim && !statusRequest && !update) return null;
    const reply = (answer: string): Reply => ({
      status: 'answer', area: 'claim', answer, citations: [], freshness: 'stored',
      next_step: null, academic_year: null,
    });
    const preview = async (expenses: string, evidence: string, target = claim?.target) => {
      const details = await previewStudentClaim(expenses);
      const summary = details.expenses.map(item => `${item.name} · ₹${item.amount.toLocaleString('en-IN')}`).join(', ');
      submissionId.current = crypto.randomUUID();
      setClaim({step: 'confirm', expenses, evidence, target});
      return reply([
        target ? `Here’s the update for claim #${target.id}.` : 'Here’s what I’ll send for review.',
        expenses,
        summary || 'I couldn’t identify each expense and amount. You can clarify them or let the reviewer check.',
        [details.purpose, details.date].filter(Boolean).join(' · '),
        `Supporting evidence: ${evidence}`,
        `PDFs: ${files.map(file => file.name).join(', ') || 'None attached'}`,
        'Reply “submit” to confirm, “edit expenses” or “edit evidence” to make a change, or “cancel”.',
      ].filter(Boolean).join('\n'));
    };
    if (update) {
      const id = Number(update[1]);
      const rows = await fetchOwnStudentClaims(id);
      const existing = rows[0];
      if (!existing) return reply('I couldn’t find that claim for this browser.');
      if (claimIsFinal(existing)) return reply(`Claim #${id} already has a final decision.`);
      const {claim: target, question: followUp} = await fetchClaimNextStep(id);
      if (claimIsFinal(target)) return reply(`Claim #${id} already has a final decision.`);
      clearClaim();
      setClaim({step:'evidence', expenses:target.text, evidence:target.evidence_note, target});
      return reply([
        `Updating claim #${id}.`, followUp,
        'Reply with the new information, attach a PDF below, or say “edit expenses” to change the amount.',
      ].filter(Boolean).join('\n'));
    }
    if (statusRequest) {
      const number = question.match(/#\s*(\d+)|\bclaim\s+(\d+)\b/i);
      const rows = await fetchOwnStudentClaims(number ? Number(number[1] ?? number[2]) : undefined);
      if (!rows.length) return reply(number ? 'I couldn’t find that claim for this browser.' : 'You haven’t submitted any claims from this browser yet.');
      const summary = reply(rows.map(row => [
        `Claim #${row.id} · ${claimStatusLabel(row)}`,
        row.approved_items?.length ? `Approved for a simulated draft: ${row.approved_items.map(
          item => `${expenseName(item.item)} (₹${item.amount.toLocaleString('en-IN')})`).join(', ')}.` : '',
        row.held_items?.length ? `Excluded: ${row.held_items.map(item => `${expenseName(item.item)} (₹${item.amount.toLocaleString('en-IN')}). ${(item.next_steps ?? []).join(' ')}`).join(' ')}` : '',
        row.draft_id ? `Simulated draft #${row.draft_id}.` : '',
        row.manual_approval ? 'Reviewer approved this claim without creating a draft.' : '',
        row.note ? `${row.status === 'needs information' ? 'Information requested' : 'Reviewer note'}: ${row.note}` : '',
        !claimIsFinal(row) ? `To respond in chat, say “update claim #${row.id}”.` : '',
      ].filter(Boolean).join('\n')).join('\n\n'));
      return rows.length === 1 && !claimIsFinal(rows[0]) ? {...summary, claimUpdate: rows[0].id} : summary;
    }
    if (claim && /^(?:cancel|stop|never mind)[.!]?$/i.test(question)) {
      clearClaim();
      return reply('I’ve cancelled this draft. What else can I help you with?');
    }
    const confirm = /^(?:yes|confirm|submit(?: (?:the )?claim)?|send it)[.!]?$/i.test(question);
    if (claim?.step === 'confirm' && confirm) {
      const target = claim.target;
      const updated = target
        ? await replyToClaim(target, claim.expenses, claim.evidence, files, replaceFiles && files.length > 0, provider, onActivity)
        : null;
      if (updated && updated.version === target?.version) {
        return reply('There are no new details to send yet. Add information, attach a new PDF, or edit the expense.');
      }
      const {id} = updated ?? await submitStudentClaim(
        claim.expenses, claim.evidence, files, provider, submissionId.current, onActivity,
      );
      clearClaim();
      const next = await fetchClaimNextStep(id).catch(() => null);
      const summary = reply([
        target ? `I updated claim #${id} and sent it back for review.` : `I’ve submitted claim #${id} for review.`,
        next?.question,
        next?.question ? `Say “update claim #${id}” to respond here.` : `Ask “What’s the status of claim #${id}?” to track it here.`,
      ].filter(Boolean).join('\n'));
      return next && !claimIsFinal(next.claim) ? {...summary, claimUpdate: id} : summary;
    }
    if (claim?.step === 'confirm') {
      if (/\b(?:edit|change|update|replace)\b.*\bevidence\b/i.test(question)) {
        setClaim({...claim, step:'evidence'});
        return reply('Attach a PDF or tell me what evidence you want to include.');
      }
      if (/\b(?:edit|change|update|replace)\b.*\b(?:expenses?|amount|details)\b/i.test(question)) {
        setClaim({...claim, step:'expenses'});
        return reply('Please send the updated expense list with an amount for each item.');
      }
      return reply('Your claim is ready to send. Reply “submit”, “edit expenses”, “edit evidence”, or “cancel”.');
    }
    if (claim?.step === 'evidence') {
      if (claim.target && /^edit (?:expenses?|amount|details)[.!]?$/i.test(question)) {
        setClaim({...claim, step:'expenses'});
        return reply('Send the updated expense details with the correct amount and event.');
      }
      if (confirm && !files.length) return reply('Attach a ticket or receipt, describe what you have, or say “none” to continue.');
      const noEvidence = /^(?:none|no(?: evidence| receipt| ticket| documents?)?|nothing|skip|not yet)[.!]?$/i.test(question);
      const evidence = confirm || noEvidence || question === 'See attached PDFs'
        ? (claim.target?.evidence_note || (files.length ? 'See attached PDFs' : 'None reported')) : question;
      return preview(claim.expenses, evidence);
    }
    if (!/(?:₹|\b(?:inr|rs\.?|rupees)\s*)\s*\d|\d\s*(?:rupees|inr|rs\b)/i.test(question) || confirm) {
      setClaim({step:'expenses', expenses:'', evidence:claim?.evidence ?? '', target:claim?.target});
      return reply('What are you claiming, how much did it cost in INR, and what was it for? Include the event name and date if you know them.');
    }
    const expenses = question.replace(/^(?:i (?:want|need|would like) to |please )?(?:raise|file|submit) (?:a |my )?(?:reimbursement |expense )?claim for\s+/i, '');
    if (claim?.evidence) {
      return preview(expenses, claim.evidence);
    }
    setClaim({step:'evidence', expenses, evidence:''});
    return reply('Attach a PDF of your ticket, receipt, or written approval below, or describe what you have. If you have no evidence yet, say “none”.');
  }

  async function ask(value: string, newTopic = false, repeat?: string) {
    const question = value.trim();
    if (!question || posting.current) return;
    const isNewQuestion = /\?$|^(what|where|when|how|can|could|does|do|is|tell me)\b/i.test(question);
    const fullQuestion = repeat ?? (!claim && !newTopic && context && !isNewQuestion ? `${context}\n${question}` : question);
    if (fullQuestion.length > 600) {
      setTurns(previous => [...previous, {question, fullQuestion, error: 'This follow-up is too long. Start a new question and include the details that matter.'}]);
      return;
    }
    posting.current = true;
    setDraft('');
    setPending(true);
    setTurns(previous => [...previous, {question, fullQuestion}]);
    try {
      const onActivity = (event: SourceActivity) => setTurns(previous => previous.map((turn, i) => i === previous.length - 1
        ? {...turn, activity: [...(turn.activity ?? []), event]} : turn));
      const reply = (repeat ? null : await claimReply(question, onActivity))
        ?? await streamChat<Reply>({question:fullQuestion, provider}, onActivity);
      setTurns(previous => previous.map((turn, i) => i === previous.length - 1 ? {...turn, reply} : turn));
      setContext(reply.status === 'clarification' || reply.schemes?.length ? fullQuestion : '');
    } catch (error) {
      setTurns(previous => previous.map((turn, i) => i === previous.length - 1
        ? {question, fullQuestion, error:formatRecoveryMessage(error, claim || /\bclaim\b/i.test(question) ? 'claim-intake' : undefined)} : turn));
      setDraft(question);
    } finally {
      posting.current = false;
      setPending(false);
      field.current?.focus({preventScroll:true});
    }
  }

  const latestActivity = turns.at(-1)?.activity?.at(-1);
  const pendingLabel = latestActivity?.state === 'started' ? activityLabel(latestActivity) : 'Checking evidence…';

  return <section className="student-chat" aria-label="Ask Pallotti chat">
    {turns.length === 0 && <div className="chat-suggestions" aria-label="Suggested questions">
      {SUGGESTIONS.map(([topic, question]) => <button key={topic} type="button" onClick={() => ask(question, true)}>
        <strong>{topic}</strong><span>{question}</span>
      </button>)}
    </div>}
    {turns.length > 0 && <div className="chat-transcript" role="log" aria-label="Conversation" aria-live="polite">
      {turns.map((turn, index) => {
        const portal = turn.reply?.portal;
        const previous = portal ? turns.slice(0, index).reverse().find(candidate =>
          candidate.reply?.portal && candidate.reply.academic_year === turn.reply?.academic_year) : undefined;
        const change = comparePortalLinks(previous?.reply?.portal?.url, portal?.url);
        return <article key={index} ref={index === turns.length - 1 ? latest : undefined} className="chat-turn">
        <p className="chat-question">{turn.question}</p>
        {turn.error && <p className="notice notice-error" role="alert">{turn.error}</p>}
        {turn.reply && <div className="chat-reply">
          <p className={turn.reply.area === 'claim' ? 'chat-claim-reply' : undefined}>{turn.reply.answer}</p>
          {!!turn.reply.schemes?.length && <div className="scheme-list">
            {turn.reply.schemes.map(scheme => <article className="scheme-card" key={scheme.url}>
              <h2>{scheme.name}</h2>
              <p>Potential match for {scheme.category} students</p>
              <details><summary>Published category criteria</summary><blockquote>{scheme.quote}</blockquote></details>
              <a href={scheme.url} target="_blank" rel="noreferrer">View scheme and requirements ↗</a>
              <small>Application deadline · {scheme.deadline}</small>
            </article>)}
          </div>}
          {portal && <div className="chat-portal">
            <a className="chat-portal-link" href={portal.url} target="_blank" rel="noreferrer">{portal.label} ↗</a>
            <span>{portal.url}</span>
          </div>}
          {change && <div className="chat-change">
            <strong>Website changed since your previous answer</strong>
            <dl><dt>Previously</dt><dd>{change.before}</dd><dt>Now</dt><dd>{change.after}</dd></dl>
          </div>}
          {turn.reply.status === 'clarification' && index === turns.length - 1 && <div className="chat-choices">
            {quickReplies(turn.reply.clarify).map(choice => <button type="button" key={choice}
              disabled={pending} onClick={() => ask(choice)}>{choice}</button>)}
          </div>}
          {turn.reply.claimUpdate && index === turns.length - 1 && <button className="btn-subtle" type="button"
            disabled={pending} onClick={() => void ask(`Update claim #${turn.reply?.claimUpdate}`)}>Update claim #{turn.reply.claimUpdate}</button>}
          {turn.reply.next_step && <p className="chat-next">{turn.reply.next_step}</p>}
          {(turn.reply.academic_year || turn.reply.freshness === 'refreshed' || turn.reply.freshness === 'staff') && <p className="chat-meta">
            {turn.reply.academic_year && `Academic year ${turn.reply.academic_year}`}
            {turn.reply.academic_year && turn.reply.freshness === 'refreshed' && ' · '}
            {turn.reply.freshness === 'refreshed' && 'Official sources refreshed'}
            {turn.reply.freshness === 'staff' && ' · Approved staff notice'}
          </p>}
          <SourceActivitySummary activity={turn.activity ?? []} reply={turn.reply} />
          {!!turn.reply.citations.length && <div className="chat-references">
            <h2>Sources</h2>
            {turn.reply.citations.map((item, i) => <details key={`${item.id}-${i}`}>
              <summary>{item.title}{item.verification && <span className={`curriculum-status ${item.verification}`}>{item.verification === 'verified' ? 'Verified' : 'Unverified'}</span>}{item.locator?.startsWith('Page ') && ` · ${item.locator}`}</summary>
              {item.quote && <blockquote>{item.quote}</blockquote>}
              <a href={item.url} target="_blank" rel="noreferrer">{item.verification ? 'Open curriculum PDF' : 'Open official source'}</a>
              {(item.checked_at || item.fetched_at) && <small>
                Last checked {new Date(item.checked_at ?? item.fetched_at!).toLocaleDateString('en-IN')}
              </small>}
            </details>)}
          </div>}
          {(portal || turn.reply.area === 'curriculum') && index === turns.length - 1 && <button className="chat-recheck" type="button"
            disabled={pending} onClick={() => ask(turn.question, true, turn.fullQuestion)}>Ask again</button>}
        </div>}
      </article>;
      })}
      {pending && <p className="chat-working" role="status">{pendingLabel}</p>}
    </div>}
    <form className="chat-composer" onSubmit={event => {event.preventDefault(); void ask(draft);}}>
      <label htmlFor="student-question">{context ? 'Your follow-up' : 'Ask a question'}</label>
      <div className="chat-input-row">
        <input ref={field} id="student-question" value={draft} onChange={event => setDraft(event.target.value)}
          placeholder={claim !== null ? 'Describe your claim, or reply submit or cancel' :
            context ? 'e.g. 2026–27, fresh application' : 'Ask a question or raise a claim'}
          maxLength={600} required disabled={pending}/>
        <button className="primary" disabled={pending || !draft.trim()}>Send</button>
      </div>
      {claim && <div className="chat-attachments">
        <label htmlFor="claim-pdfs">Attach tickets or receipts (PDF, up to 3)</label>
        <input id="claim-pdfs" type="file" accept=".pdf,application/pdf" multiple disabled={pending}
          onChange={event => {
            const picked = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            const combined = [...files, ...picked];
            if (combined.length > 3 || picked.some(file => !/\.pdf$/i.test(file.name) || file.size > 4 * 1024 * 1024)) {
              setFileError('Choose up to three PDFs, each no larger than 4 MiB.');
              return;
            }
            setFileError('');
            setFiles(combined);
            if (claim.step === 'confirm') submissionId.current = crypto.randomUUID();
          }} />
        {fileError && <p role="alert">{fileError}</p>}
        {!!files.length && <ul>{files.map((file, index) => <li key={index}>
          {file.name} <button type="button" className="inline-link-btn" disabled={pending}
            onClick={() => {setFiles(files.filter((_, position) => position !== index)); setFileError(''); if (claim.step === 'confirm') submissionId.current = crypto.randomUUID();}}>Remove</button>
        </li>)}</ul>}
        {claim.target?.attachments?.length && files.length > 0 ? <label className="checkbox">
          <input type="checkbox" checked={replaceFiles} disabled={pending}
            onChange={event => setReplaceFiles(event.target.checked)} />
          Replace the earlier PDFs
        </label> : null}
        {claim.step === 'evidence' && !!files.length && <button type="button" className="btn-subtle"
          disabled={pending} onClick={() => void ask('See attached PDFs')}>Continue with PDFs</button>}
        {claim.step === 'confirm' && <button type="button" className="primary"
          disabled={pending} onClick={() => void ask('Submit claim')}>{claim.target ? 'Send update' : 'Submit claim'}</button>}
      </div>}
      <div className="chat-options">
        {claim ? <small>Use sample receipts in this demo. Attachments are stored in the local workspace.</small> : <small>Ask about public information. Leave personal and application details out of the chat.</small>}
        {turns.length > 0 && <button type="button" className="inline-link-btn" disabled={pending}
          onClick={() => {setTurns([]);setContext('');clearClaim();setDraft('');field.current?.focus();}}>New question</button>}
        <details><summary>Model</summary><select aria-label="Chat model provider" value={provider} disabled={pending}
          onChange={event => setProvider(event.target.value as Provider)}>
          <option value="groq">Groq</option><option value="ollama">Local · Ollama</option>
        </select></details>
      </div>
    </form>
  </section>;
}
