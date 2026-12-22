const BASE = '/all-in-one';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === BASE) return Response.redirect(`${url.origin}${BASE}/${url.search}`, 301);
    if (!url.pathname.startsWith(`${BASE}/`)) return new Response('Not found', { status: 404 }); // e.g. /all-in-one-else
    if (url.pathname.startsWith(`${BASE}/assets/`)) return new Response('Not found', { status: 404 }); // a file from an older version

    // Every other address is a page of the app, such as /all-in-one/r/<room>.
    const page = await env.ASSETS.fetch(new Request(`${url.origin}${BASE}/`, { method: request.method, headers: request.headers }));
    const res = new Response(page.body, page);
    res.headers.set('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin'); // YouTube's player needs the origin
    return res;
  },
};
