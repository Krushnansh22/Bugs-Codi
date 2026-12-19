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

function App() {
  const [demo, setDemo] = useState(true);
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
      setNotice('Official page saved to the evidence library.');
    });
  }
  const scopedDocs = documents.filter(doc => doc.scope === (demo ? 'demo' : 'college'));
  const supported = result?.verdicts.filter(v => v.status === 'supported') ?? [];
  return <main>
    <header><span className="brand">TruthEngine</span><span className="college">St. Vincent Pallotti College of Engineering & Technology · Nagpur</span></header>
    <section className="intro"><div className="eyebrow">Student travel reimbursement</div><h1>Verify before you draft.</h1>
      <p>Review the evidence for each claim and see which expenses can move forward.</p>
    </section>
    <nav aria-label="Workspace">
      <button aria-pressed={demo} disabled={busy} onClick={() => {setDemo(true);setNotice('');}}>Fictional demo</button>
      <button aria-pressed={!demo} disabled={busy} onClick={() => {setDemo(false);setNotice('');}}>College evidence</button>
    </nav>
    {notice && <p role="status" className="notice">{notice}</p>}
    <div className="layout">
      <div className="stack">
        <section className="card">
          <h2>Recommendation</h2>
          {demo ? <><blockquote>{example}</blockquote><div className="actions">
            <button className="primary" disabled={busy} onClick={() => stage('start')}>{demoResult ? 'Recheck case' : 'Load demo case'}</button>
            <button disabled={busy || !demoResult} onClick={() => stage('approval')}>Add approval and ticket</button>
            <button disabled={busy || !demoResult} onClick={() => stage('untrusted')}>Add unsigned note</button>
            <button disabled={busy || !demoResult} onClick={() => stage('hotel')}>Add hotel policy and receipt</button>
          </div></> : <form onSubmit={e => {e.preventDefault(); run(async () => setCollegeResult(await api('/investigate',{answer,provider})));}}>
            <label htmlFor="recommendation">Recommendation to check</label>
            <textarea id="recommendation" maxLength={5000} value={answer} onChange={e => {setAnswer(e.target.value);setCollegeResult(null);}} required />
            <div className="actions"><select aria-label="Model provider" value={provider} onChange={e => {setProvider(e.target.value);setCollegeResult(null);}}>
              <option value="groq">Groq</option><option value="ollama">Local · Ollama</option><option value="hosted">Hosted model</option></select>
              <button className="primary" disabled={busy}>Investigate</button></div>
          </form>}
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
        {result && <section className="card"><h2>Corrected recommendation</h2>
          {demo ? <p>{result.items.filter(item => item.allowed).length
            ? 'The verified expenses below can be included in a simulated draft.'
            : 'Hold the draft until written event approval and the required expense evidence are available.'}</p>
            : supported.length ? <ul>{supported.map((v,i) => <li key={i}>{v.claim}</li>)}</ul>
            : <p>The available evidence did not establish any of the extracted claims.</p>}
          {demo && <><ul className="expenses">{result.items.map(item => <li key={item.item}><strong>{item.item === 'train' ? 'Train fare' : 'Hotel'}</strong><span>{money.format(item.amount)}</span><span className={'status ' + (item.allowed ? 'supported' : 'insufficient')}>{item.allowed ? 'Allowed' : 'Held'}</span></li>)}</ul>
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
    </div>
  </main>;
}
createRoot(document.getElementById('root')!).render(<App/>);
