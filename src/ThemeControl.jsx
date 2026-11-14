import React, { useEffect, useId, useRef } from 'react';
import { Moon, Sun, ChevronDown } from 'lucide-react';
import { useTheme } from './ThemeProvider.jsx';
import './themeControl.css';

const options = [['light', 'Light Mode'], ['dark', 'Dark Mode'], ['system', 'System Default']];
export default function ThemeControl() {
  const { preference, resolvedTheme, setPreference } = useTheme();
  const id = useId(), details = useRef(null);
  useEffect(() => {
    const document = details.current.ownerDocument;
    const dismissOutside = event => {
      if (details.current && !details.current.contains(event.target)) details.current.open = false;
    };
    // Pointer dismissal must distinguish outside presses from label clicks.
    // A label can blur the summary with relatedTarget=null before activating
    // its radio; closing on that blur cancels selection in the hidden menu.
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, []);
  const Icon = resolvedTheme === 'dark' ? Moon : Sun;
  const label = options.find(([value]) => value === preference)?.[1] || 'System Default';
  return <details className="theme-control" ref={details}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    onKeyDown={event => { if (event.key === 'Escape' && details.current) { event.preventDefault(); details.current.open = false; details.current.querySelector('summary')?.focus(); } }}>
    <summary aria-label={`Appearance: ${label}, currently ${resolvedTheme} mode`} title={`Appearance: ${label}`}>
      <Icon size={17} aria-hidden="true"/><span className="theme-control-current">{preference === 'system' ? 'System' : preference === 'dark' ? 'Dark' : 'Light'}</span><ChevronDown className="theme-control-chevron" size={13} aria-hidden="true"/>
    </summary>
    <fieldset className="theme-control-menu">
      <legend>Appearance</legend>
      {options.map(([value, name]) => <label className="theme-option" key={value}>
        <input type="radio" name={`theme-${id}`} value={value} checked={preference === value} onChange={() => setPreference(value)}/><span>{name}</span>
      </label>)}
      <p role="status" aria-live="polite">Currently using {resolvedTheme === 'dark' ? 'Dark' : 'Light'} Mode</p>
    </fieldset>
  </details>;
}
