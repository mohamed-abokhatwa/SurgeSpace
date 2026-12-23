// A page for the client: one HTML file, no SurgeSpace needed. It plays the surge along the line, says what happens and
// whether the line is safe, and lets the reader touch any place to see its pressure over time.
import type { Check } from '../engine/results';
import type { TransientResult } from '../engine/transient';
import { HB, HV, type Network } from '../engine/types';
import { unitOf, type UnitPrefs } from '../app/units';
import { routeSamples } from '../app/routeSamples';
import { causeText } from '../app/diagnose';
import { resultKpis } from '../app/kpis';
import { countAssumed } from '../app/guess';
import { surgeEnd } from '../app/surgeEnd';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function clientPage(net: Network, r: TransientResult, checks: Check[], o: { route: [string, string]; units: UnitPrefs }): string {
  const q = (x: Parameters<typeof unitOf>[0]) => unitOf(x, o.units), L = q('length'), H = q('head'), P = q('pressureHead'), Q = q('flow');
  const k = resultKpis(net, r, checks), fails = checks.filter((c) => c.level === 'fail');
  const rt = routeSamples(net, r, o.route[0], o.route[1]);
  const cause = causeText(net, r, { head: (x) => `${(x * P.f).toFixed(1)} ${P.u}`, flow: (x) => `${(x * Q.f).toFixed(0)} ${Q.u}`, len: (x) => `${(x * L.f).toFixed(0)} ${L.u}` });
  // at most 180 places and 700 moments, heads in centimetres
  let data = 'null';
  if (rt) {
    const end = surgeEnd(r), di = Math.max(1, Math.ceil(rt.ch.length / 180)), idx = rt.ch.map((_, i) => i).filter((i) => i % di === 0 || i === rt.ch.length - 1), df = Math.max(1, Math.ceil(end / 700));
    const fr: number[] = []; for (let f = 0; f <= end; f += df) fr.push(f);
    const h: number[] = []; for (const f of fr) for (const i of idx) { const s = rt.src[i]; h.push(Math.round((s.arr[f * s.ns + s.k] * H.f) * 100) / 100); }
    const env = (key: 'hMax' | 'hMin') => idx.map((i) => { const c = rt.ch[i], pc = rt.pieces.find((p) => c <= p.c0 + p.L + 1e-6) ?? rt.pieces[rt.pieces.length - 1], e = r.envelopes.find((x) => x.id === pc.pipe)!, s = pc.reversed ? pc.L - (c - pc.c0) : c - pc.c0; let b = 0; for (let j = 1; j < e.s.length; j++) if (Math.abs(e.s[j] - s) < Math.abs(e.s[b] - s)) b = j; return +(e[key][b] * H.f).toFixed(2); });
    data = JSON.stringify({ x: idx.map((i) => +(rt.ch[i] * L.f).toFixed(1)), z: idx.map((i) => +(rt.z[i] * H.f).toFixed(2)), t: fr.map((f) => +r.times[f].toFixed(3)), h, max: env('hMax'), min: env('hMin'), marks: rt.marks.length < 16 ? rt.marks.map((m) => ({ x: +(m.ch * L.f).toFixed(1), n: m.label })) : [], lim: net.settings.minPressure * H.f, vap: (HV - HB) * H.f, uL: L.u, uH: H.u, start: net.event.kind === 'none' ? 0 : net.event.start });
  }
  const tile = (t: string, v: string, s: string, bad: boolean) => `<div class="tile${bad ? ' bad' : ''}"><span>${esc(t)}</span><b>${esc(v)}</b><small>${esc(s)}</small></div>`;
  const pv = (x: number) => `${(x * P.f).toFixed(1)} ${P.u}`, assumed = countAssumed(net);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(net.name)} · surge results</title><style>
