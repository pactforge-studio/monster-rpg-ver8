// Preflight only. No player request body or credentials can leave this handler.
const paths = ['/api/events','/api/feedback','/api/gifts/pending','/api/gifts/claimed'];
const home = 'https://fools-code.pages.dev';
const origins = [home,'https://pactforge-studio.github.io'];
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!paths.includes(url.pathname)) return env.ASSETS.fetch(request);
    const origin = request.headers.get('Origin');
    const headers = {'Cache-Control':'no-store','Vary':'Origin'};
    const reply = status => new Response(null,{status,headers});
    if (url.origin !== home || url.search) return reply(404);
    if (!origins.includes(origin)) return reply(403);
    if (request.method !== 'OPTIONS' ||
        request.headers.get('Access-Control-Request-Method') !== 'POST') return reply(405);
    const dest = env.RECORDS_ORIGIN;
    if (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.chatgpt\.site$/.test(dest)) return reply(503);
    try {
      const result = await fetch(dest + url.pathname, {
        method:'OPTIONS', redirect:'manual', credentials:'omit', signal:AbortSignal.timeout(8000),
        headers:{Origin:origin,'Access-Control-Request-Method':'POST',
          'Access-Control-Request-Headers':'content-type,authorization'}
      });
      const permits = (name, value) => (result.headers.get('Access-Control-Allow-'+name)||'')
        .toLowerCase().split(',').map(s => s.trim()).includes(value);
      if (result.status !== 204 || result.headers.get('Access-Control-Allow-Origin') !== origin ||
          !permits('Methods','post') || !permits('Headers','content-type') ||
          !permits('Headers','authorization')) return reply(502);
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
      headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
      return reply(204);
    } catch { return reply(502); }
  }
};
