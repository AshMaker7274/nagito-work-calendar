import worker from './moyu-worker.mjs';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
const db=new DatabaseSync(':memory:');
const DB={prepare(sql){
 const stmt=db.prepare(sql);let params=[];
 return {bind(...args){params=args;return this},run(){return {meta:stmt.run(...params)}},all(){return {results:stmt.all(...params)}}}
},async batch(stmts){return stmts.map(stmt=>stmt.run())}};
const playerId=crypto.randomUUID();
async function call(data,status=200){
 const get=typeof data==='string';
 const req=new Request('https://example.org/api/community'+(get?'?'+data:''),get?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({playerId,name:'Cat',...data})});
 const res=await worker.fetch(req,{DB});
 assert.equal(res.status,status);
 return res.json()
}
for(const gameId of ['fruit','snake','runner','merge']){
 for(const score of [50,20,90]){
  const {token}=await call({type:'start',gameId});
  const data={type:'leaderboard',gameId,score,token};
  await call({...data,playerId:crypto.randomUUID()},409);
  await call(data);
  await call(data,409);
 }
 const {items}=await call('type=leaderboard&gameId='+gameId);
 assert.equal(items.length,1);assert.equal(items[0].score,90);
 assert.equal(items[0].player,undefined)
}
await call({type:'comments',message:' '},400);
await call({type:'comments',message:'hello'});
assert.equal((await call('type=comments')).items[0].message,'hello');
console.log('PASS');
