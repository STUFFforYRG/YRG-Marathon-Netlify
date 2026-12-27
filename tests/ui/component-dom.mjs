import {clientBundle,openApp} from "../app.mjs";
/**
 * Black-box component checks against the locally built React bundles.
 * No browser or network. An HTML parser supplies the element tree. We model
 * event propagation and the native defaults of buttons and dialogs. This
 * tests React handlers, effects, state transitions and integration, not CSS,
 * browser hit testing, real platform assistive tech or user input hardware.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import assert from "node:assert/strict";

const here=path.dirname(fileURLToPath(import.meta.url));
export const root=path.resolve(here,"../..");
const use=createRequire(import.meta.url);
const {HTMLElement:E,Node:N,TextNode:T}=use("./parser.cjs");
export const sleep=t=>new Promise(res=>setTimeout(res,t));
export const settle=()=>sleep(18);
const listenerMap=new WeakMap();
const events={
  addEventListener(type,listener,opts){
    if(!listenerMap.has(this))listenerMap.set(this,[]);
    listenerMap.get(this).push({type,listener,cap:opts===true||!!opts?.capture,once:!!opts?.once});
  },
  removeEventListener(type,listener){
    const ls=listenerMap.get(this)||[];
    listenerMap.set(this,ls.filter(r=>r.listener!==listener||r.type!==type));
  },
  dispatchEvent(event){
    const target=this;event.target=target;
    const path=[this];
    for(let e=this.parentNode;e;e=e.parentNode)path.push(e);
    for(const cap of [true,false]) {
      for(const elem of cap?[...path].reverse():path){
        if(!cap&&!event.bubbles&&elem!==target)break;
        event.currentTarget=elem;
        for(const h of (listenerMap.get(elem)||[]).slice()){
          if(h.type===event.type&&cap===h.cap){
            if(h.once)elem.removeEventListener(event.type,h.listener);
            if(typeof h.listener==="function")h.listener.call(elem,event);
            else h.listener.handleEvent(event);
          }
        }
        if(event.stopped)return !event.defaultPrevented;
      }
    }
    return !event.defaultPrevented;
  }
};
class ComponentEvent {
  constructor(type,opts={}){Object.assign(this,{type,bubbles:true,cancelable:true,defaultPrevented:false,detail:1,button:0,timeStamp:Date.now(),isTrusted:false},opts)}
  preventDefault(){if(this.cancelable)this.defaultPrevented=true}
  stopPropagation(){this.stopped=true}
}
function fire(target,type,extra={}){return target.dispatchEvent(new ComponentEvent(type,extra))}
Object.assign(N.prototype,events);
function property(prototype,key,get,set){Object.defineProperty(prototype,key,{get,set,configurable:true})}
const ep=E.prototype;
property(ep,"nodeName",function(){return this.nodeType===9?"#document":this.tagName});
property(ep,"className",function(){return this.getAttribute("class")||""},function(v){this.setAttribute("class",v)});
property(ep,"style",function(){return this._style??={setProperty(k,v){this[k]=v},removeProperty(k){delete this[k]}}});
property(ep,"value",function(){return this._val||""},function(v){this._val=String(v)});
property(ep,"type",function(){return this.getAttribute("type")||(this.tagName==="BUTTON"?"submit":"text")},function(v){this.setAttribute("type",v)});
property(ep,"tabIndex",function(){
  const attr=this.getAttribute("tabindex");
  if(attr!=null&&/^[+-]?\d+$/.test(attr))return Number(attr);
  return /^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(this.tagName)||(this.tagName==="A"&&this.hasAttribute("href"))?0:-1;
},function(v){this.setAttribute("tabindex",String(v))});
property(ep,"form",function(){return this.closest("form")});
property(ep,"dataset",function(){return Object.fromEntries(Object.entries(this.attributes).filter(([k])=>k.startsWith("data-")).map(([k,v])=>[k.slice(5),v]))});
property(ep,"isConnected",function(){return !!this.ownerDocument?.contains(this)});
for(const k of ["disabled","open","hidden","readOnly","autofocus"]){
  const attr=k.toLowerCase();
  property(ep,k,function(){return this.hasAttribute(attr)},function(v){v?this.setAttribute(attr,""):this.removeAttribute(attr)});
}
property(T.prototype,"nodeName",()=>"#text");
property(T.prototype,"nodeValue",function(){return this.rawText},function(v){this.rawText=String(v)});
Object.assign(ep,{
  setAttributeNS(ns,k,v){this.setAttribute(k,v)},
  getAnimations(){return []},animate(){return {cancel(){}}},
  matches(selector){return this.parentNode?.querySelectorAll(selector).includes(this)},
  contains(target){for(let e=target;e;e=e.parentNode)if(e===this)return true;return false},
  getRootNode(){return this.ownerDocument},
  scrollIntoView(){},select(){},blur(){this.ownerDocument.activeElement=this.ownerDocument.body},
  focus(){
    if(this.disabled||!this.isConnected)return;
    const old=this.ownerDocument.activeElement;
    if(old===this)return;
    this.ownerDocument.activeElement=this;
    if(old)fire(old,"focusout",{relatedTarget:this});
    fire(this,"focusin",{relatedTarget:old});
  },
  getBoundingClientRect(){return {left:0,right:450,top:0,bottom:520,width:450,height:520}},
  showModal(){
    if(this.open)return;
    this._opener=this.ownerDocument.activeElement;
    this.open=true;
    const first=this.querySelector("[autofocus]")||this.querySelector("button,input");
    (first||this).focus();
  },
  close(){
    if(!this.open)return;
    this.open=false;
    this._opener?.focus();
    setTimeout(()=>fire(this,"close",{bubbles:false,cancelable:false}),0);
  },
  requestClose(){if(fire(this,"cancel",{bubbles:false}))this.close()},
  insertBefore(child,reference){if(child===reference)return child;child.remove();const i=this.childNodes.indexOf(reference);if(i<0)return this.appendChild(child);this.childNodes.splice(i,0,child);child.parentNode=this;return child},
  removeChild(child){const i=this.childNodes.indexOf(child);if(i!==-1)this.childNodes.splice(i,1);child.parentNode=null;return child},
});
const createDOM=()=>{
  const d=new E("document",{});d.nodeType=9;d.ownerDocument=d;
  d.createElementNS=(ns,tag)=>{const n=new E(tag,{});n.ownerDocument=d;n.namespaceURI=ns;return n};
  d.createElement=(tag)=>d.createElementNS("http://www.w3.org/1999/xhtml",tag);
  d.createTextNode=text=>{const n=new T(text);n.ownerDocument=d;return n};
  d.documentElement=d.appendChild(d.createElement("html"));
  d.head=d.documentElement.appendChild(d.createElement("head"));
  d.body=d.documentElement.appendChild(d.createElement("body"));
  d.oninput=null;d.activeElement=d.body;d.visibilityState="visible";d.readyState="complete";
  d.getElementById=id=>d.querySelector("#"+id);
  const el=d.createElement("div");el.setAttribute("id","root");d.body.appendChild(el);
  return d;
};
export async function mount(kind,previewFile=process.env.YRG_TEST_HTML,storage=new Map(),options={}){
  const serviceDir=root;
  const actual=options.bundle??clientBundle();
  const css=fs.readFileSync(path.join(serviceDir,"app/globals.css"),"utf8");
  const backend=openApp(":memory:");
  const loc=new URL(options.origin||"http://127.0.0.1:4788/");
  const client=backend&&options.createClient?.(backend);
  const d=createDOM(),timers=[],copied=[],log=[],offline=[];
  let pending=null;
  function pauseVotes(){
    const {promise,resolve}=Promise.withResolvers();
    pending=promise;
    return ()=>{pending=null;resolve()}
  }
  const w={...events,document:d,location:loc,navigator:{userAgent:"ComponentTest",clipboard:{writeText:async text=>copied.push(text)}},performance,
    console,crypto,getSelection:()=>({}),Event:ComponentEvent,HTMLElement:E,HTMLDialogElement:E,HTMLIFrameElement:class {},Element:E,Node:N,
    AbortController,AbortSignal,TextEncoder,TextDecoder,URL,Request,Response,Headers,URLSearchParams,FormData,
    DOMRect:class{constructor(x,y,width,height){Object.assign(this,{x,y,width,height})}},
    getComputedStyle:()=>({}),requestAnimationFrame:f=>setTimeout(()=>f(performance.now()),0),cancelAnimationFrame:clearTimeout,
    setImmediate,clearImmediate,queueMicrotask,
    localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},
    setTimeout(...args){const t=setTimeout(...args);timers.push(t);return t},
    setInterval(...args){const t=setInterval(...args);timers.push(t);return t},clearTimeout,clearInterval,
    matchMedia:()=>({matches:true,addEventListener(){},removeEventListener(){}}),
    async fetch(url,opts={}){
      if(!backend||!String(url).startsWith("/api/")){
        offline.push(String(url));
        throw Error("offline fixture");
      }
      log.push([url,opts.method]);
      if(pending&&url==="/api/poll"&&opts.method==="POST")await pending;
      if(client){
        const headers=new Headers(opts.headers);
        if(opts.method==="POST")headers.set("origin",loc.origin);
        return client.request(url,{...opts,headers});
      }
      return backend.handle(new Request(new URL(url,loc),opts));
    }
  };
  w.window=w;w.self=w;w.top=w;d.defaultView=w;
  const ctx=vm.createContext(w);
  new vm.Script(actual,{filename:"yrg-"+kind+".js"}).runInContext(ctx);
  await sleep(200);
  const art=file=>fs.readFileSync(path.join(serviceDir,"public/art",file));
  const artSource=file=>kind==="preview"?"data:image/jpeg;base64,"+art(file).toString("base64"):"/art/"+file;
  const logo=kind==="preview"?"data:image/png;base64,"+fs.readFileSync(path.join(serviceDir,"public/yrg.png")).toString("base64"):"/yrg.png";
  return {d,css,copied,storage,log,offline,artSource,logo,pauseVotes,backend,
    async refresh(){fire(d,"visibilitychange");await settle()},
    dispose(){for(const t of timers)clearTimeout(t);backend?.close()}};
}
export async function activate(element,mode="pointer"){
  assert(element,"Missing target");
  let button=element.closest("button")||element;
  assert(!button.disabled,"Target disabled");
  const isPointer=mode==="pointer";
  if(isPointer){
    if(fire(element,"pointerdown",{pointerType:"mouse"})&&fire(element,"mousedown"))button.focus();
    fire(element,"pointerup",{pointerType:"mouse"});fire(element,"mouseup");
  } else {
    button.focus();
    if(!fire(button,"keydown",{key:mode,code:mode===" "?"Space":mode,keyCode:mode===" "?32:13}))return settle();
    if(mode===" "&&!fire(button,"keyup",{key:mode,code:"Space",keyCode:32}))return settle();
  }
  const ok=fire(element,"click",{detail:isPointer?1:0});
  if(ok&&button.type==="submit"&&button.form){
    const form=button.form;
    if(fire(form,"submit",{submitter:button})&&form.getAttribute("method")==="dialog")button.closest("dialog").close();
  }
  if(mode==="Enter")fire(button,"keyup",{key:mode,keyCode:13});
  await settle()
}
export async function typeValue(input,value){
  assert(input,"No input");input.focus();Object.getOwnPropertyDescriptor(ep,"value").set.call(input,value);
  fire(input,"input",{data:value,inputType:"insertText"});await settle()
}
export async function keypress(element,key){
  assert(element);const codes={Escape:27,Enter:13,ArrowDown:40,ArrowUp:38};
  if(fire(element,"keydown",{key,code:key,keyCode:codes[key]})){
    if(key==="Escape")element.ownerDocument.querySelector("dialog[open]")?.requestClose();
    else if(key==="Enter"&&element.form)fire(element.form,"submit",{submitter:element.form.querySelector('button[type="submit"]')})
  }
  fire(element,"keyup",{key,code:key,keyCode:codes[key]});await settle();
}

// Intentionally do not constrain the fallback traversal to the active modal.
// An unhandled boundary Tab must fail rather than relying on browser behavior.
// The current poll uses standard document order with no positive tab indices.
export async function tab(d,shiftKey=false){
  const from=d.activeElement;
  const details={key:"Tab",code:"Tab",keyCode:9,which:9,shiftKey,ctrlKey:false,altKey:false,metaKey:false};
  const defaultPrevented=!fire(from,"keydown",details);
  if(!defaultPrevented){
    const stops=d.body.querySelectorAll("button,input,select,textarea,a[href],[tabindex]").filter(el=>
      el.tabIndex>=0&&!el.disabled&&el.type!=="hidden"&&!el.closest("[inert],[hidden],dialog:not([open])")
    );
    const i=stops.indexOf(from);
    assert(i>=0,"Tab origin is not a reachable control");
    const next=stops[i+(shiftKey?-1:1)];
    (next||d.body).focus();
  }
  fire(d.activeElement,"keyup",details);
  await sleep(0);
  return {from,to:d.activeElement,defaultPrevented};
}
