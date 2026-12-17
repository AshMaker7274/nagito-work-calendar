// Cloudflare Workers module. Bind a D1 database as DB.
const site = 'https://ashmaker7274.github.io';
const games = ['runner','merge','snake','fruit'];
let ready;
async function setup(db) {
  for(const sql of [
    'CREATE TABLE IF NOT EXISTS moyu_rounds(token TEXT PRIMARY KEY, player TEXT, game TEXT, started INTEGER)',
    'CREATE INDEX IF NOT EXISTS moyu_expiry ON moyu_rounds(started)',
    'CREATE TABLE IF NOT EXISTS moyu_best(player TEXT, game TEXT, name TEXT, score INTEGER, createdAt INTEGER, PRIMARY KEY(player,game))',
    'CREATE INDEX IF NOT EXISTS moyu_rank ON moyu_best(game,score DESC,createdAt)',
    'CREATE TABLE IF NOT EXISTS moyu_notes(id INTEGER PRIMARY KEY, name TEXT, message TEXT, createdAt INTEGER, bucket TEXT UNIQUE)'
  ]) await db.prepare(sql).run();
}
export default {
  async fetch(req, env) {
    const origin=req.headers.get('Origin');
    const headers={'Access-Control-Allow-Origin':site,'Access-Control-Allow-Headers':'Content-Type',
      'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Cache-Control':'no-store'};
    const reply=(data,status=200)=>Response.json(data,{headers,status});
    const fail=(error,status=400)=>reply({error},status);
    if(origin && origin!==site)return fail('来源不受支持',403);
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
    const url=new URL(req.url);
    if(url.pathname!=='/api/community')return fail('路径错误',404);
    const db=env.DB;
    if(!db)return fail('请绑定 D1 数据库 DB',503);
    try {
      await (ready??=setup(db).catch(e=>{ready=null;throw e}));
      const q=(sql,...args)=>args.length?db.prepare(sql).bind(...args):db.prepare(sql);
      if(req.method==='GET'){
        const type=url.searchParams.get('type'),game=url.searchParams.get('gameId');
        if(type==='comments')return reply({items:(await q('SELECT name,message,createdAt FROM moyu_notes ORDER BY id DESC LIMIT 60').all()).results});
        if(type==='leaderboard' && games.includes(game))
          return reply({items:(await q('SELECT name,score,createdAt FROM moyu_best WHERE game=? ORDER BY score DESC,createdAt LIMIT 100',game).all()).results});
        return fail('无效查询');
      }
      if(req.method!=='POST')return fail('请求方法错误',405);
      if(!/^application\/json\b/i.test(req.headers.get('Content-Type')||''))return fail('需要 JSON',415);
      const raw=await req.text();
      if(raw.length>2048)return fail('内容过长',413);
      let body;
      try{body=JSON.parse(raw)}catch{return fail('格式错误')}
      const {type,gameId:game,playerId:player,score,token}=body||{};
      if(typeof player!=='string'||!/^[a-f0-9-]{36}$/i.test(player))return fail('玩家标识错误');
      const name=String(body.name||'').trim().slice(0,12)||'匿名猫猫';
      const now=Date.now(),expiry=now-86400000;
      if(type==='comments'){
        const msg=typeof body.message==='string'?body.message.trim():'';
        if(!msg||msg.length>150)return fail('请输入 1 至 150 字');
        const result=await q('INSERT OR IGNORE INTO moyu_notes(name,message,createdAt,bucket) VALUES(?,?,?,?)',name,msg,now,player+':'+Math.floor(now/10000)).run();
        return result.meta.changes?reply({ok:true}):fail('留言太快，请稍后再试',429);
      }
      if(!games.includes(game))return fail('游戏不存在');
      if(type==='start'){
        const id=crypto.randomUUID();
        await db.batch([q('DELETE FROM moyu_rounds WHERE started<?',expiry),
          q('INSERT INTO moyu_rounds VALUES(?,?,?,?)',id,player,game,now)]);
        return reply({token:id});
      }
      if(type!=='leaderboard'||typeof token!=='string'||!Number.isSafeInteger(score)||score<=0||score>100000000)return fail('成绩无效');
      const results=await db.batch([
        q('INSERT INTO moyu_best(player,game,name,score,createdAt) SELECT player,game,?,?,? FROM moyu_rounds WHERE token=? AND player=? AND game=? AND started>=? ON CONFLICT(player,game) DO UPDATE SET name=excluded.name,score=excluded.score,createdAt=excluded.createdAt WHERE excluded.score>moyu_best.score',name,score,now,token,player,game,expiry),
        q('DELETE FROM moyu_rounds WHERE token=? AND player=? AND game=? AND started>=?',token,player,game,expiry)
      ]);
      return results[1].meta.changes?reply({ok:true,improved:!!results[0].meta.changes}):fail('本局已提交或已过期',409);
    }catch{return fail('云端读写失败，请稍后再试',503)}
  }
};
