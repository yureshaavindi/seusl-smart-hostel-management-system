import React, { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export default function PasswordInput({ id, ...inputProps }) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const [visible, setVisible] = useState(false);
  return <span className="password-input-wrap">
    <input {...inputProps} id={inputId} type={visible ? 'text' : 'password'} />
    <button
      className="password-visibility-toggle"
      type="button"
      aria-label={visible ? 'Hide password' : 'Show password'}
      aria-pressed={visible}
      aria-controls={inputId}
      onClick={() => setVisible(value => !value)}
    >
      {visible ? <EyeOff size={17} aria-hidden="true"/> : <Eye size={17} aria-hidden="true"/>}
    </button>
  </span>;
}
