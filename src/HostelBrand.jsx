import React from 'react';
import './hostelBrand.css';

export default function HostelBrand() {
  return <>
    <img className="hostel-brand-logo" src="/images/seusl-hostels-logo.png"
      alt="SEUSL Hostels university-style emblem" width="36" height="36" decoding="async"/>
    <span className="hostel-brand-copy"><strong className="hostel-brand-title">SEUSL Hostels</strong><small className="hostel-brand-subtitle">Smart Living, Simplified Management</small></span>
  </>;
}
