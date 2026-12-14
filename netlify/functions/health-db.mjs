function getPostgrestBaseUrl() {
  const raw = process.env.POSTGREST_URL || 'http://167.86.89.188:4001';
  const parsed = new URL(raw);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Invalid POSTGREST_URL protocol');
  }
  return parsed.toString().replace(/\/$/, '');
}

export const handler = async () => {
  try {
    const baseUrl = getPostgrestBaseUrl();
    const upstream = await fetch(`${baseUrl}/`, { method: 'GET' });
    return {
      statusCode: upstream.ok ? 200 : 502,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify({ ok: upstream.ok, status: upstream.status }),
    };
  } catch (error) {
    console.error('Database health check failed:', error);
    return {
      statusCode: 502,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify({ ok: false, error: 'Database unreachable' }),
    };
  }
};
