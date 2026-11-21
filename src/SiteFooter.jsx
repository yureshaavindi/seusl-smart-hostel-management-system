import React from 'react';

const quickLinks = [
  ['Home', '/'],
  ['Available Rooms', '/rooms'],
  ['How to Use', '/how-to-use'],
  ['Contact Us', '/contact'],
  ['Emergency Help', '/emergency']
];

export default function SiteFooter() {
  return <footer className="public-footer">
    <div className="public-footer-inner">
      <div className="public-footer-sections">
        <section className="public-footer-information" aria-labelledby="footer-information-title">
          <h2 id="footer-information-title">University / System Information</h2>
          <p className="public-footer-name">SEUSL Smart University Hostel Management System</p>
          <p className="public-footer-university">South Eastern University of Sri Lanka</p>
          <p className="public-footer-description">A simple and reliable platform for university hostel services.</p>
        </section>
        <nav className="public-footer-navigation" aria-labelledby="footer-links-title">
          <h2 id="footer-links-title">Quick Links</h2>
          <ul>
            {quickLinks.map(([label, path]) => <li key={path}><a href={path}>{label}</a></li>)}
          </ul>
        </nav>
      </div>
      <div className="public-footer-copyright">
        <p>© {new Date().getFullYear()} SEUSL Smart University Hostel Management System. All rights reserved.</p>
      </div>
    </div>
  </footer>;
}
