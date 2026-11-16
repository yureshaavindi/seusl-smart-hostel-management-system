import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import FieldError from './FieldError.jsx';
import { fieldMessages } from './formErrors.js';

const emptyErrors = Object.freeze({});

function nativeError(control) {
  const { validity } = control;
  // Check lengths explicitly: scripted values and some browsers do not set
  // tooShort/tooLong until native user editing has occurred.
  const length = control.value?.length || 0;
  const invalidLength = length && ((control.minLength > 0 && length < control.minLength) || (control.maxLength >= 0 && length > control.maxLength));
  if (!validity || (validity.valid && !invalidLength)) return '';
  if (Object.hasOwn(fieldMessages, control.name)) return fieldMessages[control.name];
  const labelNode = control.labels?.[0]?.cloneNode(true);
  labelNode?.querySelectorAll('.native-field-error,input,select,textarea,button').forEach(node => node.remove());
  const label = labelNode?.textContent?.trim() || 'this field';
  if (validity.valueMissing) return control.type === 'checkbox' ? 'Please select this option.' : control.tagName === 'SELECT' ? 'Please select an option.' : `Please enter ${label.toLowerCase()}.`;
  if (invalidLength || validity.tooShort || validity.tooLong) return `Please use ${control.minLength > 0 ? `at least ${control.minLength} characters` : ''}${control.minLength > 0 && control.maxLength >= 0 ? ' and ' : ''}${control.maxLength >= 0 ? `no more than ${control.maxLength} characters` : ''}.`;
  if (validity.rangeUnderflow) return `Please enter a value of at least ${control.min}.`;
  if (validity.rangeOverflow) return `Please enter a value no greater than ${control.max}.`;
  if (validity.stepMismatch) return 'Please enter an amount in the required increments.';
  return 'Please enter a valid value.';
}

// Adapts existing forms without changing their payloads or validation limits.
// Portals place React error messages immediately after each existing control,
// including controls rendered inside legacy Field and PasswordInput components.
export default function ValidatedForm({ children, onSubmit, validate, serverErrors = emptyErrors, ...props }) {
  const ref = useRef(null), prefix = useId(), pendingFocus = useRef(false), inFlight = useRef(false);
  const [errors, setErrors] = useState([]), [hosts, setHosts] = useState([]);
  const controls = () => Array.from(ref.current?.elements || []).filter(control => control.willValidate);
  const collect = () => {
    const custom = validate?.(ref.current) || {};
    return controls().flatMap(control => {
      const message = custom[control.name] || nativeError(control);
      return message ? [{ control, message }] : [];
    });
  };
  useEffect(() => {
    const entries = controls().flatMap(control => Object.hasOwn(serverErrors, control.name) && serverErrors[control.name] ? [{ control, message: serverErrors[control.name], server: true }] : []);
    if (entries.length) { pendingFocus.current = true; setErrors(entries); }
    else setErrors(previous => previous.filter(entry => !entry.server));
  }, [serverErrors]);
  useEffect(() => {
    const created = errors.filter(({ control }) => control.isConnected).map(({ control, message }, index) => {
      const host = document.createElement('span');
      host.className = 'native-field-error';
      const errorId = `${prefix}-error-${index}`, described = control.getAttribute('aria-describedby');
      control.setAttribute('aria-invalid', 'true');
      control.setAttribute('aria-describedby', [described, errorId].filter(Boolean).join(' '));
      const wrapper = (control.type === 'checkbox' && control.closest('label')) || control.closest('.password-input-wrap') || control;
      wrapper.insertAdjacentElement('afterend', host);
      return { host, control, message, errorId, described };
    });
    setHosts(created);
    return () => created.forEach(({ host, control, described }) => {
      host.remove(); control.removeAttribute('aria-invalid');
      if (described) control.setAttribute('aria-describedby', described); else control.removeAttribute('aria-describedby');
    });
  }, [errors, prefix]);
  useEffect(() => {
    if (pendingFocus.current && hosts[0]) {
      pendingFocus.current = false;
      const control = hosts[0].control;
      control.scrollIntoView?.({ block: 'center', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 'auto' : 'smooth' });
      control.focus({ preventScroll: true });
    }
  }, [hosts]);
  const change = event => {
    const current = collect();
    setErrors(previous => previous.flatMap(old => {
      if (old.server && old.control !== event.target) return [old];
      const updated = current.find(entry => entry.control === old.control);
      return updated ? [updated] : [];
    }));
  };
  const submit = async event => {
    event.preventDefault();
    if (inFlight.current) return;
    const current = collect();
    pendingFocus.current = true; setErrors(current);
    if (current.length) return;
    inFlight.current = true;
    try { await onSubmit?.(event); }
    finally {
      inFlight.current = false;
      // Existing handlers render general failures with role=alert. Move focus
      // only after a submission, never while a user is typing.
      requestAnimationFrame(() => {
        const alert = ref.current?.querySelector('[role="alert"]');
        if (alert && !ref.current.querySelector('[aria-invalid="true"]')) { alert.tabIndex = -1; alert.focus({ preventScroll: true }); alert.scrollIntoView?.({ block: 'center' }); }
      });
    }
  };
  return <form {...props} ref={ref} noValidate onSubmit={submit} onChangeCapture={change}>
    {children}{hosts.map(({ host, message, errorId }) => createPortal(<FieldError id={errorId}>{message}</FieldError>, host, errorId))}
  </form>;
}
