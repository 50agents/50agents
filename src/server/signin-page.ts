// The sign-in page (/login), the team 13 and 18 Nov: the sign-in is the only thing on the page. One card in the middle of a soft
// gradient; the crew peeks over its top edge, half hidden, looking at the card (19 Nov: no blobs at the screen edges) (19 Nov,
// direction D: fun without stickers, so no moods, tilts or shadows). Nothing else
// to read or click (18 Nov: people tried to click the earlier task cards and tiles).
import { PRIVACY_URL } from "./env"
import { FAVICON } from "./favicon"
// Only the page is ours: the buttons are 36Blocks' widget (proxy-auth.js, in an open shadow root). We restyle it from here and
// keep Google and email code only (Apple and Password hidden). If 36Blocks changes its markup the restyle misses and the
// widget's own look shows: sign-in keeps working. The flow (callback, tokens, UTMs) stays in auth.ts.

const esc = (s: string) => s.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`)

const CSS = `
:root{--ink:#111214;--mute:#4F535B;--line:#E7E8EB;--wash:#F6F7F9;--bad:#A3242F;
--t1:#D9E3FF;--t2:#FFE7AE;--t3:#FFD9CB;--t4:#E0D5FF;--f:'Schibsted Grotesk',system-ui,-apple-system,'Segoe UI',sans-serif}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{font-family:var(--f);color:var(--ink);-webkit-font-smoothing:antialiased;background-color:#FBFBFC;background-image:radial-gradient(65% 60% at 0% 0%,var(--t1),transparent 72%),radial-gradient(60% 55% at 100% 18%,var(--t3),transparent 72%),radial-gradient(60% 55% at 12% 100%,var(--t2),transparent 72%),radial-gradient(55% 55% at 100% 100%,var(--t4),transparent 72%);background-repeat:no-repeat;background-attachment:fixed}
.page{min-height:100dvh;position:relative;overflow:hidden;display:grid;grid-template-rows:auto 1fr auto;padding:24px max(18px,env(safe-area-inset-right)) 20px max(18px,env(safe-area-inset-left))}
.mark{position:relative;z-index:2;display:inline-flex;flex-direction:column;align-items:flex-start;line-height:1;text-decoration:none;color:inherit;font-size:30px;justify-self:start}
.mark .w{display:inline-flex;align-items:center;font-weight:800;letter-spacing:-.045em}
.mark .o{display:inline-block;margin:0 .03em 0 .01em;line-height:0;min-width:.9em}

.center{display:grid;place-items:center;padding:56px 0 24px;position:relative;z-index:2}
.card{position:relative;width:100%;max-width:420px;background:#fff;border-radius:24px;box-shadow:0 0 0 1px rgba(17,18,20,.06),0 24px 60px rgba(17,18,20,.08);padding:40px 32px 30px;text-align:center;display:grid;gap:26px}
.perch{position:absolute;left:0;right:0;top:-44px;height:45px;overflow:hidden;display:flex;justify-content:center;align-items:flex-end;gap:10px;pointer-events:none}
.perch .face{margin-bottom:-24px}
h1{font-weight:500;letter-spacing:-.03em;font-size:34px;line-height:1.06;margin:0;text-wrap:balance}
.sub{margin:10px 0 0;color:var(--mute);font-size:16.5px}
.err{border:1px solid #EBC8CC;background:#FCF4F5;color:var(--bad);border-radius:10px;padding:11px 13px;font-size:14.5px;margin:0}
.ways{min-height:102px;position:relative;width:100%}
proxy-auth{display:block;width:100%}
.skel{display:grid;gap:10px}
.skel i{display:block;height:46px;border-radius:9px;background:var(--wash)}
.ready .skel{display:none}
.legal{position:relative;z-index:2;font-size:12.5px;color:var(--mute);margin:0;text-align:center}
.legal a{color:inherit;text-underline-offset:2px}
.scatter{position:absolute;inset:0;z-index:1;pointer-events:none;user-select:none}
.b{position:absolute;display:block}

@media (max-width:760px){.b.el,.b.er,.b.eb:nth-child(2),.b.eb:nth-child(4){display:none}.b.eb{transform:scale(.72);transform-origin:bottom center}.page{padding-bottom:64px}.card{padding:36px 22px 26px}h1{font-size:30px}.center{padding-top:64px;align-items:start}}
@media (min-width:761px){.page{padding:32px 44px 24px}}
.face{display:block;overflow:visible}
.face .hp{opacity:0}
.face.m-happy .hp{opacity:1}
.face.m-happy .ey{opacity:0}
.face .ey,.face .hp,.face .wk{transition:opacity .18s}
/* one idea (the team, 19 Nov, direction D): the crew peeks in from the page edges, half hidden, no moods, tilts or shadows */
.b{line-height:0}.b.el .face{transform:rotate(90deg)}.b.er .face{transform:rotate(-90deg)}
/* calm (everything moving at once was distracting): eyes rest on the card; one blob blinks at a time */
.face .ey{transform-box:fill-box;transform-origin:center}
@media (prefers-reduced-motion:no-preference){.face.blink .ey{animation:blink .32s ease-in-out}}
@keyframes blink{0%,100%{scale:1 1}50%{scale:1 .12}}
`

// The widget's own buttons, restyled inside its shadow root. Google: ink, first. Email code: outline. Apple and Password: hidden.
const WIDGET_CSS = `
button[data-paw-button]{width:100%!important;max-width:100%!important;height:46px!important;margin:0 0 10px!important;border-radius:9px!important;border:1px solid #E7E8EB!important;background:#fff!important;font-family:'Schibsted Grotesk',system-ui,sans-serif!important;font-size:15px!important;gap:10px!important;padding:0 16px!important}
button[data-paw-button] span{min-width:0!important;text-align:center!important;font-weight:600!important;color:#111214!important}
button[data-service-id="7"]{background:#111214!important;border-color:#111214!important}
button[data-service-id="7"] span{color:#fff!important}
p[data-create-account],a[data-powered-by]{display:none!important}
button[data-paw-button]:hover{filter:brightness(1.08)}
button[data-paw-button]:focus-visible{outline:2px solid #3355CC!important;outline-offset:2px}
`

const MAIL = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#111214" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/></svg>')

// The crew's drawing, the same as src/face.tsx and the website's crew.js, run in the page.
const FACES = `
var LOOK={keeper:['block','dot','#2FA36B','flow'],writer:['flip','tall','#FF7A4D','ai'],scout:['screen','oval','#8A6CFF','browser'],chaser:['wideblock','dot','#5C7CFA','flow'],closer:['flip','dot','#F0559A','ai'],sorter:['tallblock','oval','#6C5CE7','ai'],sprout:['round','tall','#7CB342','ai'],pilot:['screen','dot','#3BA7F0','browser'],rosa:['pill','oval','#E85D75','ai'],ledger:['pill','dot','#0E9F8E','flow'],lead:['lead','oval','#FFC23D','ai']};
var SHAPE={block:[40,36,[9,9,9,9]],wideblock:[50,32,[9,9,9,9]],screen:[44,40,[7,7,7,7]],flip:[40,36,[13,13,5,13]],pill:[52,30,[15,15,15,15]],lead:[42,40,[19,19,9,19]],tallblock:[34,40,[10,10,10,10]],round:[40,38,[19,19,19,19]]};
var EYES={oval:[3.2,4.6,5.8],dot:[3.3,3.3,5.6],tall:[2.7,5.2,5.4]};
function tint(h,a){return'#'+[1,3,5].map(function(i){var v=parseInt(h.slice(i,i+2),16);return Math.round(v+(255-v)*a).toString(16).padStart(2,'0')}).join('')}
function shade(h,a){return'#'+[1,3,5].map(function(i){return Math.round(parseInt(h.slice(i,i+2),16)*(1-a)).toString(16).padStart(2,'0')}).join('')}
function face(id,s,mood){var L=LOOK[id],S=SHAPE[L[0]],E=EYES[L[1]],c=L[2],k=L[3],w=S[0],r=S[2],tl=r[0],tr=r[1],br=r[2],bl=r[3],rx=E[0],ry=E[1],gap=E[2];
var scr=k==='browser',h=scr?28:S[1],x=1.5,y=scr?3:(40-h)/2+.5,W=w-3,H=h-1;
var d='M'+(x+tl)+' '+y+'H'+(x+W-tr)+'A'+tr+' '+tr+' 0 0 1 '+(x+W)+' '+(y+tr)+'V'+(y+H-br)+'A'+br+' '+br+' 0 0 1 '+(x+W-br)+' '+(y+H)+'H'+(x+bl)+'A'+bl+' '+bl+' 0 0 1 '+x+' '+(y+H-bl)+'V'+(y+tl)+'A'+tl+' '+tl+' 0 0 1 '+(x+tl)+' '+y+'Z';
var flow=k==='flow',line=flow?shade(c,.32):'#16171A',ey=shade(c,id==='lead'?.76:.58),cx=w/2,cy=scr?y+17:y+H/2-1,my=cy+ry+(scr?2.4:3);
var extra=scr?'<path d="M'+(x+tl)+' '+y+'H'+(x+W-tr)+'A'+tr+' '+tr+' 0 0 1 '+(x+W)+' '+(y+tr)+'V'+(y+8)+'H'+x+'V'+(y+tl)+'A'+tl+' '+tl+' 0 0 1 '+(x+tl)+' '+y+'Z" fill="'+shade(c,.3)+'"/><circle cx="'+(x+6)+'" cy="'+(y+4.3)+'" r="1.2" fill="#fff"/><circle cx="'+(x+10)+'" cy="'+(y+4.3)+'" r="1.2" fill="#fff"/><rect x="'+(cx-3.5)+'" y="'+(y+H+.8)+'" width="7" height="4" fill="#16171A"/><rect x="'+(cx-9)+'" y="'+(y+H+4.4)+'" width="18" height="3" rx="1.5" fill="#16171A"/>':'';
var lx=w-7.5,lyy=31.5,loop=flow?'<g><circle cx="'+lx+'" cy="'+lyy+'" r="7.2" fill="#fff" stroke="#16171A" stroke-width="1.5"/><path d="M'+(lx+3.4)+' '+(lyy-1.2)+'A3.6 3.6 0 1 0 '+(lx+2.6)+' '+(lyy+2.4)+'" fill="none" stroke="#16171A" stroke-width="1.6" stroke-linecap="round"/><path d="M'+(lx+1.2)+' '+(lyy-2.2)+'L'+(lx+3.6)+' '+(lyy-1.1)+'L'+(lx+4.4)+' '+(lyy-3.6)+'" fill="none" stroke="#16171A" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></g>':'';
var M=(mood||'smile').split(','),has=function(k){return M.indexOf(k)>=0};
var eyes='<g class="ey" fill="'+ey+'"><ellipse cx="'+(cx-gap)+'" cy="'+cy+'" rx="'+rx+'" ry="'+ry+'"/><ellipse cx="'+(cx+gap)+'" cy="'+cy+'" rx="'+rx+'" ry="'+ry+'"/></g>';
var arc=function(ex){return 'M'+(ex-3)+' '+(cy+1.2)+'q3 -4.2 6 0'};
var hp='<g class="hp" fill="none" stroke="'+ey+'" stroke-width="1.9" stroke-linecap="round"><path d="'+arc(cx-gap)+'"/><path d="'+arc(cx+gap)+'"/></g>';
var wink='<g class="wk"><ellipse cx="'+(cx-gap)+'" cy="'+cy+'" rx="'+rx+'" ry="'+ry+'" fill="'+ey+'"/><path d="'+arc(cx+gap)+'" fill="none" stroke="'+ey+'" stroke-width="1.9" stroke-linecap="round"/></g>';
var zl='<g class="zl" stroke="'+ey+'" stroke-width="1.8" stroke-linecap="round"><path d="M'+(cx-gap-2.6)+' '+(cy+.5)+'h5.2M'+(cx+gap-2.6)+' '+(cy+.5)+'h5.2"/></g>';
var smile='<path class="mo" d="M'+(cx-2.3)+' '+my+'q2.3 1.6 4.6 0" fill="none" stroke="'+ey+'" stroke-width="1.4" stroke-linecap="round"/>';
var grin='<path class="mg" d="M'+(cx-3.6)+' '+(my-.6)+'q3.6 4.6 7.2 0z" fill="'+ey+'"/>';
var oh='<ellipse class="mo" cx="'+cx+'" cy="'+(my+.8)+'" rx="1.7" ry="2.1" fill="'+ey+'"/>';
var blush=has('blush')?'<g fill="#FF7E9A" opacity=".42"><ellipse cx="'+(cx-gap-3.4)+'" cy="'+(cy+ry+1.6)+'" rx="2.6" ry="1.6"/><ellipse cx="'+(cx+gap+3.4)+'" cy="'+(cy+ry+1.6)+'" rx="2.6" ry="1.6"/></g>':'';
var eyeset=has('wink')?wink+hp.replace('class="hp"','class="hp"'):has('sleep')?zl:eyes+hp;
var mouth=has('grin')?grin:has('o')?oh+grin.replace('class="mg"','class="mg" style="display:none"'):smile+grin.replace('class="mg"','class="mg" style="display:none"');
var cls='face'+(has('happy')?' m-happy':'')+(has('wink')?' m-wink':'')+(has('sleep')?' m-sleep':'');
return '<svg class="'+cls+'" viewBox="0 0 '+w+' 40" width="'+(s*w/40)+'" height="'+s+'" aria-hidden="true" style="overflow:visible;--bl:'+(4+Math.random()*2.4).toFixed(1)+'s"><path d="'+d+'" fill="'+(flow?tint(c,.22):c)+'"/>'+extra+'<path d="'+d+'" fill="none" stroke="'+line+'" stroke-width="'+(flow?2.2:1.6)+'"/>'+blush+eyeset+mouth+loop+'</svg>'}
function crew(ids,s,moods){var f=Math.round(s*.8);moods=moods||[];return '<span style="display:inline-flex;align-items:flex-end">'+ids.map(function(id,i){return '<span style="display:inline-flex;position:relative;margin-left:'+(i?-f*.42:0)+'px;z-index:'+(i===1?2:1)+';transform:translateY('+(i===1?-Math.round(f*.14):0)+'px)">'+face(id,f,moods[i])+'</span>'}).join('')+'</span>'}
document.querySelectorAll('[data-face]').forEach(function(el){var id=el.dataset.face,sz=+el.dataset.size||32,m=el.dataset.mood||'';el.innerHTML=id.indexOf('team:')===0?crew(id.slice(5).split(','),sz*1.25,m.split('|')):id==='app'?crew(['sorter','writer','sprout'],sz*1.25):face(id,sz,m)});
var pool=['writer','closer','sorter','rosa','sprout','keeper'];
document.querySelectorAll('.mark .o').forEach(function(el){el.innerHTML=face(pool[Math.floor(Math.random()*pool.length)],27)});
`

// Every blob's eyes rest on the card and stay there (all the eyes moving at once felt weird and distracting).
// The only motion: one blob blinks every few seconds, never two at once. Nothing moves with reduced motion.
const EYES = `
(function(){var eyes=[].slice.call(document.querySelectorAll('.b .ey,.b .wk,.b .hp,.perch .ey,.perch .wk,.perch .hp'));var card=document.querySelector('.card');
function look(x,y){eyes.forEach(function(e){var r=e.getBoundingClientRect(),dx=x-(r.left+r.width/2),dy=y-(r.top+r.height/2),d=Math.hypot(dx,dy)||1;e.style.translate=(dx/d*1.8).toFixed(2)+'px '+(dy/d*1.6).toFixed(2)+'px'})}
var c=card.getBoundingClientRect();look(c.left+c.width/2,c.top+c.height*.7);
if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
var faces=[].slice.call(document.querySelectorAll('.b .face,.perch .face')),last=null;if(!faces.length)return;
setInterval(function(){if(document.hidden)return;var f;do{f=faces[Math.floor(Math.random()*faces.length)]}while(faces.length>1&&f===last);last=f;f.classList.add('blink');setTimeout(function(){f.classList.remove('blink')},360)},3200);
})();
`

// STOPGAP until the team's 36Blocks dashboard changes land (Apple and Password off, OTP renamed "Continue with email", branding).
// Restyles the widget when its buttons appear; keeps doing so if it redraws. Fail safe: Apple and Password are hidden only
// while both Google (7) and email code (6) are present, so a changed widget always shows its own buttons, never none.
const RESTYLE = `
(function(){var MAIL=${JSON.stringify(MAIL)},CSS=${JSON.stringify(WIDGET_CSS)};
function fix(sr){if(!sr.querySelector('style[data-50]')){var s=document.createElement('style');s.setAttribute('data-50','');s.textContent=CSS;sr.appendChild(s)}
var g=sr.querySelector('button[data-service-id="7"]'),o=sr.querySelector('button[data-service-id="6"]'),hide=sr.querySelector('style[data-50-hide]');
if(g&&o&&!hide){hide=document.createElement('style');hide.setAttribute('data-50-hide','');hide.textContent='button[data-service-id="8"],button[data-service-id="9"],[data-or-divider]{display:none!important}';sr.appendChild(hide)}
if(!(g&&o)&&hide)hide.remove();if(o){var sp=o.querySelector('span'),im=o.querySelector('img');if(sp&&sp.textContent!=='Continue with email')sp.textContent='Continue with email';if(im&&im.getAttribute('src')!==MAIL){im.setAttribute('src',MAIL);im.alt=''}}
[].forEach.call(sr.querySelectorAll('p[data-create-account],a[data-powered-by]'),function(el){if(el.style.getPropertyValue('display')!=='none')el.style.setProperty('display','none','important')});
if(sr.querySelector('button[data-paw-button]'))document.querySelector('.ways').classList.add('ready')}
var tries=0,t=setInterval(function(){var h=document.querySelector('proxy-auth');var sr=h&&h.shadowRoot;if(sr){fix(sr);var q=0;new MutationObserver(function(){if(q)return;q=requestAnimationFrame(function(){q=0;fix(sr)})}).observe(sr,{childList:true,subtree:true});clearInterval(t)}else if(++tries>100){clearInterval(t);document.querySelector('.ways').classList.add('ready')}},100)})();
`

// Blobs around the card: [face, css position, size, rotation, extra class]. "ph" also shows on phones.
// Blobs around the card: [face or team:a,b,c, css position, size, rotation, classes, mood]. "ph" also shows on phones,
// "peek" sits on a screen edge (no ground shadow). Moods: smile, happy, wink, grin, o, sleep, blush (a team takes a|b|c).
// [crew member, position, size, edge]: bottom (eb) or peeking round the left (el) or right (er) side.
// the team, 19 Nov: only the crew peeking over the card; no blobs at the screen edges.
const SCATTER: [string, string, number, string][] = []

/** `callback`: where 36Blocks returns to. The phone app's sign-in uses /auth/callback/app, so the mark rides in the address. */
/** The legal line under the card: only with a privacy policy of the copy's own (PRIVACY_URL). */
export const privacy = (url: string) => url ? `<p class="legal">By continuing you agree to our <a href="${esc(url)}" target="_blank" rel="noopener">Privacy Policy</a>.</p>` : ""

export function signInPage(blockRef: string, error = "", callback = "/auth/callback") {
  const scatter = SCATTER.map(([id, pos, size, edge]) => `<span class="b ${edge}" style="${pos}" data-face="${id}" data-size="${size}"></span>`).join("")
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Sign in · 50agents</title>${FAVICON}<meta name="description" content="Sign in to 50agents, or create your workspace.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;800&display=swap">
<style>${CSS}</style></head><body>
<div class="page">
  <div class="scatter" aria-hidden="true">${scatter}</div>
  <a class="mark" href="https://50agents.com" aria-label="50agents"><span class="w">5<span class="o"></span>agents</span></a>
  <main class="center">
    <div class="card">
      <span class="perch" aria-hidden="true"><span data-face="writer" data-size="48"></span><span data-face="keeper" data-size="48"></span><span data-face="lead" data-size="56"></span><span data-face="scout" data-size="48"></span><span data-face="rosa" data-size="48"></span></span>
      <div><h1>A crew that gets your work done</h1><p class="sub">Sign in or create your workspace.</p></div>
      ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ""}
      <div class="ways"><div class="skel" aria-hidden="true"><i></i><i></i></div><div id="${esc(blockRef)}"></div></div>
    </div>
  </main>
  ${privacy(PRIVACY_URL)}
</div>
<form id="f" method="post" action="${esc(callback)}" hidden><input type="hidden" name="proxy_auth_token" id="t"><input type="hidden" name="refresh_token" id="r"></form>
<script>${FACES}${EYES}
function find(d,key){if(!d||typeof d!=="object")return null;if(typeof d[key]==="string")return d[key];for(var k in d){var v=find(d[k],key);if(v)return v}return null}
function tokenIn(d){return typeof d==="string"&&d.length>20?d:find(d,"proxy_auth_token")}
var configuration={referenceId:${JSON.stringify(blockRef)},theme:"light",addInfo:{redirect_path:${JSON.stringify(callback)}},
success:function(d){var t=tokenIn(d);if(t){document.getElementById("t").value=t;document.getElementById("r").value=find(d,"refresh_token")||"";document.getElementById("f").submit()}},
failure:function(e){console.error("sign-in failed",e)}};
${RESTYLE}
</script>
<script src="https://36blocks.com/assets/proxy-auth/proxy-auth.js" onload="initVerification(configuration)"></script>
</body></html>`
}
