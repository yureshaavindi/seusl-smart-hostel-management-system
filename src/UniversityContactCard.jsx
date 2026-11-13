import React from 'react';
import { ArrowRight, Building2, Globe2, Mail, MapPin, Phone } from 'lucide-react';

export default function UniversityContactCard() {
  return <section className="university-contact-card">
    <div className="contact-card-heading"><span className="contact-icon"><Building2 size={22}/></span><div><span className="public-eyebrow">UNIVERSITY-WIDE CONTACTS</span><h2>South Eastern University of Sri Lanka</h2></div></div>
    <div className="university-address"><MapPin size={19}/><div><b>University address</b><p>South Eastern University of Sri Lanka,<br/>University Park,<br/>Oluvil, #32360,<br/>Sri Lanka.</p><a href="https://www.google.com/maps/search/?api=1&query=South%20Eastern%20University%20of%20Sri%20Lanka%2C%20University%20Park%2C%20Oluvil%2032360%2C%20Sri%20Lanka" target="_blank" rel="noreferrer">Open address in Google Maps <ArrowRight size={14}/></a></div></div>
    <div className="contact-detail-group"><h3><Phone size={16}/> General telephone</h3><div className="contact-detail-links"><a href="tel:+94672255062">+94 67 2255062</a><a href="tel:+94672255063">+94 67 2255063</a><a href="tel:+94672255064">+94 67 2255064</a></div></div>
    <div className="contact-office-grid registrar-office"><article><h3>Office of the Registrar</h3><a href="tel:+94672255168"><Phone size={15}/> +94 67 2255168</a><a href="mailto:registrar@seu.ac.lk"><Mail size={15}/> registrar@seu.ac.lk</a></article></div>
    <div className="contact-detail-group contact-bottom-details"><h3><Phone size={16}/> General fax</h3><a href="tel:+94672255217">+94 67 2255217</a></div>
    <a className="university-website" href="https://www.seu.ac.lk/" target="_blank" rel="noreferrer"><Globe2 size={17}/> Official university website <span>seu.ac.lk</span><ArrowRight size={14}/></a>
  </section>;
}
