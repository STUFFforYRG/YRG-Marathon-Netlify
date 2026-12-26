// For an isolated Node test process only. No real accounts or provider traffic.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export const origin='http://localhost:4788';
const callbackPath='/api/auth/twitch/callback';
const fixtureEnv={
  TWITCH_CLIENT_ID:'offlinefakeclient0000000000000',
  TWITCH_CLIENT_SECRET:'offlinefakesecret0000000000000',
  TWITCH_REDIRECT_URI:origin+callbackPath
};
export function profile(id,overrides={}) {
  id=String(id);
  assert.match(id,/^[1-9][0-9]{0,14}$/, 'Use a positive numeric test ID');
  const tag=BigInt(id).toString(36);
  return {
    id,login:'testuser'+tag,name:'Fixture'+tag,
    avatar:'https://static-cdn.jtvnw.net/jtv_user_pictures/test-'+tag+'-profile_image-70x70.png',
    ...overrides
  };
}

function cookies(response) {
  return response.headers.getSetCookie().flatMap(line=>line.split(/,(?=\s*[^;,=\s]+=)/g))
    .map(raw=>{
      const [pair,...flags]=raw.trim().split(/;\s*/);
      const sep=pair.indexOf('=');
      assert(sep>0,'Expected Set-Cookie name and value');
      const attrs=new Map(flags.map(flag=>{
        const [name,...rest]=flag.split('=');
        return [name.toLowerCase(),rest.join('=')];
      }));
      return {name:pair.slice(0,sep),value:pair.slice(sep+1),attrs};
    });
}
function browser(app) {
  const jar=new Map();
  const header=(path='/api/poll')=>[...jar.values()].filter(x=>path.startsWith(x.attrs.get('path')||'/'))
    .map(({name,value})=>name+'='+value).join('; ');
  const client={
    app,
    get cookie(){return header()},
    cookies:jar,
    async request(path,options={}){
      assert(path.startsWith('/')&&!path.startsWith('//'));
      const headers=new Headers(options.headers);
      const value=header(path);
      if(value&&!headers.has('cookie'))headers.set('cookie',value);
      const response=await client.app.handle(new Request(origin+path,{...options,headers}));
      for(const cookie of cookies(response)) {
        if(!cookie.value || Number(cookie.attrs.get('max-age'))<=0 ||
            Date.parse(cookie.attrs.get('expires'))<=Date.now())jar.delete(cookie.name);
        else jar.set(cookie.name,cookie);
      }
      return response;
    },
    get(path,headers={}){return client.request(path,{headers})},
    post(path,body={},headers={}){return client.request(path,{
      method:'POST',headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(body)
    })},
    async poll(){
      const response=await client.get('/api/poll');
      assert.equal(response.status,200,'GET poll');
      return response.json();
    }
  };
  return client;
}
function isRedirect(response) {
  return [301,302,303,307,308].includes(response.status)&&!!response.headers.get('location');
}

