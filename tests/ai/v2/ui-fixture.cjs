'use strict';
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('public/ai/v2/app.js','utf8');
function screen(fetcher,options={}){
  class Element{
    constructor(tag='div'){this.tag=tag;this.children=[];this.value='';this.hidden=false;this.disabled=false;this.dataset={};this.attributes={};this.events={};this.ownText='';}
    set textContent(v){this.ownText=v;this.children=[];}get textContent(){return this.ownText+this.children.map(c=>c.textContent).join('');}
    set innerHTML(_v){throw Error('HTML injection forbidden');}
    append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.ownText='';this.children=nodes;}
    setAttribute(k,v){this.attributes[k]=v;}
    addEventListener(k,fn){(this.events[k]??=[]).push(fn);}
    dispatch(k,event={}){if(k==='click'&&this.disabled)return;for(const fn of this.events[k]??[])fn(event);}
    querySelectorAll(tag){return this.children.flatMap(c=>[...(c.tag===tag?[c]:[]),...c.querySelectorAll(tag)]);}
  }
  const elements=new Map(),events={},calls=[],confirms=[],postTimers=new Map();let confirm=true;
  const get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
  const window={confirm(message){confirms.push(message);return confirm;},addEventListener(k,fn){events[k]=fn;}};
  const schedule=(fn,ms)=>{if(ms===45000&&options.manualPostTimer){const key=Symbol();postTimers.set(key,fn);return key;}return setTimeout(fn,ms);};
  const clear=key=>{if(postTimers.has(key))postTimers.delete(key);else clearTimeout(key);};
  vm.runInNewContext(source,{document:{getElementById:get,createElement:tag=>new Element(tag)},window,fetch:async(path,options)=>{calls.push({path,options});return fetcher(path,options);},AbortController,setTimeout:schedule,clearTimeout:clear});
  return {get,calls,confirms,confirm:value=>{confirm=value;},event:(name,arg={})=>events[name](arg),buttons:()=>get('conversation-list').querySelectorAll('button'),choose:id=>get('conversation-list').querySelectorAll('button').find(b=>b.dataset.conversationId===id).dispatch('click'),draft:value=>{get('prompt').value=value;get('prompt').dispatch('input');},submit:()=>get('question-form').dispatch('submit',{preventDefault(){}}),expirePost:()=>{for(const fn of [...postTimers.values()])fn();},postTimerCount:()=>postTimers.size};
}
module.exports={screen,source};
