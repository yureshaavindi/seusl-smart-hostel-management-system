import { isIP } from 'node:net';

// Trust addresses, not a guessed hop count: Render's edge/load balancers and
// optional upstream proxies can produce paths of different lengths.
// Leave disabled until the deployment's proxy addresses have been verified.
export function trustedProxyAddresses(configured) {
  if (!configured?.trim()) return false;
  const addresses = configured.split(',').map(value => value.trim());
  for (const address of addresses) {
    const [ip, prefix, extra] = address.split('/');
    const family = isIP(ip);
    const maximum = family === 4 ? 32 : 128;
    if (!family || extra !== undefined || (prefix !== undefined &&
      (!/^\d+$/.test(prefix) || Number(prefix) < 1 || Number(prefix) > maximum))) {
      // Do not echo configuration values into startup logs.
      throw new Error('TRUST_PROXY_CIDRS must contain explicit proxy IP addresses or CIDRs with nonzero prefixes.');
    }
  }
  return addresses;
}
