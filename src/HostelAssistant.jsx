import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, MessageCircle, Send, X } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { formErrorMessage } from './formErrors.js';
import './hostelAssistant.css';

const questions = ['How do I register?', 'Are rooms available?', 'How much are the hostel fees?'];

export default function HostelAssistant() {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [pending, setPending] = useState(false);
  const id = useId();
  const trigger = useRef(null);
  const input = useRef(null);
  const history = useRef(null);
  const inFlight = useRef(false);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  useEffect(() => {
    const log = history.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, open, pending]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  async function ask(value) {
    const text = value.trim();
    if (inFlight.current || text.length < 2 || text.length > 500) return;
    inFlight.current = true;
    setPending(true);
    setQuestion('');
    setMessages(previous => [...previous.slice(-14), { question: text }]);
    try {
      const reply = await apiRequest('/public/hostel-assistant', { method: 'POST', body: { question: text } });
      setMessages(previous => [...previous, { reply }]);
    } catch (error) {
      setMessages(previous => [...previous, { error: formErrorMessage(error) }]);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return <aside className="hostel-assistant" onKeyDown={event => {
    if (open && event.key === 'Escape') { event.stopPropagation(); close(); }
  }}>
    {open && <section id={id} className="hostel-assistant-panel" aria-label="Hostel assistant">
      <header className="hostel-assistant-header">
        <div><h2>Hostel Assistant</h2><p>Registration, availability, fees and more</p></div>
        <button className="icon-button" type="button" onClick={close} aria-label="Close hostel assistant"><X size={19} /></button>
      </header>
      <div className="hostel-assistant-content" role="log" aria-label="Conversation" ref={history}>
        {!messages.length && <>
          <p>What would you like to know about the hostel?</p>
          <div className="hostel-assistant-questions">
            {questions.map(text => <button className="btn tiny light" key={text} type="button" onClick={() => void ask(text)}>{text}</button>)}
          </div>
        </>}
        {messages.map((message, index) => {
          if (message.question) return <p key={index} className="hostel-assistant-question">{message.question}</p>;
          if (message.error) return <p key={index} role="alert" className="api-message error">{message.error}</p>;
          const { reply } = message;
          return <div key={index} className="hostel-assistant-reply">
            <small>{reply.mode === 'ai' ? 'AI answer' : 'Hostel guide'}</small>
            <p>{reply.answer}</p>
            {reply.facts === null && <p>Current figures are temporarily unavailable.</p>}
            {Array.isArray(reply.facts) && <dl>{reply.facts.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>}
            <a href={reply.link.path}>{reply.link.label} <ArrowUpRight size={14} aria-hidden="true" /></a>
          </div>;
        })}
        {pending && <p className="muted" role="status">Looking up an answer…</p>}
      </div>
      <form className="hostel-assistant-form" onSubmit={event => { event.preventDefault(); void ask(question); }}>
        <input ref={input} aria-label="Ask a hostel question" placeholder="Ask a hostel question" value={question} onChange={event => setQuestion(event.target.value)} maxLength={500} />
        <button className="btn" type="submit" disabled={pending || question.trim().length < 2} aria-label="Send question"><Send size={18} aria-hidden="true" /></button>
      </form>
      <p className="hostel-assistant-privacy">Questions may be sent to an AI provider. Keep personal details out of the chat.</p>
    </section>}
    <button ref={trigger} className="btn hostel-assistant-trigger" type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => open ? close() : setOpen(true)}>
      <MessageCircle size={19} aria-hidden="true" /> Hostel Help
    </button>
  </aside>;
}
