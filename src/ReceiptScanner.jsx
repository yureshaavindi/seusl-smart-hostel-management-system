import React, { useEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { formErrorMessage } from './formErrors.js';
import './receiptScanner.css';

export default function ReceiptScanner({ maxAmount, disabled, onApply, onReceiptChange, paymentId }) {
  const [file, setFile] = useState(null);
  const [details, setDetails] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(false);
  const request = useRef(null);
  const input = useRef(null);

  useEffect(() => () => request.current?.abort(), []);

  function chooseFile(nextFile) {
    setFile(nextFile);
    setDetails(null);
    setApplied(false);
    setError('');
    onReceiptChange(nextFile ? { file: nextFile } : null);
  }

  async function scan() {
    if (!file || request.current || disabled) return;
    setDetails(null);
    setApplied(false);
    setError('');
    onReceiptChange({ file });
    if (file.size === 0 || file.size > 3 * 1024 * 1024) {
      setError('Choose a non-empty receipt image of 3 MB or smaller.');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setScanning(true);
    try {
      const body = new FormData();
      body.append('receipt', file);
      if (paymentId) body.append('paymentId', paymentId);
      const result = await apiRequest('/student/fees/receipt-scan', {
        method: 'POST', body, signal: controller.signal
      });
      if (controller.signal.aborted) return;
      setDetails(result.details);
      onReceiptChange({ file, token: result.receiptToken });
    } catch (requestError) {
      if (!controller.signal.aborted) {
        const message = formErrorMessage(requestError);
        setError(!paymentId && requestError.code === 'RECEIPT_SCAN_UNAVAILABLE'
          ? `${message} To submit manually, choose Remove image first.`
          : message);
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setScanning(false);
    }
  }

  const amount = details?.amount;
  const canUseAmount = Number.isSafeInteger(amount) && amount >= 1 && amount <= maxAmount;
  const reference = details?.receiptReference;

  return <section className="receipt-scanner" aria-label="Scan a payment receipt">
    <h4><ScanLine size={18} aria-hidden="true" /> Scan a receipt with AI</h4>
    <p className="muted">Choose a bank transfer or deposit receipt in JPEG, PNG, or WebP format, up to 3 MB. Crop out account numbers and personal details while keeping the bank, paid amount, and transaction date or reference visible. The image is sent to the AI provider for checking.</p>
    <div className="receipt-scanner-controls">
      <label className="field"><span>Receipt image</span>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" disabled={scanning || disabled}
          onChange={event => chooseFile(event.target.files[0] || null)} />
      </label>
      <button className="btn outline" type="button" disabled={!file || scanning || disabled} onClick={() => void scan()}>
        {scanning ? 'Reading receipt…' : 'Scan receipt'}
      </button>
      {file && <button className="btn light" type="button" disabled={scanning || disabled} onClick={() => {
        input.current.value = '';
        chooseFile(null);
      }}>Remove image</button>}
    </div>
    {scanning && <p className="muted" role="status">Reading the receipt image…</p>}
    {error && <p className="api-message error" role="alert">{error}</p>}
    {details && <div className="receipt-scan-result">
      <p role="status">Bank receipt checked. The photo is ready to attach for administrator review.</p>
      <dl>
        <div><dt>Amount on receipt</dt><dd>{amount == null ? 'Unreadable' : `LKR ${amount.toLocaleString()}`}</dd></div>
        <div><dt>Transaction reference</dt><dd>{reference || 'Unreadable'}</dd></div>
        <div><dt>Date on receipt</dt><dd>{details.receiptDate || 'Unreadable'}</dd></div>
      </dl>
      {onApply && amount != null && !canUseAmount && <p className="muted">The form accepts whole rupees up to your outstanding balance. Enter a valid amount manually.</p>}
      {onApply && (canUseAmount || reference) && <button className="btn light" type="button" disabled={disabled} onClick={() => {
        onApply({ amount: canUseAmount ? amount : null, receiptReference: reference });
        setApplied(true);
      }}>Use scanned details</button>}
      {applied && <p className="muted" role="status">Details copied. Check them against your receipt before submitting for verification.</p>}
    </div>}
  </section>;
}
