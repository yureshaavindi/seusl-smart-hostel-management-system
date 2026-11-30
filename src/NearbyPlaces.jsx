import React, { useState } from 'react';
import { ArrowUpRight, Crosshair, MapPin } from 'lucide-react';

const categories = [
  ['Shops', 'shops'],
  ['Groceries', 'grocery stores'],
  ['Food', 'restaurants'],
  ['Pharmacies', 'pharmacies'],
  ['ATMs', 'ATMs'],
  ['Bus stops', 'bus stops']
];

function googleSearch(query) {
  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query })}`;
}

export default function NearbyPlaces() {
  const [area, setArea] = useState('');
  const [finding, setFinding] = useState(false);
  const [error, setError] = useState('');

  function locate() {
    if (!navigator.geolocation) {
      setError('This browser cannot provide your location. You can search in Google Maps below.');
      return;
    }
    setFinding(true);
    setError('');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      // Share the area to roughly the nearest 100 metres.
      setArea(`${coords.latitude.toFixed(3)},${coords.longitude.toFixed(3)}`);
      setFinding(false);
    }, failure => {
      setArea('');
      setError(failure.code === 1
        ? 'Location permission was denied. Allow location in your browser, or search in Google Maps below.'
        : 'Your location could not be found. Try again, or search in Google Maps below.');
      setFinding(false);
    }, { maximumAge: 60_000, timeout: 10_000 });
  }

  const mapUrl = area && `https://maps.google.com/maps?${new URLSearchParams({ q: area, z: '15', output: 'embed' })}`;

  return <main className="public-page nearby-page">
    <div className="page-heading">
      <h1>Nearby Places</h1>
      <p>Find shops, food, pharmacies, and transport around your current location.</p>
    </div>
    <section className="nearby-panel" aria-labelledby="nearby-map-title">
      <div className="nearby-heading">
        <div>
          <h2 id="nearby-map-title"><MapPin size={22} aria-hidden="true"/> Explore your area</h2>
          <p className="muted">Allow location access to share an approximate location with Google Maps.</p>
        </div>
        <button className="btn" type="button" onClick={locate} disabled={finding}>
          <Crosshair size={17} aria-hidden="true"/> {finding ? 'Finding your location…' : area ? 'Refresh location' : 'Use my location'}
        </button>
      </div>
      {finding && <p role="status" className="muted">Waiting for your browser to provide your location.</p>}
      {error && <p role="alert" className="api-message error">{error}</p>}
      {mapUrl && <iframe className="nearby-map" title="Google Maps near your current location"
        src={mapUrl} referrerPolicy="no-referrer" allowFullScreen/>}
      <div className="nearby-searches" aria-label="Search nearby in Google Maps">
        {categories.map(([label, query]) => <a className="btn outline" key={label}
          href={googleSearch(`${query} near ${area || 'me'}`)} target="_blank" rel="noreferrer">
          {label} <ArrowUpRight size={15} aria-hidden="true"/>
        </a>)}
      </div>
    </section>
  </main>;
}
