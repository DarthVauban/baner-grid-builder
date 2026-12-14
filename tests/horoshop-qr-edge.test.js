import test from 'node:test';
import assert from 'node:assert/strict';
import { handleStorefrontQr } from '../edge/horoshop-qr.js';

const env = { WORKSPACE_ORIGIN: 'https://workspace.example.test' };
const path = '/q/603da503-90c2-4d99-8bad-b6d40f627ad5';
const origin = 'https://store.example.test';

test('the storefront forwards only the QR path and returns the final destination', async () => {
  const destination = `${origin}/products?utm_source=print&lang=uk#details`;
  const response = await handleStorefrontQr(new Request(`${origin}${path}?target=other`, {
    headers: { Cookie: 'store-session=private', 'Sec-Purpose': 'prefetch' }
  }), env, async (url, options) => {
    assert.equal(url.href, `${env.WORKSPACE_ORIGIN}${path}`);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.get('Cookie'), null);
    assert.equal(options.headers.get('Sec-Purpose'), 'prefetch');
    return new Response('Workspace body', {
      status: 302, headers: { Location: destination, 'X-MT-QR-Redirect': '1' }
    });
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('Location'), destination);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(await response.text(), '');
});

test('an upstream redirect to the workspace never reaches the customer', async () => {
  const upstream = () => new Response('Workspace address', {
    status: 302, headers: { Location: `${env.WORKSPACE_ORIGIN}/login`, 'X-MT-QR-Redirect': '1' }
  });
  const response = await handleStorefrontQr(new Request(`${origin}${path}`), env, upstream);
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('Location'), null);
  assert.equal(await response.text(), '');
});

test('a HEAD probe preserves the environment proof', async () => {
  const challenge = '603da503-90c2-4d99-8bad-b6d40f627ad5';
  const proof = 'a'.repeat(64);
  const response = await handleStorefrontQr(new Request(`${origin}/q/_mt-qr-check`, {
    method: 'HEAD', headers: { 'X-MT-QR-Challenge': challenge }
  }), env, async (url, options) => {
    assert.equal(url.pathname, '/q/_mt-qr-check');
    assert.equal(options.method, 'HEAD');
    assert.equal(options.headers.get('X-MT-QR-Challenge'), challenge);
    return new Response(null, { status: 204, headers: { 'X-MT-QR-Proof': proof } });
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('X-MT-QR-Proof'), proof);
});
