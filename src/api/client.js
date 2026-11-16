import { NETWORK_ERROR, SERVER_ERROR, safeApiMessage, serverFieldErrors } from '../formErrors.js';

export class ApiError extends Error {
  constructor(message, { status, code, requestId, retryAfterSeconds, fieldErrors, issues } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfterSeconds = retryAfterSeconds;
    this.fieldErrors = fieldErrors;
    this.issues = issues;
  }
}

export async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  let body = options.body;
  if (body !== undefined && !(typeof FormData !== 'undefined' && body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`/api${path.startsWith('/') ? path : `/${path}`}`, {
      ...options,
      body,
      headers,
      credentials: 'include'
    });
  } catch {
    throw new ApiError(NETWORK_ERROR, { code: 'NETWORK_ERROR' });
  }

  let data;
  try { data = await response.json(); } catch { data = null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    if (response.ok) throw new ApiError(SERVER_ERROR, { status: response.status });
    data = {};
  }
  if (!response.ok) {
    const message = safeApiMessage(response.status, data.message, data.code);
    if (import.meta.env?.DEV) console.warn('API request failed', { status: response.status, requestId: typeof data.requestId === 'string' ? data.requestId.slice(0, 100) : undefined });
    const fields = serverFieldErrors({ ...data, status: response.status });
    const headerRetryAfter = Number(response.headers.get('Retry-After'));
    const bodyRetryAfter = Number(data.retryAfterSeconds);
    throw new ApiError(message, {
      status: response.status,
      code: data.code,
      fieldErrors: fields,
      issues: undefined,
      requestId: data.requestId,
      retryAfterSeconds: Number.isFinite(headerRetryAfter) && headerRetryAfter > 0
        ? headerRetryAfter
        : Number.isFinite(bodyRetryAfter) && bodyRetryAfter > 0
          ? bodyRetryAfter
          : undefined
    });
  }
  return data;
}
