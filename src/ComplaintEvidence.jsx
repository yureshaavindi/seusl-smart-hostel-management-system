import React, { useState } from 'react';
import { apiRequest } from './api/client.js';
import { formErrorMessage } from './formErrors.js';
import './complaintEvidence.css';

const urgencies = ['Low', 'Normal', 'High', 'Urgent'];

export default function ComplaintEvidence({ complaint, categories, reload }) {
  const [generated, setGenerated] = useState(null);
  const [draft, setDraft] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const analysis = complaint.aiAnalysis || generated;
  const reviewed = complaint.aiReview;
  const initial = reviewed || analysis;
  const form = draft || initial;

  async function retry() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const result = await apiRequest(`/complaints/${complaint._id}/analysis`, { method: 'POST' });
      setGenerated(result.analysis);
      await reload();
    } catch (requestError) {
      if (requestError.code === 'AI_NOT_CONFIGURED') setError('AI analysis is not configured. You can still review the complaint and photo.');
      else if (requestError.status === 503) setError('AI analysis is pending or unavailable. Try again shortly.');
      else setError(formErrorMessage(requestError));
    } finally {
      setPending(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    if (pending) return;
    const summary = form.summary.trim();
    if (!summary) return setError('Enter a summary before saving the review.');
    setPending(true);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/complaints/${complaint._id}/analysis`, {
        method: 'PATCH',
        body: { category: form.category, urgency: form.urgency, summary }
      });
      setDraft(null);
      setNotice('Staff review saved.');
      await reload();
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setPending(false);
    }
  }

  function edit(field, value) {
    setDraft(previous => ({ ...(previous || initial), [field]: value }));
    setNotice('');
  }

  if (!complaint.hasPhoto && !complaint.aiOptIn) return null;
  const photoUrl = `/api/complaints/${complaint._id}/photo`;
  return <section className="complaint-evidence" aria-label="Complaint photo and AI analysis">
    {complaint.hasPhoto && <div>
      <h4>Attached damage photo</h4>
      <a className="complaint-photo-link" href={photoUrl} target="_blank" rel="noopener noreferrer">
        <img className="complaint-photo" src={photoUrl} alt="Damage photo submitted with this complaint" />
        Open photo
      </a>
    </div>}
    {complaint.aiOptIn && <div>
      <h4>AI Complaint Analysis</h4>
      {error && <p role="alert" className="api-message error">{error}</p>}
      {notice && <p role="status" className="api-message success">{notice}</p>}
      {analysis ? <>
        <p><b>Suggested category:</b> {analysis.category} · <b>Suggested urgency:</b> {analysis.urgency}</p>
        <p>{analysis.summary}</p>
        {analysis.damage && <p><b>AI photo observations:</b> {analysis.damage}</p>}
        <form onSubmit={save}>
          <p className="muted">Confirm or edit the suggestion based on the original complaint and photo. This review is saved separately from the complaint status.</p>
          <div className="form-grid">
            <label className="field"><span>Reviewed category</span><select value={form.category} onChange={event => edit('category', event.target.value)} disabled={pending}>
              {categories.map(category => <option key={category}>{category}</option>)}
            </select></label>
            <label className="field"><span>Reviewed urgency</span><select value={form.urgency} onChange={event => edit('urgency', event.target.value)} disabled={pending}>
              {urgencies.map(urgency => <option key={urgency}>{urgency}</option>)}
            </select></label>
            <label className="field full-width"><span>Reviewed summary</span><textarea value={form.summary} maxLength={450} rows={3} onChange={event => edit('summary', event.target.value)} disabled={pending} required /></label>
          </div>
          <button className="btn light" type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save AI review'}</button>
        </form>
      </> : <>
        <p className="muted">The student requested AI analysis. A suggestion will appear here when available.</p>
        <button className="btn light" type="button" onClick={() => void retry()} disabled={pending}>{pending ? 'Analyzing…' : 'Run analysis'}</button>
      </>}
    </div>}
  </section>;
}