export function installTwitch() {
  const originalFetch=globalThis.fetch;
  const originalEnv=Object.fromEntries(Object.keys(fixtureEnv).map(key=>[key,process.env[key]]));
  Object.assign(process.env,fixtureEnv);
  const codes=new Map(), tokens=new Map();
  const calls={token:0,validate:0,users:0,unexpected:0};
  const issues=[];
  const reply=(data,status=200)=>Response.json(data,{status});
  const fakeFetch=async (url,init)=>{
    const req=new Request(url,init);
    const endpoint=new URL(req.url);
    if(endpoint.origin==='https://id.twitch.tv' && endpoint.pathname==='/oauth2/token'){
      calls.token++;
      assert.equal(req.method,'POST','Token exchange must use POST');
      const raw=await req.text();
      const payload=raw.trim().startsWith('{')?JSON.parse(raw):Object.fromEntries(new URLSearchParams(raw));
      const params={...Object.fromEntries(endpoint.searchParams),...payload};
      assert.equal(params.grant_type,'authorization_code');
      assert.equal(params.client_id,fixtureEnv.TWITCH_CLIENT_ID);
      assert.equal(params.client_secret,fixtureEnv.TWITCH_CLIENT_SECRET);
      assert.equal(params.redirect_uri,fixtureEnv.TWITCH_REDIRECT_URI);
      const record=codes.get(params.code);
      if(!record)return reply({message:'Invalid test authorization code'},400);
      codes.delete(params.code);
      const access='offlineaccess'+randomUUID().replaceAll('-','');
      tokens.set(access,record);
      return reply({access_token:access,refresh_token:'offlinerefresh'+randomUUID().replaceAll('-',''),
        token_type:'bearer',expires_in:3600,scope:[]});
    }
    const validate=endpoint.origin==='https://id.twitch.tv'&&endpoint.pathname==='/oauth2/validate';
    const users=endpoint.origin==='https://api.twitch.tv'&&endpoint.pathname==='/helix/users';
    if(validate||users){
      calls[validate?'validate':'users']++;
      assert.equal(req.method,'GET');
      const auth=req.headers.get('authorization')||'';
      assert.match(auth,validate?/^(?:OAuth|Bearer) /i:/^Bearer /i);
      const record=tokens.get(auth.split(' ')[1]);
      if(!record)return reply({message:'Unknown test token'},401);
      const {identity:p,overrides:fault}=record;
      if(validate)return reply({client_id:fixtureEnv.TWITCH_CLIENT_ID,user_id:p.id,login:p.login,
        expires_in:3600,scopes:[],...fault.validate});
      assert.equal(req.headers.get('client-id'),fixtureEnv.TWITCH_CLIENT_ID);
      if(endpoint.searchParams.has('id'))assert.equal(endpoint.searchParams.get('id'),p.id);
      return reply({data:[{id:p.id,login:p.login,display_name:p.name,profile_image_url:p.avatar,...fault.users}]});
    }
    calls.unexpected++;
    throw Error('Provider fixture blocked an unrecognized outbound call');
  };
  // Record provider-contract errors even if the server catches a failed exchange.
  globalThis.fetch=async (...args)=>{
    try{return await fakeFetch(...args)}
    catch(error){issues.push(error);throw error}
  };
  async function start(client){
    const response=await client.get('/api/auth/twitch');
    assert(isRedirect(response),'Expected a Twitch redirect, got HTTP '+response.status);
    const url=new URL(response.headers.get('location'));
    assert.equal(url.origin+url.pathname,'https://id.twitch.tv/oauth2/authorize');
    assert.equal(url.searchParams.get('response_type'),'code');
    assert.equal(url.searchParams.get('redirect_uri'),fixtureEnv.TWITCH_REDIRECT_URI);
    assert.equal(url.searchParams.get('client_id'),fixtureEnv.TWITCH_CLIENT_ID);
    assert(!url.searchParams.has('client_secret'));
    const state=url.searchParams.get('state');
    assert(state&&cookies(response).some(c=>c.value&&c.attrs.has('httponly')),'Missing state or HttpOnly state cookie');
    return state;
  }
  async function callback(client,state,identity,overrides={}) {
    const code='offlinecode'+randomUUID().replaceAll('-','');
    codes.set(code,{identity,overrides});
    const path=callbackPath+'?'+new URLSearchParams({state,code});
    return client.get(path);
  }
  async function login(app,id,overrides={}){
    const client=browser(app);
    const p=profile(id,overrides);
    const state=await start(client);
    const response=await callback(client,state,p);
    if(issues.length)throw issues[0];
    assert(isRedirect(response),'Expected sign-in callback to redirect, got HTTP '+response.status);
    assert.equal(new URL(response.headers.get('location'),origin).origin,origin);
    assert(cookies(response).some(c=>c.value&&c.attrs.has('httponly'))&&client.cookie,'Missing HttpOnly login cookie');
    const poll=await client.poll();
    assert.equal(poll.configured,true);
    assert.deepEqual(poll.user,{name:p.name,avatar:p.avatar});
    client.profile=p;
    return client;
  }
  function restore(){
    globalThis.fetch=originalFetch;
    for(const [key,old] of Object.entries(originalEnv)){
      if(old===undefined)delete process.env[key];else process.env[key]=old;
    }
  }
  return {browser,login,profile,origin,calls,issues,start,callback,restore};
}
