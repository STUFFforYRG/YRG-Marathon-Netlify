// Run with Node 24 from the extracted package: node tests/twitch.mjs
// No live account, real Twitch call, network listener or regular poll database.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,mkdtempSync,readFileSync,rmdirSync,unlinkSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as pause} from 'node:timers/promises';
import {installTwitch,origin,profile} from './twitch-fixture.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const mock=installTwitch();
const dir=mkdtempSync(join(here,'twitch-test-'));
const file=join(dir,'scratch.sqlite');
const summary={mode:'In-process Node routes and SQLite using a simulated OAuth provider',checks:[]};
let app,other,capacity;
const simple=(name,action='add')=>({action,name});
const getGame=(games,steamId)=>{
  const matched=games.filter(g=>g.steamId===steamId);
  assert.equal(matched.length,1,'One row for Steam app '+steamId);
  return matched[0];
};
const post=(client,game)=>client.post('/api/poll',game);
async function cast(client,game,status=200){
  const response=await post(client,game);
  assert.equal(response.status,status,game.action+' '+game.name+' returned '+response.status+' instead of '+status);
  return response.json();
}
function avatars(game,expected){
  assert.equal(game.score,expected.length,game.name+' total');
  assert(Array.isArray(game.avatars),'Avatar array on '+game.name);
  assert.deepEqual(game.avatars.toSorted(),expected.map(c=>c.profile.avatar).sort(),game.name+' avatar membership');
}
function noIdentity(payload,clients){
  // Public rows can include avatar URLs but must not expose account IDs,
  // usernames, display names, app credentials, session cookies or tokens.
  const text=JSON.stringify(payload);
  const forbidden=['offlineaccess','offlinerefresh','offlinecode','offlinefakesecret',
    ...clients.flatMap(c=>[c.profile.id,c.profile.name,c.profile.login,...c.cookie.split('; ').map(v=>v.slice(v.indexOf('=')+1))])];
  for(const token of forbidden)if(token)assert(!text.includes(token),'Private user or authentication data in public response');
  assert(!/"(?:voter|voters|author|cookie|user_?id|twitch_?id|login|display_?name|email|session|access_?token|refresh_?token)"\s*:/i.test(text),
    'Unexpected identity field in public response');
}
async function guestBoard(guest,clients){
  const board=await guest.poll();
  assert.equal(board.user,null);
  assert.equal(board.configured,true);
  assert(board.games.every(g=>g.mine===false),'A guest cannot hold a vote');
  noIdentity(board,clients);
  return board.games;
}
async function deny(client,body,options={}){
  const res=await client.request('/api/poll',{method:'POST',body:JSON.stringify(body),
    headers:{'content-type':'application/json',...options}});
  assert([400,401,403].includes(res.status),'Expected a rejected write, got HTTP '+res.status);
}
async function invalidAuth(app){
  const account=profile('910000001');
  const browser=mock.browser(app);
  const initialCalls=mock.calls.token;
  const state=await mock.start(browser);
  await mock.callback(browser,(state[0]==='a'?'b':'a')+state.slice(1),account);
  assert.equal((await browser.poll()).user,null,'Invalid OAuth state must not establish a session');
  const otherBrowser=mock.browser(app);
  const fresh=await mock.start(browser);
  await mock.callback(otherBrowser,fresh,account);
  assert.equal((await otherBrowser.poll()).user,null,'The state belongs to another browser');
  assert.equal(mock.calls.token,initialCalls,'Invalid state should be rejected before code exchange');
  for(const fault of [{validate:{client_id:'otherfixtureclient'}},{users:{id:'910000002'}},{validate:{expires_in:0}}]){
    const attempt=mock.browser(app);
    const nonce=await mock.start(attempt);
    await mock.callback(attempt,nonce,account,fault);
    assert.equal((await attempt.poll()).user,null,'OAuth provider identity mismatch must be rejected');
  }
  assert.equal(mock.calls.token,initialCalls+3);
  assert.equal(mock.issues.length,0);
}
async function board125(server){
  const catalog=JSON.parse(readFileSync(join(here,'../poll/steam.json'),'utf8'));
  const guest=mock.browser(server);
  const expected=new Map(),keys=new Set(),checkpoints=[];
  assert.deepEqual((await guest.poll()).games,[]);
  async function find(id){
    const response=await guest.get('/api/search?offline=1&q=appid:'+id);
    assert.equal(response.status,200);
    return (await response.json()).games.find(g=>g.steamId===id);
  }
  const pinned=new Map([[99,2379780],[100,413150],[124,578650],[125,753640]]);
  const reserved=new Set([...pinned.values(),271590,480]);
  let cursor=0,rankChecks=0;
  for(let i=1;i<=125;i++){
    let item;
    if(pinned.has(i)){
      item=await find(pinned.get(i));
      assert(item,'Missing catalog title for rank '+i);
    }else{
      while(!item){
        assert(cursor<catalog.length,'Insufficient unique games');
        const [id]=catalog[cursor++];
        if(reserved.has(id)||expected.has(id))continue;
        const hit=await find(id);
        if(hit&&!keys.has(hit.key))item=hit;
      }
    }
    const nominator=await mock.login(server,950000000+i);
    if(i===100||i===125)await pause(32);
    const result=await cast(nominator,{...simple(item.name),steamId:item.steamId,art:item.art});
    assert.equal(result.changed,true);
    assert.equal(result.games.length,i);
    assert.equal(result.games.filter(g=>g.mine).length,1);
    const game=getGame(result.games,item.steamId);
    assert.equal(game.mine,true);
    assert.equal(game.key,item.key);
    assert.equal(game.art,item.art);
    avatars(game,[nominator]);
    expected.set(item.steamId,{item,nominator,added:game.added});
    keys.add(item.key);
    if(i===100||i===125){
      const rows=await guestBoard(guest,[...expected.values()].map(x=>x.nominator));
      const sorted=[...expected.values()].sort((a,b)=>a.added-b.added||(a.item.key<b.item.key?-1:1));
      assert.equal(rows.length,i);
      for(let j=0;j<rows.length;j++){
        const row=rows[j],target=sorted[j];
        assert.equal(row.steamId,target.item.steamId);
        assert.equal(row.key,target.item.key);
        assert.equal(row.name,target.item.name);
        assert.equal(row.art,target.item.art);
        avatars(row,[target.nominator]);
        rankChecks++;
      }
      assert.equal(rows.at(-1).steamId,pinned.get(i));
      const extra=await mock.login(server,960000000+i);
      const up=await cast(extra,simple(i===100?'SDV':'outerwilds'));
      assert.equal(up.games.length,i);
      assert.equal(up.games[0].steamId,item.steamId);
      avatars(up.games[0],[nominator,extra]);
      const down=await cast(extra,simple(item.name,'remove'));
      assert.equal(down.games.length,i);
      assert.equal(down.games.at(-1).steamId,item.steamId);
      assert.deepEqual((await guest.poll()).games,rows);
      checkpoints.push({games:i,last:item.name,movement:[i,1,i]});
    }
  }
  assert.equal(expected.size,125);
  assert.equal(keys.size,125);
  return {distinctNominators:expected.size,distinctGames:keys.size,rankChecks,checkpoints};
}
try{
  const {openApp}=await import('./app.mjs');
  app=openApp(file);
  other=openApp(file);
  const guest=mock.browser(app);
  assert.deepEqual(await guestBoard(guest,[]),[]);
  const forged={...simple('Balatro'),user:{id:'910000003',name:'Not logged in'},voter:'910000003',twitchId:'910000003'};
  await deny(guest,simple('Balatro'),{origin,'X-YRG-Voter':randomUUID()});
  await deny(guest,forged,{origin});
  assert.deepEqual(await guestBoard(guest,[]),[]);
  await invalidAuth(app);
  summary.checks.push('Anonymous and forged votes rejected','Invalid state, wrong browser, mismatched client or account and expired token rejected');

  const alice=await mock.login(app,920000001);
  const again=await mock.login(other,920000001);
  const bob=await mock.login(other,920000002);
  const clients=[alice,again,bob];
  await deny(alice,simple('Balatro'));
  await deny(alice,simple('Balatro'),{origin:'https://offsite.invalid'});
  await deny(alice,simple('Balatro'),{origin,'sec-fetch-site':'cross-site'});
  assert.deepEqual(await guestBoard(guest,clients),[]);
  const added=await cast(alice,simple('SDV'));
  assert.equal(added.changed,true);
  assert.equal(added.games.length,1);
  const sdv=getGame(added.games,413150);
  assert.equal(sdv.mine,true);
  avatars(sdv,[alice]);
  assert.equal((await again.poll()).games[0].mine,true);
  assert.equal((await bob.poll()).games[0].mine,false);
  const retry=await cast(again,{...simple('Stardew Valley'),steamId:413150});
  assert.equal(retry.changed,false);
  avatars(retry.games[0],[alice]);
  await cast(again,simple('A New Nomination'),409);
  const unchanged=await guestBoard(guest,clients);
  assert.equal(unchanged.length,1);
  avatars(unchanged[0],[alice]);
  const merged=await cast(bob,simple('stardew valley'));
  assert.equal(merged.games.length,1);
  avatars(merged.games[0],[alice,bob]);
  const fresh=await mock.login(app,920000001,{name:'RenamedFixture',
    avatar:'https://static-cdn.jtvnw.net/jtv_user_pictures/changed-profile_image-70x70.png'});
  clients.push(fresh);
  avatars((await guestBoard(guest,clients))[0],[fresh,bob]);
  const removed=await cast(fresh,simple('SDV','remove'));
  assert.equal(removed.changed,true);
  avatars(removed.games[0],[bob]);
  assert.equal((await again.poll()).games[0].mine,false);
  const moved=await cast(alice,simple('Outer Wilds'));
  assert.equal(moved.games.length,2);
  await cast(alice,simple('Stardew Valley'),409);
  const afterConflict=await guestBoard(guest,clients);
  assert.equal(afterConflict.length,2);
  avatars(getGame(afterConflict,413150),[bob]);
  avatars(getGame(afterConflict,753640),[fresh]);
  summary.checks.push('Same-origin writes','One vote across sessions','Repeat submission and alias merge','Second listed vote and new nomination blocked','Avatar refresh, undo and move','Guest response privacy');

  const one=await mock.login(app,920000003),two=await mock.login(other,920000003);
  clients.push(one,two);
  const raced=await Promise.all([post(one,simple('Balatro')),post(two,simple('Cuphead'))]);
  assert.deepEqual(raced.map(r=>r.status).sort(),[200,409]);
  const winningId=raced[0].status===200?2379780:268910;
  const afterRace=await guestBoard(guest,clients);
  assert.equal(app.fixture.db.prepare("SELECT count(*) n FROM games").get().n,3);
  assert.equal(afterRace.length,3,'The rejected nomination must not leave an extra row');
  avatars(getGame(afterRace,winningId),[one]);
  const voters=await Promise.all([920000004,920000005].map((id,i)=>mock.login(i?other:app,id)));
  clients.push(...voters);
  const parallel=await Promise.all(voters.map((client,i)=>cast(client,simple(i?'Outer Wilds':'outerwilds'))));
  assert(parallel.every(r=>r.changed===true));
  const combined=await guestBoard(guest,clients);
  assert.equal(combined.length,3);
  assert.equal(combined[0].steamId,753640);
  avatars(combined[0],[fresh,...voters]);
  avatars(getGame(combined,413150),[bob]);
  avatars(getGame(combined,winningId),[one]);
  noIdentity((await bob.poll()).games,clients);
  summary.checks.push('Concurrent same-account submissions create one row','Concurrent independent votes and public avatar placement');

  const previous=alice.cookie;
  assert.equal((await alice.request('/api/auth/logout',{method:'POST'})).status,403);
  assert((await alice.poll()).user);
  const logout=await alice.post('/api/auth/logout');
  assert([200,204,302,303].includes(logout.status));
  assert.equal((await alice.poll()).user,null);
  assert.equal((await (await guest.get('/api/poll',{cookie:previous})).json()).user,null,'Logged-out session must be revoked');
  assert.equal((await fresh.poll()).user?.avatar,fresh.profile.avatar,'Logout should not revoke an independent session');
  await deny(alice,simple('Balatro'),{origin});
  assert.deepEqual(await guestBoard(guest,clients),combined);
  other.close();other=undefined;
  app.close();app=openApp(file);
  const restored=await mock.login(app,920000001,{name:fresh.profile.name,avatar:fresh.profile.avatar});
  const afterRestart=await restored.poll();
  assert.equal(afterRestart.games.filter(g=>g.mine).length,1);
  assert.equal(afterRestart.games[0].mine,true);
  assert.deepEqual(await guestBoard(mock.browser(app),clients),combined);
  summary.checks.push('Logout revokes the current session and preserves the vote','Votes persist across a database close and reopen');

  capacity=openApp(':memory:');
  summary.capacity=await board125(capacity);
  assert.equal(mock.issues.length,0);
  assert.equal(mock.calls.unexpected,0);
  console.log(JSON.stringify({...summary,providerCalls:mock.calls,externalRequests:0,passed:true},null,2));
}finally{
  mock.restore();
  other?.close();app?.close();capacity?.close();
  for(const suffix of ['','-wal','-shm','-journal'])if(existsSync(file+suffix))unlinkSync(file+suffix);
  rmdirSync(dir);
}