:root{--bg:#f3f6fa;--p:#fff;--t:#14202f;--m:#56657d;--l:#d9e1ec;--good:#15803d;--bad:#b91c1c;--now:#e8590c;--lo:#2563eb;--hi:#e11d48;--g:#8391a7}
@media(prefers-color-scheme:dark){:root{--bg:#0c1626;--p:#121f33;--t:#e8eef7;--m:#9fb0c8;--l:#263650;--good:#4ade80;--bad:#fb7185;--now:#fb923c;--lo:#7dabff;--hi:#fb7185;--g:#6d7f9b}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--t);font:16px/1.55 Inter,"Segoe UI",system-ui,sans-serif}main{max-width:1080px;margin:0 auto;padding:34px 22px 60px}
header p{color:var(--m);margin:4px 0 0}h1{font-size:30px;line-height:1.2;margin:0;letter-spacing:-.015em}h2{font-size:19px;margin:34px 0 10px}
.v{margin:22px 0 16px;padding:16px 20px;border-radius:12px;background:var(--p);border:1px solid var(--l);border-inline-start:5px solid var(--good)}.v.bad{border-inline-start-color:var(--bad)}.v b{font-size:19px}.v p{margin:6px 0 0;max-width:74ch}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}.tile{background:var(--p);border:1px solid var(--l);border-radius:12px;padding:12px 16px}.tile span,.tile small{color:var(--m);font-size:13.5px;display:block}.tile b{font-size:24px;font-weight:650}.tile.bad b{color:var(--bad)}
.box{background:var(--p);border:1px solid var(--l);border-radius:12px;padding:14px 16px}canvas{display:block;width:100%}.bar{display:flex;gap:14px;align-items:center;margin-top:10px}.bar input{flex:1;accent-color:var(--now)}button{border:0;border-radius:9px;background:var(--now);color:#fff;font:600 15px inherit;padding:9px 18px;cursor:pointer;min-width:86px}.time{font-variant-numeric:tabular-nums;min-width:74px;font-weight:600}
.key{display:flex;flex-wrap:wrap;gap:4px 18px;color:var(--m);font-size:14px;margin-top:8px}.key i{display:inline-block;width:20px;height:3px;border-radius:2px;vertical-align:4px;margin-inline-end:7px}ul{padding-inline-start:20px}li{margin:6px 0}footer{margin-top:36px;color:var(--m);font-size:13.5px;border-top:1px solid var(--l);padding-top:12px}
</style></head><body><main>
<header><h1>${esc(net.name)}</h1><p>${[net.report?.client, net.report?.projectNo && `Project ${net.report.projectNo}`, new Date().toISOString().slice(0, 10), net.report?.preparedBy && `prepared by ${net.report.preparedBy}`].filter(Boolean).map(esc).join(' · ')}</p>${net.description ? `<p>${esc(net.description)}</p>` : ''}</header>
<section class="v ${fails.length ? 'bad' : ''}"><b>${fails.length ? 'This line needs protection' : 'The line stays within its limits'}</b>${cause ? `<p>${esc(cause)}</p>` : ''}${assumed ? `<p><strong>Preliminary:</strong> ${assumed} input value${assumed > 1 ? 's are' : ' is'} still assumed.</p>` : ''}</section>
<div class="tiles">${tile('Highest pressure', pv(k.maxP), `${Math.round(k.maxRatio * 100)} % of what the pipe is rated for`, k.maxRatio > 1)}${tile('Lowest pressure', pv(k.minP), k.vapour ? 'the water boils: almost a full vacuum' : `lowest allowed ${pv(k.minLimit)}`, k.minP < k.minLimit)}${tile('Places where the water column parts', String(k.cavities), k.cavities ? k.cavityPipes.slice(0, 3).join(', ') : 'none', k.cavities > 0)}</div>
${rt ? `<h2>The surge along the line</h2><div class="box"><canvas id="a" height="360" aria-label="Pressure line along the pipe over time"></canvas><div class="bar"><button id="b">Play</button><input id="s" type="range" min="0" max="1000" value="0" aria-label="Time"><span class="time" id="c"></span></div><div class="key"><span><i style="background:var(--now)"></i>pressure line now</span><span><i style="background:var(--hi)"></i>highest reached</span><span><i style="background:var(--lo)"></i>lowest reached</span><span><i style="background:var(--g)"></i>the pipe</span></div></div>
<h2>One place over time</h2><div class="box"><canvas id="d" height="240" aria-label="Pressure at one place over time"></canvas><div class="key"><span id="w"></span><span>Click the line above to choose another place.</span></div></div>` : ''}
<h2>What the checks say</h2><ul>${checks.filter((c) => c.level === 'fail' || c.level === 'warn').map((c) => `<li><b>${esc(c.title)}.</b> ${esc(c.detail.replace(/,? so run Uncertainty[^.]*\([^)]*\)\.?/, '.'))}</li>`).join('') || '<li>Every design check passes.</li>'}</ul>
<footer>Calculated with SurgeSpace. The results depend on the input data and are to be read with the full report.</footer>
</main>${rt ? `<script>
const D=${data},N=D.x.length,F=D.t.length,A=document.getElementById('a'),G=document.getElementById('d'),S=document.getElementById('s'),B=document.getElementById('b'),C=document.getElementById('c'),W=document.getElementById('w');
let f=0,on=false,last=0,pick=0;for(let i=0;i<N;i++)if(D.min[i]-D.z[i]<D.min[pick]-D.z[pick])pick=i;
const css=v=>getComputedStyle(document.documentElement).getPropertyValue(v),nice=(a,b,n)=>{const r=(b-a)/n,m=10**Math.floor(Math.log10(r)),s=[1,2,5,10].map(q=>q*m).find(q=>q>=r),o=[];for(let v=Math.ceil(a/s)*s;v<=b;v+=s)o.push(+v.toFixed(6));return o};
function set(c){const d=devicePixelRatio||1,w=c.clientWidth,h=+c.getAttribute('height');if(c.width!==Math.round(w*d)){c.width=Math.round(w*d)}c.height=Math.round(h*d);c.style.height=h+'px';const g=c.getContext('2d');g.setTransform(d,0,0,d,0,0);g.clearRect(0,0,w,h);g.font='13px Inter,system-ui,sans-serif';return[g,w,h]}
function axes(g,w,h,x0,x1,y0,y1,xl,yl){const X=v=>62+(v-x0)/(x1-x0)*(w-80),Y=v=>12+(1-(v-y0)/(y1-y0))*(h-58);g.lineWidth=1;g.strokeStyle=css('--l');g.fillStyle=css('--m');g.textAlign='right';for(const v of nice(y0,y1,5)){g.beginPath();g.moveTo(62,Y(v));g.lineTo(w-18,Y(v));g.stroke();g.fillText(v.toLocaleString('en-US'),54,Y(v)+4)}g.textAlign='center';for(const v of nice(x0,x1,Math.max(3,w/130|0)))g.fillText(v.toLocaleString('en-US'),X(v),h-28);g.fillText(xl,62+(w-80)/2,h-8);g.save();g.translate(15,(h-46)/2);g.rotate(-Math.PI/2);g.fillText(yl,0,0);g.restore();return[X,Y]}
function line(g,X,Y,xs,ys,col,wd,dash){g.setLineDash(dash||[]);g.strokeStyle=col;g.lineWidth=wd;g.lineJoin='round';g.beginPath();xs.forEach((x,i)=>i?g.lineTo(X(x),Y(ys[i])):g.moveTo(X(x),Y(ys[i])));g.stroke();g.setLineDash([])}
let X1;function draw(){const k=Math.min(F-1,Math.floor(f)),k2=Math.min(F-1,k+1),u=f-k,h=[...Array(N)].map((_,i)=>D.h[k*N+i]*(1-u)+D.h[k2*N+i]*u);const mx=[],mn=[];for(let i=0;i<N;i++){let a=-1e9,b=1e9;for(let q=0;q<=k;q++){const v=D.h[q*N+i];if(v>a)a=v;if(v<b)b=v}if(k>=F-2){a=D.max[i];b=D.min[i]}mx.push(a);mn.push(b)}
let[g,w,H]=set(A);const lo=Math.min(...D.min,...D.z),hi=Math.max(...D.max),pd=(hi-lo)*.06;const[X,Y]=axes(g,w,H,0,D.x[N-1],lo-pd,hi+pd,'Distance ('+D.uL+')','Level ('+D.uH+')');X1=X;
g.fillStyle=css('--g')+'33';g.beginPath();D.x.forEach((x,i)=>i?g.lineTo(X(x),Y(D.z[i])):g.moveTo(X(x),Y(D.z[i])));g.lineTo(X(D.x[N-1]),H-46);g.lineTo(X(0),H-46);g.fill();
line(g,X,Y,D.x,D.z,css('--g'),3);line(g,X,Y,D.x,mx,css('--hi'),1.6,[6,4]);line(g,X,Y,D.x,mn,css('--lo'),1.6,[6,4]);line(g,X,Y,D.x,h,css('--now'),3);g.fillStyle=css('--m');g.textAlign='center';let fr=-1e9;for(const m of D.marks){const q=Math.min(w-30,Math.max(74,X(m.x)));if(q-fr>54){g.fillText(m.n,q,H-52);fr=q}}
g.strokeStyle=css('--t');g.globalAlpha=.35;g.beginPath();g.moveTo(X(D.x[pick]),12);g.lineTo(X(D.x[pick]),H-46);g.stroke();g.globalAlpha=1;
[g,w,H]=set(G);const p=D.t.map((_,q)=>D.h[q*N+pick]-D.z[pick]),a0=Math.min(...p,D.lim),a1=Math.max(...p),pq=(a1-a0)*.08||1;const[x,y]=axes(g,w,H,0,D.t[F-1],a0-pq,a1+pq,'Time (s)','Pressure ('+D.uH+')');line(g,x,y,[0,D.t[F-1]],[D.lim,D.lim],css('--bad'),1.4,[7,4]);line(g,x,y,D.t,p,css('--now'),2);const tn=D.t[k]+(D.t[k2]-D.t[k])*u;line(g,x,y,[tn,tn],[a0-pq,a1+pq],css('--t'),1);
C.textContent=tn.toFixed(1)+' s';S.value=f/(F-1)*1000;W.textContent='Pressure at '+D.x[pick].toLocaleString('en-US')+' '+D.uL+' · red dashes: lowest allowed'}
function tick(t){if(!on)return;const d=Math.min(.1,(t-last)/1000);last=t;f+=d*(F-1)/22;if(f>=F-1){f=F-1;on=false;B.textContent='Play'}draw();if(on)requestAnimationFrame(tick)}
B.onclick=()=>{on=!on;B.textContent=on?'Pause':'Play';if(on){if(f>=F-1)f=0;last=performance.now();requestAnimationFrame(tick)}};S.oninput=()=>{on=false;B.textContent='Play';f=S.value/1000*(F-1);draw()};A.onclick=e=>{const r=A.getBoundingClientRect(),q=e.clientX-r.left;let b=0;for(let i=1;i<N;i++)if(Math.abs(X1(D.x[i])-q)<Math.abs(X1(D.x[b])-q))b=i;pick=b;draw()};addEventListener('resize',draw);matchMedia('(prefers-color-scheme:dark)').addEventListener('change',draw);draw();
</script>` : ''}</body></html>`;
}
