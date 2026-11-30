import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { Clock3, MessageCircle, Send, Trash2 } from 'lucide-react';
import { apiRequest } from './api/client.js';

const endpointFor = role => role === 'warden' ? '/warden/messages' : '/student/messages';
const formatDate = value => new Date(value).toLocaleString();
const pendingWardenAssignment = 'Pending Assignment';

const messageSuggestions = [
  { subject: 'Introduction', message: 'Hi, I’m a student in this villa. I wanted to introduce myself and ask if there’s anything I should know about the hostel. Thank you!' },
  { subject: 'Room issue', message: 'Hi, I’d like to report an issue in my room. Could you let me know how I should arrange a repair? Thank you!' },
  { subject: 'Hostel question', message: 'Hi, I have a question about staying at the hostel. Could you let me know who I should speak to? Thank you!' }
];

export default function PortalMessages({ role }) {
  const [conversations, setConversations] = useState([]);
  const [assignment, setAssignment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [replies, setReplies] = useState({});
  const [unavailableTarget, setUnavailableTarget] = useState(false);
  const handledTargets = useRef(new Set());
  const student = role === 'student';
  const search = typeof window === 'undefined' ? '' : window.location.search;
  const targetConversationId = new URLSearchParams(search).get('conversation') || '';
  const targetNotificationId = new URLSearchParams(search).get('notification') || '';

  const load = async (initial = false) => {
    if (initial) setLoading(true);
    try {
      const result = await apiRequest(endpointFor(role));
      setConversations(result.conversations);
      if (student) setAssignment(result.assignment);
      setError('');
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const refresh = async initial => {
      if (initial) setLoading(true);
      try {
        const result = await apiRequest(endpointFor(role));
        if (active) {
          setConversations(result.conversations);
          if (role === 'student') setAssignment(result.assignment);
          setError('');
        }
      } catch (requestError) {
        if (active) setError(formErrorMessage(requestError));
      } finally {
        if (active) setLoading(false);
      }
    };
    void refresh(true);
    const timer = setInterval(() => void refresh(false), 15000);
    return () => { active = false; clearInterval(timer); };
  }, [role]);

  useEffect(() => {
    if (!targetConversationId || loading || error || handledTargets.current.has(targetConversationId)) return;
    const conversation = conversations.find(item => item._id === targetConversationId);
    if (!conversation) {
      handledTargets.current.add(targetConversationId);
      setUnavailableTarget(true);
      setNotice('This conversation is no longer available or you do not have permission to access it.');
      return;
    }

    handledTargets.current.add(targetConversationId);
    const openConversation = async () => {
      setSaving(targetConversationId);
      try {
        await apiRequest(`${student ? '/student' : '/warden'}/messages/${targetConversationId}/read`, { method: 'PATCH' });
        if (targetNotificationId) {
          await apiRequest(`/notifications/${targetNotificationId}/read`, { method: 'PATCH' });
        }
        setConversations(current => current.map(item => item._id === targetConversationId ? {
          ...item,
          ...(student ? { studentReadAt: new Date().toISOString() } : { wardenReadAt: new Date().toISOString(), status: 'Read' })
        } : item));
        setUnavailableTarget(false);
        window.dispatchEvent(new Event('portal-notifications-refresh'));
        requestAnimationFrame(() => document.getElementById(`conversation-${targetConversationId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      } catch (requestError) {
        setUnavailableTarget(true);
        setNotice('This conversation is no longer available or you do not have permission to access it.');
        if (requestError.status !== 404) setError(formErrorMessage(requestError));
      } finally {
        setSaving('');
      }
    };
    void openConversation();
  }, [conversations, error, loading, role, student, targetConversationId, targetNotificationId]);

  const markRead = async conversationId => {
    setSaving(conversationId);
    setError('');
    try {
      await apiRequest(`/warden/messages/${conversationId}/read`, { method: 'PATCH' });
      await load();
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setSaving('');
    }
  };

  const send = async event => {
    event.preventDefault();
    if (saving || !assignment) return;
    setSaving('new');
    setError('');
    setNotice('');
    try {
      const { conversation } = await apiRequest('/student/messages', { method: 'POST', body: { subject, message } });
      setSubject('');
      setMessage('');
      setNotice(conversation.status === pendingWardenAssignment
        ? 'Message saved. It will be delivered when a warden is assigned to your villa.'
        : 'Your message was sent to the warden assigned to your confirmed villa.');
      await load();
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setSaving('');
    }
  };

  const reply = async (event, conversationId) => {
    event.preventDefault();
    const text = replies[conversationId]?.trim();
    if (!text || saving) return;
    setSaving(conversationId);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/warden/messages/${conversationId}/replies`, { method: 'POST', body: { message: text } });
      setReplies(current => ({ ...current, [conversationId]: '' }));
      setNotice('Your reply was sent to the student.');
      await load();
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setSaving('');
    }
  };

  const deleteConversation = async conversation => {
    if (!window.confirm(`Delete “${conversation.subject}” from your ${student ? 'message history' : 'inbox'}? The other participant will retain their copy.`)) return;
    setSaving(conversation._id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`${student ? '/student' : '/warden'}/messages/${conversation._id}`, { method: 'DELETE' });
      setConversations(current => current.filter(item => item._id !== conversation._id));
      setNotice('Conversation removed from your messages.');
      window.dispatchEvent(new Event('portal-notifications-refresh'));
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setSaving('');
    }
  };

  return <div className="portal-messages">
    <div className="messages-heading"><div className="page-heading"><span className="public-eyebrow">{student ? 'PRIVATE STUDENT MESSAGES' : 'ASSIGNED VILLA INBOX'}</span><h2>{student ? 'Contact My Warden' : 'Student Messages'}</h2><p>{student ? 'Send a private message to the warden for your confirmed hostel and villa.' : 'This inbox contains only conversations for your assigned hostel and villa.'}</p></div></div>
    {error && <p className="api-message error" role="alert">{error}</p>}
    {notice && <p className="api-message success" role="status">{notice}</p>}
    {unavailableTarget && <p className="empty" role="status">No message content was opened. Your other conversations remain available below.</p>}
    {student && assignment && <section className="assigned-warden-card">
      <div><span className="public-eyebrow">YOUR CONFIRMED ALLOCATION</span><h3>{assignment.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'} · {assignment.villa}</h3><p>{assignment.building ? `${assignment.building} · ` : ''}{assignment.roomNumber ? `Room ${assignment.roomNumber}` : assignment.roomId || 'Room details unavailable'}{assignment.floor !== undefined ? ` · Floor ${assignment.floor}` : ''}</p></div>
      {assignment.warden ? <div className="assigned-warden-details"><b>{assignment.warden.fullName}</b><span>Warden room: {assignment.warden.roomNumber || 'Not assigned'}</span>{assignment.warden.phone ? <a className="btn" href={`tel:${assignment.warden.phone}`}>Call Warden · {assignment.warden.phone}</a> : <span className="muted">The warden's phone is not approved for public display.</span>}</div> : <p className="api-message">Your villa is awaiting a warden. You can send a message now and it will be delivered when a warden is assigned.</p>}
    </section>}
    {student && !loading && !error && !assignment && <p className="empty" role="status">You do not have a confirmed hostel allocation yet. Contact My Warden becomes available after an administrator confirms your room.</p>}
    {student && assignment && <ValidatedForm className="message-compose panel" onSubmit={send}>
      <h3><MessageCircle size={18}/> Send a message to your warden</h3>
      <div className="actions" role="group" aria-label="Suggested messages">
        {messageSuggestions.map(suggestion => <button className="btn outline tiny" type="button" key={suggestion.subject}
          disabled={Boolean(saving)} onClick={() => { setSubject(suggestion.subject); setMessage(suggestion.message); }}>
          {suggestion.subject}
        </button>)}
      </div>
      <label>Subject<input required minLength="2" maxLength="150" value={subject} onChange={event => setSubject(event.target.value)}/></label>
      <label>Message<textarea required maxLength="5000" rows="4" value={message} onChange={event => setMessage(event.target.value)}/></label>
      <button className="btn" type="submit" disabled={Boolean(saving)}>{saving === 'new' ? <><Clock3 size={15}/>Sending…</> : <><Send size={15}/>Send message</>}</button>
    </ValidatedForm>}
    {loading ? <p className="empty">Loading saved messages…</p> : conversations.length === 0 ? <p className="empty">{student ? 'No conversations yet.' : 'No student messages have been received.'}</p> : <div className="conversation-list">
      {conversations.map(conversation => <article id={`conversation-${conversation._id}`} className={`conversation-card ${conversation._id === targetConversationId ? 'conversation-target' : ''}`} key={conversation._id}>
        <div className="conversation-heading"><div><h3>{conversation.subject}</h3><p>{student ? (conversation.status === pendingWardenAssignment ? 'Waiting for a warden' : `Warden: ${conversation.warden?.fullName || 'Assigned warden'}`) : `${conversation.student?.fullName || 'Student'} · ${conversation.student?.registrationNumber || 'Registration unavailable'} · ${conversation.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'} · ${conversation.villa}`}</p></div><div className="conversation-meta"><time>{formatDate(conversation.lastMessageAt)}</time>{!student && <span className={`message-read-badge ${conversation.wardenReadAt ? 'read' : 'unread'}`}>{conversation.wardenReadAt ? 'Read' : 'Unread'}</span>}<button className="btn tiny danger" type="button" disabled={saving === conversation._id} onClick={() => void deleteConversation(conversation)}><Trash2 size={14}/> Delete</button></div></div>
        {!student && <div className="warden-student-details"><span>{conversation.student?.building ? `Building ${conversation.student.building} · ` : ''}{conversation.student?.floor !== null && conversation.student?.floor !== undefined ? `Floor ${conversation.student.floor} · ` : ''}{conversation.student?.roomNumber ? `Room ${conversation.student.roomNumber}` : conversation.student?.roomId || 'Room details unavailable'}</span>{conversation.student?.phone ? <a href={`tel:${conversation.student.phone}`}>Call student · {conversation.student.phone}</a> : <span>Student contact or current room details are unavailable.</span>}</div>}
        <div className="conversation-thread">{conversation.messages.map(item => <div className={`thread-message ${item.senderRole === role ? 'outgoing' : 'incoming'}`} key={item._id}><b>{item.senderRole === 'warden' ? (student ? conversation.warden?.fullName : 'You') : (student ? 'You' : conversation.student?.fullName || 'Student')}</b><p>{item.text}</p><time>{formatDate(item.createdAt)}</time></div>)}</div>
        {!student && !conversation.wardenReadAt && conversation.messages.at(-1)?.senderRole === 'student' && <button className="btn light tiny message-mark-read" type="button" disabled={saving === conversation._id} onClick={() => void markRead(conversation._id)}>{saving === conversation._id ? 'Marking…' : 'Mark as read'}</button>}
        {!student && <ValidatedForm className="message-reply" onSubmit={event => void reply(event, conversation._id)}><label>Reply<textarea required maxLength="5000" rows="3" value={replies[conversation._id] || ''} onChange={event => setReplies(current => ({ ...current, [conversation._id]: event.target.value }))}/></label><button className="btn tiny" type="submit" disabled={saving === conversation._id}>{saving === conversation._id ? 'Sending…' : <><Send size={14}/>Reply</>}</button></ValidatedForm>}
      </article>)}
    </div>}
  </div>;
}
