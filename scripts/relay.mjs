// Only production game API routes. Forward no cookies or user-controlled destinations.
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
    const dest = env.RECORDS_ORIGIN;
    if (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.chatgpt\.site$/.test(dest)) return reply(503);
    if (request.method === 'POST') return deliver(request,url.pathname,dest,origin,headers);
    if (request.method !== 'OPTIONS' ||
        request.headers.get('Access-Control-Request-Method') !== 'POST') return reply(405);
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

async function bounded(stream,limit) {
  const reader=stream.getReader(),parts=[];let size=0;
  while(true) {
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>limit){await reader.cancel();throw new RangeError();}
    parts.push(value);
  }
  const all=new Uint8Array(size);let pos=0;
  for(const p of parts){all.set(p,pos);pos+=p.length;}
  return new TextDecoder('utf-8',{fatal:true}).decode(all);
}

async function deliver(request,path,dest,origin,headers) {
  headers['Content-Type']='application/json';
  headers['X-Content-Type-Options']='nosniff';
  headers['Access-Control-Allow-Origin']=origin;
  const end=(status,body={})=>new Response(JSON.stringify(body),{status,headers});
  if(request.method!=='POST')return end(405);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return end(415);
  const forward={'Content-Type':'application/json','Origin':origin};
  if(path==='/api/events'){
    const bearer=request.headers.get('authorization');
    if(!/^Bearer \S+$/.test(bearer||''))return end(401);
    forward.Authorization=bearer;
  }
  let body;
  try{body=await bounded(request.body,262144);JSON.parse(body);}
  catch(e){return end(e instanceof RangeError?413:400);}
  try{
    const r=await fetch(dest+path,{method:'POST',redirect:'manual',credentials:'omit',headers:forward,body,signal:AbortSignal.timeout(8000)});
    if(!r.ok&&r.status!==429)return end([400,401,403,413].includes(r.status)?r.status:502);
    if(r.status===429&&path!=='/api/feedback')return end(429);
    if(path==='/api/events'&&r.status===204)return end(200);
    if(!/^application\/json(?:\s*;|$)/i.test(r.headers.get('Content-Type')||''))return end(502);
    const value=JSON.parse(await bounded(r.body,2097152));
    if(!value||typeof value!=='object'||Array.isArray(value))return end(502);
    if(path==='/api/events')return end(200);
    if(path==='/api/gifts/pending'&&!Array.isArray(value.gifts))return end(502);
    if(path==='/api/gifts/claimed'&&value.ok===false)return end(502);
    const {accepted,day,remaining,gift,gifts,retryAt}=value;
    const safe=r.status===429?{retryAt}:path==='/api/feedback'?{accepted,day,remaining,gift}:path==='/api/gifts/pending'?{gifts}:{ok:true};
    if(JSON.stringify(safe).toLowerCase().includes(new URL(dest).hostname))return end(502);
    return end(r.status===429?429:200,safe);
  }catch{return end(502);}
}
