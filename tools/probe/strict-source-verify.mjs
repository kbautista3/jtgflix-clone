// 严格源验证 v2：经本机 VPN 出口，真实播放判定 + 不同 TMDB id 防诱饵。
// 关键修正：签名 HLS URL 可能没有 .m3u8 后缀，所以用 Content-Type 判 m3u8，
// 不只看 URL 正则（v1 因此把已知可用源全判成失败）。
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const PROXY = process.env.PROXY_SERVER || 'http://127.0.0.1:10808';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const CAND_FILE = process.env.CAND || path.join('tools','probe','strict-candidates.json');
const OUT = process.env.OUT || path.join('data','strict-verify.json');
const WAIT = Number(process.env.WAIT || 12000);
const CONC = Number(process.env.CONC || 5);
const IDS = (process.env.ID_LIST || '550,27205,13').split(',').filter(Boolean).slice(0,2);
const TV = (process.env.TV_SAMPLE || '1399/1/1').split('/');

const EVAL = `(() => {
  const vs=[...document.querySelectorAll('video')];
  const vids=vs.map(v=>({rs:v.readyState,dur:isFinite(v.duration)?v.duration:0,ct:v.currentTime||0,err:v.error?v.error.code:0,src:(v.currentSrc||v.src||'').slice(0,160)}));
  return {playing:vids.some(x=>x.rs>=2&&!x.err&&(x.dur>1||x.ct>0.2)),vids};
})()`;
const URL_RE = /m3u8|manifest|playlist|\/hls\/|\.ts(\?|$)|application\/x-mpegurl/i;
const CT_RE = /mpegurl|m3u8|application\/vnd\.apple/i;
const fill=(t,id,s,e)=>t.replace(/\{id\}/g,String(id)).replace(/\{s\}/g,String(s||1)).replace(/\{e\}/g,String(e||1));

async function evalFrames(page){
  let best={playing:false,vids:[],frames:0};
  for(const f of page.frames()){
    try{const r=await f.evaluate(EVAL);best.frames++;
      if(r.playing)return{...r,frames:best.frames};
      if(r.vids&&r.vids.length&&!best.vids.length)best={...r,frames:best.frames};
    }catch{}
  }
  return best;
}
async function clickPlay(page){
  for(const f of page.frames()){
    await f.evaluate(()=>{
      const c=[...document.querySelectorAll('button,[role=button],.play,[class*=play],video')];
      for(const el of c){if(/play|播放/i.test((el.textContent||'')+(el.className||''))){try{el.click()}catch{};return;}}
      const v=document.querySelector('video');if(v&&v.paused&&v.play)v.play().catch(()=>{});
    }).catch(()=>{});
  }
}
async function probe(browser,tpl,id){
  const ctx=await browser.newContext({userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',viewport:{width:1280,height:720}});
  const page=await ctx.newPage();
  const media=[];let status=0,navOk=false;
  page.on('response',r=>{
    const u=r.url();const ct=(r.headers()['content-type']||'').toLowerCase();
    if(CT_RE.test(ct)||URL_RE.test(u)) media.push({u:u.slice(0,200),ct:ct.slice(0,60)});
  });
  let playing=false,frames=0;
  try{
    const resp=await page.goto(fill(tpl,id),{waitUntil:'domcontentloaded',timeout:25000});
    status=resp?resp.status():0;navOk=true;
    await page.waitForTimeout(WAIT);
    let r=await evalFrames(page);frames=r.frames;playing=r.playing;
    if(!playing&&media.length===0){await clickPlay(page);await page.waitForTimeout(5500);r=await evalFrames(page);frames=r.frames;playing=r.playing;}
  }catch(e){}
  await ctx.close().catch(()=>{});
  return{status,navOk,playing,frames,m3u8:media.length,sample:media[0]||null};
}

(async()=>{
  const cands=JSON.parse(fs.readFileSync(CAND_FILE,'utf8'));
  const browser=await chromium.launch({headless:true,executablePath:CHROME,proxy:{server:PROXY},args:['--no-sandbox','--mute-audio','--autoplay-policy=no-user-gesture-required']});
  const cx=await browser.newContext();const cp=await cx.newPage();let egress='?';
  try{const resp=await cp.goto('https://api.ipify.org?format=json',{timeout:15000});egress=JSON.parse(await resp.text()).ip;}catch(e){egress='FAIL:'+e.message.slice(0,30);}
  await cx.close();
  console.log(`VPN=${PROXY} egress=${egress}`);
  if(egress.startsWith('FAIL')){await browser.close();process.exit(3);}

  const results=[];let i=0;
  async function worker(){
    while(i<cands.length){
      const c=cands[i++];
      const m=[];
      for(const id of IDS) m.push(await probe(browser,c.movie,id));
      let tv={status:0,playing:false,m3u8:0,sample:null};
      if(c.tv) tv=await probe(browser,fill(c.tv,TV[0],TV[1],TV[2]),TV[0]);
      const movieOk=m.filter(x=>x.playing||x.m3u8>0).length;
      const s0=m[0].sample?.u, s1=m[1].sample?.u;
      const distinct=!!(s0&&s1&&s0!==s1);
      const confirmed = movieOk>=IDS.length && (tv.playing||tv.m3u8>0);
      const res={id:c.id,name:c.name,movie:c.movie,tv:c.tv,egress,movieOk,distinct,
        movie:m.map(x=>({status:x.status,playing:x.playing,m3u8:x.m3u8,sample:x.sample})),
        tv:{status:tv.status,playing:tv.playing,m3u8:tv.m3u8,sample:tv.sample},confirmed};
      results.push(res);
      const tag=confirmed?'CONFIRMED':(movieOk>=IDS.length?'partial':'no     ');
      console.log(`${tag} ${String(c.id).padEnd(18)} movieOk=${movieOk}/${IDS.length} distinct=${distinct} tv=${tv.playing?'play':tv.m3u8>0?'m3u8':'no'} http=${m.map(x=>x.status).join(',')}`);
      if((confirmed||movieOk>=IDS.length)&&m[0].sample)console.log(`   ${m[0].sample.u}`);
    }
  }
  await Promise.all(Array.from({length:CONC},worker));
  await browser.close();
  fs.writeFileSync(OUT,JSON.stringify({testedAt:new Date().toISOString(),proxy:PROXY,egress,ids:IDS,tv:TV,results},null,2));
  console.log('\n=== CONFIRMED ===');
  console.log(results.filter(r=>r.confirmed).map(r=>r.id).join(', ')||'(none)');
  console.log('saved',OUT);
})();
