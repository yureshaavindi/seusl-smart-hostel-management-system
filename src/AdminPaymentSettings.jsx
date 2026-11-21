import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Save, Wallet } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { formErrorMessage } from './formErrors.js';
import './paymentSettings.css';

const hostelOptions = [
  { value: 'male', label: 'Male Hostel' },
  { value: 'female', label: 'Female Hostel' }
];
const categories = [
  { villa: 'Villa 1', roomType: 'Quad', capacity: 4 },
  { villa: 'Villa 2', roomType: 'Quad', capacity: 4 },
  { villa: 'Villa 3', roomType: 'Quad', capacity: 4 },
  { villa: 'Villa 4', roomType: 'Quad', capacity: 4 },
  { villa: 'Villa 5', roomType: 'Double', capacity: 2 },
  { villa: 'Villa 5', roomType: 'Single', capacity: 1 }
];
const defaults = { Quad: 2000, Double: 1000, Single: 500 };
const settingKey = setting => `${setting.hostelType}:${setting.villa}:${setting.roomType}`;
const yearPattern = /^\d{4}\/\d{4}$/;

export function validatePaymentFee(value, capacity) {
  if (!/^\d+$/.test(String(value))) return 'Enter a nonnegative whole-number fee.';
  const amount = Number(value);
  if (!Number.isSafeInteger(amount)) return 'Enter a safe whole-number fee.';
  if (amount % capacity !== 0) return `The fee must divide evenly by room capacity (${capacity}).`;
  return '';
}

function initialAcademicYear() {
  const year = new Date().getFullYear();
  return `${year}/${year + 1}`;
}

