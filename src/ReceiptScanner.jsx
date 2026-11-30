import React, { useEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { formErrorMessage } from './formErrors.js';
import './receiptScanner.css';

export default function ReceiptScanner({ maxAmount, disabled, onApply }) {
  const [file, setFile] = useState(null);
  const [details, setDetails] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(false);
  const request = useRef(null);

  useEffect(() => () => request.current?.abort(), []);

  async function scan() {
    if (!file || request.current || disabled) return;
    setDetails(null);
    setApplied(false);
    setError('');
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
      const result = await apiRequest('/student/fees/receipt-scan', {
        method: 'POST', body, signal: controller.signal
      });
      if (!controller.signal.aborted) setDetails(result.details);
    } catch (requestError) {
      if (!controller.signal.aborted) setError(formErrorMessage(requestError));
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
    <p className="muted">Choose a JPEG, PNG, or WebP image up to 3 MB. Crop out account numbers and other personal details before sending the image to the AI provider.</p>
    <div className="receipt-scanner-controls">
      <label className="field"><span>Receipt image</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={scanning || disabled} onChange={event => {
          setFile(event.target.files[0] || null);
          setDetails(null);
          setApplied(false);
          setError('');
        }} />
      </label>
      <button className="btn outline" type="button" disabled={!file || scanning || disabled} onClick={() => void scan()}>
        {scanning ? 'Reading receipt…' : 'Scan receipt'}
      </button>
    </div>
    {scanning && <p className="muted" role="status">Reading the receipt image…</p>}
    {error && <p className="api-message error" role="alert">{error}</p>}
    {details && <div className="receipt-scan-result">
      <dl>
        <div><dt>Amount on receipt</dt><dd>{amount == null ? 'Unreadable' : `LKR ${amount.toLocaleString()}`}</dd></div>
        <div><dt>Transaction reference</dt><dd>{reference || 'Unreadable'}</dd></div>
        <div><dt>Date on receipt</dt><dd>{details.receiptDate || 'Unreadable'}</dd></div>
      </dl>
      {amount != null && !canUseAmount && <p className="muted">The form accepts whole rupees up to your outstanding balance. Enter a valid amount manually.</p>}
      {(canUseAmount || reference) && <button className="btn light" type="button" disabled={disabled} onClick={() => {
        onApply({ amount: canUseAmount ? amount : null, receiptReference: reference });
        setApplied(true);
      }}>Use scanned details</button>}
      {applied && <p className="muted" role="status">Details copied. Check them against your receipt before submitting for verification.</p>}
    </div>}
  </section>;
}
