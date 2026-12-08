const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
async function discord(path,token,options={}) {
 const r=await fetch("https://discord.com/api/v10"+path,{...options,headers:{"Authorization":"Bot "+token,"Content-Type":"application/json",...(options.headers||{})}});
 const raw=await r.text(); let d={}; try{d=raw?JSON.parse(raw):{}}catch{d={message:raw}}
 if(!r.ok) throw new Error(d.message||`Discord API returned ${r.status}`);
 return d;
}
async function crypt(text,keyText,mode="encrypt",payload="") {
 const raw=Uint8Array.from(atob(keyText),c=>c.charCodeAt(0));
 const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,[mode]);
 if(mode==="encrypt"){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const enc=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new TextEncoder().encode(text)));
  const all=new Uint8Array(12+enc.length);all.set(iv);all.set(enc,12);
  return btoa(String.fromCharCode(...all));
 }
 const all=Uint8Array.from(atob(payload),c=>c.charCodeAt(0));
 const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:all.slice(0,12)},key,all.slice(12));
 return new TextDecoder().decode(plain);
}
function b64url(bytes){
 return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
async function signSession(env){
 const exp=Date.now()+7*24*60*60*1000;
 const payload=String(exp);
 const secret=Uint8Array.from(atob(env.ENCRYPTION_KEY),c=>c.charCodeAt(0));
 const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(payload));
 return payload+"."+b64url(sig);
}
async function validSession(req,env){
 const cookie=req.headers.get("Cookie")||"";
 const value=cookie.split(";").map(x=>x.trim()).find(x=>x.startsWith("sharkdev_session="))?.slice("sharkdev_session=".length);
 if(!value)return false;
 const [payload,sig]=value.split(".");
 if(!payload||!sig||!/^\d+$/.test(payload)||Number(payload)<Date.now())return false;
 const secret=Uint8Array.from(atob(env.ENCRYPTION_KEY),c=>c.charCodeAt(0));
 const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["verify"]);
 const raw=Uint8Array.from(atob(sig.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-sig.length%4)%4)),c=>c.charCodeAt(0));
 return crypto.subtle.verify("HMAC",key,raw,new TextEncoder().encode(payload));
}
async function botToken(req,env){
 if(!await validSession(req,env)) throw new Error("Unauthorized");
 const row=await env.DB.prepare("SELECT token_enc FROM settings WHERE id=1").first();
 if(!row) throw new Error("Connect your bot first");
 return crypt("",env.ENCRYPTION_KEY,"decrypt",row.token_enc);
}
export default {async fetch(req,env){
 const url=new URL(req.url),p=url.pathname;
 try{
  if(p.startsWith("/api/")){
   if(p==="/api/connect"&&req.method==="POST"){
    const {botToken}=await req.json();
    if(!botToken?.trim())return json({error:"Enter a bot token"},400);
    const cleanToken=botToken.trim();
    const me=await discord("/users/@me",cleanToken);
    const existing=await env.DB.prepare("SELECT token_enc FROM settings WHERE id=1").first();
    if(existing){
     const savedToken=await crypt("",env.ENCRYPTION_KEY,"decrypt",existing.token_enc);
     if(savedToken!==cleanToken)return json({error:"This dashboard is already connected to a different bot. Use the original bot token."},401);
    }else{
     const enc=await crypt(cleanToken,env.ENCRYPTION_KEY);
     await env.DB.prepare("INSERT INTO settings(id,token_enc) VALUES(1,?)").bind(enc).run();
    }
    const session=await signSession(env);
    return new Response(JSON.stringify({ok:true,bot:{id:me.id,username:me.username,avatar:me.avatar}}),{headers:{"Content-Type":"application/json","Cache-Control":"no-store","Set-Cookie":`sharkdev_session=${session}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`}});
   }
   if(p==="/api/logout"&&req.method==="POST")return new Response(JSON.stringify({ok:true}),{headers:{"Content-Type":"application/json","Set-Cookie":"sharkdev_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"}});
   if(p==="/api/sync/guilds"&&req.method==="POST"){
    if(req.headers.get("X-Bridge-Secret")!==env.BRIDGE_SECRET)return json({error:"Unauthorized bridge"},401);
    const {guilds=[]}=await req.json();
    const batch=guilds.map(g=>env.DB.prepare("INSERT INTO guilds(id,name,icon,member_count) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,icon=excluded.icon,member_count=excluded.member_count").bind(g.id,g.name||"Unknown server",g.icon||null,g.member_count||null));
    if(batch.length)await env.DB.batch(batch);
    const ids=guilds.map(g=>g.id);
    if(ids.length)await env.DB.prepare(`DELETE FROM guilds WHERE id NOT IN (${ids.map(()=>"?").join(",")})`).bind(...ids).run();
    else await env.DB.prepare("DELETE FROM guilds").run();
    return json({ok:true,count:guilds.length});
   }
   const token=await botToken(req,env);
   if(p==="/api/status")return json({ok:true,bot:await discord("/users/@me",token)});
   if(p==="/api/guilds"){
    const {results=[]}=await env.DB.prepare("SELECT id,name,icon,member_count FROM guilds ORDER BY name COLLATE NOCASE").all();
    return json(results);
   }
   if(p==="/api/dms")return json(await discord("/users/@me/channels",token));
   let m=p.match(/^\/api\/guilds\/(\d+)\/channels$/);
   if(m)return json(await discord(`/guilds/${m[1]}/channels`,token));
   m=p.match(/^\/api\/channels\/(\d+)\/messages$/);
   if(m&&req.method==="GET"){
    const limit=Math.min(100,Math.max(1,Number(url.searchParams.get("limit")||50)));
    return json(await discord(`/channels/${m[1]}/messages?limit=${limit}`,token));
   }
   if(m&&req.method==="POST"){
    const {content}=await req.json();
    if(!content?.trim())return json({error:"Message is empty"},400);
    return json(await discord(`/channels/${m[1]}/messages`,token,{method:"POST",body:JSON.stringify({content:content.trim()})}));
   }
   m=p.match(/^\/api\/channels\/(\d+)$/);
   if(m)return json(await discord(`/channels/${m[1]}`,token));
   return json({error:"API route not found"},404);
  }
  return env.ASSETS.fetch(req);
 }catch(e){return json({error:e.message||"Server error"},e.message==="Unauthorized"?401:400)}
}};
