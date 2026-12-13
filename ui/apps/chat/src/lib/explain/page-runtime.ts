// The code WE put in every explanation page, before the model's own: the reporter (the only thing the page
// ever tells the app) and the small helper library (no internet, so no libraries are loaded).
// Written as plain ES5 text so it runs in any browser inside the box. Nothing here is built from the model's text.

/**
 * Takes the WebRTC classes away from a page before any of its own script runs. A page has no use for WebRTC and it reaches servers no policy
 * governs (a TURN server it names gets a connection and the user name). Shared by the drawing page and the code preview page; the second
 * fence for every frame is desktop/preload.js.
 */
export const WEBRTC_STRIP_JS = `["RTCPeerConnection","webkitRTCPeerConnection","RTCDataChannel","RTCSessionDescription","RTCIceCandidate","RTCRtpSender","RTCRtpReceiver","RTCRtpTransceiver"].forEach(function(k){try{Object.defineProperty(window,k,{value:undefined,configurable:false,writable:false})}catch(e){}});`;

/** What the code preview page tells the app: only that its policy refused something (so the app can say so in one line). Never answered. */
export const BLOCKED_REPORTER_JS = `document.addEventListener("securitypolicyviolation",function(){try{parent.postMessage({kind:"blocked"},"*")}catch(e){}});`;

/** Reports ready, error and height to the app, one way. The app never answers. */
export const REPORTER_JS = `(function(){
${WEBRTC_STRIP_JS}
var errors=[],start=Date.now(),loaded=false,lastChange=Date.now(),sent=false;
function post(m){try{parent.postMessage(m,"*")}catch(e){}}
function fail(t){t=String(t).slice(0,300);if(errors.length<10)errors.push(t);post({kind:"error",message:t})}
addEventListener("error",function(e){fail(e.message||"Script error")});
addEventListener("unhandledrejection",function(e){var r=e.reason;fail("Unhandled promise error: "+(r&&r.message?r.message:r))});
document.addEventListener("securitypolicyviolation",function(e){fail("Blocked: the page tried to use "+e.violatedDirective+" (this box has no internet)")});
var ce=console.error;console.error=function(){fail(Array.prototype.join.call(arguments," "));try{ce.apply(console,arguments)}catch(x){}};
function visibleCount(){var n=0,all=document.body?document.body.querySelectorAll("*"):[];for(var i=0;i<all.length;i++){var t=all[i].tagName;if(t==="SCRIPT"||t==="STYLE"||t==="BR")continue;var r=all[i].getBoundingClientRect();if(r.width>0&&r.height>0)n++}return n}
function controlCount(){return document.querySelectorAll("input,button,select,textarea,[role=slider],[role=button]").length}
function height(){return Math.ceil(document.documentElement.getBoundingClientRect().height)}
try{new MutationObserver(function(){lastChange=Date.now()}).observe(document,{subtree:true,childList:true,attributes:true,characterData:true})}catch(e){}
addEventListener("load",function(){loaded=true;lastChange=Date.now();var loadedAt=Date.now();
var timer=setInterval(function(){var now=Date.now();
if(sent)return;
if(now-lastChange>=300||now-loadedAt>=2000){sent=true;clearInterval(timer);
post({kind:"ready",controls:controlCount(),elements:visibleCount(),errors:errors.slice(),height:height()});
setInterval(function(){post({kind:"height",height:height()})},1000)}},100)});
})();`;

