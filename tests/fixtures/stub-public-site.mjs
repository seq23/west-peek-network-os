// Preloaded by tests/domain/door-ops-site-check.mjs: answers https://stub.example/api/member-count with
// STUB_SITE_STATUS / STUB_SITE_COUNT, so door-ops' --site check runs without the real joinwestpeek.com.
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = String(input && input.url ? input.url : input);
  if (!url.startsWith('https://stub.example/')) return real(input, init);
  const status = Number(process.env.STUB_SITE_STATUS || 200);
  const body = status === 200 ? { ok: true, count: Number(process.env.STUB_SITE_COUNT) } : { ok: false, error: 'count_unavailable' };
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
};
