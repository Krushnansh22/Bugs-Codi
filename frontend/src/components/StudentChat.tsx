import React, { useEffect, useRef, useState } from 'react';
import { comparePortalLinks, formatRecoveryMessage, streamChat } from '../api';

import type { SourceActivity } from '../api';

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
  ['Student services', 'Where can I ask for a bonafide certificate?'],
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
  const field = useRef<HTMLInputElement>(null);
  const latest = useRef<HTMLElement>(null);

  useEffect(() => {
    if (turns.length) latest.current?.scrollIntoView({block: 'nearest'});
  }, [turns]);

  async function ask(value: string, newTopic = false, repeat?: string) {
    const question = value.trim();
    if (!question || pending) return;
    const isNewQuestion = /\?$|^(what|where|when|how|can|could|does|do|is|tell me)\b/i.test(question);
    const fullQuestion = repeat ?? (!newTopic && context && !isNewQuestion ? `${context}\n${question}` : question);
    if (fullQuestion.length > 600) {
      setTurns(previous => [...previous, {question, fullQuestion, error: 'This follow-up is too long. Start a new question and include the details that matter.'}]);
      return;
    }
    setDraft('');
    setPending(true);
    setTurns(previous => [...previous, {question, fullQuestion}]);
    try {
      const reply = await streamChat<Reply>({question:fullQuestion, provider}, event => {
        setTurns(previous => previous.map((turn, i) => i === previous.length - 1
          ? {...turn, activity: [...(turn.activity ?? []), event]} : turn));
      });
      setTurns(previous => previous.map((turn, i) => i === previous.length - 1 ? {...turn, reply} : turn));
      setContext(reply.status === 'clarification' || reply.schemes?.length ? fullQuestion : '');
    } catch (error) {
      setTurns(previous => previous.map((turn, i) => i === previous.length - 1
        ? {question, fullQuestion, error:formatRecoveryMessage(error)} : turn));
      setDraft(question);
    } finally {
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
          <p>{turn.reply.answer}</p>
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
          placeholder={context ? 'e.g. 2026–27, fresh application' : 'e.g. Where do I apply for a scholarship?'}
          maxLength={600} required disabled={pending}/>
        <button className="primary" disabled={pending || !draft.trim()}>Send</button>
      </div>
      <div className="chat-options">
        <small>Ask about public information. Leave personal and application details out of the chat.</small>
        {turns.length > 0 && <button type="button" className="inline-link-btn" disabled={pending}
          onClick={() => {setTurns([]);setContext('');setDraft('');field.current?.focus();}}>New question</button>}
        <details><summary>Model</summary><select aria-label="Chat model provider" value={provider} disabled={pending}
          onChange={event => setProvider(event.target.value as Provider)}>
          <option value="groq">Groq</option><option value="ollama">Local · Ollama</option>
        </select></details>
      </div>
    </form>
  </section>;
}
