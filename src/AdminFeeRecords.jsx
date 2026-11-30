import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';

const lkr = amount => `LKR ${Number(amount || 0).toLocaleString()}`;

export default function AdminFeeRecords() {
  const targetPaymentId = new URLSearchParams(window.location.search).get('payment') || '';
  const targetNotificationId = new URLSearchParams(window.location.search).get('notification') || '';
  const handledNotification = useRef('');
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState(''), [saving, setSaving] = useState('');
  const [demoTransactions, setDemoTransactions] = useState([]);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoPage, setDemoPage] = useState(1);
  const [demoTotalPages, setDemoTotalPages] = useState(0);
  const [demoFilters, setDemoFilters] = useState({ hostelType: '', villa: '', student: '', status: '', from: '', to: '' });
  const [feeFilters, setFeeFilters] = useState({ hostelType: '', villa: '', paymentStatus: '' });
  const nonDemoPayments = (data?.payments || []).filter(payment => payment.paymentMethod !== 'Demo Card');
  const feeFiltersRef = useRef(feeFilters);
  feeFiltersRef.current = feeFilters;
  const load = async (quiet = false, filters = feeFiltersRef.current) => {
    if (!quiet) setLoading(true);
    try {
      const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
      if (targetPaymentId) query.set('payment', targetPaymentId);
      setData(await apiRequest(`/admin/fees${query.size ? `?${query}` : ''}`));
      setError('');
    }
    catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { if (!quiet) setLoading(false); }
  };
  const loadDemoTransactions = async (filters = demoFilters, page = 1) => {
    setDemoLoading(true);
    try {
      const query = new URLSearchParams(Object.entries({ ...filters, page, limit: 50 }).filter(([, value]) => value));
      const queryString = query.toString();
      const result = await apiRequest(`/admin/fees/demo-transactions${queryString ? `?${queryString}` : ''}`);
      setDemoTransactions(result.transactions || []);
      setDemoPage(result.pagination?.page || page);
      setDemoTotalPages(result.pagination?.totalPages || 0);
      setError('');
    } catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { setDemoLoading(false); }
  };
  useEffect(() => { void load(); void loadDemoTransactions(); const timer = setInterval(() => void load(true), 15000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (loading || !targetPaymentId || !targetNotificationId || handledNotification.current === targetNotificationId ||
        !nonDemoPayments.some(payment => payment._id === targetPaymentId)) return;
    handledNotification.current = targetNotificationId;
    markNotificationRead(targetNotificationId).catch(requestError => setError(formErrorMessage(requestError)));
  }, [loading, data, targetPaymentId, targetNotificationId]);
  useEffect(() => {
    if (!loading && targetPaymentId && nonDemoPayments.some(payment => payment._id === targetPaymentId)) {
      requestAnimationFrame(() => document.getElementById(`payment-${targetPaymentId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    }
  });

  const review = async (payment, status) => {
    setSaving(payment._id); setError('');
    try { await apiRequest(`/admin/fees/payments/${payment._id}/review`, { method: 'PATCH', body: { status } }); await load(true); }
    catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { setSaving(''); }
  };

  if (loading) return <p className="empty">Loading annual fee records…</p>;
  return <>
    <div className="page-heading"><span className="public-eyebrow">LIVE MONGODB RECORDS</span><h2>Annual fees · {data?.academicYear}</h2><p>Room fees, student obligations, and payment verification.</p></div>
    {error && <p className="api-message error" role="alert">{error}</p>}
    {targetPaymentId && !loading && !nonDemoPayments.some(payment => payment._id === targetPaymentId) && <p className="api-message" role="status">This payment record is no longer available.</p>}
    <section className="stats">
      <div className="stat"><span>Verified amount collected</span><strong>{lkr(data?.totals?.collected)}</strong></div>
      <div className="stat"><span>Outstanding amount</span><strong>{lkr(data?.totals?.outstanding)}</strong></div>
      <div className="stat"><span>Students in current result</span><strong>{data?.obligations?.length || 0}</strong></div>
    </section>
    <section className="panel"><div className="panel-heading"><div><h3>Student annual obligations</h3><p className="muted">One obligation per student and academic year. Room reassignment updates its room snapshot while retaining payment history.</p></div></div>
      <ValidatedForm className="toolbar" onSubmit={event => { event.preventDefault(); void load(false, feeFilters); }}>
        <select aria-label="Filter fees by hostel" value={feeFilters.hostelType} onChange={event => setFeeFilters(current => ({ ...current, hostelType: event.target.value }))}><option value="">All hostels</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select>
        <select aria-label="Filter fees by villa" value={feeFilters.villa} onChange={event => setFeeFilters(current => ({ ...current, villa: event.target.value }))}><option value="">All villas</option>{[1, 2, 3, 4, 5].map(number => <option key={number}>Villa {number}</option>)}</select>
        <select aria-label="Filter fees by payment status" value={feeFilters.paymentStatus} onChange={event => setFeeFilters(current => ({ ...current, paymentStatus: event.target.value }))}><option value="">All payment statuses</option>{['Unpaid', 'Partially Paid', 'Paid', 'Cancelled'].map(status => <option key={status}>{status}</option>)}</select>
        <button className="btn" type="submit" disabled={loading}>{loading ? 'Filtering…' : 'Filter fee records'}</button>
      </ValidatedForm>
      {!data?.obligations?.length ? <p className="empty">No annual obligations are recorded for this academic year.</p> : <div className="table-scroll"><table><thead><tr><th>Student</th><th>Registration</th><th>Hostel / villa / room</th><th>Annual room fee</th><th>Capacity</th><th>Student contribution</th><th>Verified paid</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>{data.obligations.map(item => <tr key={item._id}><td>{item.student?.fullName || '—'}</td><td>{item.student?.registrationNumber || item.registrationNumber}</td><td>{item.hostelType === 'male' ? 'Male' : 'Female'} · {item.villa} · {item.roomId}</td><td>{lkr(item.annualRoomFee)}</td><td>{item.standardCapacity}</td><td>{lkr(item.annualStudentFee)}</td><td>{lkr(item.verifiedPaidAmount)}</td><td>{lkr(item.outstandingAmount)}</td><td>{item.paymentStatus}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="panel"><div className="panel-heading"><div><span className="demo-label">DEMO TRANSACTIONS · SIMULATED ONLY</span><h3>Online demo payment activity</h3><p className="muted">Demo outcomes do not affect collected totals or outstanding balances. Student-submitted receipts and warden cash payments appear below.</p></div></div>
      <ValidatedForm className="toolbar demo-filters" onSubmit={event => { event.preventDefault(); setDemoPage(1); void loadDemoTransactions(demoFilters, 1); }}>
        <select aria-label="Filter demo transactions by hostel" value={demoFilters.hostelType} onChange={event => setDemoFilters(current => ({ ...current, hostelType: event.target.value }))}><option value="">All hostels</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select>
        <select aria-label="Filter demo transactions by villa" value={demoFilters.villa} onChange={event => setDemoFilters(current => ({ ...current, villa: event.target.value }))}><option value="">All villas</option>{[1, 2, 3, 4, 5].map(number => <option key={number}>Villa {number}</option>)}</select>
        <input aria-label="Filter demo transactions by student registration" placeholder="Student registration" value={demoFilters.student} onChange={event => setDemoFilters(current => ({ ...current, student: event.target.value }))}/>
        <select aria-label="Filter demo transactions by status" value={demoFilters.status} onChange={event => setDemoFilters(current => ({ ...current, status: event.target.value }))}><option value="">All statuses</option>{['Pending', 'Success', 'Failed', 'Cancelled'].map(status => <option key={status}>{status}</option>)}</select>
        <label className="field"><span>From</span><input aria-label="Demo transactions from date" type="date" value={demoFilters.from} onChange={event => setDemoFilters(current => ({ ...current, from: event.target.value }))}/></label>
        <label className="field"><span>To</span><input aria-label="Demo transactions to date" type="date" value={demoFilters.to} onChange={event => setDemoFilters(current => ({ ...current, to: event.target.value }))}/></label>
        <button className="btn" type="submit" disabled={demoLoading}>{demoLoading ? 'Filtering…' : 'Filter transactions'}</button>
      </ValidatedForm>
      {!demoTransactions.length ? <p className="empty">{demoLoading ? 'Loading demo transactions…' : 'No demo transactions match the selected filters.'}</p> : <><div className="table-scroll"><table><thead><tr><th>Student</th><th>Registration</th><th>Hostel / villa</th><th>Academic year</th><th>Transaction ID</th><th>Amount</th><th>Method</th><th>Status</th><th>Created</th><th>Completed</th></tr></thead><tbody>{demoTransactions.map(transaction => <tr key={transaction.transactionId}><td>{transaction.student?.fullName || '—'}</td><td>{transaction.student?.registrationNumber || transaction.registrationNumber}{transaction.student?.registrationNumber && transaction.student.registrationNumber !== transaction.registrationNumber && <small className="subcell">At transaction: {transaction.registrationNumber}</small>}</td><td>{transaction.hostelType === 'male' ? 'Male' : 'Female'} · {transaction.villa}</td><td>{transaction.academicYear}</td><td>{transaction.transactionId}</td><td>{lkr(transaction.amount)}</td><td>DEMO · Demo Card</td><td>{transaction.status}</td><td>{new Date(transaction.createdAt).toLocaleString()}</td><td>{transaction.completedAt ? new Date(transaction.completedAt).toLocaleString() : '—'}</td></tr>)}</tbody></table></div>
        {demoTotalPages > 1 && <div className="pagination"><span>Page {demoPage} of {demoTotalPages}</span><div className="actions"><button className="btn outline tiny" type="button" disabled={demoLoading || demoPage <= 1} onClick={() => void loadDemoTransactions(demoFilters, demoPage - 1)}>Previous</button><button className="btn outline tiny" type="button" disabled={demoLoading || demoPage >= demoTotalPages} onClick={() => void loadDemoTransactions(demoFilters, demoPage + 1)}>Next</button></div></div>}
      </>}
    </section>
    <section className="panel"><div className="panel-heading"><div><h3>Payment receipts</h3><p className="muted">Verification changes the paid total; rejected and pending receipts remain in the history.</p></div></div>
      {!nonDemoPayments.length ? <p className="empty">No cash or student-submitted receipts are available.</p> : <div className="table-scroll"><table><thead><tr><th>Student</th><th>Registration</th><th>Amount</th><th>Payment method</th><th>Receipt number / reference</th><th>Payment date</th><th>Receiving warden</th><th>Notes</th><th>Submitted</th><th>Status</th><th>Review</th></tr></thead><tbody>{nonDemoPayments.map(payment => <tr id={`payment-${payment._id}`} className={targetPaymentId === payment._id ? 'complaint-target' : ''} key={payment._id}><td>{payment.student?.fullName || '—'}</td><td>{payment.student?.registrationNumber || '—'}</td><td>{lkr(payment.amount)}</td><td>{payment.paymentMethod === 'Cash' ? 'Cash to Warden' : 'Student submission'}</td><td>{payment.receiptNumber || payment.receiptReference || '—'}
        {payment.hasReceiptImage && <small className="subcell"><a className="link" href={`/api/fees/payments/${payment._id}/receipt`} target="_blank" rel="noopener noreferrer">View receipt photo</a></small>}
        </td><td>{payment.paymentDate ? new Date(payment.paymentDate).toLocaleDateString() : '—'}</td><td>{payment.receivedBy?.fullName || '—'}</td><td>{payment.notes || '—'}</td><td>{new Date(payment.submittedAt).toLocaleDateString()}</td><td>{payment.status}</td><td>{payment.status === 'Pending Verification' ? <div className="actions"><button className="btn tiny" disabled={saving === payment._id} onClick={() => void review(payment, 'Verified')}>Verify</button><button className="btn tiny outline" disabled={saving === payment._id} onClick={() => void review(payment, 'Rejected')}>Reject</button></div> : payment.verifiedAt ? new Date(payment.verifiedAt).toLocaleDateString() : '—'}</td></tr>)}</tbody></table></div>}
    </section>
  </>;
}
