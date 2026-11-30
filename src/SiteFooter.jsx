import React from 'react';
import { hostelName } from './hostelDemo.js';

const quickLinks = [
  ['Home', '/'],
  ['Available Rooms', '/rooms'],
  ['How to Use', '/how-to-use'],
  ['Contact Us', '/contact'],
  ['Nearby Places', '/nearby'],
  ['Emergency Help', '/emergency']
];

export default function SiteFooter() {
  return <footer className="public-footer">
    <div className="public-footer-inner">
      <div className="public-footer-sections">
        <section className="public-footer-information" aria-labelledby="footer-information-title">
          <h2 id="footer-information-title">About the Demo</h2>
          <p className="public-footer-name">{hostelName}</p>
          <p className="public-footer-description">A demo portal for hostel rooms, maintenance, and fees.</p>
        </section>
        <nav className="public-footer-navigation" aria-labelledby="footer-links-title">
          <h2 id="footer-links-title">Quick Links</h2>
          <ul>
            {quickLinks.map(([label, path]) => <li key={path}><a href={path}>{label}</a></li>)}
          </ul>
        </nav>
      </div>
      <div className="public-footer-copyright">
        <p>© {new Date().getFullYear()} {hostelName}. All rights reserved.</p>
      </div>
    </div>
  </footer>;
}
