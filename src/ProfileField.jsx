import FieldError from './FieldError.jsx';
import React from 'react';

export default function ProfileField({ id, label, error, children, required = true }) {
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    {React.cloneElement(children, { id, name: children.props.name || id, 'aria-invalid': error ? 'true' : undefined,
      'aria-describedby': error ? `${id}-error` : undefined, 'aria-required': required || undefined })}
    {error && <FieldError className="profile-field-error" id={`${id}-error`}>{error}</FieldError>}
  </div>;
}
