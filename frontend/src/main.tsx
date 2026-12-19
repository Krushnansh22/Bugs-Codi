import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

const example = 'All competition travel expenses, including the ₹840 train fare and ₹2,200 hotel bill for event D-26, are automatically reimbursable.';
const money = new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR', maximumFractionDigits:0});
const policy = 'https://stvincentngp.edu.in/documents/R%26D/Students-R%26D-policy-2025-2026.pdf#page=2';

async function api(path: string, body?: object | FormData) {
  const response = await fetch('/api' + path, body ? {
    method: 'POST',
    headers: body instanceof FormData ? {} : {'Content-Type':'application/json'},
    body: body instanceof FormData ? body : JSON.stringify(body),
  } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Check your inputs and try again.');
  return data;
}

const workflows = [
  {id:'sample', title:'Try a sample', description:'See why a train expense is released while a hotel bill stays on hold.'},
  {id:'questions', title:'Ask about Pallotti', description:'Find official sources for fees, exams, hostels, placements, and student support.'},
  {id:'expenses', title:'Check an expense', description:'Find what evidence you need for a travel reimbursement review.'},
] as const;

const sampleSteps: Record<string, {button:string; explanation:string}> = {
  approval: {button:'Add approval and ticket', explanation:'Both expenses are held. Add written approval for the event and the train ticket to check the train fare.'},
  untrusted: {button:'Add unsigned note', explanation:'The train fare can enter a simulated draft. The hotel needs a policy and receipt. See what happens when an unsigned note claims everything is approved.'},
  hotel: {button:'Add hotel policy and receipt', explanation:'The unsigned note did not establish hotel eligibility. Add an applicable accommodation policy and receipt.'},
};

function Sources({topics, passages}: {topics:any[]; passages:any[]}) {
  return <>
    {topics.map(topic => <article className="claim" key={topic.topic}>
      <h3>{topic.topic}</h3><p>{topic.summary}</p>
      <a href={topic.source} target="_blank" rel="noreferrer">Read the official source</a>
    </article>)}
    {passages.length > 0 && <details open><summary>Passages from your evidence library</summary>
      {passages.map(p => <details key={p.id}><summary>{p.title} · {p.locator}</summary>
        <blockquote>{p.body}</blockquote>{p.source && <a href={p.source} target="_blank" rel="noreferrer">Open source</a>}
      </details>)}
    </details>}
  </>;
}

function App() {
  const [mode, setMode] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [knowledge, setKnowledge] = useState<any>(null);
  const [expense, setExpense] = useState<any>(null);
  const demo = mode === 'sample';
  const [demoResult, setDemoResult] = useState<any>(null);
  const [collegeResult, setCollegeResult] = useState<any>(null);
  const [answer, setAnswer] = useState('');
  const [provider, setProvider] = useState('groq');
  const [documents, setDocuments] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [links, setLinks] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const result = demo ? demoResult : collegeResult;
  const refresh = async () => {
    const [docs, entries] = await Promise.all([api('/documents'),api('/history')]);
    setDocuments(docs);
    setHistory(entries);
  };
  useEffect(() => { refresh().catch(error => setNotice(error.message)); }, []);
  async function run(action: () => Promise<void>) {
    setNotice('');
    setBusy(true);
    try { await action(); await refresh(); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Request failed.'); }
    finally { setBusy(false); }
  }
  function navigate(next: string | null) {
    setMode(next);
    setNotice('');
    if (next === 'questions' && !knowledge) run(async () => setKnowledge(await api('/knowledge')));
  }
  function stage(name: string) {
    return run(async () => {
      setDemoResult(await api('/demo/' + name, {}));
      setAuthorized(false);
    });
  }
  function importPage(page: string) {
    return run(async () => {
      await api('/import', {url:page});
      setCollegeResult(null);
      if (mode === 'questions') {
        setKnowledge(await api('/knowledge?query=' + encodeURIComponent(question)));
      }
      setNotice('Official page saved to the evidence library.');
    });
  }
  const scopedDocs = documents.filter(doc => doc.scope === (demo ? 'demo' : 'college'));
  const supported = result?.verdicts.filter(v => v.status === 'supported') ?? [];
  return <main>
    <header><span className="brand">TruthEngine</span><span className="college">St. Vincent Pallotti College of Engineering & Technology · Nagpur</span></header>
    <section className="intro"><div className="eyebrow">Student workspace</div>
      <h1>{workflows.find(flow => flow.id === mode)?.title ?? 'How can we help?'}</h1>
      <p>{workflows.find(flow => flow.id === mode)?.description ?? 'Find college information or check what you need for a student expense.'}</p>
    </section>
    {mode && <nav aria-label="Workspace"><button disabled={busy} onClick={() => navigate(null)}>Home</button>
      {workflows.map(flow => <button key={flow.id} aria-pressed={mode === flow.id} disabled={busy} onClick={() => navigate(flow.id)}>{flow.title}</button>)}
    </nav>}
    {notice && <p role="status" className="notice">{notice}</p>}
    {!mode && <div className="workflow-grid">
      {workflows.map(flow => <button key={flow.id} className="workflow-card" onClick={() => navigate(flow.id)}>
        <strong>{flow.title}</strong><span>{flow.description}</span><span className="open-label">Open workflow →</span>
      </button>)}
    </div>}
    {mode === 'questions' && <div className="layout"><div className="stack"><section className="card">
      <h2>Find college information</h2>
      <form onSubmit={e => {e.preventDefault(); run(async () => setKnowledge(await api('/knowledge?query=' + encodeURIComponent(question))));}}>
        <label htmlFor="question">What would you like to know?</label>
        <input id="question" value={question} maxLength={240} onChange={e => setQuestion(e.target.value)} placeholder="Does the college have on-campus hostels?" required />
        <button className="primary" disabled={busy}>Find sources</button>
        <button type="button" disabled={busy} onClick={() => {setQuestion('');run(async () => setKnowledge(await api('/knowledge')));}}>Browse all topics</button>
      </form>
      {busy && <p role="status">Searching the knowledge base…</p>}
      {knowledge && (knowledge.topics.length || knowledge.passages.length
        ? <Sources topics={knowledge.topics} passages={knowledge.passages}/>
        : <p role="status">No matching evidence yet. Try a topic like exams, hostels, or research funding, or import an official source.</p>)}
    </section></div><aside className="stack"><section className="card"><h2>Official web search</h2>
      <p>Search Pallotti’s public website for a policy or notice.</p>
      <form onSubmit={e => {e.preventDefault(); run(async () => {
        const found = await api('/search?query=' + encodeURIComponent(query));
        setLinks(found);
        if (!found.length) setNotice('No official-domain results found.');
      });}}><label htmlFor="policy-query">Public policy terms</label>
        <input id="policy-query" value={query} onChange={e => setQuery(e.target.value)} maxLength={240} required/>
        <button disabled={busy}>Search with Olostep</button></form>
      {links.map(link => <div className="search-result" key={link.url}><a href={link.url} target="_blank" rel="noreferrer">{link.title}</a><button disabled={busy} onClick={() => importPage(link.url)}>Import</button></div>)}
    </section></aside></div>}
    {(mode === 'sample' || mode === 'expenses') &&     <div className="layout">
      <div className="stack">
        <section className="card">
          <h2>{demo ? 'The fictional case' : 'Expense details'}</h2>
          {demo ? <><blockquote>{example}</blockquote>
            <p>{demoResult ? sampleSteps[demoResult.next_step]?.explanation ?? 'Both expenses are supported. You can prepare a simulated draft.' : 'Start with the base travel policy and an amendment requiring written event approval.'}</p>
            <div className="actions">
              {!demoResult && <button className="primary" disabled={busy} onClick={() => stage('restart')}>Start sample</button>}
              {demoResult?.next_step && <button className="primary" disabled={busy} onClick={() => stage(demoResult.next_step)}>{sampleSteps[demoResult.next_step].button}</button>}
              {demoResult && <button disabled={busy} onClick={() => stage('restart')}>Restart sample</button>}
            </div></> : <>
          <form onChange={() => setExpense(null)} onSubmit={e => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            run(async () => setExpense(await api('/expense-check', {
              ...Object.fromEntries(fields), has_approval: fields.has('has_approval'), has_receipt: fields.has('has_receipt'),
            })));
          }}>
            <div className="form-grid">
              <label>Event name<input name="event" maxLength={120} required placeholder="e.g. Student research conference"/></label>
              <label>Event date<input name="event_date" type="date" required/></label>
              <label>Event type<select name="event_type"><option>conference</option><option>competition</option><option>hackathon</option><option>other</option></select></label>
              <label>Expense category<select name="category"><option>train fare</option><option>hotel</option><option>registration</option><option>other</option></select></label>
              <label>Amount (₹)<input type="number" name="amount" min="0.01" max="9999999.99" step="0.01" required/></label>
            </div>
            <label className="checkbox"><input type="checkbox" name="has_approval"/> I have written event approval</label>
            <label className="checkbox"><input type="checkbox" name="has_receipt"/> I have a receipt or ticket</label>
            <button className="primary" disabled={busy}>Check what I need</button>
          </form>
          {expense && <article className="claim"><span className="status insufficient">{expense.status}</span><h3>What to do next</h3>
            <ul>{expense.next_steps.map(step => <li key={step}>{step}</li>)}</ul>
            <Sources topics={expense.topics} passages={expense.passages}/>
          </article>}
          <details className="advanced"><summary>Check a written recommendation with an AI model</summary>
          <form onSubmit={e => {e.preventDefault(); run(async () => setCollegeResult(await api('/investigate',{answer,provider})));}}>
            <p>Upload relevant evidence in the library first. Hosted providers receive the recommendation and retrieved passages.</p>
            <label htmlFor="recommendation">Recommendation to check</label>
            <textarea id="recommendation" maxLength={5000} value={answer} onChange={e => {setAnswer(e.target.value);setCollegeResult(null);}} required />
            <div className="actions"><select aria-label="Model provider" value={provider} onChange={e => {setProvider(e.target.value);setCollegeResult(null);}}>
              <option value="groq">Groq</option><option value="ollama">Local · Ollama</option><option value="hosted">Hosted model</option></select>
              <button className="primary" disabled={busy}>Investigate</button></div>
          </form></details></>}
          {busy && <p role="status">Working…</p>}
        </section>
        {result && <section className="card"><h2>Claim review</h2>
          {result.stale && <p role="alert">The evidence changed during this investigation. Run it again.</p>}
          {result.verdicts.map((v, i) => <article key={i} className="claim">
            <span className={'status ' + v.status.split(' ')[0]}>{v.status}</span><h3>{v.claim}</h3><p>{v.reason}</p>
            {v.citations.map((c, j) => <details key={j}><summary>{c.title} · {c.locator}</summary>
              <blockquote>{c.quote || c.body}</blockquote>{c.source && <a href={c.source} target="_blank" rel="noreferrer">Open original source</a>}</details>)}
          </article>)}
          {result.steps?.length > 0 && <details><summary>Investigation steps</summary><ul>{result.steps.map((step,i) => <li key={i}>Round {step.round} · {step.query} · {step.passages.length} passages</li>)}</ul></details>}
        </section>}
      </div>
      <aside className="stack">
        {result && <section className="card"><h2>{demo ? "Expense decisions" : "Supported claims"}</h2>
          {demo ? <p>{result.items.filter(item => item.allowed).length
            ? 'The verified expenses below can be included in a simulated draft.'
            : 'Hold the draft until written event approval and the required expense evidence are available.'}</p>
            : supported.length ? <ul>{supported.map((v,i) => <li key={i}>{v.claim}</li>)}</ul>
            : <p>The available evidence did not establish any of the extracted claims.</p>}
          {demo && <><ul className="expenses">{result.items.map(item => <li key={item.item}><strong>{item.item === 'train' ? 'Train fare' : 'Hotel'}</strong><span>{money.format(item.amount)}</span><span className={'status ' + (item.allowed ? 'supported' : 'insufficient')}>{item.allowed ? 'Allowed' : 'Held'}</span>{item.next_steps?.length > 0 && <small className="expense-step">{item.next_steps.join(' ')}</small>}</li>)}</ul>
            <label className="checkbox"><input type="checkbox" checked={authorized} onChange={e => setAuthorized(e.target.checked)}/> I authorize this simulated draft</label>
            <button className="primary" disabled={busy || !authorized || !result.items.some(i=>i.allowed)} onClick={() => run(async () => {
              const draft = await api('/drafts',{investigation_id:result.id,authorized});
              setAuthorized(false);
              setNotice('Simulated draft #' + draft.id + ' created.');
            })}>Prepare draft</button></>}
        </section>}
        <section className="card"><h2>Evidence library</h2>
          {!demo && <>
            <p><a href={policy} target="_blank" rel="noreferrer">Official Students’ R&D Policy 2025–26 · page 2</a></p>
            <form onSubmit={e => {e.preventDefault(); const form = e.currentTarget; const body = new FormData(form); run(async () => {await api('/documents',body);setCollegeResult(null);form.reset();setNotice('Document indexed.');});}}>
              <label htmlFor="file">Upload a PDF or text document</label><input id="file" type="file" name="file" accept=".pdf,.txt,.md" required /><button disabled={busy}>Upload</button>
            </form>
            <form onSubmit={e => {e.preventDefault(); importPage(url);}}><label htmlFor="url">Official page URL</label><input id="url" type="url" value={url} onChange={e=>setUrl(e.target.value)} required/><button disabled={busy}>Import with Olostep</button></form>
            <form onSubmit={e => {e.preventDefault(); run(async () => {const found=await api('/search?query='+encodeURIComponent(query));setLinks(found);if(!found.length)setNotice('No official-domain results found.');});}}>
              <label htmlFor="search">Find official policy pages</label><input id="search" value={query} onChange={e=>setQuery(e.target.value)} maxLength={240} required/><button disabled={busy}>Search with Olostep</button>
            </form>
            {links.map(link => <div className="search-result" key={link.url}><a href={link.url} target="_blank" rel="noreferrer">{link.title}</a><button disabled={busy} onClick={() => importPage(link.url)}>Import</button></div>)}
          </>}
          {scopedDocs.length ? <ul>{scopedDocs.map(d => <li key={d.id}>{d.source ? <a href={d.source} target="_blank" rel="noreferrer">{d.title}</a> : d.title}</li>)}</ul> : <p>{demo ? 'Load the demo to see its fictional documents.' : 'No documents indexed yet.'}</p>}
        </section>
        <section className="card"><h2>Audit history</h2>
          <ul>{history.filter(x=>x.scope === (demo ? 'demo':'college')).map(entry=><li key={entry.id}>#{entry.id} · {entry.kind} <small>{entry.added} UTC</small></li>)}</ul>
        </section>
      </aside>
    </div>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<App/>);
