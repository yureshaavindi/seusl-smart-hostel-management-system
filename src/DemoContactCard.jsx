import React from 'react';
import { Building2, Clock3, Globe2, Mail, MapPin, Phone } from 'lucide-react';
import { demoContact } from './hostelDemo.js';

export default function DemoContactCard() {
  const entries = [
    ['Address', demoContact.address, MapPin],
    ['Email', demoContact.email, Mail],
    ['Telephone', demoContact.phone, Phone],
    ['Website', demoContact.website, Globe2],
    ['Hours', demoContact.hours, Clock3]
  ];

  return <section className="university-contact-card">
    <div className="contact-card-heading">
      <span className="contact-icon"><Building2 size={22}/></span>
      <div><h2>{demoContact.office}</h2><p className="muted">Sample contact details for this demo.</p></div>
    </div>
    <dl className="demo-contact-details">
      {entries.map(([label, value, Icon]) => <div key={label}>
        <dt><Icon size={17} aria-hidden="true"/>{label}</dt><dd>{value}</dd>
      </div>)}
    </dl>
  </section>;
}
