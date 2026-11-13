export class ApiError extends Error {
  constructor(message, { status, code, requestId, retryAfterSeconds } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfterSeconds = retryAfterSeconds;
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
    throw new ApiError('The server could not be reached. Try again shortly.');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = response.status >= 500 && data.requestId
      ? `The server could not complete this request. Reference: ${data.requestId}`
      : data.message || 'The request could not be completed.';
    const headerRetryAfter = Number(response.headers.get('Retry-After'));
    const bodyRetryAfter = Number(data.retryAfterSeconds);
    throw new ApiError(message, {
      status: response.status,
      code: data.code,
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
