import assets from 'xinqi:assets';
import { createApp } from './server-app.mjs';
import { isAdminAsset } from './admin.mjs';

const headers = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
const apps = new WeakMap();

function apiFor(env) {
  if (!apps.has(env)) {
    apps.set(env, createApp({
      database: env.DB,
      apiKey: env.DEEPSEEK_API_KEY,
      adminCredential: env.XINQI_ADMIN_CREDENTIAL,
      secureCookies: true,
      rateKey: (request) => request.headers.get('oai-authenticated-user-id') ?? 'site-owner',
    }));
  }
  return apps.get(env);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) {
      return apiFor(env)(request);
    }

    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response('不支持此操作。', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }

    const admin = isAdminAsset(pathname);
    if (admin && !await apiFor(env).canReadAdmin(request)) {
      return new Response('这页暂时找不到。', { status: 404, headers: { ...headers, 'Cache-Control': 'no-store' } });
    }
    const route = pathname === '/index.html' ? '/' : pathname === '/admin/' ? '/admin' : pathname;
    const asset = Object.hasOwn(assets, route) && assets[route];
    if (!asset) return new Response('这页暂时找不到。', { status: 404, headers });

    const data = request.method === 'HEAD' ? null
      : asset.base64 ? Uint8Array.from(atob(asset.data), (byte) => byte.charCodeAt(0)) : asset.data;
    return new Response(data, {
      headers: {
        ...headers,
        'Content-Type': asset.type,
        'Cache-Control': admin ? 'private, no-store' : asset.base64 ? 'public, max-age=86400' : 'no-cache',
        ...(admin ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
      },
    });
  },
};
