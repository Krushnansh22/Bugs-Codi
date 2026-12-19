import React, { useEffect, useState } from 'react';
import { claimIsFinal, claimStatusLabel, editStudentClaim, expenseName, fetchOwnStudentClaims, formatRecoveryMessage } from '../api';
import type { StudentClaim } from '../api';

type ClaimEdit = { id: number; version: number; text: string; evidence: string; files: File[]; replace: boolean };

export function MyClaims({ onOpenChat }: { onOpenChat: () => void }) {
  const [claims, setClaims] = useState<StudentClaim[]>([]);
  const [edit, setEdit] = useState<ClaimEdit | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  async function refresh() {
    setLoading(true);
    setNotice(null);
    try {
      setClaims(await fetchOwnStudentClaims());
    } catch (error) {
      setNotice({ text: formatRecoveryMessage(error), error: true });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void refresh(); }, []);

  async function save() {
    if (!edit || !edit.text.trim()) return;
    setSaving(true);
    setNotice(null);
    try {
      const claim = await editStudentClaim(edit.id, edit.version, edit.text, edit.evidence, edit.files, edit.replace);
      setClaims(previous => previous.map(row => row.id === claim.id ? claim : row));
      setEdit(null);
      setNotice({ text: `Claim #${claim.id} saved.` });
    } catch (error) {
      setNotice({ text: formatRecoveryMessage(error), error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card review-workspace">
      <div className="card-header">
        <h2>Your submissions</h2>
        <button type="button" className="btn-subtle" disabled={loading || saving} onClick={refresh}>Refresh</button>
      </div>
      {notice && <p role={notice.error ? 'alert' : 'status'}
        className={notice.error ? 'notice notice-error' : 'notice'}>{notice.text}</p>}
      {loading && <p role="status">Loading claims…</p>}
      {!loading && !notice?.error && claims.length === 0 && <>
        <p>You haven’t submitted a claim from this browser yet.</p>
        <button type="button" className="primary" onClick={onOpenChat}>Open Ask Pallotti</button>
      </>}
      {claims.map(claim => {
        const editable = !claimIsFinal(claim);
        const editing = edit?.id === claim.id ? edit : null;
        return <article className="claim my-claim" key={claim.id}>
          <div className="card-header">
            <h3>Claim #{claim.id}</h3>
            <span className="meta-pill">{claimStatusLabel(claim)}</span>
          </div>
          {!!claim.attachments?.length && <ul className="claim-attachments">
            {claim.attachments.map(file => <li key={file.id}>
              <a href={`/api/demo/claims/attachments/${file.id}`}>{file.title}</a>
            </li>)}
          </ul>}
          {editing ? <form onSubmit={event => { event.preventDefault(); void save(); }}>
            <label htmlFor="edit-claim-text">Expenses</label>
            <textarea id="edit-claim-text" rows={3} required maxLength={5000} disabled={saving} value={editing.text}
              onChange={event => setEdit({ ...editing, text: event.target.value })} />
            <label htmlFor="edit-claim-evidence">Supporting evidence</label>
            <textarea id="edit-claim-evidence" rows={2} maxLength={1000} disabled={saving} value={editing.evidence}
              onChange={event => setEdit({ ...editing, evidence: event.target.value })} />
            {claim.workflow === 'general' && <>
              <label htmlFor="edit-claim-files">New supporting PDFs</label>
              <input id="edit-claim-files" type="file" accept=".pdf,application/pdf" multiple disabled={saving}
                onChange={event => setEdit({ ...editing, files: Array.from(event.currentTarget.files ?? []) })} />
              {!!claim.attachments?.length && !!editing.files.length && <label className="checkbox">
                <input type="checkbox" checked={editing.replace} disabled={saving}
                  onChange={event => setEdit({...editing, replace: event.target.checked})} />
                Replace the current attachments for this review
              </label>}
            </>}
            <p className="muted-note">Changes send the claim back for review.</p>
            <div className="actions">
              <button type="submit" className="primary" disabled={saving || !editing.text.trim()}>Save changes</button>
              <button type="button" disabled={saving} onClick={() => setEdit(null)}>Cancel</button>
            </div>
          </form> : <>
            <p className="chat-claim-reply">{claim.text}</p>
            {claim.evidence_note && <p><strong>Evidence reported:</strong> {claim.evidence_note}</p>}
            {!!claim.approved_items?.length && <p>Approved for a simulated draft: {claim.approved_items.map(
              item => `${expenseName(item.item)} (₹${item.amount.toLocaleString('en-IN')})`).join(', ')}.</p>}
            {!!claim.held_items?.length && <p>Excluded: {claim.held_items.map(item => `${expenseName(item.item)} (₹${item.amount.toLocaleString('en-IN')})`).join(', ')}.</p>}
            {claim.note && <p><strong>{claim.status === 'needs information' ? 'Information requested:' : 'Reviewer note:'}</strong> {claim.note}</p>}
            {!!claim.held_items?.length && <ul>
              {claim.held_items.flatMap(item => item.next_steps ?? []).map(reason => <li key={reason}>{reason}</li>)}
            </ul>}
            {claim.draft_id && <p>Simulated draft #{claim.draft_id}</p>}
            {claim.manual_approval && <p>Reviewer approval recorded. No draft was created.</p>}
            {editable && <button type="button" className="btn-subtle" disabled={Boolean(edit)}
              onClick={() => { setNotice(null); setEdit({id: claim.id, version: claim.version, text: claim.text, evidence: claim.evidence_note, files: [], replace: false}); }}>
              Edit claim
            </button>}
          </>}
        </article>;
      })}
    </section>
  );
}
