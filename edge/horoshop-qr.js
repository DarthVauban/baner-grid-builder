const qrPath = /^\/q\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const probePath = '/q/_mt-qr-check';
const responseHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

export async function handleStorefrontQr(request, env, fetchUpstream = fetch) {
  const storefront = new URL(request.url);
  const { pathname } = storefront;
  const probe = pathname === probePath && request.method === 'HEAD';
  if (!probe && !qrPath.test(pathname)) return new Response(null, { status: 404, headers: responseHeaders });
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { ...responseHeaders, Allow: 'GET, HEAD' } });
  }

  try {
    const workspace = new URL(env.WORKSPACE_ORIGIN);
    if (workspace.protocol !== 'https:' || workspace.username || workspace.password || workspace.hostname === storefront.hostname) {
      throw new Error('Invalid upstream');
    }
    const forwardedHeaders = new Headers();
    for (const name of ['User-Agent', 'Purpose', 'Sec-Purpose', 'X-Purpose', 'X-MT-QR-Challenge']) {
      const value = request.headers.get(name);
      if (value) forwardedHeaders.set(name, value);
    }
    const upstream = await fetchUpstream(new URL(pathname, workspace), {
      method: request.method, headers: forwardedHeaders, redirect: 'manual'
    });
    await upstream.body?.cancel();
    if (upstream.status === 404) return new Response(null, { status: 404, headers: responseHeaders });
    if (probe && upstream.status === 204) {
      const proof = upstream.headers.get('X-MT-QR-Proof');
      if (/^[0-9a-f]{64}$/u.test(proof ?? '')) {
        return new Response(null, { status: 204, headers: { ...responseHeaders, 'X-MT-QR-Proof': proof } });
      }
    }
    if (!probe && upstream.status === 302 && upstream.headers.get('X-MT-QR-Redirect') === '1') {
      const destination = new URL(upstream.headers.get('Location'));
      if (['http:', 'https:'].includes(destination.protocol) && !destination.username && !destination.password
        && destination.hostname !== workspace.hostname) {
        return new Response(null, { status: 302, headers: { ...responseHeaders, Location: destination.href } });
      }
    }
  } catch {
    // Keep upstream hostnames and provider error pages out of storefront responses.
  }
  return new Response(null, { status: 502, headers: responseHeaders });
}

export default {
  fetch(request, env) {
    return handleStorefrontQr(request, env);
  }
};
