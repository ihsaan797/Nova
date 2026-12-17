const ALLOWED_TABLES = new Set([
  'users',
  'task_templates',
  'task_categories',
  'completed_shifts',
  'guest_requests',
  'repeater_guests',
  'guest_follow_ups',
  'settings',
  'announcements',
]);

const SAFE_FORWARD_HEADERS = [
  'accept',
  'content-type',
  'prefer',
  'range',
  'range-unit',
  'accept-profile',
  'content-profile',
];

const PASS_RESPONSE_HEADERS = [
  'content-type',
  'content-range',
  'location',
  'preference-applied',
  'content-profile',
];

function getPostgrestBaseUrl() {
  const raw = process.env.POSTGREST_URL || 'http://167.86.89.188:4001';
  const parsed = new URL(raw);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Invalid POSTGREST_URL protocol');
  }
  return parsed.toString().replace(/\/$/, '');
}

function extractTablePath(eventPath = '') {
  return String(eventPath)
    .replace(/^\/api\/supabase\/rest\/v1\/?/, '')
    .replace(/^\/\.netlify\/functions\/supabase-proxy\/?/, '')
    .replace(/^\/+|\/+$/g, '');
}

function extractQueryString(event) {
  if (typeof event.rawQuery === 'string') {
    return event.rawQuery.length > 0 ? `?${event.rawQuery}` : '';
  }
  if (typeof event.rawUrl === 'string') {
    const idx = event.rawUrl.indexOf('?');
    if (idx >= 0) return event.rawUrl.slice(idx);
  }
  const multi = event.multiValueQueryStringParameters;
  if (multi && Object.keys(multi).length > 0) {
    const params = new URLSearchParams();
    for (const [k, vals] of Object.entries(multi)) {
      if (Array.isArray(vals)) {
        for (const v of vals) params.append(k, v);
      }
    }
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }
  const single = event.queryStringParameters;
  if (single && Object.keys(single).length > 0) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(single)) {
      if (v !== undefined) params.append(k, String(v));
    }
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }
  return '';
}

export const handler = async (event) => {
  try {
    const tablePath = extractTablePath(event.path);
    if (!ALLOWED_TABLES.has(tablePath)) {
      return {
        statusCode: 403,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
        body: JSON.stringify({ error: 'Table access not permitted' }),
      };
    }

    const postgrestBaseUrl = getPostgrestBaseUrl();
    const queryStr = extractQueryString(event);
    const targetUrl = new URL(`${postgrestBaseUrl}/${tablePath}${queryStr}`);

    const reqHeaders = {};
    const incomingHeaders = event.headers || {};
    for (const [rawKey, rawVal] of Object.entries(incomingHeaders)) {
      const key = rawKey.toLowerCase();
      if (SAFE_FORWARD_HEADERS.includes(key) && typeof rawVal === 'string' && rawVal.length > 0) {
        reqHeaders[key] = rawVal;
      }
    }

    if (process.env.POSTGREST_API_KEY) {
      reqHeaders['apikey'] = process.env.POSTGREST_API_KEY;
      reqHeaders['authorization'] = `Bearer ${process.env.POSTGREST_API_KEY}`;
    }

    const method = (event.httpMethod || 'GET').toUpperCase();
    const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
    let body;
    if (hasBody && event.body !== undefined && event.body !== null) {
      body = event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body;
    }

    const upstreamResponse = await fetch(targetUrl.toString(), {
      method,
      headers: reqHeaders,
      body,
    });

    const resHeaders = {
      'cache-control': 'no-store, no-cache, must-revalidate',
      'pragma': 'no-cache',
    };
    for (const h of PASS_RESPONSE_HEADERS) {
      const val = upstreamResponse.headers.get(h);
      if (val) resHeaders[h] = val;
    }

    if (upstreamResponse.status === 204 || upstreamResponse.status === 304) {
      return {
        statusCode: upstreamResponse.status,
        headers: resHeaders,
        body: '',
      };
    }

    const responseText = await upstreamResponse.text();
    if (!upstreamResponse.ok) {
      console.warn(`PostgREST ${method} /${tablePath} -> ${upstreamResponse.status}:`, responseText);
    }

    return {
      statusCode: upstreamResponse.status,
      headers: resHeaders,
      body: responseText,
    };
  } catch (error) {
    console.error('Netlify PostgREST proxy error:', error);
    return {
      statusCode: 502,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify({ error: 'Failed to reach database service' }),
    };
  }
};
