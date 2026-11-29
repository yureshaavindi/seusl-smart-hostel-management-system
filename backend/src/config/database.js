import { isIPv4 } from 'node:net';
import mongoose from 'mongoose';

const states = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting'
};

const RETRY_DELAY_MS = 5000;
let retryTimer;
let connectingPromise;
let retryEnabled = true;
let reconnectUri;
let checkedRailwayIp = false;

export function inspectMongoUri(uri = process.env.MONGODB_URI) {
  if (!uri?.trim()) return { configured: false, valid: false };
  try {
    const parsed = new URL(uri);
    const supportedScheme = parsed.protocol === 'mongodb:' || parsed.protocol === 'mongodb+srv:';
    const srvHasNoPort = parsed.protocol !== 'mongodb+srv:' || !parsed.port;
    return {
      configured: true,
      valid: supportedScheme && Boolean(parsed.hostname) && srvHasNoPort,
      scheme: supportedScheme ? parsed.protocol : 'unsupported',
      hostConfigured: Boolean(parsed.hostname),
      databaseConfigured: Boolean(parsed.pathname && parsed.pathname !== '/'),
      usernameConfigured: Boolean(parsed.username),
      passwordConfigured: Boolean(parsed.password)
    };
  } catch {
    return { configured: true, valid: false };
  }
}

export function sanitizeMongoErrorMessage(value) {
  return String(value || 'Unknown connection error')
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[MongoDB URI redacted]')
    .replace(/\b(password|passwd|pwd|username|user)(\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1$2[redacted]')
    .replace(/(tlsCertificateKeyFilePassword\s*=\s*)[^&\s]+/gi, '$1[redacted]')
    .slice(0, 500);
}

function describeConnectionFailure(error) {
  const reasonServers = error?.reason?.servers;
  const serverErrors = reasonServers instanceof Map
    ? [...reasonServers.values()].map(server => server.error).filter(Boolean)
    : [];
  const causes = serverErrors.length ? serverErrors : [error?.cause || error];
  return {
    errorName: error?.name || 'Error',
    code: error?.code || error?.codeName || undefined,
    message: sanitizeMongoErrorMessage(error?.message),
    causes: causes.slice(0, 3).map(cause => ({
      errorName: cause?.name || 'Error',
      code: cause?.code || cause?.codeName || undefined,
      message: sanitizeMongoErrorMessage(cause?.message)
    }))
  };
}

function logConnectionFailure(error, context) {
  const details = describeConnectionFailure(error);
  console.error(`[database] ${context}`, details);
  const messages = [details.message, ...details.causes.map(cause => cause.message)];
  if (!checkedRailwayIp && process.env.RAILWAY_DEPLOYMENT_ID && reconnectUri?.startsWith('mongodb+srv://') &&
      messages.some(message => /alert number 80|tlsv1 alert internal error/i.test(message))) {
    checkedRailwayIp = true;
    void logRailwayOutboundIp();
  }
}

async function logRailwayOutboundIp() {
  // Atlas can reject TLS if the deployment's outbound IP changed. Log the IP
  // once in Railway diagnostics so the project owner can update the access list.
  try {
    const response = await fetch('https://api.ipify.org', {
      signal: AbortSignal.timeout(3000),
      redirect: 'error'
    });
    if (!response.ok) return;
    const address = (await response.text()).trim();
    if (isIPv4(address)) console.info(`[database] Railway outbound IPv4: ${address}`);
  } catch {
    // A diagnostics lookup must not affect database reconnection.
  }
}

function scheduleReconnect() {
  if (retryTimer || !retryEnabled || !reconnectUri) return;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void connectDatabase(reconnectUri);
  }, RETRY_DELAY_MS);
  retryTimer.unref?.();
  console.warn(`[database] MongoDB reconnect scheduled in ${RETRY_DELAY_MS / 1000}s.`);
}

mongoose.connection.on('disconnected', () => {
  if (retryEnabled && reconnectUri) {
    console.warn('[database] MongoDB connection lost.');
    scheduleReconnect();
  }
});

mongoose.connection.on('error', error => {
  logConnectionFailure(error, 'MongoDB connection error.');
});

export function getDatabaseState() {
  return states[mongoose.connection.readyState] ?? 'unknown';
}

export async function connectDatabase(uri = process.env.MONGODB_URI) {
  if (!uri?.trim()) {
    console.warn('[database] MONGODB_URI is not configured; API is running without MongoDB.');
    return false;
  }

  const configuration = inspectMongoUri(uri);
  if (!configuration.valid) {
    console.error('[database] MONGODB_URI is malformed or uses an unsupported MongoDB URI format.', {
      configured: configuration.configured,
      scheme: configuration.scheme,
      hostConfigured: configuration.hostConfigured
    });
    scheduleReconnect();
    return false;
  }

  reconnectUri = uri;
  if (!configuration.databaseConfigured) {
    console.warn('[database] MongoDB URI has no database name; the driver default database will be used.');
  }

  if (mongoose.connection.readyState === 1) return true;
  if (connectingPromise) return connectingPromise;

  retryEnabled = true;
  connectingPromise = (async () => {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = undefined;
      console.info('[database] MongoDB connection established.');
      return true;
    } catch (error) {
      logConnectionFailure(error, 'MongoDB connection failed.');
      scheduleReconnect();
      return false;
    } finally {
      connectingPromise = undefined;
    }
  })();
  return connectingPromise;
}

export async function disconnectDatabase() {
  retryEnabled = false;
  reconnectUri = undefined;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = undefined;
  await connectingPromise;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
