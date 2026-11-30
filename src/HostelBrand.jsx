import React from 'react';
import { hostelName, hostelSubtitle } from './hostelDemo.js';
import './hostelBrand.css';

export default function HostelBrand() {
  return <>
    <img className="hostel-brand-logo" src="/images/hostel-icon.png" alt="" width="36" height="36"/>
    <span className="hostel-brand-copy"><strong className="hostel-brand-title">{hostelName}</strong><small className="hostel-brand-subtitle">{hostelSubtitle}</small></span>
  </>;
}
