import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Mail, Search, Trash2 } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';

const formatDate = value => new Date(value).toLocaleString();

export default function AdminContactMessages() {
  const [messages, setMessages] = useState([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [pagination, setPagination] = useState({ page: 1, totalPages: 0, total: 0 });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const handledNotification = useRef('');
  const targetId = new URLSearchParams(window.location.search).get('message') || '';
  const notificationId = new URLSearchParams(window.location.search).get('notification') || '';

  const load = async ({ query = search, filter = status, page = pagination.page } = {}) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (targetId) params.set('id', targetId);
      if (query.trim()) params.set('search', query.trim());
      if (filter) params.set('status', filter);
      params.set('page', String(page));
      params.set('limit', '25');
      const result = await apiRequest(`/admin/contact-messages${params.size ? `?${params}` : ''}`);
      setMessages(result.messages || []);
      setPagination(result.pagination || { page: 1, totalPages: 0, total: 0 });
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load({ query: '', filter: '' }); }, []);
  useEffect(() => {
    if (!loading && targetId && messages.some(item => item._id === targetId)) requestAnimationFrame(() => document.getElementById(`contact-message-${targetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }, [loading, messages, targetId]);
  useEffect(() => {
    if (loading || !targetId || !notificationId || handledNotification.current === notificationId ||
        !messages.some(item => item._id === targetId)) return;
    handledNotification.current = notificationId;
    markNotificationRead(notificationId).catch(requestError => setError(formErrorMessage(requestError)));
  }, [loading, messages, targetId, notificationId]);

  const updateStatus = async (item, nextStatus) => {
    setSavingId(item._id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/admin/contact-messages/${item._id}/status`, {
        method: 'PATCH',
        body: { status: nextStatus }
      });
      setNotice(`Message marked ${nextStatus.toLowerCase()}.`);
      await load();
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setSavingId('');
    }
  };

  const remove = async item => {
    if (!window.confirm(`Permanently delete the message from ${item.fullName}? This cannot be undone.`)) return;
    setSavingId(item._id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/admin/contact-messages/${item._id}`, { method: 'DELETE' });
      setNotice('Contact message deleted.');
      await load({ page: messages.length === 1 && pagination.page > 1 ? pagination.page - 1 : pagination.page });
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setSavingId('');
    }
  };

  return <>
    <div className="page-heading"><span className="public-eyebrow">ADMINISTRATION</span><h2>Contact Messages</h2><p>Messages submitted through the hostel system. They are not emailed to the university.</p></div>
    {error && <p role="alert" className="api-message error">{error}</p>}
    {notice && <p role="status" className="api-message success">{notice}</p>}
    {targetId && !loading && messages.length === 0 && <p className="api-message" role="status">This contact message is no longer available or you do not have permission to access it.</p>}
    <section className="panel">
      <ValidatedForm className="contact-admin-filters" onSubmit={event => { event.preventDefault(); void load({ page: 1 }); }}>
        <label className="search"><Search size={16}/><input aria-label="Search contact messages" placeholder="Search name, email, subject or message" value={search} onChange={event => setSearch(event.target.value)}/></label>
        <select aria-label="Filter contact messages by status" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">All statuses</option><option>New</option><option>Read</option><option>Resolved</option>
        </select>
        <button className="btn" type="submit" disabled={loading}>{loading ? 'Loading…' : 'Search messages'}</button>
      </ValidatedForm>
      {loading ? <p className="empty">Loading contact messages…</p> : messages.length === 0 ? <p className="empty">No contact messages match these filters.</p> : <div className="contact-message-list">
        {messages.map(item => <article id={`contact-message-${item._id}`} className={`contact-message-card ${targetId === item._id ? 'complaint-target' : ''}`} key={item._id}>
          <div className="contact-message-head">
            <div><h3>{item.subject}</h3><span className={`pill ${item.status === 'Resolved' ? 'good' : item.status === 'New' ? 'warn' : 'neutral'}`}>{item.status}</span></div>
            <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
          </div>
          <div className="contact-message-sender"><b>{item.fullName}</b><a href={`mailto:${item.email}`}><Mail size={14}/>{item.email}</a></div>
          <p className="contact-message-body">{item.message}</p>
          <div className="contact-message-actions">
            {item.status === 'New' && <button className="btn outline tiny" type="button" disabled={savingId === item._id} onClick={() => void updateStatus(item, 'Read')}><Check size={14}/> Mark as read</button>}
            {item.status !== 'Resolved' && <button className="btn tiny" type="button" disabled={savingId === item._id} onClick={() => void updateStatus(item, 'Resolved')}><CheckCircle2 size={14}/> Mark resolved</button>}
            <button className="btn danger tiny" type="button" disabled={savingId === item._id} onClick={() => void remove(item)}><Trash2 size={14}/> Delete</button>
          </div>
        </article>)}
      </div>}
      {!loading && pagination.totalPages > 1 && <div className="pagination"><span>{pagination.total} messages · Page {pagination.page} of {pagination.totalPages}</span><div className="actions"><button className="btn outline tiny" type="button" disabled={pagination.page <= 1} onClick={() => void load({ page: pagination.page - 1 })}>Previous</button><button className="btn outline tiny" type="button" disabled={pagination.page >= pagination.totalPages} onClick={() => void load({ page: pagination.page + 1 })}>Next</button></div></div>}
    </section>
  </>;
}
