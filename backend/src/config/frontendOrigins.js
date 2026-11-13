import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';

export function allowedFrontendOrigins(configured, production, interfaces = networkInterfaces()) {
  const origins = new Set((configured || (production ? '' : 'http://localhost:5173,http://localhost:5174'))
    .split(',').map(value => value.trim()).filter(Boolean));
  if (production) return origins;

  // A phone uses the host computer's LAN address instead of localhost. Allow
  // only this computer's private addresses on explicitly configured local
  // frontend ports, never arbitrary origins or an entire private subnet.
  const addresses = Object.values(interfaces).flat().filter(entry => {
    if (entry.internal || isIP(entry.address) !== 4) return false;
    const [first, second] = entry.address.split('.').map(Number);
    return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
  }).map(entry => entry.address);
  for (const origin of [...origins]) {
    let url;
    try { url = new URL(origin); } catch { continue; }
    if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) continue;
    for (const address of addresses) origins.add(`${url.protocol}//${address}${url.port ? `:${url.port}` : ''}`);
  }
  return origins;
}
