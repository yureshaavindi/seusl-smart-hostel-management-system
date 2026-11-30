import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import ReceiptScanner from './ReceiptScanner.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';

const lkr = amount => `LKR ${Number(amount || 0).toLocaleString()}`;
const displayDate = value => value ? new Date(value).toLocaleDateString() : '—';

function receiptUpload({ file, token }) {
  const body = new FormData();
  body.append('receipt', file);
  body.append('receiptToken', token);
  return body;
}

export default function StudentFeeRecords({ user }) {
  const targetPaymentId = new URLSearchParams(window.location.search).get('payment') || '';
  const targetNotificationId = new URLSearchParams(window.location.search).get('notification') || '';
  const handledNotification = useRef('');
  const attachmentPanel = useRef(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [receiptReference, setReceiptReference] = useState('');
  const [receipt, setReceipt] = useState(null);
  const [legacyReceipt, setLegacyReceipt] = useState(null);
  const [attachPaymentId, setAttachPaymentId] = useState('');
  const [attachError, setAttachError] = useState('');
  const [scanVersion, setScanVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [demoStage, setDemoStage] = useState('');
  const [demoAmount, setDemoAmount] = useState('');
  const [demoTransaction, setDemoTransaction] = useState(null);

  const load = async (quiet = false) => {
    if (!quiet) setLoading(true);
    try { setData(await apiRequest('/student/fees')); setError(''); }
    catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { if (!quiet) setLoading(false); }
  };
  useEffect(() => { void load(); const timer = setInterval(() => void load(true), 15000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (!loading && targetPaymentId) requestAnimationFrame(() => document.getElementById(`payment-${targetPaymentId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }, [loading, targetPaymentId]);
  useEffect(() => {
    if (loading || !targetPaymentId || !targetNotificationId || handledNotification.current === targetNotificationId ||
        !payments.some(payment => payment._id === targetPaymentId)) return;
    handledNotification.current = targetNotificationId;
    markNotificationRead(targetNotificationId).catch(requestError => setError(formErrorMessage(requestError)));
  }, [loading, data, targetPaymentId, targetNotificationId]);

  useEffect(() => {
    if (attachPaymentId) attachmentPanel.current?.scrollIntoView({ block: 'nearest' });
  }, [attachPaymentId]);

  const submitPayment = async event => {
    event.preventDefault();
    if (saving || (receipt && !receipt.token)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      let body = { amount: Number(amount), receiptReference };
      if (receipt) {
        body = receiptUpload(receipt);
        body.append('amount', amount);
        body.append('receiptReference', receiptReference);
      }
      const result = await apiRequest('/student/fees/payments', { method: 'POST', body });
      setNotice(result.message);
      setAmount(''); setReceiptReference(''); setReceipt(null);
      setScanVersion(version => version + 1);
      await load(true);
    } catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { setSaving(false); }
  };

  const selectPaymentForAttachment = id => {
    setAttachPaymentId(id);
    setLegacyReceipt(null);
    setAttachError('');
  };

  const attachReceipt = async () => {
    if (saving || !legacyReceipt?.token) return;
    setSaving(true); setAttachError(''); setNotice('');
    try {
      const result = await apiRequest(`/student/fees/payments/${attachPaymentId}/receipt`, {
        method: 'POST', body: receiptUpload(legacyReceipt)
      });
      selectPaymentForAttachment('');
      setNotice(result.message);
      await load(true);
    } catch (requestError) { setAttachError(formErrorMessage(requestError)); }
    finally { setSaving(false); }
  };

  const beginDemoPayment = async event => {
    event.preventDefault();
    setSaving(true); setError(''); setNotice('');
    try {
      const result = await apiRequest('/student/fees/demo-transactions', {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: { amount: Number(demoAmount) }
      });
      setDemoTransaction(result.transaction);
      setDemoStage('checkout');
    } catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { setSaving(false); }
  };

  const completeDemoPayment = async outcome => {
    if (!demoTransaction) return;
    setSaving(true); setError('');
    try {
      const result = await apiRequest(`/student/fees/demo-transactions/${encodeURIComponent(demoTransaction.transactionId)}/complete`, {
        method: 'POST', body: { outcome }
      });
      setDemoTransaction(result.transaction);
      setDemoStage('result');
      setNotice(result.message);
      await load(true);
    } catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { setSaving(false); }
  };

  const closeDemoCheckout = () => {
    setDemoStage('');
    setDemoTransaction(null);
    setDemoAmount('');
  };

  if (loading) return <p className="empty">Loading your MongoDB fee records…</p>;
  if (error && !data) return <p className="api-message error" role="alert">{error}</p>;

  const obligations = data?.obligations || [];
  const current = obligations.find(item => item.academicYear === data?.academicYear && item.status === 'Active');
  const payments = (data?.payments || []).filter(payment => payment.paymentMethod !== 'Demo Card');
  const demoTransactions = data?.demoTransactions || [];
  const studentName = data?.student?.fullName || user?.fullName || '—';
  const registrationNumber = data?.student?.registrationNumber || user?.registrationNumber || '—';
  const paymentHistory = [
    ...demoTransactions.map(transaction => ({
      id: transaction.transactionId,
      date: transaction.completedAt || transaction.createdAt,
      reference: transaction.transactionId,
      amount: transaction.amount,
      method: 'DEMO · Demo Card',
      status: transaction.status,
      academicYear: transaction.academicYear,
      demo: transaction
    })),
    ...payments.map(payment => ({
      id: payment._id,
      date: payment.paymentDate || payment.submittedAt,
      reference: payment.receiptNumber || payment.receiptReference || '—',
      amount: payment.amount,
      method: payment.paymentMethod === 'Cash' ? 'Cash to Warden' : 'Student submission',
      status: payment.status,
      hasReceiptImage: payment.hasReceiptImage,
      canAttachReceipt: payment.paymentMethod === 'Student Submission' &&
        payment.status === 'Pending Verification' && !payment.hasReceiptImage,
      academicYear: obligations.find(item => String(item._id) === String(payment.obligation))?.academicYear || '—'
    }))
  ].sort((a, b) => new Date(b.date).valueOf() - new Date(a.date).valueOf());
  const attachmentTarget = paymentHistory.find(item => item.id === attachPaymentId && item.canAttachReceipt);
  return <>
    <div className="notice"><b>Annual accommodation fee</b><p>Equal sharing uses the room’s standard capacity for academic year {data?.academicYear}.</p></div>
    {error && <p className="api-message error" role="alert">{error}</p>}
    {notice && <p className={`api-message ${/failed|cancelled/i.test(notice) ? 'error' : 'success'}`} role="status">{notice}</p>}
    {targetPaymentId && !loading && !paymentHistory.some(item => item.id === targetPaymentId) && <p className="api-message" role="status">This payment record is no longer available or is not in your account.</p>}
    {current ? <>
      <div className="stats">
        <div className="stat"><span>Annual room fee</span><strong>{lkr(current.annualRoomFee)}</strong></div>
        <div className="stat"><span>Your annual contribution</span><strong>{lkr(current.annualStudentFee)}</strong></div>
        <div className="stat"><span>Verified amount paid</span><strong>{lkr(current.verifiedPaidAmount)}</strong></div>
        <div className="stat"><span>Outstanding balance</span><strong>{lkr(current.outstandingAmount)}</strong></div>
      </div>
      <section className="panel"><div className="panel-heading"><div><h3>{current.academicYear} fee obligation</h3><p className="muted">{current.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'} · {current.villa} · {current.roomId} · {current.roomType} · standard capacity {current.standardCapacity}</p></div><span className="pill">{current.paymentStatus}</span></div>
        {current.outstandingAmount > 0 && <>
          <ReceiptScanner key={scanVersion} maxAmount={current.outstandingAmount} disabled={saving} onReceiptChange={setReceipt}
            onApply={({ amount: scannedAmount, receiptReference: scannedReference }) => {
              if (scannedAmount != null) setAmount(String(scannedAmount));
              if (scannedReference) setReceiptReference(scannedReference);
            }} />
          <ValidatedForm className="form-grid" onSubmit={submitPayment}>
            <label className="field"><span>Payment amount (LKR)</span><input type="number" min="1" max={current.outstandingAmount} step="1" required value={amount} onChange={event => setAmount(event.target.value)}/></label>
            <label className="field"><span>Receipt reference</span><input maxLength="160" value={receiptReference} onChange={event => setReceiptReference(event.target.value)} placeholder="Bank receipt or transfer reference"/></label>
            <button className="btn" type="submit" disabled={saving || Boolean(receipt && !receipt.token)}>{saving ? 'Submitting…' : 'Submit payment for verification'}</button>
          </ValidatedForm>
          <div className="demo-payment-callout"><div><b>Try a simulated online payment</b><p>DEMO PAYMENT — No real money will be charged. Demo outcomes do not change your fee balance.</p></div><button className="btn outline" type="button" disabled={saving} onClick={() => { setDemoAmount(''); setDemoStage('amount'); setError(''); }}>Pay Online (Demo)</button></div>
        </>}
      </section>
    </> : <section className="panel"><h3>Annual fee obligation</h3><p className="empty">{obligations.some(item => item.academicYear === data?.academicYear && item.status === 'Cancelled') ? 'This academic year’s allocation was cancelled. The prior fee and payment history are retained.' : 'No active allocation or annual fee obligation is recorded for this academic year.'}</p></section>}
    <section className="panel"><div className="panel-heading"><div><h3>Payment history</h3><p className="muted">Existing receipts and all demo outcomes are retained in MongoDB.</p></div></div>
      {!paymentHistory.length ? <p className="empty">No payment records are available.</p> : <div className="table-scroll"><table><thead><tr><th>Date</th><th>Transaction ID / receipt</th><th>Amount</th><th>Method</th><th>Status</th><th>Academic year</th></tr></thead><tbody>
        {paymentHistory.map(item => <tr id={`payment-${item.id}`} className={targetPaymentId === item.id ? 'complaint-target' : ''} key={item.id}><td>{displayDate(item.date)}</td><td><b>{item.reference}</b>
          {item.hasReceiptImage && <small className="subcell"><a className="link" href={`/api/fees/payments/${item.id}/receipt`} target="_blank" rel="noopener noreferrer">View receipt photo</a></small>}
          {item.canAttachReceipt && <small className="subcell"><button className="link" type="button" disabled={saving}
            aria-expanded={attachmentTarget?.id === item.id} onClick={() => selectPaymentForAttachment(item.id)}>Attach receipt photo</button></small>}
          {item.demo?.status === 'Pending' && new Date(item.demo.expiresAt) > new Date() && <button className="link" type="button" onClick={() => { setDemoTransaction(item.demo); setDemoStage('checkout'); }}>Continue checkout</button>}</td><td>{lkr(item.amount)}</td><td>{item.method}</td><td>{item.demo ? <span className={`pill ${item.status === 'Success' ? 'good' : item.status === 'Pending' ? 'warn' : 'bad'}`}>{item.status}</span> : item.status}</td><td>{item.academicYear}</td></tr>)}
      </tbody></table></div>}
      {attachmentTarget && <section ref={attachmentPanel} className="panel" aria-label="Attach receipt to a pending payment">
        <div className="panel-heading"><h4>Attach receipt to {attachmentTarget.reference === '—' ? 'pending payment' : attachmentTarget.reference}</h4></div>
        <ReceiptScanner key={attachmentTarget.id} paymentId={attachmentTarget.id} disabled={saving} onReceiptChange={setLegacyReceipt} />
        {attachError && <p className="api-message error" role="alert">{attachError}</p>}
        <div className="actions">
          <button className="btn" type="button" disabled={saving || !legacyReceipt?.token} onClick={() => void attachReceipt()}>Attach for administrator review</button>
          <button className="btn outline" type="button" disabled={saving} onClick={() => selectPaymentForAttachment('')}>Cancel</button>
        </div>
      </section>}
    </section>
    {demoStage && <div className="demo-checkout-backdrop"><section className="demo-checkout panel" role="dialog" aria-modal="true" aria-labelledby="demo-checkout-title">
      <div className="panel-heading"><div><span className="demo-label">DEMO PAYMENT</span><h3 id="demo-checkout-title">{demoStage === 'amount' ? 'Pay Online (Demo)' : demoStage === 'checkout' ? 'Simulated checkout' : 'Demo transaction result'}</h3></div>{demoStage !== 'checkout' && <button className="btn outline tiny" type="button" onClick={closeDemoCheckout}>{demoStage === 'result' ? 'Close' : 'Cancel'}</button>}</div>
      <p className="demo-warning">DEMO PAYMENT — No real money will be charged. Demo outcomes do not change your fee balance.</p>
      {demoStage === 'amount' && <ValidatedForm className="form-grid" onSubmit={beginDemoPayment}>
        <label className="field"><span>Payment amount (LKR)</span><input type="number" min="1" max={current?.outstandingAmount || 0} step="1" required value={demoAmount} onChange={event => setDemoAmount(event.target.value)}/></label>
        <p className="muted">Outstanding balance: <b>{lkr(current?.outstandingAmount)}</b></p>
        <button className="btn" type="submit" disabled={saving}>{saving ? 'Creating demo transaction…' : 'Continue to Demo Checkout'}</button>
      </ValidatedForm>}
      {demoStage === 'checkout' && demoTransaction && <div className="demo-checkout-content">
        <dl className="demo-details">
          <div><dt>Student registration number</dt><dd>{registrationNumber}</dd></div>
          <div><dt>Student name</dt><dd>{studentName}</dd></div>
          <div><dt>Hostel and villa</dt><dd>{current?.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'} · {current?.villa}</dd></div>
          <div><dt>Academic year</dt><dd>{demoTransaction.academicYear}</dd></div>
          <div><dt>Annual contribution</dt><dd>{lkr(current?.annualStudentFee)}</dd></div>
          <div><dt>Outstanding balance</dt><dd>{lkr(current?.outstandingAmount)}</dd></div>
          <div><dt>Payment amount</dt><dd>{lkr(demoTransaction.amount)}</dd></div>
          <div><dt>Payment method</dt><dd>Demo Card</dd></div>
          <div><dt>Transaction ID</dt><dd>{demoTransaction.transactionId}</dd></div>
        </dl>
        <p className="muted">Select a simulated outcome. These controls do not contact a bank or payment provider.</p>
        <div className="actions demo-outcomes">
          <button className="btn" type="button" disabled={saving} onClick={() => void completeDemoPayment('Success')}>{saving ? 'Processing…' : 'Simulate Success'}</button>
          <button className="btn outline" type="button" disabled={saving} onClick={() => void completeDemoPayment('Failure')}>Simulate Failure</button>
          <button className="btn outline" type="button" disabled={saving} onClick={() => void completeDemoPayment('Cancel')}>Cancel Payment</button>
        </div>
      </div>}
      {demoStage === 'result' && demoTransaction && <div className="demo-result">
        <p className={demoTransaction.status === 'Success' ? 'api-message success' : 'api-message error'} role="status">{notice}</p>
        <p>DEMO transaction <b>{demoTransaction.transactionId}</b> · {demoTransaction.status} · {lkr(demoTransaction.amount)}</p>
        <button className="btn" type="button" onClick={closeDemoCheckout}>Close</button>
      </div>}
    </section></div>}
  </>;
}
