import React from 'react';
import { Mail, MapPin, Phone, Globe2 } from 'lucide-react';
import UniversityContactCard from './UniversityContactCard.jsx';

function ConfiguredHostelContacts({ contact }) {
  const entries = [
    contact?.email && { label: 'Email', value: contact.email, href: `mailto:${contact.email}`, Icon: Mail },
    contact?.phone && { label: 'Telephone', value: contact.phone, href: `tel:${contact.phone}`, Icon: Phone },
    contact?.location && { label: 'Office location', value: contact.location, Icon: MapPin },
    contact?.website && { label: 'Website', value: contact.website, href: contact.website, Icon: Globe2 }
  ].filter(Boolean);
  if (!entries.length) return null;
  return <section className="panel hostel-office-contacts">
    <div className="panel-heading"><div><h3>Hostel-specific office contacts</h3><p className="muted">Official contacts configured by the administrator.</p></div></div>
    <div className="contact-office-grid">{entries.map(({ label, value, href, Icon }) => <article key={label}><h3><Icon size={16}/>{label}</h3>{href ? <a href={href}>{value}</a> : <p>{value}</p>}</article>)}</div>
    {contact.hours && <p className="muted">Office hours: {contact.hours}</p>}
  </section>;
}

export default function WardenContactOffice({ contact }) {
  return <div className="contact-info-stack">
    <div className="page-heading"><span className="public-eyebrow">OFFICIAL CONTACTS</span><h2>Contact Hostel Office</h2><p>University-wide details are distinct from any hostel-specific office contacts configured by an administrator.</p></div>
    <UniversityContactCard/>
    <ConfiguredHostelContacts contact={contact}/>
  </div>;
}