export default function AdminPaymentSettings() {
  const [academicYear, setAcademicYear] = useState(initialAcademicYear);
  const [settings, setSettings] = useState([]);
  const [draft, setDraft] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [yearError, setYearError] = useState('');

  const visibleSettings = useMemo(() => hostelOptions.flatMap(hostel => categories.map(category => {
    const saved = settings.find(item => item.hostelType === hostel.value && item.villa === category.villa && item.roomType === category.roomType);
    const key = settingKey({ hostelType: hostel.value, ...category });
    return { ...category, ...saved, hostelType: hostel.value, hostelLabel: hostel.label, annualRoomFee: draft[key] ?? String(saved?.annualRoomFee ?? defaults[category.roomType]) };
  })), [draft, settings]);

  const load = async () => {
    if (!yearPattern.test(academicYear)) {
      setYearError('Use an academic year such as 2026/2027.');
      return;
    }
    const [start, end] = academicYear.split('/').map(Number);
    if (end !== start + 1) {
      setYearError('Academic year must contain consecutive years.');
      return;
    }
    setLoading(true); setError(''); setNotice(''); setYearError('');
    try {
      const result = await apiRequest(`/admin/payment-settings?academicYear=${encodeURIComponent(academicYear)}`);
      setSettings(result.settings || []);
      setDraft({});
    } catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, [academicYear]);

  const updateDraft = (category, value) => {
    setDraft(current => ({ ...current, [settingKey(category)]: value }));
    setNotice('');
  };

  const save = async event => {
    event.preventDefault();
    const changed = visibleSettings.filter(setting => Object.hasOwn(draft, settingKey(setting)));
    const invalid = changed.map(setting => validatePaymentFee(setting.annualRoomFee, setting.capacity)).find(Boolean);
    if (invalid) { setError(invalid); return; }
    if (!changed.length) { setNotice('There are no unsaved payment-setting changes.'); return; }
    if (!window.confirm(`Save ${changed.length} ${changed.length === 1 ? 'payment setting' : 'payment settings'} for ${academicYear}? Existing obligations and payment records will remain unchanged.`)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const updated = [];
      for (const setting of changed) {
        const result = await apiRequest('/admin/payment-settings', {
          method: 'PUT',
          body: {
            academicYear,
            hostelType: setting.hostelType,
            villa: setting.villa,
            roomType: setting.roomType,
            annualRoomFee: Number(setting.annualRoomFee)
          }
        });
        updated.push(result.setting);
      }
      setSettings(current => current.map(item => updated.find(next => settingKey(next) === settingKey(item)) || item));
      setDraft({});
      setNotice('Payment settings saved successfully.');
      window.dispatchEvent(new Event('portal-payment-settings-refresh'));
    } catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { setSaving(false); }
  };

  return <div className="payment-settings-page">
    <div className="page-heading"><span className="public-eyebrow">ADMIN PAYMENT SETTINGS</span><h2>Hostel payment settings</h2><p>Configure annual room fees by hostel section and room category. Historical obligations and payment receipts are preserved.</p></div>
    {error && <p className="api-message error" role="alert"><AlertCircle size={16}/>{error}</p>}
    {notice && <p className="api-message success" role="status"><CheckCircle2 size={16}/>{notice}</p>}
    <section className="panel payment-settings-controls">
      <div className="panel-heading"><div><h3>Configuration scope</h3><p className="muted">Review both hostel sections for the selected academic year.</p></div><Wallet size={21}/></div>
      <div className="payment-settings-toolbar">
        <label className="field"><span>Academic year</span><input value={academicYear} aria-invalid={Boolean(yearError)} onChange={event => setAcademicYear(event.target.value)} placeholder="2026/2027"/></label>
        <button className="btn outline payment-settings-load" type="button" onClick={() => void load()} disabled={loading}>{loading ? 'Loading…' : 'Reload settings'}</button>
      </div>
      {yearError && <p className="field-error" role="alert"><AlertCircle size={14}/>{yearError}</p>}
    </section>
    <form className="panel" onSubmit={save}>
      <div className="panel-heading"><div><h3>Annual hostel room fees</h3><p className="muted">Amounts are charged per room annually and divided equally by standard capacity.</p></div><span className="pill neutral">{academicYear}</span></div>
      {loading ? <p className="empty">Loading payment settings…</p> : hostelOptions.map(hostel => <section className="payment-hostel-section" key={hostel.value} aria-labelledby={`payment-${hostel.value}-heading`}>
        <div className="payment-hostel-heading"><div><span className="public-eyebrow">HOSTEL SECTION</span><h3 id={`payment-${hostel.value}-heading`}>{hostel.label}</h3></div><span className="muted">Six configurable room categories</span></div>
        <div className="payment-settings-grid">{visibleSettings.filter(setting => setting.hostelType === hostel.value).map(setting => {
        const key = settingKey(setting);
        const validation = Object.hasOwn(draft, key) ? validatePaymentFee(setting.annualRoomFee, setting.capacity) : '';
        const amount = Number(setting.annualRoomFee || 0);
        return <article className="payment-setting-card" key={key}>
          <div className="payment-setting-card-heading"><div><span className="public-eyebrow">{setting.villa}</span><h4>{setting.roomType} room</h4></div><span className="pill neutral">Capacity {setting.capacity}</span></div>
          <label className="field"><span>Annual room fee · LKR</span><input type="number" min="0" max={Number.MAX_SAFE_INTEGER} step="1" value={setting.annualRoomFee} aria-invalid={Boolean(validation)} onChange={event => updateDraft(setting, event.target.value)}/></label>
          {validation ? <p className="field-error" role="alert"><AlertCircle size={14}/>{validation}</p> : <p className="payment-contribution"><span>Per-student contribution</span><strong>LKR {(Number.isSafeInteger(amount) && amount % setting.capacity === 0 ? amount / setting.capacity : 0).toLocaleString()}</strong></p>}
          <small className="muted">{Object.hasOwn(draft, key) ? 'Unsaved change' : `Current setting · LKR ${amount.toLocaleString()}`}</small>
        </article>;
      })}</div>
      </section>)}
      <div className="payment-settings-actions"><p className="muted"><Info size={15}/> Saving changes only affects newly created obligations. Existing fee snapshots and receipts are not rewritten.</p><button className="btn" type="submit" disabled={saving || loading}>{saving ? 'Saving…' : 'Save payment settings'}</button></div>
    </form>
  </div>;
}
