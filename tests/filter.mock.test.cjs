// Lightweight deterministic DOM double—does not replace a real-browser test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/reels_filter.js'), 'utf8');
const FOLLOWING=4;
class Element {
  constructor(tag, attrs={}, children=[], text='', rect={top:0,bottom:720,width:390,height:720,left:0,right:390}) {
    this.nodeType=1; this.tagName=tag.toUpperCase(); this.attrs=attrs; this.children=[]; this.ownText=text; this.rect=rect;
    this.parentElement=null; this.classes=new Set(); this.paused=true; this.currentSrc='';
    this.scrollHeight=2160; this.clientHeight=720; this.scrollTop=0; this.overflowY='visible';
    this.classList={
      add:(...classes)=>classes.forEach(c=>this.classes.add(c)),
      remove:(...classes)=>classes.forEach(c=>this.classes.delete(c)),
      toggle:(c,on)=>{ if(on)this.classes.add(c); else this.classes.delete(c); },
      contains:c=>this.classes.has(c)
    };
    children.forEach(c=>this.appendChild(c));
  }
  get textContent(){ return this.ownText+this.children.map(c=>c.textContent).join(''); }
  set textContent(t){this.ownText=t;}
  get childElementCount(){return this.children.length;}
  get childNodes(){return [...(this.ownText ? [{nodeType:3,textContent:this.ownText}] : []),...this.children];}
  set id(value){this.attrs.id=value;}
  get id(){return this.attrs.id||'';}
  getAttribute(name){return this.attrs[name]??null;}
  appendChild(child){child.parentElement=this; this.children.push(child);return child;}
  remove(){if(this.parentElement){const p=this.parentElement;p.children=p.children.filter(c=>c!==this);this.parentElement=null;}}
  all(){return this.children.flatMap(c=>[c,...c.all()]);}
  contains(el){return this===el||this.all().includes(el);}
  matches(selector){
    return selector.split(',').some(s=>{
      s=s.trim();
      const tag=s.match(/^[a-z][a-z0-9-]*/i);
      if(tag && this.tagName!==tag[0].toUpperCase())return false;
      const cls=s.match(/\.([a-z0-9_-]+)/i);
      if(cls && !this.classes.has(cls[1]))return false;
      const re=/\[([a-z0-9_-]+)(?:([*]?=)"([^"]*)"( i)?)?\]/gi;
      for(const m of s.matchAll(re)){
        let v=this.getAttribute(m[1]); if(v===null)return false;
        if(!m[2])continue;
        let want=m[3];
        if(m[4]){v=String(v).toLowerCase();want=want.toLowerCase();}
        if(m[2]==='='&&v!==want)return false;
        if(m[2]==='*='&&!v.includes(want))return false;
      }
      return true;
    });
  }
  querySelectorAll(s){return this.all().filter(x=>x.matches(s));}
  querySelector(s){return this.querySelectorAll(s)[0]||null;}
  closest(s){for(let p=this;p;p=p.parentElement)if(p.matches(s))return p;return null;}
  getBoundingClientRect(){return this.rect;}
  compareDocumentPosition(other){let top=this;while(top.parentElement)top=top.parentElement;return top.all().indexOf(this)<top.all().indexOf(other)?FOLLOWING:0;}
  pause(){this.paused=true;}
  scrollIntoView(){this.scrolled=true;}
  scrollBy({top}){this.scrollTop+=top;}
}
const el=(tag,attrs={},kids=[],text='')=>new Element(tag,attrs,kids,text);
const marker=(text='Sponsored')=>el('span',{},[],text);
const video=()=>el('video');
const post=(id,label='',caption='',tag='article')=>{
  const header=el('header',{},[el('a',{href:'/reel/'+id+'/'},[],'Creator')]);
  if(label)header.appendChild(marker(label));
  return el(tag,{'data-post-id':id},[header,video(),el('p',{'data-testid':'caption'},[marker(caption)])]);
};
function fixture(pathname, kids, config={}) {
  const main=el('main',{},kids);
  main.overflowY='auto';
  const root=el('html',{},[el('head'),el('body',{},[main])]);
  const document={
    documentElement:root,head:root.children[0],body:root.children[1],
    scrollingElement:root,createElement:tag=>el(tag),
    querySelectorAll:s=>root.querySelectorAll(s),
    getElementById:id=>root.all().find(n=>n.id===id)||null,
    addEventListener:()=>{}
  };
  let timer=0;
  const location={pathname,href:'https://www.instagram.com'+pathname,origin:'https://www.instagram.com'};
  const window={innerWidth:390,innerHeight:720,setTimeout:()=>++timer,setInterval:()=>++timer,addEventListener:()=>{},scrollBy:({top})=>{root.scrollTop+=top;}};
  const sandbox={window,document,location,URL,Node:{DOCUMENT_POSITION_FOLLOWING:FOLLOWING},HTMLVideoElement:Element,MutationObserver:class{observe(){}},getComputedStyle:node=>({overflowY:node.overflowY}),Date,Math};
  vm.runInNewContext(source,sandbox);
  const api=window.__reelsBrowserV1;
  api.configure(config); api.scan();
  return {api,main,location};
}
let n=0;
function check(name,fn){fn();n++;console.log('PASS  '+name);}
check('Sponsored and Sponset cards hidden; normal item preserved',()=>{
  const a=post('1','Sponsored'), b=post('2','Sponset'), c=post('3');
  b.rect={top:720,bottom:1440,width:390,height:720,left:0,right:390};
  c.rect={top:1440,bottom:2160,width:390,height:720,left:0,right:390};
  const {api}=fixture('/reels/',[a,b,c]);
  assert(a.classes.has('rb-v1-reel-ad'));assert(b.classes.has('rb-v1-reel-ad'));assert(!c.classes.has('rb-v1-reel-ad'));
  assert.equal(api.report().count,2);assert(c.scrolled);assert.equal(api.report().skipCount,1);
});
check('Disabled filter has no effect',()=>{
  const a=post('1','Sponsored');const {api}=fixture('/reels/',[a],{enabled:false});
  assert.equal(api.report().count,0);assert(!a.classes.has('rb-v1-reel-ad'));
});
check('Toggling restores content and deduplicates counts',()=>{
  const a=post('1','Sponsored');const {api}=fixture('/reels/',[a]);
  api.configure({enabled:false});assert(!a.classes.has('rb-v1-reel-ad'));
  api.configure({enabled:true});assert(a.classes.has('rb-v1-reel-ad'));assert.equal(api.report().count,1);
});
check('Feed posts are collapsed, captions ignored',()=>{
  const a=post('1','Sponset'),b=post('2','','Sponsored');
  const {api}=fixture('/',[a,b]);assert(a.classes.has('rb-v1-feed-ad'));assert(!b.classes.has('rb-v1-feed-ad'));assert.equal(api.report().count,1);
});
check('Normal text containing a label is not classified',()=>{
  const a=post('1','Sponsored by friends','Sponsored');
  const {api}=fixture('/reels/',[a]);assert.equal(api.report().count,0);
});
check('Inserted ad is found and recycled old card is restored',()=>{
  const a=post('1','Sponsored');const {api,main}=fixture('/reels/',[a]);
  a.querySelector('span').remove();const b=post('2','Sponset');main.appendChild(b);
  api.scan();assert(!a.classes.has('rb-v1-reel-ad'));assert(b.classes.has('rb-v1-reel-ad'));assert.equal(api.report().count,2);
});
check('Counting the same linked post twice is prevented',()=>{
  const {api}=fixture('/reels/',[post('1','Sponset'),post('1','Sponsored')]);assert.equal(api.report().count,1);
});
check('Navigation hide menu independent from ad blocking',()=>{
  const nav=el('nav',{},[el('a',{href:'/explore/'}),el('a',{href:'/reels/'})]);
  const {api}=fixture('/reels/',[nav],{enabled:false,hideMenus:true});
  assert(nav.classes.has('rb-v1-distraction'));api.configure({enabled:false,hideMenus:false});assert(!nav.classes.has('rb-v1-distraction'));
});
check('Leaving feed restores cards; login page stays untouched',()=>{
  const a=post('1','Sponsored');const {api,location}=fixture('/reels/',[a]);
  location.pathname='/accounts/login/';api.scan();assert(!a.classes.has('rb-v1-reel-ad'));assert.equal(api.report().mode,'other');
});
check('Full-screen div fallback finds a Reel with one video',()=>{
  const a=post('1','Sponsored','','div'),b=post('2','','','div');
  const {api}=fixture('/reels/',[a,b]);assert(a.classes.has('rb-v1-reel-ad'));assert(!b.classes.has('rb-v1-reel-ad'));assert.equal(api.report().count,1);
});
check('KI filter is opt-in and works without ad filter',()=>{
  const a=post('1','KI-informasjon'), b=post('2','Sponsored');
  const {api}=fixture('/reels/',[a,b]);
  assert.equal(api.report().aiCount,0);assert(!a.classes.has('rb-v1-reel-ai'));
  api.configure({enabled:false,aiEnabled:true});
  assert(a.classes.has('rb-v1-reel-ai'));assert(!b.classes.has('rb-v1-reel-ad'));
  assert(api.report().aiMapped>=1);
});
check('KI feed filter reversible, caption discussion ignored',()=>{
  const a=post('1','AI info'),b=post('2','','AI info'),c=post('3','AI news');
  const {api}=fixture('/',[a,b,c],{aiEnabled:true,enabled:false});
  assert(a.classes.has('rb-v1-feed-ai'));assert(!b.classes.has('rb-v1-feed-ai'));assert(!c.classes.has('rb-v1-feed-ai'));
  api.configure({aiEnabled:false});assert(!a.classes.has('rb-v1-feed-ai'));
  api.configure({aiEnabled:true});assert(a.classes.has('rb-v1-feed-ai'));assert.equal(api.report().aiCount,1);
});
check('Dual-marked content is hidden by either active filter',()=>{
  const a=post('1','Sponsored');a.querySelector('header').appendChild(marker('Made with AI'));
  const {api}=fixture('/',[a],{aiEnabled:true});
  assert.equal(api.report().count,1);assert.equal(api.report().aiCount,1);assert.equal(api.report().hidden,1);
  api.configure({enabled:false});assert(!a.classes.has('rb-v1-feed-ad'));assert(a.classes.has('rb-v1-feed-ai'));
  api.configure({aiEnabled:false});assert(!a.classes.has('rb-v1-feed-ai'));
  api.configure({enabled:true});assert(a.classes.has('rb-v1-feed-ad'));
});
check('Exact Norwegian KI-innhold below account name after video',()=>{
  const badge=el('span',{},[],'KI-innhold');
  badge.rect={top:600,bottom:620,width:120,height:20,left:10,right:130};
  const card=el('article',{'data-post-id':'ki1'},[video(),el('div',{},[el('a',{href:'/creator/'},[],'Creator'),badge])]);
  const {api}=fixture('/reels/',[card,post('2')],{enabled:false,aiEnabled:true});
  assert(card.classes.has('rb-v1-reel-ai'));assert(api.report().aiMapped>=1);assert.equal(api.report().aiHidden,0);
});
check('Accessibility suffix and typographic dash normalized',()=>{
  const badge=el('span',{'aria-label':'KI–innhold. Finn ut mer'});
  const card=el('article',{'data-post-id':'ki1'},[video(),badge]);
  const {api}=fixture('/reels/',[card],{enabled:false,aiEnabled:true});
  assert(card.classes.has('rb-v1-reel-ai'));assert(api.report().aiMapped>=1);
});
check('Split inline KI-innhold label recognized',()=>{
  const badge=el('div',{},[el('span',{},[],'KI'),el('span',{},[],'–innhold')]);
  const card=el('article',{'data-post-id':'ki1'},[el('header',{},[badge]),video()]);
  const {api}=fixture('/',[card],{enabled:false,aiEnabled:true});
  assert(card.classes.has('rb-v1-feed-ai'));assert.equal(api.report().aiCount,1);
});
check('Unmapped visible KI badge requests native gesture rather than guessed screen-height scroll',()=>{
  const chip=el('span',{},[],'KI-innhold');
  chip.rect={top:620,bottom:642,width:100,height:22,left:30,right:130};
  const {api,main}=fixture('/reels/',[chip],{enabled:false,aiEnabled:true});
  assert.equal(api.report().aiMapped,0);assert.equal(api.report().aiFallbackAttempts,0);
  const token=api.report().aiSwipeRequest;assert(token>0);assert(api.claimAiSwipe(token));
  assert.equal(main.scrollTop,0);assert.equal(api.report().aiCount,0);
  chip.rect={top:-100,bottom:-78,width:100,height:22,left:30,right:130};
  api.scan();assert.equal(api.report().aiFallbackSuccess,1);assert.equal(api.report().aiCount,1);
});
check('Offscreen unmapped KI badge never causes a scroll',()=>{
  const chip=el('span',{},[],'KI-innhold');
  chip.rect={top:1340,bottom:1362,width:100,height:22,left:30,right:130};
  const {api,main}=fixture('/reels/',[chip],{enabled:false,aiEnabled:true});
  assert.equal(api.report().aiVisible,0);assert.equal(api.report().aiFallbackAttempts,0);assert.equal(main.scrollTop,0);
});
console.log(n+' mocked DOM checks passed.');
