import { formErrorMessage } from './formErrors.js';
import FieldError from './FieldError.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import PasswordInput from './PasswordInput.jsx';
import { apiRequest } from './api/client.js';
import { focusRegistrationError, registrationPayload, registrationServerErrors, validateRegistration } from './registrationValidation.js';
import './registrationForm.css';

const villas = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
const fmt = value => Number(value).toLocaleString('en-LK');

function RegistrationField({ label, name, error, children }) {
  const id = `registration-${name}`, errorId = `${id}-error`;
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    {React.cloneElement(children, { id, name, 'aria-invalid': error ? 'true' : undefined,
      'aria-describedby': error ? errorId : undefined, 'aria-required': true })}
    {error && <FieldError id={errorId} className="registration-field-error">{error}</FieldError>}
  </div>;
}

export default function RegistrationForm({ warden = false, onSwitch, onSubmitted }) {
  const [form, setForm] = useState({});
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [rooms, setRooms] = useState([]);
  const [loadingRooms, setLoadingRooms] = useState(!warden);
  const [roomsError, setRoomsError] = useState('');
  const formRef = useRef(null);
  const inFlight = useRef(false);

  useEffect(() => {
    setErrors({});
    setFormError('');
    setLoadingRooms(!warden);
    setRoomsError('');
    if (warden) return;
    let active = true;
    apiRequest('/public/rooms').then(data => { if (active) setRooms(data.rooms || []); })
      .catch(error => { if (active) setRoomsError(formErrorMessage(error)); })
      .finally(() => { if (active) setLoadingRooms(false); });
    return () => { active = false; };
  }, [warden]);

  useEffect(() => {
    if (attempt) focusRegistrationError(formRef.current, window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  }, [attempt]);

  function change(name, value) {
    const next = { ...form, [name]: value };
    const affected = [name];
    if (['gender', 'villa', 'building', 'floor'].includes(name)) { next.room = ''; affected.push('room'); }
    if (name === 'villa') { next.floor = ''; next.building = ''; affected.push('floor', 'building'); }
    if (['gender', 'villa'].includes(name)) affected.push('reg');
    if (name === 'password') affected.push('confirmPassword');
    setForm(next);
    const validated = validateRegistration(next, { warden, rooms });
    setErrors(previous => {
      const updated = { ...previous };
      for (const key of affected) {
        if (previous[key]) {
          if (validated[key]) updated[key] = validated[key]; else delete updated[key];
        }
      }
      return updated;
    });
  }

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current) return;
    setFormError('');
    const validation = validateRegistration(form, { warden, rooms });
    const availabilityUnavailable = !warden && (loadingRooms || roomsError);
    if (availabilityUnavailable) delete validation.room;
    setErrors(validation);
    if (Object.keys(validation).length || availabilityUnavailable) { setAttempt(value => value + 1); return; }
    inFlight.current = true;
    setSubmitting(true);
    try {
      const result = await apiRequest(`/auth/register/${warden ? 'warden' : 'student'}`, {
        method: 'POST', body: registrationPayload(form, warden)
      });
      if (!result.success || !result.registrationId) throw new Error('The server did not confirm that the registration was saved. Please try again.');
      onSubmitted();
    } catch (error) {
      const fields = registrationServerErrors(error, { warden });
      setErrors(fields);
      if (!Object.keys(fields).length) setFormError(formErrorMessage(error));
      setAttempt(value => value + 1);
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  const field = (label, name, control) => <RegistrationField label={label} name={name} error={errors[name]}>{control}</RegistrationField>;
  const input = (label, name, type = 'text', placeholder = '') => {
    const props = { required: true, value: form[name] || '', placeholder, onChange: event => change(name, event.target.value), disabled: submitting };
    return field(label, name, type === 'password' ? <PasswordInput {...props} autoComplete="new-password"/> : <input {...props} type={type}/>);
  };
  const select = (label, name, options) => field(label, name,
    <select required disabled={submitting} value={form[name] || ''} onChange={event => change(name, event.target.value)}>
      <option value="">Select...</option>{options.map(value => <option key={value}>{value}</option>)}
    </select>);
  const selectedVilla = villas.includes(form.villa);
  const hostelType = form.gender === 'Male' ? 'male' : 'female';
  const eligibleRooms = rooms.filter(room => room.hostelType === hostelType && room.villa === form.villa && room.availableBeds > 0 &&
    (form.building ? room.building === form.building : true) && (form.floor ? String(room.floor) === form.floor : true));
  const selectedRoom = rooms.find(room => room.roomId === form.room);

  return <>
    <div className="section-intro"><p>{warden ? 'Sub-warden requests require administrator approval. One active primary sub-warden is allowed per villa.' : 'Your room choice is a temporary preference. It is not a confirmed allocation until separately approved and assigned.'}</p>
      <button type="button" className="btn outline" disabled={submitting} onClick={onSwitch}>Switch to {warden ? 'student' : 'sub-warden'} form</button>
    </div>
    <section className="panel"><div className="panel-heading"><h3>{warden ? 'Sub-Warden registration' : 'Student registration'}</h3></div>
      <form className="registration-form" onSubmit={submit} noValidate ref={formRef} aria-busy={submitting}>
        <p className="registration-error-summary" role="status" aria-live="polite">{Object.keys(errors).length ? `Please correct ${Object.keys(errors).length} highlighted fields.` : ''}</p>
        <div className="form-grid">
          {formError && <div className="registration-error" role="alert" tabIndex={-1} data-form-error>{formError}</div>}
          {input('Full name', 'name')}
          {input(warden ? 'Sub-Warden registration number' : 'University registration number', 'reg', 'text', warden ? `SW/${form.gender === 'Male' ? 'M' : 'F'}/V1/01` : 'SEU/IS/21/ICT/001')}
          {select('Gender', 'gender', ['Female', 'Male'])}
          {form.gender && <div className="form-hint">Hostel section selected automatically: <b>{hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'}</b>.</div>}
          {select(warden ? 'Assigned villa' : 'Preferred villa', 'villa', villas)}
          {!warden && <>
            {form.villa === 'Villa 5' && select('Building', 'building', ['H1', 'H2', 'H3'])}
            {selectedVilla && form.villa !== 'Villa 5' && select('Floor', 'floor', ['1', '2', '3', '4'])}
            {field('Available room preference', 'room', <select required disabled={submitting || !selectedVilla || loadingRooms} value={form.room || ''} onChange={event => change('room', event.target.value)}>
              <option value="">Select an available room</option>
              {eligibleRooms.map(room => <option key={room.roomId} value={room.roomId}>{room.roomId} · {room.villa}{room.villa === 'Villa 5' ? ` · ${room.building}` : ''} · {room.floor === 0 ? 'Ground floor' : `Floor ${room.floor}`} · {room.roomType} · {room.availableBeds} beds free · LKR {fmt(room.annualRoomFee)} room/year</option>)}
            </select>)}
            {loadingRooms && <p className="form-hint" role="status" tabIndex={-1} data-form-error>Checking live room availability…</p>}
            {roomsError && <p className="api-message error" role="alert" tabIndex={-1} data-form-error>{roomsError}</p>}
            {selectedVilla && form.gender && !eligibleRooms.length && !loadingRooms && !roomsError && <p className="form-hint">No available rooms in this hostel and villa.</p>}
            {selectedRoom && <div className="form-hint room-preview">Preference details: {selectedRoom.roomType} room, {selectedRoom.capacity} student capacity, {selectedRoom.availableBeds} beds currently available. Preference is temporary and does not confirm an allocation.</div>}
          </>}
          {input('Phone number', 'phone', 'tel', '+94 7X XXX XXXX')}
          {input('Residential address', 'address')}
          {input(warden ? 'Email address' : 'Gmail address', 'email', 'email', warden ? 'name@example.com' : 'name@gmail.com')}
          {input('Password', 'password', 'password')}
          <p className="form-hint">Use at least 10 characters with uppercase, lowercase, a number, and at most 72 UTF-8 bytes.</p>
          {input('Confirm password', 'confirmPassword', 'password')}
          {!warden && <div className="registration-agreement-field"><label className="registration-agreement" htmlFor="registration-rulesAccepted">
            <input id="registration-rulesAccepted" name="rulesAccepted" type="checkbox" required disabled={submitting} checked={Boolean(form.rulesAccepted)}
              aria-invalid={errors.rulesAccepted ? 'true' : undefined} aria-describedby={errors.rulesAccepted ? 'registration-rulesAccepted-error' : undefined}
              onChange={event => change('rulesAccepted', event.target.checked)}/> I agree to the hostel rules and privacy notice.
          </label>{errors.rulesAccepted && <FieldError id="registration-rulesAccepted-error" className="registration-field-error">{errors.rulesAccepted}</FieldError>}</div>}
        </div>
        <div className="modal-actions"><button className="btn" type="submit" disabled={submitting}><Check size={16}/> {submitting ? 'Submitting…' : 'Submit for approval'}</button></div>
      </form>
    </section>
  </>;
}