/** The helper library the model is told about. Built with textContent only, so labels can never become markup. */
export const HELPERS_JS = `(function(){
var NS="http://www.w3.org/2000/svg",COLORS=["currentColor","#6b7fd7","#4aa585","#c46a8a"];
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
function slot(id){return document.getElementById(id)||document.body}
window.slider=function slider(label,min,max,step,onChange,initial){
var wrap=el("label","xp-slider"),name=el("span","xp-name",label),input=el("input"),out=el("output","xp-value");
input.type="range";input.min=min;input.max=max;input.step=step;input.value=initial==null?min:initial;input.setAttribute("aria-label",label);
function fire(){out.textContent=input.value;onChange(Number(input.value))}
input.addEventListener("input",fire);wrap.appendChild(name);wrap.appendChild(out);wrap.appendChild(input);slot("controls").appendChild(wrap);fire();return input};
window.chart=function chart(id,series){
var svg=document.getElementById(id),W=480,H=240,P=32;
if(!svg||svg.tagName.toLowerCase()!=="svg"){var made=document.createElementNS(NS,"svg");made.id=id;if(svg&&svg.parentNode)svg.parentNode.replaceChild(made,svg);else document.body.appendChild(made);svg=made}
svg.setAttribute("viewBox","0 0 "+W+" "+H);svg.setAttribute("role","img");svg.style.width="100%";svg.style.maxWidth="640px";
while(svg.firstChild)svg.removeChild(svg.firstChild);
var xs=[],ys=[];series.forEach(function(s){s.points.forEach(function(p){xs.push(p[0]);ys.push(p[1])})});
var x0=Math.min.apply(null,xs),x1=Math.max.apply(null,xs),y0=Math.min.apply(null,ys),y1=Math.max.apply(null,ys);
if(x1===x0)x1=x0+1;if(y1===y0)y1=y0+1;
function sx(x){return P+(x-x0)/(x1-x0)*(W-2*P)}function sy(y){return H-P-(y-y0)/(y1-y0)*(H-2*P)}
function line(a,b,c,d){var l=document.createElementNS(NS,"line");l.setAttribute("x1",a);l.setAttribute("y1",b);l.setAttribute("x2",c);l.setAttribute("y2",d);l.setAttribute("stroke","currentColor");l.setAttribute("opacity","0.35");svg.appendChild(l)}
function text(x,y,t,anchor){var e=document.createElementNS(NS,"text");e.setAttribute("x",x);e.setAttribute("y",y);e.setAttribute("font-size","11");e.setAttribute("fill","currentColor");if(anchor)e.setAttribute("text-anchor",anchor);e.textContent=t;svg.appendChild(e)}
line(P,H-P,W-P,H-P);line(P,P,P,H-P);
text(P,H-P+14,String(Math.round(x0*10)/10));text(W-P,H-P+14,String(Math.round(x1*10)/10),"end");text(P-4,H-P,String(Math.round(y0*10)/10),"end");text(P-4,P+4,String(Math.round(y1*10)/10),"end");
series.forEach(function(s,i){var pl=document.createElementNS(NS,"polyline");
pl.setAttribute("points",s.points.map(function(p){return sx(p[0]).toFixed(1)+","+sy(p[1]).toFixed(1)}).join(" "));
pl.setAttribute("fill","none");pl.setAttribute("stroke",COLORS[i%COLORS.length]);pl.setAttribute("stroke-width",i===0?"1.5":"2.5");if(i===0&&series.length>1)pl.setAttribute("opacity","0.55");
pl.setAttribute("data-series",s.label||"series "+(i+1));svg.appendChild(pl);
var lx=P+8+i*110;var sw=document.createElementNS(NS,"rect");sw.setAttribute("x",lx);sw.setAttribute("y",8);sw.setAttribute("width",10);sw.setAttribute("height",10);sw.setAttribute("fill",COLORS[i%COLORS.length]);svg.appendChild(sw);text(lx+14,17,s.label||"series "+(i+1))});
return svg};
window.stepper=function stepper(steps){
var box=el("div","xp-stepper"),title=el("h4","xp-title"),body=el("p","xp-text"),row=el("div","xp-row"),back=el("button",null,"Back"),next=el("button",null,"Next"),count=el("span","xp-count"),at=0;
back.type="button";next.type="button";row.appendChild(back);row.appendChild(count);row.appendChild(next);box.appendChild(title);box.appendChild(body);box.appendChild(row);slot("stepper").appendChild(box);
function show(i){at=Math.max(0,Math.min(steps.length-1,i));var s=steps[at];title.textContent=s.title||"";body.textContent=s.text||"";count.textContent="Step "+(at+1)+" of "+steps.length;back.disabled=at===0;next.disabled=at===steps.length-1;if(typeof s.draw==="function")s.draw(at)}
back.addEventListener("click",function(){show(at-1)});next.addEventListener("click",function(){show(at+1)});show(0);return{show:show}};
})();`;

/** The colours and sizes every page starts from. The model may override them. Touch targets are at least 44px. */
export function baseCss(dark: boolean): string {
	const fg = dark ? '#ececec' : '#1c1c1c';
	const line = dark ? '#4a4a4a' : '#c9c9c9';
	const fill = dark ? '#2a2a2a' : '#f2f2f2';

	return `:root{color-scheme: ${dark ? 'dark' : 'light'}}
html,body{margin:0}
body{padding:12px;font:15px/1.5 system-ui,-apple-system,sans-serif;color:${fg};background:transparent}
button,input,select,textarea{font:inherit;color:${fg};min-height:44px;box-sizing:border-box}
button,select{padding:0 14px;border:1px solid ${line};border-radius:8px;background:${fill}}
button:disabled{opacity:.45}
input[type=range]{width:100%;accent-color:${fg}}
svg,canvas,img{max-width:100%}
.xp-slider{display:grid;grid-template-columns:1fr auto;gap:4px 12px;align-items:center;margin:8px 0}
.xp-slider input{grid-column:1 / -1}
.xp-name{font-weight:600}
.xp-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.xp-stepper{margin:8px 0}`;
}
