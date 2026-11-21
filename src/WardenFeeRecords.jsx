import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';

const lkr = amount => `LKR ${Number(amount || 0).toLocaleString()}`;
const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export default function WardenFeeRecords() {
  const targetPaymentId = new URLSearchParams(window.location.search).get('payment') || '';
  const targetNotificationId = new URLSearchParams(window.location.search).get('notification') || '';
  const handledNotification = useRef('');
  const [data, setData] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(today);
  const [notes, setNotes] = useState('');
  const idempotencyKey = useRef('');
  const savingRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const query = targetPaymentId ? `?payment=${encodeURIComponent(targetPaymentId)}` : '';
      const result = await apiRequest(`/warden/fees${query}`);
      setData(result);
      setError('');
    } catch (requestError) {
      if (requestError.code === 'IDEMPOTENCY_KEY_REUSED') {
        idempotencyKey.current = '';
        await load(true);
      }
      setError(formErrorMessage(requestError));
    } finally {
      if (!quiet) setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(true), 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!loading && targetPaymentId && payments.some(payment => payment._id === targetPaymentId)) {
      requestAnimationFrame(() => document.getElementById(`payment-${targetPaymentId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    }
  }, [loading, targetPaymentId, data]);

  const obligations = data?.obligations || [];
  const payableObligations = useMemo(() => obligations.filter(item => item.collectibleAmount > 0), [obligations]);
  const selected = payableObligations.find(item => String(item._id) === selectedId) || payableObligations[0];
  const payments = (data?.payments || []).filter(payment => payment.paymentMethod !== 'Demo Card');
  useEffect(() => {
    if (loading || !targetPaymentId || !targetNotificationId || handledNotification.current === targetNotificationId ||
        !payments.some(payment => payment._id === targetPaymentId)) return;
    handledNotification.current = targetNotificationId;
    markNotificationRead(targetNotificationId).catch(requestError => setError(formErrorMessage(requestError)));
  }, [loading, data, targetPaymentId, targetNotificationId]);

  const recordCashPayment = async event => {
    event.preventDefault();
    if (savingRef.current) return;
    if (!selected) {
      setError('Select a student with an outstanding fee balance before recording a payment.');
      return;
    }
    const parsedAmount = Number(amount);
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount < 1) {
      setError('Enter a whole-number payment amount greater than zero.');
      return;
    }
    if (parsedAmount > selected.collectibleAmount) {
      setError(`The payment cannot exceed the currently collectible balance of ${lkr(selected.collectibleAmount)}.`);
      return;
    }
    const confirmed = window.confirm(
      `Record LKR ${parsedAmount.toLocaleString()} cash received from ${selected.student?.fullName || selected.registrationNumber} on ${paymentDate}? The payment will be verified immediately.`
    );
    if (!confirmed) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await apiRequest('/warden/fees/payments', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey.current || (idempotencyKey.current = crypto.randomUUID()) },
        body: { obligationId: selected._id, amount: parsedAmount, paymentDate, notes }
      });
      setNotice(`${result.message} Receipt number: ${result.payment.receiptNumber}`);
      setAmount('');
      setPaymentDate(today());
      setNotes('');
      idempotencyKey.current = '';
      await load(true);
    } catch (requestError) {
      if (requestError.code === 'IDEMPOTENCY_KEY_REUSED') {
        idempotencyKey.current = '';
        await load(true);
        setError('This request key was already used for a different payment. Records were refreshed; verify the balance and submit again.');
      } else {
        setError(formErrorMessage(requestError));
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (loading) return <p className="empty">Loading your villa’s annual fee records…</p>;
  return <>
    <div className="page-heading"><span className="public-eyebrow">ASSIGNED VILLA · LIVE MONGODB RECORDS</span><h2>Annual fees · {data?.academicYear}</h2><p>{data?.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'} · {data?.villa}</p></div>
    {error && <p className="api-message error" role="alert">{error}</p>}
    {notice && <p className="api-message success" role="status">{notice}</p>}
    {targetPaymentId && !loading && !payments.some(payment => payment._id === targetPaymentId) && <p className="api-message" role="status">This payment record is no longer available or was not received by your account.</p>}
    <section className="panel">
      <div className="panel-heading"><div><h3>Record cash payment</h3><p className="muted">Choose an assigned student. The payment is recorded as verified when saved.</p></div></div>
      {!payableObligations.length ? <p className="empty">No assigned students have an outstanding annual fee balance available for cash collection.</p> : <ValidatedForm className="form-grid" onSubmit={recordCashPayment}>
        <label className="field"><span>Student</span><select required value={selected?._id || ''} onChange={event => { setSelectedId(event.target.value); setAmount(''); }}><option value="" disabled>Select a student</option>{payableObligations.map(item => <option key={item._id} value={item._id}>{item.student?.fullName} · {item.student?.registrationNumber || item.registrationNumber}</option>)}</select></label>
        <div className="field"><span>Available to collect</span><strong>{lkr(selected?.collectibleAmount)}</strong></div>
        <label className="field"><span>Cash amount (LKR)</span><input type="number" min="1" max={selected?.collectibleAmount || 0} step="1" required value={amount} onChange={event => setAmount(event.target.value)}/></label>
        <label className="field"><span>Payment date</span><input type="date" required value={paymentDate} onChange={event => setPaymentDate(event.target.value)}/></label>
        <label className="field"><span>Notes (optional)</span><input maxLength="500" value={notes} onChange={event => setNotes(event.target.value)} placeholder="Optional payment notes"/></label>
        <p className="muted">A unique receipt number will be generated automatically.</p>
        <button className="btn" type="submit" disabled={saving || !selected}>{saving ? 'Recording…' : 'Record verified cash payment'}</button>
      </ValidatedForm>}
    </section>
    <section className="stats">
      <div className="stat"><span>Students in assigned villa</span><strong>{obligations.length}</strong></div>
      <div className="stat"><span>Verified cash collected</span><strong>{lkr(payments.filter(payment => payment.paymentMethod === 'Cash' && payment.status === 'Verified').reduce((total, payment) => total + payment.amount, 0))}</strong></div>
      <div className="stat"><span>Outstanding balance</span><strong>{lkr(obligations.reduce((total, item) => total + item.outstandingAmount, 0))}</strong></div>
    </section>
    <section className="panel"><div className="panel-heading"><div><h3>{data?.villa} student fee obligations</h3><p className="muted">Only students and annual obligations assigned to your hostel and villa are shown.</p></div></div>
      {!obligations.length ? <p className="empty">No annual fee obligations are recorded for your assigned villa.</p> : <div className="table-scroll"><table><thead><tr><th>Student</th><th>Registration</th><th>Villa</th><th>Room number</th><th>Annual contribution</th><th>Verified paid</th><th>Outstanding</th><th>Available to collect</th><th>Status</th></tr></thead><tbody>{obligations.map(item => <tr key={item._id}><td>{item.student?.fullName || '—'}</td><td>{item.student?.registrationNumber || item.registrationNumber}</td><td>{item.villa}</td><td>{item.roomId}</td><td>{lkr(item.annualStudentFee)}</td><td>{lkr(item.verifiedPaidAmount)}</td><td>{lkr(item.outstandingAmount)}</td><td>{lkr(item.collectibleAmount)}</td><td>{item.paymentStatus}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="panel"><div className="panel-heading"><div><h3>Payment records</h3><p className="muted">Cash receipts and student-submitted receipts for this annual fee.</p></div></div>
      {!payments.length ? <p className="empty">No payments have been recorded for your assigned villa.</p> : <div className="table-scroll"><table><thead><tr><th>Student</th><th>Amount</th><th>Method</th><th>Receipt number / reference</th><th>Payment date</th><th>Received by</th><th>Notes</th><th>Status</th></tr></thead><tbody>{payments.map(payment => <tr id={`payment-${payment._id}`} className={targetPaymentId === payment._id ? 'complaint-target' : ''} key={payment._id}><td>{payment.student?.fullName || '—'}<small className="subcell">{payment.student?.registrationNumber || ''}</small></td><td>{lkr(payment.amount)}</td><td>{payment.paymentMethod === 'Cash' ? 'Cash to Warden' : 'Student submission'}</td><td>{payment.receiptNumber || payment.receiptReference || '—'}</td><td>{payment.paymentDate ? new Date(payment.paymentDate).toLocaleDateString() : '—'}</td><td>{payment.receivedBy?.fullName || '—'}</td><td>{payment.notes || '—'}</td><td>{payment.status}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="panel"><div className="panel-heading"><div><span className="demo-label">DEMO TRANSACTIONS</span><h3>Simulated card payment activity</h3><p className="muted">Simulated outcomes do not change verified payments, outstanding balances, or cash collection limits.</p></div></div>
      {!data?.demoTransactions?.length ? <p className="empty">No demo transactions are recorded for this hostel and villa.</p> : <div className="table-scroll"><table><thead><tr><th>Student</th><th>Transaction ID</th><th>Amount</th><th>Method</th><th>Status</th><th>Created</th><th>Completed</th></tr></thead><tbody>{data.demoTransactions.map(transaction => <tr key={transaction.transactionId}><td>{transaction.student?.fullName || '—'}<small className="subcell">{transaction.student?.registrationNumber || transaction.registrationNumber}</small>{transaction.student?.registrationNumber && transaction.student.registrationNumber !== transaction.registrationNumber && <small className="subcell">At transaction: {transaction.registrationNumber}</small>}</td><td>{transaction.transactionId}</td><td>{lkr(transaction.amount)}</td><td>DEMO · Demo Card</td><td>{transaction.status}</td><td>{new Date(transaction.createdAt).toLocaleString()}</td><td>{transaction.completedAt ? new Date(transaction.completedAt).toLocaleString() : '—'}</td></tr>)}</tbody></table></div>}
    </section>
  </>;
}
