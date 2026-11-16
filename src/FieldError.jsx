import React from 'react';
import { CircleAlert } from 'lucide-react';
import './formValidation.css';

export default function FieldError({ id, children, className = '' }) {
  return <span id={id} className={`field-error ${className}`}><CircleAlert size={14} aria-hidden="true"/><span>{children}</span></span>;
}
