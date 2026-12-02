// Unser Haushalt – Web-App für iPhone (Firebase)
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,sendEmailVerification,sendPasswordResetEmail,signOut} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {initializeFirestore,getFirestore,persistentLocalCache,persistentMultipleTabManager,collection,doc,setDoc,updateDoc,deleteDoc,onSnapshot,getDocs,query,where} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {firebaseConfig,SCAN_URL} from './config.js';

(function(){
const $=(s,r=document)=>r.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'});
const eur=c=>fmt.format((c||0)/100);
const MONTHS=['Jan','Feb','Mär','Apr','Mai','Jun','Jul','Aug','Sep','Okt','Nov','Dez'];
const MONTHS_L=['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
const CAT_GROUPS=[
  ['Wohnung',['Miete','Nebenkosten','Strom & Gas','Internet & Telefon','Rundfunkbeitrag','Versicherungen','Einrichtung & Reparaturen']],
  ['Haushalt',['Lebensmittel','Drogerie & Putzmittel']],
  ['Alltag & Freizeit',['Restaurant & Lieferdienst','Freizeit & Ausflüge','Mobilität','Geschenke','Sonstiges']],
  ['Persönlich',['Kleidung','Gesundheit','Sport & Hobby','Abos & Verträge','Bildung']]];
const CATS=CAT_GROUPS.flatMap(g=>g[1]);
const LEGACY_CAT={'Lebensmittel & Snacks':'Lebensmittel','Restaurant & Café':'Restaurant & Lieferdienst','Gesundheit & Drogerie':'Gesundheit','Haushalt':'Drogerie & Putzmittel','Miete & Nebenkosten':'Nebenkosten','Restaurant':'Restaurant & Lieferdienst','Freizeit':'Freizeit & Ausflüge','Transport':'Mobilität'};
const catOf=e=>LEGACY_CAT[e.category]||(CATS.includes(e.category)?e.category:'Sonstiges');
const groupOf=c=>CAT_GROUPS.find(g=>g[1].includes(c))?.[0]||'Alltag & Freizeit';
const catSelect=(id,sel)=>`<select class="inp" id="${id}">${CAT_GROUPS.map(([g,cs])=>`<optgroup label="${g}">${cs.map(c=>`<option ${c===sel?'selected':''}>${c}</option>`).join('')}</optgroup>`).join('')}</select>`;
const ymAdd=(ym,k)=>{const[y,m]=ym.split('-').map(Number);const t=y*12+m-1+k;return Math.floor(t/12)+'-'+String(t%12+1).padStart(2,'0')};
const ymLabel=ym=>{const[y,m]=ym.split('-');return MONTHS_L[+m-1]+' '+y};
const dim=ym=>{const[y,m]=ym.split('-').map(Number);return new Date(Date.UTC(y,m,0)).getUTCDate()};
const recDate=(r,ym)=>ym+'-'+String(Math.min(r.day||1,dim(ym))).padStart(2,'0');
const REC_EVERY={1:'monatlich',2:'alle 2 Monate',3:'alle 3 Monate',6:'alle 6 Monate',12:'alle 12 Monate'};
function recNext(r){let ym=r.bookedThrough?ymAdd(r.bookedThrough,r.every||1):r.start;return recDate(r,ym)}
const ROUTES=['kueche','ausgaben','putzplan','pinnwand'];
const ICON_X='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ICON_CHECK='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';

function ymd(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
const today=()=>ymd(new Date());
function dayNum(s){const p=s.split('-').map(Number);return Date.UTC(p[0],p[1]-1,p[2])/864e5}
function addDays(s,n){return new Date((dayNum(s)+n)*864e5).toISOString().slice(0,10)}
function parseEur(v){v=String(v??'').trim().replace(/\s|€/g,'');if(!v)return NaN;if(v.includes(','))v=v.replace(/\./g,'').replace(',','.');const n=Number(v);return Number.isFinite(n)?Math.round(n*100):NaN}
function centsToInput(c){return (c/100).toFixed(2).replace('.',',')}
function lsGet(k){try{return localStorage.getItem(k)}catch(e){return null}}
function lsSet(k,v){try{localStorage.setItem(k,v)}catch(e){}}

const S={kue:null,kueReady:false,kuePending:[],kueFotos:{},kueSub:lsGet('hh-kue')||'einkauf',phase:'loading',authMode:'login',email:null,db:null,meta:null,metaReady:false,shopping:[],expenses:[],chores:[],notes:[],recurring:[],expSub:lsGet('hh-sub')||'list',pinSub:lsGet('hh-pin')||'info',showDone:false,priv:[],privReady:false,privErr:null,privRec:[],privRecReady:false,privRecErr:null,mineMonth:null,mineFilter:lsGet('hh-minef')||'all',repMonth:null,me:lsGet('hh-me'),uid:null,ro:false,sample:null,img:null,slow:false,fail:null,ready:{},view:null};

const members=()=>S.meta?.members||[];
const mIdx=id=>Math.max(0,members().findIndex(m=>m.id===id));
const JOINT='joint';
const mName=id=>id===JOINT?'Gemeinschaftskonto':members().find(m=>m.id===id)?.name||'Jemand';
const ICON_BANK='<svg viewBox="0 0 24 24" width="60%" height="60%" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10l9-6 9 6"/><path d="M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18"/></svg>';
const av=(id,sm)=>{const n=mName(id);if(id===JOINT)return `<span class="av ${sm?'sm ':''}joint" title="${esc(n)}">${ICON_BANK}</span>`;return `<span class="av ${sm?'sm ':''}p${mIdx(id)%4}" title="${esc(n)}">${esc((n[0]||'?').toUpperCase())}</span>`};
const defaultPayer=()=>{const l=lsGet('hh-lastpayer');return l===JOINT||members().some(m=>m.id===l)?l:(S.me||members()[0]?.id)};

function toast(msg,ms){const t=$('#toast');t.textContent=msg;t.hidden=false;clearTimeout(toast._t);toast._t=setTimeout(()=>t.hidden=true,ms||3600)}
function failWrite(e){
  const c=e?.code;let m='Das hat nicht geklappt. Bitte noch einmal versuchen.';
  if(c==='permission-denied')m='Dafür fehlt die Berechtigung. Melde dich ab und wieder an.';
  else if(c==='resource-exhausted')m='Das kostenlose Tageslimit der Datenbank ist erreicht. Morgen geht es wieder.';
  else if(c==='unauthenticated')m='Du bist abgemeldet. Bitte melde dich erneut an.';
  toast(m);
}
async function save(fn){if(!S.db){toast('Keine Verbindung zum gemeinsamen Speicher.');return false}try{await fn();return true}catch(e){failWrite(e);return false}}

/* ---------- Routing ---------- */
function show(v){
  if(v==='einkauf'){v='kueche';S.kueSub='einkauf'}
  if(!ROUTES.includes(v))v='kueche';S.view=v;
  ROUTES.forEach(r=>{$('#v-'+r).hidden=!(r===v&&S.meta);document.querySelector(`[data-tab="${r}"]`).setAttribute('aria-current',r===v?'page':'false')});
}
addEventListener('hashchange',()=>show(location.hash.slice(1)));

/* ---------- Render ---------- */
function render(){
  const st=$('#status');
  if(S.fail){st.hidden=false;st.textContent=S.fail}
  else if(S.slow&&!S.metaReady){st.hidden=false;st.textContent='Die gemeinsamen Daten sind gerade nicht erreichbar. Prüfe die Verbindung, die Seite lädt dann von selbst.'}
  else if(S.phase==='loading'||(S.phase==='app'&&!S.meta)){st.hidden=false;st.textContent='Lädt …'}
  else st.hidden=true;

  ['noconfig','auth','verify','setup'].forEach(p=>$('#'+p).hidden=S.phase!==p);
  const hasMeta=S.phase==='app'&&!!S.meta;
  $('.tabs').hidden=!hasMeta;
  if(hasMeta){$('#hh-name').textContent=S.meta.name||'Unser Haushalt';$('#hh-sub').textContent=members().map(m=>m.name).join(' & ')}
  else{$('#hh-name').textContent='Unser Haushalt';$('#hh-sub').textContent='Einkauf, Ausgaben, Putzplan, Küche und Pinnwand'}
  // who am I
  if(hasMeta&&S.uid){const byUid=members().find(m=>m.uid===S.uid);if(byUid&&S.me!==byUid.id){S.me=byUid.id;lsSet('hh-me',S.me)}}
  if(S.me&&!members().some(m=>m.id===S.me))S.me=null;
  const pill=$('#me-pill');pill.hidden=!hasMeta;
  if(hasMeta)pill.innerHTML=S.me?`${av(S.me)}<span>${esc(mName(S.me))}</span>`:`<span class="av sm p3">?</span><small>Wer bist du?</small>`;
  const who=$('#who');who.hidden=!(hasMeta&&!S.me);
  if(!who.hidden)$('#who-btns').innerHTML=members().map(m=>`<button class="btn ghost" data-act="iam" data-id="${m.id}">${av(m.id)} ${esc(m.name)}</button>`).join('');
  show(S.view||location.hash.slice(1));
  if(!hasMeta)return;
  $('#rc-btn').hidden=!S.img;
  renderShop();renderExpenses();renderSub();renderChores();renderPin();renderKueche();
}

function renderSub(){
  if(S.expSub==='priv')S.expSub='mine';
  if(S.expSub==='rec')S.expSub='list';
  const s=['list','report','mine'].includes(S.expSub)?S.expSub:'list';
  document.querySelectorAll('[data-sub]').forEach(b=>b.setAttribute('aria-selected',b.dataset.sub===s?'true':'false'));
  $('#sub-list').hidden=s!=='list';$('#sub-report').hidden=s!=='report';$('#sub-mine').hidden=s!=='mine';
  if(s==='report')renderReport();if(s==='mine')renderMine();
}

/* ---------- Meine Ausgaben ----------
   Private entries are stored under users/{uid}/expenses and users/{uid}/recurring, outside the
   household. The database rules let only the signed-in owner read or write them, so the other
   household member never sees them. Shared expenses are shown here with the viewer's share. */
const ICON_LOCK='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const lockI=`<span class="lock-i">${ICON_LOCK}</span>`;
const otherNames=()=>{const o=S.me?members().filter(m=>m.id!==S.me).map(m=>m.name):[];return o.length===1?o[0]:'die anderen'};
/* An entry is private when you paid it yourself and it is split to you alone. Then it is
   stored in your own area and the other household member never sees it. */
const isOnlyMe=(r,payer)=>!!(S.me&&r&&!r.err&&!r.joint&&payer===S.me&&Object.keys(r.shares||{}).length===1&&r.shares[S.me]===r.cents);
const onlyMeRaw=()=>Object.fromEntries(members().map(m=>[m.id,m.id===S.me]));
const privNote=(id,what)=>`<div class="priv-badge" id="${id}" hidden>${ICON_LOCK}<span>Nur für dich: Du zahlst und nur du bist angehakt. ${esc(otherNames())} sieht ${what} nicht.</span></div>`;

/* my share of a shared expense, split by category (items of a receipt keep their own category) */
function myShareCats(e){
  const amt=e.shares?.[S.me]||0,out={};if(!amt)return out;
  if(Array.isArray(e.items)&&e.items.length){
    const parts=members().filter(m=>e.raw?.parts?.[m.id]!==false).map(m=>m.id);
    const raw={};let tot=0;
    e.items.forEach(it=>{const c=it.cents||0;let v=0;
      if(it.for===S.me)v=c;else if((!it.for||it.for==='all')&&parts.includes(S.me))v=c/parts.length;
      if(v){const k=catOf(it);raw[k]=(raw[k]||0)+v;tot+=v}});
    if(tot){let acc=0,big=null;for(const k in raw){out[k]=Math.round(raw[k]*amt/tot);acc+=out[k];if(!big||out[k]>out[big])big=k}if(big)out[big]+=amt-acc;return out}
  }
  out[catOf(e)]=amt;return out;
}
function privCats(e){
  const out={};
  if(Array.isArray(e.items)&&e.items.length)e.items.forEach(it=>{const k=catOf(it);out[k]=(out[k]||0)+(it.cents||0)});
  else out[catOf(e)]=e.cents||0;
  return out;
}
function myRows(ym){
  const rows=[];
  if(S.me)for(const e of S.expenses){if(e.kind==='payment'||!(e.date||'').startsWith(ym))continue;const amt=e.shares?.[S.me]||0;if(amt)rows.push({kind:'shared',e,amt,cats:myShareCats(e)})}
  for(const e of S.priv){if(!(e.date||'').startsWith(ym))continue;rows.push({kind:'priv',e,amt:e.cents||0,cats:privCats(e)})}
  return rows;
}
function renderMine(){
  const root=$('#sub-mine');
  const f=['all','shared','priv'].includes(S.mineFilter)?S.mineFilter:'all';
  const cur=today().slice(0,7),ym=S.mineMonth||cur;
  const pick=rows=>rows.filter(r=>f==='all'||r.kind===f);
  const rows=pick(myRows(ym)).sort((a,b)=>(b.e.date||'').localeCompare(a.e.date||'')||(b.e.at||0)-(a.e.at||0));
  const sum=rs=>rs.reduce((s,r)=>s+r.amt,0);
  const total=sum(rows),sharedT=sum(rows.filter(r=>r.kind==='shared')),privT=sum(rows.filter(r=>r.kind==='priv'));
  const sharedAll=S.expenses.filter(e=>e.kind!=='payment'&&(e.date||'').startsWith(ym)).reduce((s,e)=>s+(e.cents||0),0);
  const prev=sum(pick(myRows(ymAdd(ym,-1))));const dPct=prev?Math.round((total-prev)/prev*100):null;
  const byCat={};rows.forEach(r=>{for(const[k,v]of Object.entries(r.cats))byCat[k]=(byCat[k]||0)+v});
  for(const k in byCat)if(byCat[k]<=0)delete byCat[k];
  const max=Math.max(1,...Object.values(byCat));
  const groups=CAT_GROUPS.map(([g,cs])=>{const rs=cs.filter(c=>byCat[c]).sort((a,b)=>byCat[b]-byCat[a]);return{g,rs,sum:rs.reduce((s,c)=>s+byCat[c],0)}}).filter(x=>x.rs.length);
  const entries=rows.filter(r=>!r.e.recId);
  const recRows=[];
  if(f!=='priv'&&S.me)for(const r of S.recurring){const inst=S.expenses.find(e=>e.recId===r.id&&(e.date||'').startsWith(ym));
    if(!inst&&ym!==cur)continue;const amt=(inst?inst.shares?.[S.me]:r.shares?.[S.me])||0;if(amt)recRows.push({p:false,r,inst,amt})}
  if(f!=='shared')for(const r of S.privRec){const inst=S.priv.find(e=>e.recId===r.id&&(e.date||'').startsWith(ym));
    if(!inst&&ym!==cur)continue;recRows.push({p:true,r,inst,amt:inst?inst.cents:r.cents})}
  recRows.sort((a,b)=>(a.r.active===false)-(b.r.active===false)||b.amt-a.amt);
  const fixMonthly=recRows.filter(x=>x.r.active!==false).reduce((s,x)=>s+((x.p?x.r.cents:(x.r.shares?.[S.me]||0))/(x.r.every||1)),0);
  const months=Array.from({length:6},(_,i)=>ymAdd(ym,i-5)).map(k=>{const rs=pick(myRows(k));return{k,t:sum(rs),p:sum(rs.filter(r=>r.kind==='priv'))}});
  const tmax=Math.max(1,...months.map(x=>x.t));
  const label={all:'Alle meine Ausgaben',shared:'Mein Anteil an gemeinsamen Ausgaben',priv:'Nur für mich'}[f];
  let warn='';
  if(S.privErr)warn=`<div class="banner">${S.privErr==='permission-denied'?'Private Einträge sind noch gesperrt. Veröffentliche die aktuelle firestore.rules in Firebase unter Firestore Database → Regeln.':'Private Einträge konnten nicht geladen werden. Öffne die App neu.'}</div>`;
  else if(!S.me&&f!=='priv')warn=`<div class="banner">Tippe oben rechts auf „Wer bist du?“, damit die App deinen Anteil an den gemeinsamen Ausgaben kennt.</div>`;
  root.innerHTML=`
  <div class="seg subtabs" role="tablist" aria-label="Filter">${[['all','Alle meine'],['shared','Gemeinsam'],['priv',lockI+'Nur ich']].map(([k,l])=>`<button role="tab" data-mine="${k}" aria-selected="${k===f}">${l}</button>`).join('')}</div>
  ${warn}
  <div class="monthnav"><button class="iconbtn" data-act="mine-prev" aria-label="Vorheriger Monat"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg></button>
    <h2>${ymLabel(ym)}</h2>
    <button class="iconbtn" data-act="mine-next" aria-label="Nächster Monat" ${ym>=cur?'disabled style="opacity:.3"':''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M9 5l7 7-7 7"/></svg></button></div>
  <div class="balance"><span class="eyebrow" style="color:inherit;opacity:.8">${label}</span><div class="big num">${eur(total)}</div>
    <div class="sub num">${f==='all'?`davon mein Anteil an gemeinsamen Ausgaben ${eur(sharedT)} · nur für mich ${eur(privT)}`:f==='shared'?`Gemeinsame Ausgaben insgesamt ${eur(sharedAll)} · ${rows.length} ${rows.length===1?'Eintrag':'Einträge'}`:`${rows.length} ${rows.length===1?'Eintrag':'Einträge'}`}${dPct==null?'':` · ${dPct>0?'+':''}${dPct} % ggü. Vormonat`}</div></div>
  ${rows.length?`<div class="sec-h"><h2>Nach Kategorie</h2></div>
  <div class="card">${groups.map(g=>`<div class="grp"><div class="grp-h"><span>${g.g}</span><span class="num">${eur(g.sum)}</span></div>${g.rs.map(c=>`<div class="catrow"><span>${esc(c)}</span><span class="num">${eur(byCat[c])}<span class="pct">${total?Math.round(byCat[c]/total*100):0} %</span></span><span class="bar"><i style="width:${(byCat[c]/max*100).toFixed(1)}%"></i></span></div>`).join('')}</div>`).join('')}</div>
  <div class="sec-h"><h2>Einträge</h2></div>
  ${entries.length?`<div class="card"><ul class="list">${entries.map(r=>{const e=r.e,d=(e.date||'--').split('-');
    const sub=r.kind==='priv'?`${lockI}Nur ich · ${e.items?.length?`Bon mit ${e.items.length} ${e.items.length===1?"Position":"Positionen"}`:esc(catOf(e))}${e.note?' · '+esc(e.note):''}`
      :`Gemeinsam · dein Anteil von ${eur(e.cents)}`;
    return `<li><button class="exp" data-act="${r.kind==='priv'?'mine-edit':'expense-edit'}" data-id="${e.id}">
    <span class="date"><b class="num">${+d[2]||''}</b><span>${d[1]?MONTHS[+d[1]-1]:''}</span></span>
    <span class="mid"><span class="t">${esc(e.title)}</span><br><span class="s">${sub}</span></span>
    <span class="amt"><b class="num">${eur(r.amt)}</b></span></button></li>`}).join('')}</ul></div>`:`<p class="hint" style="margin:0">Keine weiteren Einträge in diesem Monat.</p>`}`
  :`<div class="card empty"><strong>Keine Einträge im ${MONTHS_L[+ym.slice(5)-1]}</strong><span>Gemeinsame Ausgaben erscheinen hier mit deinem Anteil, private mit dem vollen Betrag. Erfassen kannst du sie unter Übersicht.</span></div>`}
  <div class="sec-h"><h2>Daueraufträge</h2>${recRows.length?`<span class="meta num">${eur(Math.round(fixMonthly))} pro Monat</span>`:''}</div>
  ${recRows.length?`<div class="card"><ul class="list">${recRows.map(x=>{const r=x.r;
    const st=x.inst?`gebucht am ${+x.inst.date.slice(8)}. ${MONTHS[+x.inst.date.slice(5,7)-1]}`:r.active===false?'pausiert':`nächste: ${fmtDate(recNext(r)).replace(/ \d{4}$/,'')}`;
    return `<li><button class="exp" data-act="rec-edit" data-id="${r.id}" data-priv="${x.p?1:''}">
    <span class="mid"><span class="t">${esc(r.title)}</span><br><span class="s">${x.p?lockI+'Nur ich':`Gemeinsam · dein Anteil von ${eur(r.cents)}`} · ${REC_EVERY[r.every||1]} am ${r.day||1}.</span></span>
    <span class="amt"><b class="num">${eur(x.amt)}</b><span class="${x.inst?'pos':r.active===false?'mut':'mut'} num">${st}</span></span></button></li>`}).join('')}</ul></div>`
  :`<p class="hint" style="margin:0">Keine Daueraufträge. Anlegen kannst du sie unter Übersicht.</p>`}
  <div class="sec-h"><h2>Letzte 6 Monate</h2>${f==='all'?`<span class="legend"><span>Nur ich</span><span class="v">Gemeinsam</span></span>`:''}</div>
  <div class="card pad"><div class="trend">${months.map(x=>`<div class="col ${x.k===ym?'cur':''}" title="${ymLabel(x.k)}: ${eur(x.t)}"><small class="num">${x.t?Math.round(x.t/100)+' €':''}</small><div class="b" style="height:${Math.max(x.t?3:0,x.t/tmax*82).toFixed(1)}%"><i style="height:${f==='shared'?0:f==='priv'?100:(x.t?(x.p/x.t*100).toFixed(1):0)}%"></i></div><small>${MONTHS[+x.k.slice(5)-1]}</small></div>`).join('')}</div></div>`;
}

function monthData(ym){
  const ex=S.expenses.filter(e=>e.kind!=='payment'&&(e.date||'').startsWith(ym));
  const total=ex.reduce((s,e)=>s+e.cents,0),fixed=ex.filter(e=>e.recId).reduce((s,e)=>s+e.cents,0);
  return{ex,total,fixed};
}
function renderReport(){
  if(!S.ready.expenses){$('#sub-report').innerHTML=loadingOr('expenses','');return}
  const cur=today().slice(0,7);const ym=S.repMonth||cur;
  const {ex,total,fixed}=monthData(ym),prev=monthData(ymAdd(ym,-1));
  const dPct=prev.total?Math.round((total-prev.total)/prev.total*100):null;
  // categories grouped
  const byCat={};const addC=(c,v)=>{byCat[c]=byCat[c]||{c:0,n:0};byCat[c].c+=v;byCat[c].n++};
  ex.forEach(e=>{if(Array.isArray(e.items)&&e.items.length)e.items.forEach(it=>addC(CATS.includes(it.category)?it.category:'Sonstiges',it.cents||0));else addC(catOf(e),e.cents)});
  for(const k in byCat)if(byCat[k].c<=0)delete byCat[k];
  const max=Math.max(1,...Object.values(byCat).map(x=>x.c));
  const groups=CAT_GROUPS.map(([g,cs])=>{const rows=cs.filter(c=>byCat[c]).sort((a,b)=>byCat[b].c-byCat[a].c);return{g,rows,sum:rows.reduce((s,c)=>s+byCat[c].c,0)}}).filter(x=>x.rows.length);
  const flat=g=>g.rows.map(c=>`<div class="catrow"><span>${esc(c)} <span class="pct num">${byCat[c].n}×</span></span><span class="num">${eur(byCat[c].c)}<span class="pct">${total?Math.round(byCat[c].c/total*100):0} %</span></span><span class="bar"><i style="width:${(byCat[c].c/max*100).toFixed(1)}%"></i></span></div>`).join('');
  // per person
  const ms=members();
  const per=ms.map(m=>{const paid=ex.filter(e=>e.payer===m.id).reduce((s,e)=>s+e.cents,0);const share=ex.reduce((s,e)=>s+(e.shares?.[m.id]||0),0);
    const viaJoint=ex.filter(e=>e.payer===JOINT).reduce((s,e)=>s+(Object.fromEntries(paidBy(e))[m.id]||0),0);return{m,paid,share,diff:paid+viaJoint-share}});
  const jointPaid=ex.filter(e=>e.payer===JOINT).reduce((s,e)=>s+e.cents,0);
  // 6-month trend
  const months=Array.from({length:6},(_,i)=>ymAdd(ym,i-5)).map(k=>({k,...monthData(k)}));
  const tmax=Math.max(1,...months.map(x=>x.total));
  const fixedList=ex.filter(e=>e.recId).sort((a,b)=>b.cents-a.cents);
  $('#sub-report').innerHTML=`
  <div class="monthnav"><button class="iconbtn" data-act="rep-prev" aria-label="Vorheriger Monat"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg></button>
    <h2>${ymLabel(ym)}</h2>
    <button class="iconbtn" data-act="rep-next" aria-label="Nächster Monat" ${ym>=cur?'disabled style="opacity:.3"':''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M9 5l7 7-7 7"/></svg></button></div>
  <div class="kpis">
    <div class="card stat"><div class="eyebrow">Ausgaben gesamt</div><div class="v num">${eur(total)}</div>${dPct==null?'':`<div class="delta num ${dPct>0?'neg':dPct<0?'pos':'mut'}">${dPct>0?'+':''}${dPct} % ggü. ${MONTHS_L[+ymAdd(ym,-1).slice(5)-1]}</div>`}</div>
    <div class="card stat"><div class="eyebrow">Fixkosten</div><div class="v num">${eur(fixed)}</div><div class="delta mut">aus Daueraufträgen</div></div>
    <div class="card stat"><div class="eyebrow">Variabel</div><div class="v num">${eur(total-fixed)}</div><div class="delta mut">${ex.filter(e=>!e.recId).length} Ausgaben</div></div>
  </div>
  ${ex.length?`
  <div class="sec-h"><h2>Nach Kategorie</h2></div>
  <div class="card">${groups.map(g=>`<div class="grp"><div class="grp-h"><span>${g.g}</span><span class="num">${eur(g.sum)}</span></div>${flat(g)}</div>`).join('')}</div>
  <div class="sec-h"><h2>Wer hat was getragen</h2></div>
  <div class="card" style="overflow-x:auto"><table class="tbl num"><thead><tr><th>Person</th><th>Bezahlt</th><th>Anteil</th><th>Saldo</th></tr></thead><tbody>
    ${per.map(x=>`<tr><td>${av(x.m.id,true)} ${esc(x.m.name)}</td><td>${eur(x.paid)}</td><td>${eur(x.share)}</td><td class="${x.diff>0?'pos':x.diff<0?'neg':'mut'}">${x.diff>0?'+':''}${eur(x.diff)}</td></tr>`).join('')}
    ${jointPaid?`<tr><td>${av(JOINT,true)} Gemeinschaftskonto</td><td>${eur(jointPaid)}</td><td class="mut">–</td><td class="mut">–</td></tr>`:''}
  </tbody></table></div>
  ${jointPaid?`<p class="hint" style="margin:0">„Anteil“ enthält auch Ausgaben vom Gemeinschaftskonto. Im Saldo zählen sie für alle gleich und gleichen sich dadurch aus.</p>`:''}
  ${fixedList.length?`<div class="sec-h"><h2>Fixkosten im ${MONTHS_L[+ym.slice(5)-1]}</h2></div><div class="card"><ul class="list">${fixedList.map(e=>`<li><button class="exp" data-act="expense-edit" data-id="${e.id}"><span class="mid"><span class="t">${esc(e.title)}</span><br><span class="s">${esc(catOf(e))} · ${fmtDate(e.date)}</span></span><span class="amt"><b class="num">${eur(e.cents)}</b></span></button></li>`).join('')}</ul></div>`:''}`
  :`<div class="card empty"><strong>Keine Ausgaben im ${MONTHS_L[+ym.slice(5)-1]}</strong><span>Sobald ihr Ausgaben eintragt oder ein Dauerauftrag fällig wird, erscheint hier die Auswertung.</span></div>`}
  <div class="sec-h"><h2>Letzte 6 Monate</h2><span class="legend"><span>Fix</span><span class="v">Variabel</span></span></div>
  <div class="card pad"><div class="trend">${months.map(x=>`<div class="col ${x.k===ym?'cur':''}" title="${ymLabel(x.k)}: ${eur(x.total)}"><small class="num">${x.total?Math.round(x.total/100)+' €':''}</small><div class="b" style="height:${Math.max(x.total?3:0,x.total/tmax*82).toFixed(1)}%"><i style="height:${x.total?(x.fixed/x.total*100).toFixed(1):0}%"></i></div><small>${MONTHS[+x.k.slice(5)-1]}</small></div>`).join('')}</div></div>`;
}

function loadingOr(key,html){return S.ready[key]?html:`<div class="card empty"><span>Lädt …</span></div>`}

function renderShop(){
  const open=S.shopping.filter(i=>!i.done).sort((a,b)=>(a.at||0)-(b.at||0));
  const done=S.shopping.filter(i=>i.done).sort((a,b)=>(b.doneAt||0)-(a.doneAt||0));
  const d=$('#dot-shop');d.hidden=!open.length;d.textContent=open.length;
  const row=i=>`<li class="item ${i.done?'done':''}">
    <button class="check w" data-act="toggle" data-id="${i.id}" aria-label="${i.done?'Zurück auf die Liste':'Abhaken'}">${ICON_CHECK}</button>
    <span class="name">${esc(i.name)}${(()=>{const e=(S.kue?.shopping?.extras||[]).find(x=>x&&x.app===i.id);return e&&!i.done?`<span class="sub">${e.picnic?'Picnic: '+esc(e.picnic):'kommt in den Picnic-Einkauf'}</span>`:''})()}</span>
    ${i.qty?`<span class="chip">${esc(i.qty)}</span>`:''}
    ${i.by?av(i.by,true):''}
    <button class="iconbtn w" data-act="del-item" data-id="${i.id}" aria-label="Löschen">${ICON_X}</button></li>`;
  let html='';
  if(!open.length&&!done.length){
    html=`<div class="card empty"><strong>Die Liste ist leer</strong><span>Tippe oben einen Artikel ein oder lade eine ganze Liste hoch, als Text, Datei oder Foto.</span></div>`;
  }else{
    html=`<div class="card">${open.length?`<ul class="list">${open.map(row).join('')}</ul>`:`<div class="empty"><span>Alles im Wagen.</span></div>`}
    ${done.length?`<div class="cartbar"><span class="eyebrow">Im Wagen · ${done.length}</span><span class="row-actions w"><button class="btn ghost sm" data-act="clear-done">Entfernen</button><button class="btn lemon sm" data-act="finish">Abschließen & Ausgabe erfassen</button></span></div><ul class="list">${done.map(row).join('')}</ul>`:''}</div>`;
  }
  $('#shop-list').innerHTML=kueShopHtml()+loadingOr('shopping',html);
}
/* Einkauf: Artikel aus der Wochenküche (fürs Essen) – gleiche Liste, Picnic-Bestellung macht Jesco */
function kueShopHtml(){
  const k=S.kue;if(!k||!k.shopping)return'';
  const rows=k.shopping.rows||[];if(!rows.length&&!k.bought)return'';
  if(k.shopping.cartAt){const d=new Date(k.shopping.cartAt);
    return `<div class="kshop-h"><span class="eyebrow">Fürs Essen · aus der Wochenküche</span></div><div class="card" style="margin-bottom:14px"><div class="empty"><strong>Liegt im Picnic-Warenkorb</strong><span>${rows.length} Artikel · ${fmt.format(k.shopping.total||0)} · seit ${d.toLocaleDateString('de-DE',{weekday:'short',day:'numeric',month:'short'})}, ${d.toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'})}</span></div></div>
    <div class="kshop-h"><span class="eyebrow">Eigene Artikel</span></div>`}
  const ov=kueOverlay()||{check:{}};
  const isOn=r=>r.id in ov.check?ov.check[r.id]:!!r.checked;
  const open=rows.filter(r=>!isOn(r)),done=rows.filter(isOn);
  const row=r=>{const on=isOn(r);return `<li class="item ${on?'done':''}">
    <button class="check w" data-act="kue-check" data-id="${esc(r.id)}" data-v="${on?0:1}" aria-label="${on?'Zurück auf die Liste':'Abhaken'}">${ICON_CHECK}</button>
    <span class="name">${esc(r.name)}${r.products?`<span class="sub">${esc(r.products)}</span>`:''}</span><span class="chip">${esc(r.qty)}</span></li>`};
  const groups={};for(const r of open){const g=r.staple?'Grundvorrat':r.aisle||'Sonstiges';(groups[g]=groups[g]||[]).push(r)}
  return `<div class="kshop-h"><span class="eyebrow">Fürs Essen · aus der Wochenküche</span><small class="num">${fmt.format(k.shopping.total||0)}${k.bought?' · bestellt':''}</small></div>
  <div class="card" style="margin-bottom:14px">${open.length?Object.entries(groups).map(([g,rs])=>`<div class="cartbar" style="border-top:0;padding:10px 14px 4px"><span class="eyebrow">${esc(g)}</span></div><ul class="list">${rs.map(row).join('')}</ul>`).join(''):`<div class="empty"><span>${k.bought?'Bei Picnic bestellt.':'Alles abgehakt.'}</span></div>`}
  ${done.length?`<div class="cartbar"><span class="eyebrow">Abgehakt · ${done.length}</span></div><ul class="list">${done.map(row).join('')}</ul>`:''}
  <div class="cartbar" style="color:var(--muted);font-size:12px">Den Picnic-Warenkorb füllt Jesco aus der Wochenküche – eure eigenen Artikel unten kommen dabei mit.</div></div>
  <div class="kshop-h"><span class="eyebrow">Eigene Artikel</span></div>`;
}

/* Who funded an expense. The joint account counts as paid by all members in equal parts,
   so a joint expense split equally nets to zero, and only items bought for one person create a debt. */
function evenSplit(cents,ids){const k=ids.length,o={};ids.forEach((id,i)=>o[id]=Math.round(cents*(i+1)/k)-Math.round(cents*i/k));return o}
function paidBy(e){
  if(e.payer!==JOINT)return [[e.payer,e.cents||0]];
  const ids=members().map(m=>m.id);return ids.length?Object.entries(evenSplit(e.cents||0,ids)):[];
}
function balances(){
  const b={};members().forEach(m=>b[m.id]=0);
  for(const e of S.expenses){paidBy(e).forEach(([k,v])=>b[k]=(b[k]||0)+v);for(const[k,v]of Object.entries(e.shares||{}))b[k]=(b[k]||0)-v}
  return b;
}
/* Minimum number of transfers: split people into as many groups as possible that
   balance to zero on their own; each group of k people then needs exactly k-1 transfers.
   Exact via subset DP for up to 16 people with an open balance, greedy beyond that. */
function transfers(b){
  const P=Object.entries(b).filter(([,v])=>v!==0);const n=P.length;
  if(n<2)return[];
  if(n>16)return greedyTransfers(Object.fromEntries(P));
  const N=1<<n,sum=new Float64Array(N),dp=new Int8Array(N),from=new Int8Array(N);
  for(let m=1;m<N;m++){const lo=31-Math.clz32(m&-m);sum[m]=sum[m&(m-1)]+P[lo][1];
    let best=-1,bi=0;for(let i=0;i<n;i++)if(m>>i&1){const v=dp[m^(1<<i)];if(v>best){best=v;bi=i}}
    dp[m]=best+(sum[m]===0?1:0);from[m]=bi}
  const groups=[];let cur=[],m=N-1;
  while(m){const i=from[m];cur.push(P[i]);m^=1<<i;if(sum[m]===0){groups.push(cur);cur=[]}}
  if(cur.length)groups.push(cur);
  return groups.flatMap(g=>greedyTransfers(Object.fromEntries(g)));
}
function greedyTransfers(b){
  const cr=[],db=[];for(const[k,v]of Object.entries(b)){if(v>0)cr.push([k,v]);else if(v<0)db.push([k,-v])}
  cr.sort((a,b)=>b[1]-a[1]);db.sort((a,b)=>b[1]-a[1]);const out=[];let i=0,j=0;
  while(i<db.length&&j<cr.length){const x=Math.min(db[i][1],cr[j][1]);if(x>0)out.push({from:db[i][0],to:cr[j][0],c:x});db[i][1]-=x;cr[j][1]-=x;if(!db[i][1])i++;if(!cr[j][1])j++}
  return out;
}
function renderExpenses(){
  const b=balances(),xs=transfers(b);
  let head;
  if(!xs.length){head=`<div class="balance"><span class="eyebrow" style="color:inherit;opacity:.8">Kontostand</span><div class="big">Alles ausgeglichen</div><div class="sub">Niemand schuldet jemandem etwas.</div></div>`}
  else{
    const mine=S.me?b[S.me]||0:null;
    const big=mine==null?eur(xs.reduce((s,x)=>s+x.c,0))+' offen':mine>0?'Du bekommst '+eur(mine):mine<0?'Du schuldest '+eur(-mine):'Du bist ausgeglichen';
    head=`<div class="balance"><span class="eyebrow" style="color:inherit;opacity:.8">Kontostand</span><div class="big num">${big}</div>
    ${xs.map(x=>`<div class="xfer"><span class="txt num">${esc(mName(x.from))} → ${esc(mName(x.to))}: ${eur(x.c)}</span><button class="btn sm w" data-act="settle" data-from="${x.from}" data-to="${x.to}" data-c="${x.c}">Ausgleichen</button></div>`).join('')}</div>`;
  }
  $('#bal').innerHTML=loadingOr('expenses',head);

  const ym=today().slice(0,7);
  const thisM=S.expenses.filter(e=>e.kind!=='payment'&&(e.date||'').startsWith(ym));
  const total=thisM.reduce((s,e)=>s+e.cents,0);
  const myShare=S.me?thisM.reduce((s,e)=>s+(e.shares?.[S.me]||0),0):null;
  const myPaid=S.me?thisM.filter(e=>e.payer===S.me).reduce((s,e)=>s+e.cents,0):null;
  const mName0=MONTHS_L[new Date().getMonth()];
  $('#stats').innerHTML=S.ready.expenses?`<div class="stats">
    <div class="card stat"><div class="eyebrow">${mName0} gesamt</div><div class="v num">${eur(total)}</div></div>
    <div class="card stat"><div class="eyebrow">Dein Anteil</div><div class="v num">${myShare==null?'–':eur(myShare)}</div></div>
    <div class="card stat"><div class="eyebrow">Von dir bezahlt</div><div class="v num">${myPaid==null?'–':eur(myPaid)}</div></div></div>`:'';

  const sorted=[...S.expenses].sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.at||0)-(a.at||0));
  if(!sorted.length){$('#exp-list').innerHTML=S.ready.expenses?`<div class="card empty"><strong>Noch keine Ausgaben</strong><span>Trag ein, wer was bezahlt hat. Die App rechnet aus, wer wem wie viel schuldet.</span></div>`:'';return}
  const groups={};sorted.forEach(e=>{const k=(e.date||'').slice(0,7);(groups[k]=groups[k]||[]).push(e)});
  let html='';
  for(const[k,list]of Object.entries(groups)){
    const [y,m]=k.split('-');const sum=list.filter(e=>e.kind!=='payment').reduce((s,e)=>s+e.cents,0);
    html+=`<div class="month-h"><span>${MONTHS_L[+m-1]} ${y}</span><span class="num">${eur(sum)}</span></div><div class="card"><ul class="list">`;
    for(const e of list){
      const d=e.date?e.date.split('-'):['','',''];
      let sub,impact='';
      if(e.kind==='payment'){const to=Object.keys(e.shares||{})[0];sub=`${esc(mName(e.payer))} hat ${esc(mName(to))} bezahlt`;
        if(S.me===e.payer)impact=`<span class="mut">von dir</span>`;else if(S.me===to)impact=`<span class="mut">an dich</span>`;}
      else{sub=`${e.payer===JOINT?'Vom Gemeinschaftskonto':esc(mName(e.payer))+' hat bezahlt'} · ${e.items?.length?`Bon mit ${e.items.length} ${e.items.length===1?"Position":"Positionen"}`:esc(catOf(e))}${e.recId?' · Dauerauftrag':''}`;
        const myNet=S.me?(Object.fromEntries(paidBy(e))[S.me]||0)-(e.shares?.[S.me]||0):0;
        if(e.payer===JOINT&&!myNet)impact=`<span class="chip acc">gemeinsam</span>`;
        else if(S.me){const net=myNet;
          impact=net>0?`<span class="pos num">du bekommst ${eur(net)}</span>`:net<0?`<span class="neg num">du schuldest ${eur(-net)}</span>`:`<span class="mut">nicht beteiligt</span>`;}}
      html+=`<li><button class="exp" data-act="${e.kind==='payment'?'settle-edit':'expense-edit'}" data-id="${e.id}">
        <span class="date"><b class="num">${+d[2]||''}</b><span>${d[1]?MONTHS[+d[1]-1]:''}</span></span>
        <span class="mid"><span class="t">${e.kind==='payment'?'Ausgleichszahlung':esc(e.title)}</span><br><span class="s">${sub}</span></span>
        <span class="amt"><b class="num">${eur(e.cents)}</b>${impact}</span></button></li>`;
    }
    html+=`</ul></div>`;
  }
  $('#exp-list').innerHTML=html;
}

function choreState(c){
  if(!c.last)return{diff:-1e6,label:'noch nie erledigt',cls:'warn'};
  const diff=dayNum(addDays(c.last,c.every||7))-dayNum(today());
  if(diff<0)return{diff,label:`${-diff} ${-diff===1?'Tag':'Tage'} überfällig`,cls:'bad'};
  if(diff===0)return{diff,label:'heute fällig',cls:'warn'};
  if(diff===1)return{diff,label:'morgen fällig',cls:'ok'};
  return{diff,label:`in ${diff} Tagen`,cls:'ok'};
}
const EVERY_NAMED={1:'täglich',2:'jeden 2. Tag',7:'wöchentlich',14:'alle 2 Wochen',30:'monatlich',365:'alle 12 Monate'};
const monthsOf=n=>Math.round(n/30*10)/10;
const deNum=x=>String(x).replace('.',',');
const everyLabel=n=>EVERY_NAMED[n]||(n>30?`alle ${deNum(monthsOf(n))} Monate`:n%7===0?`alle ${n/7} Wochen`:`alle ${n} Tage`);
const EVERY_PRESETS=[1,2,3,4,5,7,10,14,21,30,45,60,90,180,365];
function renderChores(){
  const list=S.chores.map(c=>({c,s:choreState(c)})).sort((a,b)=>a.s.diff-b.s.diff);
  const due=list.filter(x=>x.s.cls!=='ok').length;const d=$('#dot-chore');d.hidden=!due;d.textContent=due;
  const ym=today().slice(0,7);const pts={};members().forEach(m=>pts[m.id]=0);
  S.chores.forEach(c=>(c.log||[]).forEach(l=>{if((l.d||'').startsWith(ym))pts[l.m]=(pts[l.m]||0)+(l.p||c.points||1)}));
  $('#board').innerHTML=S.ready.chores&&S.chores.length?`<span class="eyebrow">Punkte im ${MONTHS_L[new Date().getMonth()]}</span><div class="board" style="margin-top:6px">${members().map(m=>`<div class="who">${av(m.id)}${esc(m.name)} <b class="num">${pts[m.id]||0}</b></div>`).join('')}</div>`:'';
  if(!list.length){$('#chore-list').innerHTML=loadingOr('chores',`<div class="card empty"><strong>Noch kein Putzplan</strong><span>Leg Aufgaben wie „Bad putzen“ oder „Müll rausbringen“ an. Wer sie erledigt, bekommt Punkte, und die Zuständigkeit wechselt automatisch.</span><button class="btn primary w" data-act="chore-new" style="margin-top:6px">Erste Aufgabe anlegen</button></div>`);return}
  $('#chore-list').innerHTML=`<div class="card"><ul class="list">${list.map(({c,s})=>`<li><div class="chore">
    <span class="stripe ${s.cls}"></span>
    <button class="mid" data-act="chore-edit" data-id="${c.id}" style="border:0;background:transparent;text-align:left;padding:0">
      <span class="t">${esc(c.title)}</span>
      <span class="s"><span class="chip ${s.cls}">${s.label}</span><span>${everyLabel(c.every||7)}</span><span>· ${c.points||1} P.</span>${c.assignee?`<span>· dran: </span>${av(c.assignee,true)}<span>${esc(mName(c.assignee))}</span>`:''}</span>
    </button>
    <button class="btn sm primary w" data-act="chore-done" data-id="${c.id}">Erledigt</button></div></li>`).join('')}</ul></div>`;
}

/* ---------- Küche: Stand aus der Wochenküche (nur lesen) ----------
   Die Wochenküche (in Jescos Claude) schreibt ihren Stand nach kueche/stand. Gekocht-Haken und
   Vorratsänderungen landen als Auftrag in kuecheAenderungen; die Wochenküche übernimmt sie beim nächsten Öffnen.
   Den Picnic-Warenkorb kann nur die Wochenküche füllen – von hier aus geht das bewusst nicht. */
const KUE_SUBS=['einkauf','woche','vorrat','rezepte'];
function kueOverlay(){
  const k=S.kue;if(!k)return null;
  const p=S.kuePending.filter(c=>(c.at||0)>(k.updated||0)-60000);   // was die Wochenküche noch nicht übernommen hat
  const cooked={},inv={},invdel=new Set(),check={},wish={},recipes=[],invadd=[],imports=[];let plan=null;
  for(const c of p.sort((a,b)=>(a.at||0)-(b.at||0))){if(c.type==='cooked')cooked[c.unit]=!!c.value;else if(c.type==='inv')inv[c.item]=c.qty;else if(c.type==='invdel')invdel.add(c.item);else if(c.type==='check')check[c.item]=!!c.value;else if(c.type==='wish')wish[c.item]=!!c.value;else if(c.type==='plan')plan=c;else if(c.type==='recipe')recipes.push(c);else if(c.type==='invadd')invadd.push(c);else if(c.type==='import')imports.push(c)}
  return{p,cooked,inv,invdel,check,wish,plan,recipes,invadd,imports};
}
const fmtDay=s=>{const[y,m,d]=s.split('-');return `${+d}. ${MONTHS[+m-1]}`};
const unitLbl=u=>u==='stk'?'Stk.':u;
// Foto aus der Wochenküche, sonst die gezeichnete Illustration des Gerichts
const kueImg=(id,svg)=>{const f=S.kueFotos[id];const src=f&&/^data:image\/jpeg;base64,/.test(f)?f:(svg&&/^data:image\/svg\+xml/.test(svg)?svg:'');return src?`<img class="kimg" src="${src}" alt="" loading="lazy">`:''};
function renderKueche(){
  if(!$('#kue-body'))return;
  const sub=KUE_SUBS.includes(S.kueSub)?S.kueSub:'woche';
  document.querySelectorAll('[data-kue]').forEach(b=>b.setAttribute('aria-selected',b.dataset.kue===sub?'true':'false'));
  $('#kue-shop').hidden=sub!=='einkauf';$('#kue-body').hidden=sub==='einkauf';
  if(sub==='einkauf')return;
  if(!S.kueReady){$('#kue-body').innerHTML=`<div class="card empty"><span>Lädt …</span></div>`;return}
  const k=S.kue;
  if(!k){$('#kue-body').innerHTML=`<div class="card empty"><strong>Noch nichts aus der Wochenküche</strong><span>Sobald Jesco die Wochenküche in Claude öffnet, erscheinen hier Wochenplan, Einkaufsliste, Vorrat und Rezepte.</span></div>`;return}
  const ov=kueOverlay();
  const when=new Date(k.updated);const stamp=`Stand: ${when.toLocaleDateString('de-DE',{weekday:'short',day:'numeric',month:'short'})}, ${when.toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'})}`;
  const pend=ov.p.length?` · ${ov.p.length} Änderung${ov.p.length>1?'en':''} wartet auf die Wochenküche`:'';
  let html='';
  if(sub==='woche'){
    const addon=(k.addons||[]);
    const free=addon.filter(x=>x.day==null);
    html=(free.length?`<div class="card pad" style="margin-bottom:10px"><span class="eyebrow">Zusätzlich diese Woche</span><div class="kchips" style="margin-top:6px">${free.map(x=>`<span class="chip acc">${esc(x.txt)}</span>`).join('')}</div></div>`:'')+
      (k.days||[]).map(d=>{const extra=addon.filter(x=>x.day===d.d);if(!d.meals.length&&!extra.length)return'';
      return `<div class="kday"><h3>${esc(d.name)} <span class="meta">${fmtDay(d.date)}</span></h3><div class="card">${extra.map(x=>`<div class="kmeal"><div class="body"><div class="ttl">${esc(x.txt)}</div><div class="sub">Zusätzlich</div></div></div>`).join('')}${d.meals.map(m=>{
        const done=m.rest?false:(m.unit in ov.cooked?ov.cooked[m.unit]:m.cooked);
        const sub=m.rest?`Rest vom ${esc(m.from)} – nur aufwärmen · ${m.persons} P.`:`${m.portions} ${m.portions===1?'Portion':'Portionen'} kochen${m.later&&m.later.length?' · davon '+esc(m.later.join(', ')):''} · ${m.time} min${m.cookit?' · Cookit':''}`;
        return `<div class="kmeal ${m.rest?'rest':''} ${done?'done':''}">${m.rest?'':`<button class="check w" data-act="kue-cooked" data-id="${esc(m.unit)}" data-v="${done?0:1}" aria-label="${done?'Doch nicht gekocht':'Als gekocht markieren'}">${ICON_CHECK}</button>`}${kueImg(m.photo,m.svg)}
          <div class="body"><div class="eyebrow">${esc(m.meal)}${m.rest?' · Rest':''}</div><div class="ttl">${esc(m.name)}</div><div class="sub">${sub}</div>
          ${!m.rest&&m.ing&&m.ing.length?`<details><summary>Zutaten</summary><ul>${m.ing.map(i=>`<li>${esc(i)}</li>`).join('')}</ul></details>`:''}</div></div>`}).join('')}</div></div>`}).join('');
    if(!html)html=`<div class="card empty"><span>Für diese Woche ist noch nichts geplant.</span></div>`;
    const pp=ov.plan;
    html=`<div class="kbar"><button class="btn primary sm" data-act="kue-plan">Woche planen</button>${pp?`<span class="chip warn">Planung ab ${fmtDay(pp.plan.weekStart)} wartet auf die Wochenküche</span>`:''}</div>
      <p class="kinfo">Woche ab ${fmtDay(k.weekStart)} · ${stamp}${pend}</p>`+html;
  }else if(sub==='vorrat'){
    const items=(k.inventory||[]).filter(x=>!ov.invdel.has(x.id)).sort((a,b)=>a.name.localeCompare(b.name,'de'));
    const td=today();
    const cat=k.catalog||[];
    html=`<form class="card pad" id="kinv-add" autocomplete="off" style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px">
      <datalist id="kcat-inv">${cat.map(c=>`<option value="${esc(c.n)}"></option>`).join('')}</datalist>
      <span class="eyebrow">Zum Vorrat hinzufügen</span>
      <input class="inp" list="kcat-inv" id="kia-name" placeholder="Zutat, z. B. Haferflocken" aria-label="Zutat">
      <div class="kinv" style="padding:0;border:0;min-height:0;grid-template-columns:minmax(0,1fr) 84px 76px 42px"><label class="hint" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="kia-gv"> Grundvorrat</label>
        <input class="inp qty num" type="number" inputmode="decimal" min="0" step="any" id="kia-qty" placeholder="Menge" aria-label="Menge">
        <select class="inp" id="kia-unit" aria-label="Einheit"><option value="g">g</option><option value="kg">kg</option><option value="ml">ml</option><option value="l">l</option><option value="stk">Stk.</option></select>
        <button class="btn primary" type="submit" aria-label="Hinzufügen" style="min-height:42px;padding:0;width:42px">+</button></div>
      <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center"><label class="hint" style="display:flex;gap:6px;align-items:center">Haltbar bis <input class="inp" type="date" id="kia-exp" style="width:auto;min-height:34px;padding:4px 8px"></label>
</div>
    </form>`+(ov.invadd.length?`<div class="card" style="margin-bottom:10px">${ov.invadd.map(c=>`<div class="kinv"><span class="name">${esc(c.name)}<span class="sub">wird übernommen, sobald die Wochenküche geöffnet ist</span></span><span class="num" style="text-align:right">${esc(c.qty)}</span><span>${UNIT_L[c.unit]||esc(c.unit)}</span><span></span></div>`).join('')}</div>`:'')+
      `<p class="kinfo">Menge und Einheit änderst du direkt im Feld, ✕ löscht. Die Wochenküche übernimmt das beim nächsten Öffnen. ${stamp}${pend}</p>`+
      (items.length?`<div class="card">${items.map(x=>{const base=x.id in ov.inv?ov.inv[x.id]:x.qty;const u=invUnit(x),q=+(base/unitFac(x,u)).toFixed(u==='kg'||u==='l'?3:u==='stk'?2:1);
        const days=x.expiry?dayNum(x.expiry)-dayNum(td):null;
        const exp=x.expiry?(days<0?`<span class="chip bad">abgelaufen</span>`:days<=2?`<span class="chip warn">bis ${fmtDay(x.expiry)}</span>`:`haltbar bis ${fmtDay(x.expiry)}`):'';
        return `<div class="kinv"><span class="name">${esc(x.name)}${exp?`<span class="sub">${exp}</span>`:''}</span>
          <input class="inp qty num" type="number" inputmode="decimal" min="0" step="any" value="${q}" data-kinv="${esc(x.id)}" aria-label="Menge ${esc(x.name)}">
          <select class="inp" data-kunit="${esc(x.id)}" aria-label="Einheit ${esc(x.name)}">${unitOpts(x).map(o=>`<option value="${o}" ${o===u?'selected':''}>${UNIT_L[o]}</option>`).join('')}</select>
          <button class="iconbtn w" data-act="kue-invdel" data-id="${esc(x.id)}" aria-label="${esc(x.name)} aus dem Vorrat löschen">${ICON_X}</button></div>`}).join('')}</div>`:`<div class="card empty"><span>Der Vorrat ist leer.</span></div>`);
  }else{
    const rs=k.recipes||[];const wishSet=new Set(k.wish||[]);for(const[id,v]of Object.entries(ov.wish)){if(v)wishSet.add(id);else wishSet.delete(id)}
    const newOnes=ov.recipes.map(c=>`<div class="krec"><b>${esc(c.recipe.name)}</b> <span class="chip warn">wird angelegt, sobald die Wochenküche geöffnet ist</span></div>`).join('')+
      ov.imports.map(c=>`<div class="krec"><b>Rezept aus ${(c.photos||[]).length||1} ${(c.photos||[]).length>1?'Fotos':'Foto'}</b> <span class="chip warn">Claude liest es, sobald die Wochenküche geöffnet ist</span></div>`).join('');
    html=`<div class="kbar"><button class="btn primary sm" data-act="kue-rnew">Neues Rezept</button><button class="btn ghost sm" data-act="kue-rimp">Rezept per Foto</button></div><p class="kinfo">${rs.length} Rezepte · ★ = für die nächste Planung vorgemerkt. ${stamp}</p>`+(newOnes?`<div class="card" style="margin-bottom:10px">${newOnes}</div>`:'')+
      (rs.length?`<div class="card">${rs.map(r=>`<details class="krec"><summary>${kueImg(r.id,r.svg)}<span class="ttl"><b>${esc(r.name)}</b><span class="sub" style="color:var(--muted);font-size:12px">${esc(r.type)}</span></span><button class="iconbtn w" data-act="kue-wish" data-id="${esc(r.id)}" data-v="${wishSet.has(r.id)?0:1}" aria-pressed="${wishSet.has(r.id)}" aria-label="${wishSet.has(r.id)?'Vormerkung entfernen':'Für die nächste Planung vormerken'}" style="color:${wishSet.has(r.id)?'var(--lemon-ink);background:var(--lemon)':'var(--muted)'};font-size:18px">★</button><span class="chip">${r.time} min</span></summary>
        <div class="kchips"><span class="chip acc">${esc(r.type)}</span>${r.veg?'<span class="chip ok">vegetarisch</span>':''}<span class="chip">${esc(r.portions)} Port.</span>${r.cookit?'<span class="chip">Cookit</span>':''}</div>
        <ul>${(r.ing||[]).map(i=>`<li>${esc(i)} <span style="opacity:.7">pro Portion</span></li>`).join('')}</ul></details>`).join('')}</div>`:`<div class="card empty"><span>Noch keine Rezepte.</span></div>`);
  }
  $('#kue-body').innerHTML=html;
}
/* Einheiten im Vorrat: Basis-Einheit der Zutat, umrechenbar in kg/l bzw. Stück ↔ Gramm (über Stückgewicht) */
const UNIT_L={g:'g',kg:'kg',ml:'ml',l:'l',stk:'Stk.'};
function unitOpts(x){const g=+x.gpu||0;return x.unit==='g'?['g','kg'].concat(g?['stk']:[]):x.unit==='ml'?['ml','l']:['stk'].concat(g?['g']:[])}
function unitFac(x,u){const g=+x.gpu||0;if(u===x.unit)return 1;if(u==='kg'||u==='l')return 1000;if(x.unit==='g'&&u==='stk')return g||1;if(x.unit==='stk'&&u==='g')return g?1/g:1;return 1}
function invUnits(){try{return JSON.parse(lsGet('hh-kue-units')||'{}')}catch(e){return{}}}
function invUnit(x){const u=invUnits()[x.name];return unitOpts(x).includes(u)?u:x.unit}
function nextMonday(from){const d=new Date(from+'T12:00:00');const dow=(d.getDay()+6)%7;d.setDate(d.getDate()+(7-dow)%7);return ymd(d)}

/* Planungsmaske: Tage, Mahlzeiten, Personen – berechnet wird in der Wochenküche */
const PMEALS=[['F','Frühstück'],['M','Mittag'],['A','Abend']],PDAYS=['Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag','Sonntag'];
let PL=null;
function planSheet(){
  const k=S.kue;if(!k){toast('Noch keine Daten aus der Wochenküche.');return}
  const ov=kueOverlay();const src=(ov.plan&&ov.plan.plan)||k.plan||{slots:{}};
  const thisMon=nextMonday(addDays(today(),-6));
  const ws=ov.plan?src.weekStart:(k.weekStart&&k.weekStart>thisMon?k.weekStart:nextMonday(addDays(today(),1)));
  const slots={};for(let d=0;d<7;d++)for(const[m]of PMEALS){const v=(src.slots||{})[d+'-'+m]||{};slots[d+'-'+m]={on:!!v.on,persons:v.persons||2,veg:!!v.veg,mode:v.mode||(m==='M'?'flex':'frisch')}}
  const wish=new Set(k.wish||[]);for(const[id,v]of Object.entries(ov.wish)){if(v)wish.add(id);else wish.delete(id)}
  PL={ws,slots,wish,wish0:new Set(wish)};
  openSheet(`${sheetHead('Woche planen')}<div id="pl-body"></div>`,()=>planRender());
}
function planRender(){
  const b=$('#pl-body');if(!b||!PL)return;const k=S.kue||{};
  const recs=(k.recipes||[]).filter(r=>r.kind==='main'||r.kind==='fr');
  b.innerHTML=`<p class="hint" style="margin:0">Lege fest, wann ihr esst und für wie viele. Die Wochenküche berechnet daraus den Plan – sobald Jesco sie öffnet.</p>
  <div class="field"><label for="pl-ws">Woche ab (Montag)</label><input class="inp" type="date" id="pl-ws" value="${PL.ws}"></div>
  ${PDAYS.map((dn,d)=>`<div class="pday"><h4>${dn} <span class="hint" style="font-weight:400">${fmtDay(addDays(PL.ws,d))}</span></h4>${PMEALS.map(([m,ml])=>{const k2=d+'-'+m,v=PL.slots[k2];
    return `<div class="pmeal ${v.on?'':'off'}"><label class="pcheck"><input type="checkbox" data-pl-on="${k2}" ${v.on?'checked':''}> ${ml}</label>
      <div class="opts"><span class="stepper"><button type="button" data-pl-p="${k2}" data-d="-1" aria-label="Eine Person weniger">−</button><span>${v.persons}</span><button type="button" data-pl-p="${k2}" data-d="1" aria-label="Eine Person mehr">+</button></span>
      <button type="button" class="tgl" data-pl-veg="${k2}" aria-pressed="${v.veg}">veg</button>
      ${m==='F'?'':`<select class="inp" data-pl-mode="${k2}" aria-label="Kochen oder Reste ${dn} ${ml}"><option value="frisch" ${v.mode==='frisch'?'selected':''}>frisch</option><option value="flex" ${v.mode==='flex'?'selected':''}>Rest ok</option><option value="rest" ${v.mode==='rest'?'selected':''}>Rest</option></select>`}</div></div>`}).join('')}</div>`).join('')}
  <div class="field"><label>Wunschgerichte für diese Woche</label><div class="wishlist">${recs.length?recs.map(r=>`<label><input type="checkbox" data-pl-wish="${esc(r.id)}" ${PL.wish.has(r.id)?'checked':''}> ${esc(r.name)}</label>`).join(''):'<span class="hint">Noch keine Rezepte.</span>'}</div></div>
  <p class="hint" style="margin:0"><b>frisch</b>: wird an dem Tag gekocht · <b>Rest ok</b>: der Planer entscheidet · <b>Rest</b>: es gibt Reste vom Vortag.</p>
  <div class="foot"><span></span><div class="right"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn primary w" data-act="kue-plan-send">An die Wochenküche schicken</button></div></div>`;
}
document.addEventListener('change',ev=>{const t=ev.target;if(!PL||!t.closest||!t.closest('#pl-body'))return;
  if(t.id==='pl-ws'&&t.value){PL.ws=nextMonday(addDays(t.value,-((new Date(t.value+'T12:00:00').getDay()+6)%7)));planRender()}
  else if(t.dataset.plOn){PL.slots[t.dataset.plOn].on=t.checked;planRender()}
  else if(t.dataset.plMode){PL.slots[t.dataset.plMode].mode=t.value}
  else if(t.dataset.plWish){if(t.checked)PL.wish.add(t.dataset.plWish);else PL.wish.delete(t.dataset.plWish)}});
document.addEventListener('click',ev=>{const t=ev.target.closest&&ev.target.closest('[data-pl-p],[data-pl-veg]');if(!t||!PL)return;
  if(t.dataset.plP){const v=PL.slots[t.dataset.plP];v.persons=Math.max(1,Math.min(12,v.persons+(+t.dataset.d)));planRender()}
  else{const v=PL.slots[t.dataset.plVeg];v.veg=!v.veg;planRender()}});
function planSend(){
  if(!PL)return;
  kueChange({type:'plan',plan:{weekStart:PL.ws,slots:PL.slots}});
  for(const id of PL.wish)if(!PL.wish0.has(id))kueChange({type:'wish',item:id,value:true});
  for(const id of PL.wish0)if(!PL.wish.has(id))kueChange({type:'wish',item:id,value:false});
  PL=null;closeSheet();toast('Planung gesendet – die Wochenküche berechnet sie beim nächsten Öffnen');
}

/* Neues Rezept – Zutaten wie in der Wochenküche; neue Zutaten ergänzt Claude dort */
let RF=null;
const PROT={hu:'Hülsenfrüchte',fl:'Fleisch',fi:'Fisch',ei:'Ei',mi:'Milchprodukte',to:'Tofu'};
function recipeSheet(){
  RF={ing:[{name:'',qty:'',unit:'g',staple:false},{name:'',qty:'',unit:'g',staple:false},{name:'',qty:'',unit:'g',staple:false}],photo:null};
  const cat=(S.kue&&S.kue.catalog)||[];
  openSheet(`${sheetHead('Neues Rezept')}
  <datalist id="kcat">${cat.map(c=>`<option value="${esc(c.n)}"></option>`).join('')}</datalist>
  <div class="field"><label for="rf-name">Name</label><input class="inp" id="rf-name" placeholder="z. B. Gemüse-Curry"></div>
  <div class="grid2">
    <div class="field"><label for="rf-type">Mahlzeit</label><select class="inp" id="rf-type"><option value="main">Hauptgericht</option><option value="fr">Frühstück</option><option value="des">Nachtisch & Gebäck</option></select></div>
    <div class="field" id="rf-kind-f"><label for="rf-kind">Art</label><select class="inp" id="rf-kind"><option value="voll">Vollwertige Mahlzeit</option><option value="haupt">Hauptgericht – braucht Beilage</option><option value="beilage">Beilage</option></select></div>
    <div class="field"><label for="rf-prot">Hauptproteinquelle</label><select class="inp" id="rf-prot">${Object.entries(PROT).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></div>
    <div class="field"><label for="rf-time">Zeit (min)</label><input class="inp" type="number" inputmode="numeric" id="rf-time" value="30" min="1"></div>
  </div>
  <div class="kchips" style="gap:14px"><label class="pcheck"><input type="checkbox" id="rf-veg" checked> vegetarisch</label><label class="pcheck"><input type="checkbox" id="rf-cookit" checked> Cookit</label><label class="pcheck"><input type="checkbox" id="rf-vork" checked> vorkochbar</label></div>
  <div class="field"><label>Mögliche Portionen</label><div class="pchips">${[1,2,3,4,5,6,7,8].map(n=>`<label><input type="checkbox" data-rf-port value="${n}" ${n%2===0?'checked':''}><span>${n}</span></label>`).join('')}</div></div>
  <div class="field"><label>Zutaten pro Portion</label><div id="rf-ing"></div><button type="button" class="btn ghost sm" data-act="kue-rf-add" style="align-self:flex-start">+ Zutat</button></div>
  <div class="field"><label>Foto (optional)</label><div class="rphoto"><span id="rf-ph"></span><label class="btn ghost sm">Foto wählen<input type="file" accept="image/*" id="rf-file" hidden></label></div></div>
  <p class="hint" style="margin:0">Das Rezept wird angelegt, sobald Jesco die Wochenküche öffnet. Neue Zutaten bekommen dort Packung, Preis und Nährwerte.</p>
  <div class="foot"><span></span><div class="right"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn primary w" data-act="kue-rf-save">Rezept anlegen</button></div></div>`,root=>{
    rfIngRender();
    root.querySelector('#rf-type').addEventListener('change',e=>{root.querySelector('#rf-kind-f').hidden=e.target.value!=='main'});
    root.querySelector('#rf-file').addEventListener('change',async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;
      try{RF.photo=await shrinkPhoto(f,800,0.72);root.querySelector('#rf-ph').innerHTML=`<img src="${RF.photo}" alt="Vorschau">`}catch(err){toast('Das Bild konnte nicht gelesen werden.')}});
  });
}
function rfIngRender(){
  const box=$('#rf-ing');if(!box||!RF)return;
  box.innerHTML=RF.ing.map((z,i)=>`<div class="ringrow"><input class="inp" list="kcat" data-rf-name="${i}" value="${esc(z.name)}" placeholder="Zutat" aria-label="Zutat ${i+1}">
    <input class="inp num" type="number" inputmode="decimal" min="0" step="any" data-rf-qty="${i}" value="${esc(z.qty)}" placeholder="Menge" aria-label="Menge">
    <select class="inp" data-rf-unit="${i}" aria-label="Einheit" ${z.known?'disabled':''}><option value="g" ${z.unit==='g'?'selected':''}>g</option><option value="ml" ${z.unit==='ml'?'selected':''}>ml</option><option value="stk" ${z.unit==='stk'?'selected':''}>Stk.</option></select>
    <button type="button" class="iconbtn" data-act="kue-rf-del" data-id="${i}" aria-label="Zutat entfernen">${ICON_X}</button>
    <label class="gv"><input type="checkbox" data-rf-gv="${i}" ${z.staple?'checked':''}> Grundvorrat (nur kaufen, wenn angehakt)</label></div>`).join('');
}
document.addEventListener('input',ev=>{const t=ev.target;if(!RF||!t.dataset)return;
  if(t.dataset.rfName!==undefined){const z=RF.ing[+t.dataset.rfName];z.name=t.value;const c=((S.kue&&S.kue.catalog)||[]).find(c=>c.n.toLowerCase()===t.value.trim().toLowerCase());
    const u=document.querySelector(`[data-rf-unit="${t.dataset.rfName}"]`),g=document.querySelector(`[data-rf-gv="${t.dataset.rfName}"]`);
    z.known=!!c;if(c){z.unit=c.u;z.staple=c.s;if(u){u.value=c.u;u.disabled=true}if(g)g.checked=c.s}else if(u)u.disabled=false}
  else if(t.dataset.rfQty!==undefined)RF.ing[+t.dataset.rfQty].qty=t.value});
document.addEventListener('change',ev=>{const t=ev.target;if(!RF||!t.dataset)return;
  if(t.dataset.rfUnit!==undefined)RF.ing[+t.dataset.rfUnit].unit=t.value;
  else if(t.dataset.rfGv!==undefined)RF.ing[+t.dataset.rfGv].staple=t.checked});
async function shrinkPhoto(file,max,q){const url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();
  const sc=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight)),c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*sc);c.height=Math.round(img.naturalHeight*sc);
  c.getContext('2d').drawImage(img,0,0,c.width,c.height);let d=c.toDataURL('image/jpeg',q);if(d.length>400000)d=c.toDataURL('image/jpeg',0.5);return d}finally{URL.revokeObjectURL(url)}}
function recipeSave(){
  if(!RF)return;const name=$('#rf-name').value.trim();
  const ing=RF.ing.map(z=>({name:String(z.name||'').trim(),qty:Number(String(z.qty).replace(',','.')),unit:z.unit,staple:!!z.staple})).filter(z=>z.name&&z.qty>0);
  const portions=[...document.querySelectorAll('[data-rf-port]:checked')].map(x=>+x.value);
  if(!name){toast('Bitte einen Namen eingeben.');return}
  if(!ing.length){toast('Bitte mindestens eine Zutat mit Menge eintragen.');return}
  if(!portions.length){toast('Bitte mindestens eine Portionsgröße wählen.');return}
  const type=$('#rf-type').value;
  const recipe={name,type,protein:$('#rf-prot').value,time:+$('#rf-time').value||30,veg:$('#rf-veg').checked,cookit:$('#rf-cookit').checked,vork:$('#rf-vork').checked,portions,ing};
  if(type==='main')recipe.kind=$('#rf-kind').value;
  const c={type:'recipe',recipe};if(RF.photo&&RF.photo.length<400000)c.photo=RF.photo;
  kueChange(c);RF=null;closeSheet();toast('Rezept gesendet – es erscheint, sobald die Wochenküche geöffnet ist');
}
document.addEventListener('input',ev=>{const t=ev.target;if(t.id!=='kia-name')return;
  const c=((S.kue&&S.kue.catalog)||[]).find(c=>c.n.toLowerCase()===t.value.trim().toLowerCase());const u=$('#kia-unit'),g=$('#kia-gv');
  if(c){if(u)u.value=c.u;if(g)g.checked=c.s}});
document.addEventListener('submit',ev=>{if(ev.target.id!=='kinv-add')return;ev.preventDefault();
  const name=$('#kia-name').value.trim(),q=Number(String($('#kia-qty').value).replace(',','.'));let unit=$('#kia-unit').value,qty=q;
  if(!name){toast('Bitte eine Zutat eintippen.');return}
  if(!(q>0)){toast('Bitte eine Menge eintragen.');return}
  if(unit==='kg'){unit='g';qty=q*1000}else if(unit==='l'){unit='ml';qty=q*1000}
  const c={type:'invadd',name:name.slice(0,60),qty:+qty.toFixed(2),unit,value:!!$('#kia-gv').checked};const exp=$('#kia-exp').value;if(exp)c.expiry=exp;
  kueChange(c);toast(name+' hinzugefügt');});
/* Was die Wochenküche schon in den Picnic-Warenkorb gelegt hat, verschwindet aus der eigenen Liste */
const kueCleaned=new Set();
function kueCartCleanup(){
  const ids=(S.kue&&S.kue.shopping&&S.kue.shopping.cartApp)||[];if(!ids.length||!S.db||!S.ready.shopping)return;
  for(const id of ids)if(!kueCleaned.has(id)&&S.shopping.some(i=>i.id===id)){kueCleaned.add(id);S.db.collection('shopping').doc(id).delete()}
}
/* Rezept per Foto: Screenshots aus der Cookit-App o. Ä. – Claude liest sie in der Wochenküche */
let RI=null;
function importSheet(){
  RI={photos:[]};
  openSheet(`${sheetHead('Rezept per Foto')}
  <p class="hint" style="margin:0">Fotos oder Screenshots der Zutatenliste (mit Portionenangabe). Claude liest das Rezept in der Wochenküche aus und legt es an – sobald Jesco sie öffnet.</p>
  <div class="rphoto" id="ri-ph" style="flex-wrap:wrap"></div>
  <label class="btn ghost" style="align-self:flex-start">Fotos wählen<input type="file" accept="image/*" multiple id="ri-file" hidden></label>
  <div class="field"><label for="ri-text">Oder Text einfügen (optional)</label><textarea class="inp" id="ri-text" rows="4" placeholder="Zutatenliste hier einfügen …"></textarea></div>
  <div class="foot"><span></span><div class="right"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn primary w" data-act="kue-rimp-send">An die Wochenküche schicken</button></div></div>`,root=>{
    root.querySelector('#ri-file').addEventListener('change',async e=>{const fs=[...e.target.files].slice(0,4-RI.photos.length);e.target.value='';
      for(const f of fs){try{RI.photos.push(await shrinkPhoto(f,1400,0.7))}catch(err){toast('Ein Bild konnte nicht gelesen werden.')}}
      // gesamt unter ~850 kB halten (Grenze eines Datenbank-Eintrags)
      let tot=RI.photos.reduce((a,d)=>a+d.length,0);if(tot>850000)toast('Die Bilder sind sehr groß – bitte höchstens 3 Fotos.');
      root.querySelector('#ri-ph').innerHTML=RI.photos.map((d,i)=>`<span style="position:relative"><img src="${d}" alt="Foto ${i+1}"><button class="iconbtn" data-act="kue-rimp-del" data-id="${i}" aria-label="Foto entfernen" style="position:absolute;top:-8px;right:-8px;background:var(--surface);width:26px;height:26px">${ICON_X}</button></span>`).join('')});
  });
}
function importSend(){
  if(!RI)return;const text=($('#ri-text').value||'').trim().slice(0,6000);
  if(!RI.photos.length&&!text){toast('Bitte ein Foto wählen oder Text einfügen.');return}
  if(RI.photos.reduce((a,d)=>a+d.length,0)>850000){toast('Zu viele oder zu große Bilder – bitte eines entfernen.');return}
  const c={type:'import',photos:RI.photos};if(text)c.text=text;kueChange(c);RI=null;closeSheet();toast('Gesendet – Claude liest das Rezept beim nächsten Öffnen der Wochenküche');
}
function kueChange(c){
  if(!S.hid){toast('Keine Verbindung zum gemeinsamen Speicher.');return}
  const r=doc(collection(fs,'households',S.hid,'kuecheAenderungen'));
  const data={...c,by:String(S.email||'').toLowerCase(),at:Date.now()};
  S.kuePending.push({...data,id:r.id});renderKueche();
  setDoc(r,data).catch(e=>{S.kuePending=S.kuePending.filter(x=>x.id!==r.id);renderKueche();failWrite(e)});
}

/* Pinnwand: Infos (as before) and one-off Aufgaben. Tasks live in the same "notes"
   collection with kind:'task', so the existing database rules cover them. */
const isTask=n=>n.kind==='task';
function renderPin(){
  const s=S.pinSub==='tasks'?'tasks':'info';
  document.querySelectorAll('[data-pin]').forEach(b=>b.setAttribute('aria-selected',b.dataset.pin===s?'true':'false'));
  $('#pin-info').hidden=s!=='info';$('#pin-tasks').hidden=s!=='tasks';
  renderNotes();renderTasks();
}
function taskDue(t){
  if(!t.due)return null;
  const diff=dayNum(t.due)-dayNum(today());
  if(diff<0)return{cls:'bad',label:`${-diff} ${-diff===1?'Tag':'Tage'} überfällig`};
  if(diff===0)return{cls:'warn',label:'heute'};
  if(diff===1)return{cls:'ok',label:'morgen'};
  const [y,m,d]=t.due.split('-');return{cls:'',label:`bis ${+d}. ${MONTHS[+m-1]}${y!==today().slice(0,4)?' '+y:''}`};
}
function renderTasks(){
  const all=S.notes.filter(isTask);
  const open=all.filter(t=>!t.done).sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||(a.at||0)-(b.at||0));
  const done=all.filter(t=>t.done).sort((a,b)=>(b.doneAt||0)-(a.doneAt||0));
  const urgent=open.filter(t=>{const d=taskDue(t);return (d&&(d.cls==='bad'||d.cls==='warn'))||(S.me&&t.who===S.me)}).length;
  const dot=$('#dot-pin');dot.hidden=!urgent;dot.textContent=urgent;
  $('#pin-count').textContent=open.length?`(${open.length})`:'';
  const sel=$('#task-who');if(sel&&document.activeElement!==sel){const v=sel.value;sel.innerHTML=`<option value="">Beide / egal</option>`+memberOpts(v);sel.value=v||''}
  const row=t=>{const d=taskDue(t);return `<li><div class="task ${t.done?'done':''}">
    <button class="check w" data-act="task-toggle" data-id="${t.id}" aria-label="${t.done?'Wieder öffnen':'Erledigt'}">${ICON_CHECK}</button>
    <button class="mid" data-act="task-edit" data-id="${t.id}"><span class="t">${esc(t.text)}</span>
      <span class="s">${t.done?`erledigt${t.doneBy?' von '+esc(mName(t.doneBy)):''}`:`${d?`<span class="chip ${d.cls}">${d.label}</span>`:''}${t.who?`${av(t.who,true)}<span>${esc(mName(t.who))}</span>`:'<span>Beide</span>'}`}</span></button>
  </div></li>`};
  let html;
  if(!all.length)html=`<div class="card empty"><strong>Keine offenen Aufgaben</strong><span>Für alles, was einmalig ansteht: Paket abholen, Glühbirne tauschen, Ablesetermin. Regelmäßiges gehört in den Putzplan.</span></div>`;
  else html=`<div class="card">${open.length?`<ul class="list">${open.map(row).join('')}</ul>`:`<div class="empty"><span>Alles erledigt.</span></div>`}
    ${done.length?`<div class="cartbar"><button class="btn ghost sm" data-act="task-showdone">${S.showDone?'Erledigte ausblenden':`Erledigt anzeigen (${done.length})`}</button>${S.showDone?`<button class="btn ghost sm w" data-act="task-clear">Erledigte löschen</button>`:''}</div>
    ${S.showDone?`<ul class="list">${done.slice(0,30).map(row).join('')}</ul>`:''}`:''}</div>`;
  $('#tasks').innerHTML=loadingOr('notes',html);
}
function taskSheet(t){
  openSheet(`${sheetHead('Aufgabe bearbeiten')}
  <div class="field"><label for="tk-text">Aufgabe</label><input class="inp" id="tk-text" value="${esc(t.text)}"></div>
  <div class="grid2">
    <div class="field"><label for="tk-who">Wer?</label><select class="inp" id="tk-who"><option value="">Beide / egal</option>${memberOpts(t.who)}</select></div>
    <div class="field"><label for="tk-due">Bis wann?</label><input class="inp" type="date" id="tk-due" value="${esc(t.due||'')}"></div>
  </div>
  <p class="hint" style="margin:0">Angelegt von ${esc(mName(t.by))}${t.at?` am ${new Date(t.at).getDate()}. ${MONTHS[new Date(t.at).getMonth()]}`:''}.</p>
  <div class="foot"><button class="btn danger w" data-act="task-del" data-id="${t.id}">Löschen</button><div class="right"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn primary w" data-act="task-save" data-id="${t.id}">Speichern</button></div></div>`);
}

function renderNotes(){
  const ns=S.notes.filter(n=>!isTask(n)).sort((a,b)=>(b.at||0)-(a.at||0));
  $('#notes').innerHTML=loadingOr('notes',ns.length?`<div class="notes">${ns.map(n=>{const d=new Date(n.at||0);return `<article class="note"><p>${esc(n.text)}</p><footer><span>${esc(mName(n.by))} · ${d.getDate()}. ${MONTHS[d.getMonth()]}</span><button class="iconbtn w" data-act="del-note" data-id="${n.id}" aria-label="Notiz entfernen">${ICON_X}</button></footer></article>`}).join('')}</div>`:`<div class="card empty"><strong>Nichts angepinnt</strong><span>Platz für Ankündigungen, Absprachen, Termine und Codes fürs WLAN.</span></div>`);
}

/* ---------- Sheets ---------- */
function openSheet(html,onMount){$('#sheet').classList.remove('is-priv');$('#sheet').innerHTML=html;$('#scrim').hidden=false;onMount&&onMount($('#sheet'));const f=$('#sheet').querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]),textarea');if(f&&matchMedia('(min-width:640px)').matches)f.focus()}
function closeSheet(){if(RC?.busy)RC.ctl?.abort();RC=null;const s=$('#sheet');s.oninput=s.onchange=null;$('#scrim').hidden=true;s.innerHTML=''}
$('#scrim').addEventListener('click',e=>{if(e.target.id==='scrim')closeSheet()});
addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#scrim').hidden)closeSheet()});
const sheetHead=t=>`<div class="head"><h3>${t}</h3><button class="iconbtn" data-act="close" aria-label="Schließen">${ICON_X}</button></div>`;
const memberOpts=sel=>members().map(m=>`<option value="${m.id}" ${m.id===sel?'selected':''}>${esc(m.name)}</option>`).join('');
const payerOpts=sel=>memberOpts(sel)+`<option value="${JOINT}" ${sel===JOINT?'selected':''}>Gemeinschaftskonto</option>`;

/* Expense */
let EX=null;
const fmtDate=s=>{const[y,m,d]=s.split('-');return `${+d}. ${MONTHS_L[+m-1]} ${y}`};
function expenseSheet(e,prefill,rec,priv){
  const ms=members();
  const onlyMe=priv===true&&!!S.me;
  EX={id:e?.id||null,mode:onlyMe?'equal':(e?.mode&&e.mode!==JOINT?e.mode:'equal'),raw:onlyMe?onlyMeRaw():(e?.mode===JOINT?{}:(e?.raw||{})),rec:!!rec,origPriv:e?!!priv:null,priv:false};
  const p=prefill||{};
  const recList=priv?S.privRec:S.recurring;
  openSheet(`${sheetHead(rec?(e?'Dauerauftrag bearbeiten':'Neuer Dauerauftrag'):(e?'Ausgabe bearbeiten':'Neue Ausgabe'))}
  ${e?.recId&&!rec?`<p class="hint" style="margin:0">Automatisch eingetragen aus dem Dauerauftrag „${esc(recList.find(r=>r.id===e.recId)?.title||e.title)}“. Änderungen gelten nur für diesen Monat.</p>`:''}
  <div class="field"><label for="ex-title">Wofür?</label><input class="inp" id="ex-title" value="${esc(e?.title||p.title||'')}" placeholder="${rec?'z. B. Miete':'z. B. Wocheneinkauf Rewe'}"></div>
  <div class="grid2">
    <div class="field"><label for="ex-amount">Betrag in €</label><input class="inp num" id="ex-amount" inputmode="decimal" value="${e?centsToInput(e.cents):''}" placeholder="0,00"></div>
    <div class="field shared-only"><label for="ex-payer">Bezahlt von</label><select class="inp" id="ex-payer">${payerOpts(onlyMe?S.me:(e?.payer||defaultPayer()))}</select></div>
    ${rec?`<div class="field"><label for="ex-every">Rhythmus</label><select class="inp" id="ex-every">${Object.entries(REC_EVERY).map(([k,l])=>`<option value="${k}" ${+k===(e?.every||1)?'selected':''}>${l}</option>`).join('')}</select></div>`
      :`<div class="field"><label for="ex-date">Datum</label><input class="inp" type="date" id="ex-date" value="${e?.date||today()}"></div>`}
    <div class="field"><label for="ex-cat">Kategorie</label>${catSelect('ex-cat',e?catOf(e):(p.category||(rec?'Miete':'Lebensmittel')))}</div>
    ${rec?`<div class="field"><label for="ex-day">Tag im Monat</label><select class="inp" id="ex-day">${Array.from({length:31},(_,i)=>`<option value="${i+1}" ${i+1===(e?.day||1)?'selected':''}>${i+1}.${i+1>28?' (oder Monatsende)':''}</option>`).join('')}</select></div>
    <div class="field"><label for="ex-start">Erste Buchung im</label><input class="inp" type="month" id="ex-start" value="${e?.start||today().slice(0,7)}" ${e?.bookedThrough?'disabled':''}></div>`:''}
  </div>
  ${rec?`<label class="splitrow" style="border:0;padding:0"><input type="checkbox" id="ex-active" ${e?.active===false?'':'checked'}><span class="n" style="font-weight:500">Aktiv, wird automatisch eingetragen</span></label>
  ${e?.bookedThrough?`<p class="hint" style="margin:0">Änderungen gelten ab der nächsten Buchung (${fmtDate(recNext(e))}). Bereits eingetragene Monate bleiben unverändert.</p>`:''}`:''}
  <div class="shared-only"><div class="joint-note" id="ex-jointnote" hidden>${av(JOINT)}<span>Vom Gemeinschaftskonto bezahlt. Die Ausgabe zählt im Monatsbericht, niemand schuldet dafür jemandem etwas.</span></div>
  <div id="ex-splitwrap" style="display:flex;flex-direction:column;gap:14px">
  <div class="field"><span class="lbl">Aufteilen</span>
    <div class="seg" role="radiogroup">
      ${[['equal','Gleichmäßig'],['exact','Beträge'],['percent','Prozent']].map(([v,l])=>`<label><input type="radio" name="ex-mode" id="ex-mode-${v}" value="${v}" ${EX.mode===v?'checked':''}><span>${l}</span></label>`).join('')}
    </div></div>
  <div class="card pad" id="ex-split" style="padding-block:4px"></div>
  <div class="hint" id="ex-hint"></div>
  </div></div>
  ${privNote('ex-privnote','diese Ausgabe')}
  <div class="foot">${e?`<button class="btn danger" data-act="ex-del">Löschen</button>`:''}<div class="right"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn primary w" data-act="ex-save">Speichern</button></div></div>`,
  root=>{root.querySelectorAll('[name=ex-mode]').forEach(r=>r.addEventListener('change',()=>{captureRaw();EX.mode=r.value;EX.raw={};renderSplit()}));
    root.addEventListener('input',ev=>{if(ev.target.id==='ex-amount'||ev.target.id.startsWith('ex-s-'))splitHint()});
    const syncJoint=()=>{const j=$('#ex-payer').value===JOINT;$('#ex-splitwrap').hidden=j;$('#ex-jointnote').hidden=!j;splitHint()};
    $('#ex-payer').addEventListener('change',syncJoint);syncJoint();renderSplit()});
}
function captureRaw(){members().forEach(m=>{const el=$('#ex-s-'+m.id);if(!el)return;EX.raw[m.id]=el.type==='checkbox'?el.checked:el.value})}
function renderSplit(){
  const ms=members();
  $('#ex-split').innerHTML=ms.map(m=>{const r=EX.raw[m.id];
    if(EX.mode==='equal')return `<label class="splitrow"><input type="checkbox" id="ex-s-${m.id}" ${r===false?'':'checked'}>${av(m.id)}<span class="n">${esc(m.name)}</span><span class="hint num" id="ex-v-${m.id}"></span></label>`;
    const ph=EX.mode==='exact'?'0,00':String(Math.round(1000/ms.length)/10).replace('.',',');
    return `<div class="splitrow">${av(m.id)}<label class="n" for="ex-s-${m.id}">${esc(m.name)}</label><input class="inp num" id="ex-s-${m.id}" inputmode="decimal" value="${esc(r??(EX.mode==='percent'?ph:''))}" placeholder="${ph}"><span class="hint">${EX.mode==='exact'?'€':'%'}</span></div>`}).join('');
  splitHint();
}
function computeShares(){
  const ms=members(),cents=parseEur($('#ex-amount').value);const shares={};
  if(!(cents>0))return{err:'Gib einen Betrag größer als 0 ein.'};
  if($('#ex-payer')?.value===JOINT)return{cents,shares:evenSplit(cents,ms.map(m=>m.id)),joint:true};
  if(EX.mode==='equal'){const sel=ms.filter(m=>$('#ex-s-'+m.id)?.checked);if(!sel.length)return{err:'Wähle mindestens eine Person aus.'};
    const base=Math.floor(cents/sel.length);let rem=cents-base*sel.length;sel.forEach(m=>{shares[m.id]=base+(rem>0?1:0);if(rem>0)rem--});return{cents,shares}}
  if(EX.mode==='exact'){let sum=0;for(const m of ms){const v=$('#ex-s-'+m.id).value.trim();const c=v?parseEur(v):0;if(Number.isNaN(c))return{err:`Betrag für ${m.name} ist keine Zahl.`};if(c)shares[m.id]=c;sum+=c}
    if(sum!==cents)return{err:`Die Beträge ergeben ${eur(sum)}, es fehlen ${eur(cents-sum)}.`,soft:true};return{cents,shares}}
  let tot=0;const ps={};for(const m of ms){const v=$('#ex-s-'+m.id).value.trim().replace(',','.');const p=v?Number(v):0;if(!Number.isFinite(p))return{err:`Prozent für ${m.name} ist keine Zahl.`};ps[m.id]=p;tot+=p}
  if(Math.abs(tot-100)>0.01)return{err:`Die Prozente ergeben ${String(Math.round(tot*10)/10).replace('.',',')} %, nicht 100 %.`,soft:true};
  let acc=0,big=null;for(const m of ms){if(!ps[m.id])continue;const c=Math.round(cents*ps[m.id]/100);shares[m.id]=c;acc+=c;if(!big||ps[m.id]>ps[big])big=m.id}
  if(big)shares[big]+=cents-acc;return{cents,shares};
}
function splitHint(){
  const r=computeShares();const h=$('#ex-hint');
  members().forEach(m=>{const el=$('#ex-v-'+m.id);if(el)el.textContent=r.shares&&r.shares[m.id]?eur(r.shares[m.id]):''});
  if(r.err&&$('#ex-amount').value.trim()){h.textContent=r.err;h.className='hint bad'}else{h.textContent=r.shares?Object.entries(r.shares).map(([k,v])=>`${mName(k)} ${eur(v)}`).join(' · '):'';h.className='hint num'}
  const pn=$('#ex-privnote');if(pn){const me1=EX.mode==='equal'&&S.me&&$('#ex-payer').value===S.me&&members().every(m=>!!$('#ex-s-'+m.id)?.checked===(m.id===S.me));pn.hidden=!(isOnlyMe(r,$('#ex-payer').value)||me1)}
}
async function saveExpense(){
  const title=$('#ex-title').value.trim();if(!title){toast('Gib an, wofür das Geld war.');$('#ex-title').focus();return}
  const r=computeShares();if(r.err){toast(r.err);return}
  EX.priv=isOnlyMe(r,$('#ex-payer').value);
  if(EX.priv)return savePrivExpense(title);
  captureRaw();
  const payer=$('#ex-payer').value;if(!EX.id&&!EX.rec)lsSet('hh-lastpayer',payer);
  const base={title,cents:r.cents,payer,category:$('#ex-cat').value,mode:r.joint?JOINT:EX.mode,shares:r.shares,raw:r.joint?{}:EX.raw};
  if(EX.rec){
    const old=S.recurring.find(x=>x.id===EX.id);
    const doc={...base,every:+$('#ex-every').value,day:+$('#ex-day').value,start:old?.bookedThrough?old.start:($('#ex-start').value||today().slice(0,7)),active:$('#ex-active').checked,bookedThrough:old?.bookedThrough||null,at:old?.at||Date.now()};
    const col=S.db.collection('recurring');const keep=EX.id&&!EX.origPriv;
    const ok=await save(()=>keep?col.doc(EX.id).set(doc):col.add(doc));
    if(ok){if(EX.id&&EX.origPriv)privWrite('recurring',EX.id,null);closeSheet();toast(EX.id?'Dauerauftrag gespeichert':'Dauerauftrag angelegt')}
    return;
  }
  if(EX.id&&EX.origPriv){const ok=await save(()=>S.db.collection('expenses').add({kind:'expense',...base,date:$('#ex-date').value||today(),at:Date.now(),by:S.me||null}));
    if(ok){privWrite('expenses',EX.id,null);closeSheet();toast('Jetzt als geteilte Ausgabe gespeichert')}return}
  const orig=S.expenses.find(x=>x.id===EX.id);
  const doc={kind:'expense',...base,date:$('#ex-date').value||today(),...(orig?.recId?{recId:orig.recId}:{})};
  const col=S.db.collection('expenses');
  const ok=await save(()=>EX.id?col.doc(EX.id).set({...doc,at:orig?.at||Date.now(),by:S.me||null}):col.add({...doc,at:Date.now(),by:S.me||null}));
  if(ok){closeSheet();toast(EX.id?'Ausgabe gespeichert':'Ausgabe eingetragen')}
}

async function savePrivExpense(title){
  const cents=parseEur($('#ex-amount').value);if(!(cents>0)){toast('Gib einen Betrag größer als 0 ein.');return}
  const base={title:title.slice(0,120),cents,category:$('#ex-cat').value};
  const coll=EX.rec?'recurring':'expenses';
  const old=EX.origPriv?(EX.rec?S.privRec:S.priv).find(x=>x.id===EX.id):null;
  let doc;
  if(EX.rec){const prevRec=old||(EX.id?S.recurring.find(x=>x.id===EX.id):null);
    doc={...base,every:+$('#ex-every').value,day:+$('#ex-day').value,start:prevRec?.bookedThrough?prevRec.start:($('#ex-start').value||today().slice(0,7)),active:$('#ex-active').checked,bookedThrough:prevRec?.bookedThrough||null,at:prevRec?.at||Date.now()}}
  else doc={...base,date:$('#ex-date').value||today(),...(old?.recId?{recId:old.recId}:{}),...(old?.note?{note:old.note}:{}),at:old?.at||Date.now()};
  await privWrite(coll,EX.origPriv?EX.id:null,doc);
  if(EX.id&&EX.origPriv===false)await save(()=>S.db.doc(coll+'/'+EX.id).delete());
  closeSheet();toast(EX.rec?(EX.id?'Dauerauftrag gespeichert':'Privater Dauerauftrag angelegt, zu sehen unter „Meine“'):(EX.id?'Gespeichert':'Nur für dich gespeichert, zu sehen unter „Meine“'));
}
async function deleteExpenseSheet(){
  const coll=EX.rec?'recurring':'expenses';
  if(EX.origPriv)await privWrite(coll,EX.id,null);
  else if(!await save(()=>S.db.doc(coll+'/'+EX.id).delete()))return;
  closeSheet();toast(EX.rec?'Dauerauftrag gelöscht. Bereits eingetragene Monate bleiben erhalten.':'Ausgabe gelöscht');
}

/* Private recurring entries: same idea as the shared ones, booked into users/{uid}/expenses */
const pbooking=new Set();
async function bookPrivRecurring(){
  if(!S.uid||!S.privReady||!S.privRecReady||S.privErr||S.privRecErr)return;
  const t=today(),have=new Set(S.priv.map(e=>e.id));
  for(const r of S.privRec){
    if(r.active===false||pbooking.has(r.id)||!r.start)continue;
    let ym=r.bookedThrough?ymAdd(r.bookedThrough,r.every||1):r.start;const due=[];
    while(recDate(r,ym)<=t&&due.length<36){due.push(ym);ym=ymAdd(ym,r.every||1)}
    if(!due.length)continue;
    pbooking.add(r.id);
    try{
      for(const m of due){const id='rec-'+r.id+'-'+m;if(have.has(id))continue;
        await setDoc(doc(collection(fs,'users',S.uid,'expenses'),id),{title:r.title,cents:r.cents,date:recDate(r,m),category:r.category,recId:r.id,at:Date.now()})}
      await updateDoc(doc(collection(fs,'users',S.uid,'recurring'),r.id),{bookedThrough:due[due.length-1]});
    }catch(e){}
    finally{pbooking.delete(r.id)}
  }
}

/* Recurring: book every due month once. Booked expenses get a fixed id per month,
   so two open devices writing at the same time produce the same single entry. */
const booking=new Set();
async function bookRecurring(){
  if(!S.db||S.ro||!S.ready.recurring||!S.ready.expenses)return;
  const t=today(),have=new Set(S.expenses.map(e=>e.id));
  for(const r of S.recurring){
    if(r.active===false||booking.has(r.id)||!r.start)continue;
    let ym=r.bookedThrough?ymAdd(r.bookedThrough,r.every||1):r.start;const due=[];
    while(recDate(r,ym)<=t&&due.length<36){due.push(ym);ym=ymAdd(ym,r.every||1)}
    if(!due.length)continue;
    booking.add(r.id);
    try{
      for(const m of due){const id='rec-'+r.id+'-'+m;if(have.has(id))continue;
        await S.db.doc('expenses/'+id).set({kind:'expense',title:r.title,cents:r.cents,payer:r.payer,date:recDate(r,m),category:r.category,mode:r.mode,shares:r.shares,raw:r.raw||{},recId:r.id,at:Date.now(),by:null})}
      await S.db.doc('recurring/'+r.id).update({bookedThrough:due[due.length-1]});
    }catch(e){}
    finally{booking.delete(r.id)}
  }
}

/* Receipt scan: photo -> Claude reads the lines -> review & correct -> one expense with item breakdown */
let RC=null;
function receiptSheet(e,priv){
  const ms=members();
  const onlyMe=priv===true&&!!S.me;
  RC={id:e?.id||null,ctl:null,busy:false,error:'',origPriv:e?!!priv:null,priv:false,
    store:e?.title||'',date:e?.date||today(),payer:onlyMe?S.me:(e?.payer||defaultPayer()),bonTotal:e?.bonTotal??null,
    items:(e?.items||[]).map(x=>({...x,for:x.for||'all'})),parts:onlyMe?onlyMeRaw():(e?.raw?.parts||Object.fromEntries(ms.map(m=>[m.id,true])))};
  openSheet('',()=>rcRender());
}
function rcRender(){
  const root=$('#sheet');if(!RC)return;
  const ms=members();
  const head=sheetHead(RC.id?'Kassenzettel bearbeiten':'Kassenzettel scannen');
  if(!RC.items.length&&!RC.id){
    root.innerHTML=`${head}
    ${RC.busy?`<div class="rc-drop"><div class="spin" role="status" aria-label="Wird gelesen"></div><strong>Lese den Kassenzettel …</strong><span>Das dauert meist 10 bis 40 Sekunden.</span><button class="btn ghost sm" data-act="rc-stop">Abbrechen</button></div>`
    :`<label class="rc-drop" for="rc-file" style="cursor:pointer"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>
      <strong>Foto vom Kassenzettel wählen</strong><span>Am besten flach hingelegt und der ganze Bon im Bild. Du prüfst die erkannten Positionen danach, bevor etwas gespeichert wird.</span><span class="btn primary">Foto auswählen</span></label>
      <input type="file" id="rc-file" accept="${esc((S.img?.mediaTypes||['image/jpeg','image/png','image/webp']).join(','))}" hidden>
      ${RC.error?`<p class="hint bad" style="margin:0">${esc(RC.error)}</p>`:''}
      <button class="btn ghost sm" data-act="rc-manual" style="align-self:flex-start">Positionen selbst eintippen</button>`}`;
    $('#rc-file')?.addEventListener('change',ev=>{const f=ev.target.files[0];ev.target.value='';if(f)rcScan(f)});
    return;
  }
  root.innerHTML=`${head}
  <div class="grid2">
    <div class="field"><label for="rc-store">Geschäft</label><input class="inp" id="rc-store" value="${esc(RC.store)}" placeholder="z. B. Rewe"></div>
    <div class="field"><label for="rc-date">Datum</label><input class="inp" type="date" id="rc-date" value="${esc(RC.date)}"></div>
    <div class="field shared-only"><label for="rc-payer">Bezahlt von</label><select class="inp" id="rc-payer">${payerOpts(RC.payer)}</select></div>
    <div class="field shared-only"><span class="lbl">Geteilt zwischen</span><div style="display:flex;gap:12px;flex-wrap:wrap;min-height:42px;align-items:center">${ms.map(m=>`<label style="display:flex;gap:6px;align-items:center;font-weight:600"><input type="checkbox" id="rc-part-${m.id}" ${RC.parts[m.id]!==false?'checked':''} style="width:18px;height:18px;accent-color:var(--accent)">${esc(m.name)}</label>`).join('')}</div></div>
  </div>
  <div class="sec-h" style="margin:0"><h2 style="font-size:17px">Positionen <span class="mut num" style="font-size:14px">(${RC.items.length})</span></h2><button class="btn ghost sm" data-act="rc-add">Position hinzufügen</button></div>
  <p class="hint" style="margin:0">Pfand-Rückgabe und Rabatte stehen mit Minus.<span class="shared-only"> Bei „Für“ kannst du einzelne Artikel einer Person allein zuordnen.</span></p>
  <div class="card" style="padding:0 12px">${RC.items.map((it,i)=>`<div class="rc-item">
      <input class="inp" id="rc-n-${i}" value="${esc(it.name)}" aria-label="Artikel">
      <input class="inp num price" id="rc-p-${i}" inputmode="decimal" value="${centsToInput(it.cents)}" aria-label="Preis in €">
      <button class="iconbtn" data-act="rc-rm" data-i="${i}" aria-label="Position entfernen">${ICON_X}</button>
      <div class="sub2">${catSelect('rc-c-'+i,CATS.includes(it.category)?it.category:'Sonstiges')}
        <select class="inp shared-only" id="rc-f-${i}" aria-label="Für wen"><option value="all">Für: alle</option>${ms.map(m=>`<option value="${m.id}" ${it.for===m.id?'selected':''}>Für: nur ${esc(m.name)}</option>`).join('')}</select></div>
    </div>`).join('')||'<div class="empty"><span>Noch keine Positionen.</span></div>'}</div>
  <div class="rc-sum" id="rc-sum"></div>
  ${privNote('rc-privnote','diesen Bon')}
  <div class="foot">${RC.id?`<button class="btn danger" data-act="rc-del">Löschen</button>`:''}<div class="right"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn primary w" data-act="rc-save">Als Ausgabe speichern</button></div></div>`;
  root.oninput=root.onchange=ev=>{if(ev.target.id?.startsWith('rc-'))rcSync()};
  rcSync();
}
function rcSync(){
  // read the form back into RC and refresh the summary
  if(!$('#rc-store'))return;
  RC.store=$('#rc-store').value;RC.date=$('#rc-date').value;RC.payer=$('#rc-payer').value;
  members().forEach(m=>{const c=$('#rc-part-'+m.id);if(c)RC.parts[m.id]=c.checked});
  RC.items.forEach((it,i)=>{it.name=$('#rc-n-'+i).value;const c=parseEur($('#rc-p-'+i).value);it.cents=Number.isNaN(c)?NaN:c;it.category=$('#rc-c-'+i).value;it.for=$('#rc-f-'+i).value});
  const r=rcShares(),el=$('#rc-sum');
  RC.priv=!!(S.me&&!r.err&&RC.payer===S.me&&members().every(m=>(RC.parts[m.id]!==false)===(m.id===S.me))&&RC.items.every(it=>!it.for||it.for==='all'||it.for===S.me));
  const pn=$('#rc-privnote');if(pn)pn.hidden=!RC.priv;
  const sum=RC.items.reduce((s,it)=>s+(Number.isNaN(it.cents)?0:it.cents),0);
  const byCat={};RC.items.forEach(it=>{if(!Number.isNaN(it.cents))byCat[it.category]=(byCat[it.category]||0)+it.cents});
  el.innerHTML=`<div class="ln"><span>Summe der Positionen</span><b class="num">${eur(sum)}</b></div>
    ${RC.bonTotal!=null&&RC.bonTotal!==sum?`<div class="ln ${Math.abs(RC.bonTotal-sum)>0?'neg':''}"><span>Summe laut Bon</span><span class="num">${eur(RC.bonTotal)} · Differenz ${eur(RC.bonTotal-sum)}</span></div>`:''}
    <div class="ln mut"><span>${Object.entries(byCat).sort((a,b)=>b[1]-a[1]).map(([c,v])=>`${esc(c)} ${eur(v)}`).join(' · ')}</span></div>
    ${RC.priv?'':`<div class="ln ${r.err?'neg':''}"><span>${r.err?esc(r.err):Object.entries(r.shares).map(([k,v])=>`${esc(mName(k))} trägt ${eur(v)}`).join(' · ')}</span></div>`}
    ${RC.payer===JOINT&&!r.err&&!RC.priv?`<div class="ln mut"><span>${(()=>{const fake={payer:JOINT,cents:sum,shares:r.shares};const n=Object.fromEntries(paidBy(fake));const owe=members().map(m=>[m,(r.shares[m.id]||0)-(n[m.id]||0)]).filter(([,v])=>v>0);
      return owe.length?'Vom Gemeinschaftskonto bezahlt. Für Artikel nur für eine Person entsteht ein Ausgleich: '+owe.map(([m,v])=>`${esc(m.name)} schuldet ${eur(v)}`).join(', ')+'.':'Vom Gemeinschaftskonto bezahlt. Niemand schuldet dafür jemandem etwas.'})()}</span></div>`:''}`;
}
function rcShares(){
  if(RC.items.some(it=>Number.isNaN(it.cents)))return{err:'Ein Preis ist keine Zahl.'};
  const parts=members().filter(m=>RC.parts[m.id]!==false).map(m=>m.id);
  const shares={};let all=0;
  RC.items.forEach(it=>{if(it.for&&it.for!=='all')shares[it.for]=(shares[it.for]||0)+it.cents;else all+=it.cents});
  if(all!==0&&!parts.length)return{err:'Wähle aus, zwischen wem geteilt wird.'};
  const k=parts.length;parts.forEach((id,i)=>{shares[id]=(shares[id]||0)+Math.round(all*(i+1)/k)-Math.round(all*i/k)});
  for(const key in shares)if(!shares[key])delete shares[key];
  return{shares};
}
async function rcScan(file){
  if(!S.img)return;
  const mine=RC;RC.busy=true;RC.error='';RC.ctl=new AbortController();rcRender();
  const alive=()=>RC===mine;
  const prompt=`Das Bild zeigt einen Kassenzettel (Bon), meist aus einem deutschen Geschäft.
Lies jede gekaufte Position ab und ordne sie genau einer dieser Kategorien zu: ${CATS.join(', ')}.
Regeln:
- "price" ist der Gesamtpreis der Zeile in Euro als Zahl (Menge × Einzelpreis), z. B. 2.38.
- Rabatte, Coupons und Pfand-Rückgaben sind eigene Positionen mit negativem Preis. Pfand beim Kauf ist eine Position mit positivem Preis in derselben Kategorie wie der Artikel.
- Schreibe abgekürzte Artikelnamen verständlich aus (z. B. "BIO H-MILCH 1,5%" -> "Bio H-Milch 1,5 %"), ohne zu erfinden.
- Ignoriere Zwischensummen, Gesamtsumme, Zahlungsart, Steuerzeilen und Rückgeld als Positionen.
- "total" ist die zu zahlende Endsumme laut Bon, "date" das Kaufdatum als YYYY-MM-DD, "store" der Name des Geschäfts. Unlesbares als null.
Antworte nur mit JSON in dieser Form:
{"store":"Rewe","date":"2026-11-07","total":23.45,"items":[{"name":"Bio H-Milch 1,5 %","price":1.19,"category":"Lebensmittel"}]}
Wenn kein Kassenzettel zu sehen ist, antworte mit {"items":[]}.`;
  try{
    const res=await scanJSON(prompt,file,RC.ctl.signal);
    const items=(Array.isArray(res?.items)?res.items:[]).filter(x=>x&&typeof x.name==='string'&&Number.isFinite(Number(x.price)))
      .map(x=>({name:x.name.trim().slice(0,120),cents:Math.round(Number(x.price)*100),category:CATS.includes(x.category)?x.category:'Sonstiges',for:'all'})).slice(0,150);
    if(!alive())return;
    RC.busy=false;
    if(!items.length){RC.error='Auf dem Foto habe ich keine Positionen erkannt. Versuch ein schärferes Foto, auf dem der ganze Bon zu sehen ist.';rcRender();return}
    RC.items=items;
    if(typeof res.store==='string'&&res.store.trim())RC.store=res.store.trim().slice(0,60);
    if(/^\d{4}-\d{2}-\d{2}$/.test(res.date||'')&&res.date<=today())RC.date=res.date;
    RC.bonTotal=Number.isFinite(Number(res.total))&&res.total!==null?Math.round(Number(res.total)*100):null;
    rcRender();
  }catch(e){
    if(!alive())return;
    RC.busy=false;const c=e?.code;
    if(c==='cancelled')RC.error='';
    else if(c==='offline')RC.error='Ohne Internet geht das Scannen nicht. Du kannst die Positionen selbst eintippen.';
    else if(c==='not_granted')RC.error=e.msg||'Der Scan-Server hat die Anfrage abgelehnt.';
    else if(c==='rate_limited')RC.error='Gerade zu viele Anfragen oder das API-Guthaben ist aufgebraucht. Versuch es später noch einmal.';
    else if(c==='image_rejected')RC.error='Dieses Bild kann ich nicht lesen. Nimm ein JPG oder PNG.';
    else if(c==='invalid_json')RC.error='Der Bon konnte nicht sauber ausgelesen werden. Versuch es noch einmal oder mit einem schärferen Foto.';
    else RC.error='Das Foto konnte nicht gelesen werden. Bitte noch einmal versuchen.';
    rcRender();
  }
}
async function rcSave(){
  rcSync();
  const items=RC.items.filter(it=>it.name.trim()||it.cents);
  if(!items.length){toast('Füge mindestens eine Position hinzu.');return}
  const r=RC.priv?{shares:{}}:rcShares();if(r.err){toast(r.err);return}
  if(!RC.id)lsSet('hh-lastpayer',RC.payer);
  const cents=items.reduce((s,it)=>s+it.cents,0);if(!(cents>0)){toast('Die Summe muss größer als 0 sein.');return}
  const byCat={};items.forEach(it=>byCat[it.category]=(byCat[it.category]||0)+it.cents);
  const main=Object.entries(byCat).sort((a,b)=>b[1]-a[1])[0][0];
  const msg=`Bon gespeichert: ${eur(cents)} in ${Object.keys(byCat).length} ${Object.keys(byCat).length===1?'Kategorie':'Kategorien'}`;
  if(RC.priv){
    const old=RC.origPriv?S.priv.find(x=>x.id===RC.id):null;
    const pdoc={title:RC.store.trim()||'Einkauf',cents,date:RC.date||today(),category:main,items:items.map(it=>({name:it.name.trim()||'Artikel',cents:it.cents,category:it.category})),bonTotal:RC.bonTotal,at:old?.at||Date.now()};
    await privWrite('expenses',RC.origPriv?RC.id:null,pdoc);
    if(RC.id&&RC.origPriv===false)await save(()=>S.db.doc('expenses/'+RC.id).delete());
    closeSheet();RC=null;toast(msg);return;
  }
  if(RC.id&&RC.origPriv){const id=RC.id;RC.id=null;RC.origPriv=null;privWrite('expenses',id,null)}
  const orig=S.expenses.find(x=>x.id===RC.id);
  const doc={kind:'expense',title:RC.store.trim()||'Einkauf',cents,payer:RC.payer,date:RC.date||today(),category:main,mode:'items',shares:r.shares,
    raw:{parts:RC.parts},items:items.map(it=>({name:it.name.trim()||'Artikel',cents:it.cents,category:it.category,for:it.for||'all'})),bonTotal:RC.bonTotal,at:orig?.at||Date.now(),by:S.me||null};
  const col=S.db.collection('expenses');
  const ok=await save(()=>RC.id?col.doc(RC.id).set(doc):col.add(doc));
  if(ok){closeSheet();RC=null;toast(msg)}
}

/* Settle */
function settleSheet(e,pre){
  const ms=members();const to=e?Object.keys(e.shares||{})[0]:pre?.to;
  const from=e?.payer||pre?.from||S.me||ms[0]?.id;
  openSheet(`${sheetHead(e?'Zahlung bearbeiten':'Zahlung erfassen')}
  <p class="hint" style="margin:0">Trag ein, wenn jemand Geld überwiesen oder bar gegeben hat. Das gleicht den Kontostand aus.</p>
  <div class="grid2">
    <div class="field"><label for="st-from">Wer hat gezahlt?</label><select class="inp" id="st-from">${memberOpts(from)}</select></div>
    <div class="field"><label for="st-to">An wen?</label><select class="inp" id="st-to">${memberOpts(to||ms.find(m=>m.id!==from)?.id)}</select></div>
    <div class="field"><label for="st-amount">Betrag in €</label><input class="inp num" id="st-amount" inputmode="decimal" value="${e?centsToInput(e.cents):pre?.c?centsToInput(pre.c):''}"></div>
    <div class="field"><label for="st-date">Datum</label><input class="inp" type="date" id="st-date" value="${e?.date||today()}"></div>
  </div>
  <div class="foot">${e?`<button class="btn danger" data-act="st-del" data-id="${e.id}">Löschen</button>`:''}<div class="right"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn primary w" data-act="st-save" data-id="${e?.id||''}">Als bezahlt speichern</button></div></div>`);
}
async function saveSettle(id){
  const from=$('#st-from').value,to=$('#st-to').value,c=parseEur($('#st-amount').value);
  if(from===to){toast('Zahler und Empfänger müssen verschiedene Personen sein.');return}
  if(!(c>0)){toast('Gib einen Betrag größer als 0 ein.');return}
  const doc={kind:'payment',title:'Ausgleichszahlung',cents:c,payer:from,shares:{[to]:c},date:$('#st-date').value||today(),by:S.me||null};
  const col=S.db.collection('expenses');
  const ok=await save(()=>id?col.doc(id).set({...doc,at:S.expenses.find(x=>x.id===id)?.at||Date.now()}):col.add({...doc,at:Date.now()}));
  if(ok){closeSheet();toast('Zahlung gespeichert')}
}

/* Chore */
function choreSheet(c){
  const ev=c?.every||7;const isPreset=EVERY_PRESETS.includes(ev);
  const cu=ev>=30?[deNum(monthsOf(ev)),30]:ev%7===0?[ev/7,7]:[ev,1];
  openSheet(`${sheetHead(c?'Aufgabe bearbeiten':'Neue Aufgabe')}
  <div class="field"><label for="ch-title">Aufgabe</label><input class="inp" id="ch-title" value="${esc(c?.title||'')}" placeholder="z. B. Bad putzen"></div>
  <div class="grid2">
    <div class="field"><label for="ch-every">Wie oft?</label><select class="inp" id="ch-every">${EVERY_PRESETS.map(n=>`<option value="${n}" ${n===ev?'selected':''}>${everyLabel(n)}</option>`).join('')}<option value="custom" ${isPreset?'':'selected'}>Eigener Rhythmus …</option></select></div>
    <div class="field"><label for="ch-points">Punkte</label><select class="inp" id="ch-points">${[1,2,3,4,5].map(n=>`<option ${n===(c?.points||2)?'selected':''}>${n}</option>`).join('')}</select></div>
    <div class="field"><label for="ch-who">Wer ist dran?</label><select class="inp" id="ch-who">${memberOpts(c?.assignee||S.me||members()[0]?.id)}</select></div>
    <div class="field"><label for="ch-last">Zuletzt erledigt</label><input class="inp" type="date" id="ch-last" value="${c?.last||''}"></div>
  </div>
  <div class="field" id="ch-custom" ${isPreset?'hidden':''}><span class="lbl">Eigener Rhythmus</span>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span>alle</span>
      <input class="inp num" id="ch-n" inputmode="decimal" value="${cu[0]}" style="width:90px;flex:0 0 90px" aria-label="Anzahl">
      <select class="inp" id="ch-unit" style="width:auto;flex:1;min-width:120px" aria-label="Einheit"><option value="1" ${cu[1]===1?'selected':''}>Tage</option><option value="7" ${cu[1]===7?'selected':''}>Wochen</option><option value="30" ${cu[1]===30?'selected':''}>Monate</option></select>
    </div><span class="hint" id="ch-prev"></span></div>
  <label class="splitrow" style="border:0"><input type="checkbox" id="ch-rotate" ${c?.rotate===false?'':'checked'}><span class="n" style="font-weight:500">Nach dem Erledigen ist die nächste Person dran</span></label>
  <div class="foot">${c?`<button class="btn danger" data-act="ch-del" data-id="${c.id}">Löschen</button>`:''}<div class="right"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn primary w" data-act="ch-save" data-id="${c?.id||''}">Speichern</button></div></div>`,
  root=>{const sel=$('#ch-every'),box=$('#ch-custom');
    const prev=()=>{const d=customDays();$('#ch-prev').textContent=d?`= ${everyLabel(d)}`:'Gib eine Zahl ein, z. B. 1,5.'};
    sel.addEventListener('change',()=>{box.hidden=sel.value!=='custom';if(!box.hidden){prev();$('#ch-n').focus()}});
    $('#ch-n').addEventListener('input',prev);$('#ch-unit').addEventListener('change',prev);prev()});
}
function customDays(){const n=Number($('#ch-n').value.trim().replace(',','.'));if(!(n>0))return 0;const d=Math.round(n*(+$('#ch-unit').value));return d>=1?Math.min(d,3650):0}
async function saveChore(id){
  const title=$('#ch-title').value.trim();if(!title){toast('Gib der Aufgabe einen Namen.');return}
  const every=$('#ch-every').value==='custom'?customDays():+$('#ch-every').value;
  if(!every){toast('Gib beim eigenen Rhythmus eine Zahl ab 1 ein.');return}
  const doc={title,every,points:+$('#ch-points').value,assignee:$('#ch-who').value,last:$('#ch-last').value||null,rotate:$('#ch-rotate').checked};
  const ok=await save(()=>id?S.db.doc('chores/'+id).update(doc):S.db.collection('chores').add({...doc,log:[],at:Date.now()}));
  if(ok){closeSheet();toast('Aufgabe gespeichert')}
}
async function choreDone(id){
  const c=S.chores.find(x=>x.id===id);if(!c)return;
  const who=S.me||c.assignee;const ms=members();
  let next=c.assignee;if(c.rotate!==false&&ms.length>1){const i=ms.findIndex(m=>m.id===who);next=ms[(i+1)%ms.length].id}
  const log=[...(c.log||[]),{m:who,d:today(),p:c.points||1}].slice(-40);
  const ok=await save(()=>S.db.doc('chores/'+id).update({last:today(),assignee:next,log}));
  if(ok)toast(`${c.title}: erledigt, +${c.points||1} Punkte`);
}

/* Upload */
function parseLines(text){
  return text.split(/\r?\n|;/).map(l=>l.replace(/^\s*(?:[-*•·–]|\[\s?[xX ]?\]|\d+[.)])\s*/,'').trim()).filter(Boolean).map(l=>{
    const m=l.match(/^(\d+(?:[.,]\d+)?\s*(?:x|×|g|kg|ml|l|stk\.?|stück|pck\.?|packung(?:en)?|dosen?|fl\.?|flaschen?|bund|becher)?)\s+(.+)$/i);
    return m?{name:m[2].trim(),qty:m[1].trim()}:{name:l,qty:''};
  }).filter(x=>x.name.length<=120).slice(0,80);
}
function uploadSheet(){
  openSheet(`${sheetHead('Liste hochladen')}
  <p class="hint" style="margin:0">Füge eine Liste ein (ein Artikel pro Zeile), lade eine Textdatei hoch${S.img?' oder fotografiere einen Einkaufszettel':''}. Prüfe die Liste und füge sie dann hinzu.</p>
  <div class="row-actions">
    <label class="btn ghost sm" for="up-file">Textdatei wählen</label><input type="file" id="up-file" accept=".txt,.csv,.md,text/plain" hidden>
    <span ${S.img?'':'hidden'} id="up-photo-wrap"><label class="btn lemon sm" for="up-photo">Foto vom Zettel</label><input type="file" id="up-photo" accept="${esc((S.img?.mediaTypes||['image/jpeg','image/png']).join(','))}" hidden></span>
  </div>
  <div class="field"><label for="up-text">Artikel</label><textarea class="inp" id="up-text" rows="7" placeholder="2 Hafermilch&#10;Bananen&#10;500 g Nudeln&#10;Spülmittel"></textarea></div>
  <div class="hint" id="up-hint"></div>
  <div class="foot"><div class="right"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn primary w" data-act="up-add">Zur Liste hinzufügen</button></div></div>`,
  root=>{
    const t=$('#up-text'),h=$('#up-hint');
    const upd=()=>{const n=parseLines(t.value).length;h.textContent=n?`${n} Artikel erkannt`:'';h.className='hint'};t.addEventListener('input',upd);
    $('#up-file').addEventListener('change',async ev=>{const f=ev.target.files[0];if(!f)return;t.value=(t.value?t.value+'\n':'')+(await f.text());upd();ev.target.value=''});
    $('#up-photo').addEventListener('change',async ev=>{const f=ev.target.files[0];if(!f||!S.img)return;ev.target.value='';
      h.className='hint';h.textContent='Lese den Zettel …';
      try{
        const res=await scanJSON('Das Bild zeigt einen Einkaufszettel oder eine Einkaufsliste (meist auf Deutsch, oft handschriftlich). Lies jeden Artikel ab. Antworte nur mit einem JSON-Array aus Objekten {"name": string, "qty": string}; qty ist die Menge, wenn eine dasteht, sonst "". Beispiel: [{"name":"Hafermilch","qty":"2"},{"name":"Bananen","qty":""}]. Wenn kein Einkaufszettel zu sehen ist, antworte mit [].',f);
        const items=Array.isArray(res)?res.filter(x=>x&&typeof x.name==='string'&&x.name.trim()):[];
        if(!items.length){h.textContent='Auf dem Foto habe ich keine Artikel gefunden. Versuch ein schärferes Foto.';h.className='hint bad';return}
        t.value=(t.value?t.value+'\n':'')+items.map(x=>(x.qty?String(x.qty).trim()+' ':'')+x.name.trim()).join('\n');upd();
      }catch(e){
        const c=e?.code;h.className='hint bad';
        if(c==='offline')h.textContent='Ohne Internet geht die Fotoerkennung nicht. Tippe die Liste ein oder versuch es später.';
        else if(c==='not_granted')h.textContent=e.msg||'Der Scan-Server hat die Anfrage abgelehnt.';
        else if(c==='rate_limited')h.textContent='Gerade zu viele Anfragen. Versuch es in ein paar Minuten noch einmal.';
        else if(c==='image_rejected')h.textContent='Dieses Bild kann ich nicht lesen. Nimm ein JPG oder PNG.';
        else if(c==='cancelled')h.textContent='';
        else h.textContent='Das Foto konnte nicht gelesen werden. Bitte noch einmal versuchen.';
      }});
  });
}
async function addItems(items){
  const col=S.db.collection('shopping');const now=Date.now();
  return save(()=>Promise.all(items.map((it,i)=>col.add({name:it.name,qty:it.qty||'',done:false,by:S.me||null,at:now+i}))));
}

/* Settings */
function settingsSheet(){
  const ms=members();
  openSheet(`${sheetHead('Haushalt')}
  <div class="field"><label for="se-name">Name des Haushalts</label><input class="inp" id="se-name" value="${esc(S.meta.name||'')}"></div>
  <div class="field"><span class="lbl">Mitbewohner</span>${ms.map(m=>`<div class="splitrow">${av(m.id)}<input class="inp" style="flex:1;width:auto;text-align:left" id="se-m-${m.id}" value="${esc(m.name)}" aria-label="Name"></div>`).join('')}
    ${ms.length<6?`<div class="splitrow"><span class="av p3">+</span><input class="inp" style="flex:1;width:auto;text-align:left" id="se-new" placeholder="Weitere Person (optional)" aria-label="Weitere Person"></div>`:''}</div>
  <div class="field"><label for="se-me">Auf diesem Gerät bin ich</label><select class="inp" id="se-me">${memberOpts(S.me)}</select></div>
  <div class="field"><span class="lbl">Zugang per E-Mail</span>
    <div class="card" style="padding:0 12px">${(S.meta.emails||[]).map(e=>`<div class="splitrow"><span class="n" style="font-weight:500;overflow-wrap:anywhere">${esc(e)}${e===S.email?' <span class="mut">(du)</span>':''}</span>${e===S.email?'':`<button class="btn danger sm" data-act="se-rm-mail" data-mail="${esc(e)}">Entfernen</button>`}</div>`).join('')}</div>
    <input class="inp" id="se-mail" type="email" autocapitalize="off" inputmode="email" placeholder="Weitere E-Mail einladen (optional)">
    <span class="hint">Wer hier steht, kann sich mit dieser Adresse registrieren und sieht euren Haushalt.</span></div>
  <div class="foot"><button class="btn ghost" data-act="logout">Abmelden</button><div class="right"><button class="btn ghost" data-act="close">Abbrechen</button><button class="btn primary" data-act="se-save">Speichern</button></div></div>`);
}
async function iAm(id){
  S.me=id;lsSet('hh-me',id);render();
  if(S.uid&&!S.ro){const ms=members().map(m=>{const c={...m};if(c.uid===S.uid&&c.id!==id)delete c.uid;if(c.id===id)c.uid=S.uid;return c});
    if(JSON.stringify(ms)!==JSON.stringify(members()))try{await S.db.doc('meta/household').update({members:ms})}catch(e){}}
}

/* ---------- Events ---------- */
const armed=new Map();
function confirmTwice(btn,label){if(armed.get(btn)){armed.delete(btn);return true}armed.set(btn,1);const old=btn.innerHTML;btn.textContent=label||'Wirklich löschen?';setTimeout(()=>{if(armed.get(btn)){armed.delete(btn);btn.innerHTML=old}},3000);return false}

document.addEventListener('change',ev=>{
  const t=ev.target;if(!t.dataset)return;
  if(t.dataset.kunit!==undefined){const x=(S.kue?.inventory||[]).find(i=>i.id===t.dataset.kunit);if(!x)return;const m=invUnits();m[x.name]=t.value;lsSet('hh-kue-units',JSON.stringify(m));renderKueche();return}
  if(t.dataset.kinv===undefined)return;
  const q=Number(String(t.value).replace(',','.'));if(!Number.isFinite(q)||q<0){toast('Bitte eine Zahl eingeben.');return}
  const x=(S.kue?.inventory||[]).find(i=>i.id===t.dataset.kinv);const base=x?q*unitFac(x,invUnit(x)):q;
  kueChange({type:'inv',item:t.dataset.kinv,qty:+base.toFixed(2)});toast('Menge geändert');
});
document.addEventListener('click',async ev=>{
  const tab=ev.target.closest('[data-tab]');if(tab){location.hash=tab.dataset.tab;show(tab.dataset.tab);return}
  const sb=ev.target.closest('[data-sub]');if(sb){S.expSub=sb.dataset.sub;lsSet('hh-sub',S.expSub);renderSub();return}
  const mb=ev.target.closest('[data-mine]');if(mb){S.mineFilter=mb.dataset.mine;lsSet('hh-minef',S.mineFilter);renderMine();return}
  const pb=ev.target.closest('[data-pin]');if(pb){S.pinSub=pb.dataset.pin;lsSet('hh-pin',S.pinSub);renderPin();return}
  const kb=ev.target.closest('[data-kue]');if(kb){S.kueSub=kb.dataset.kue;lsSet('hh-kue',S.kueSub);renderKueche();return}
  const b=ev.target.closest('[data-act]');if(!b)return;const a=b.dataset.act,id=b.dataset.id;
  switch(a){
    case 'kue-cooked':kueChange({type:'cooked',unit:id,value:b.dataset.v==='1'});toast(b.dataset.v==='1'?'Als gekocht markiert':'Haken entfernt');break;
    case 'kue-plan':planSheet();break;
    case 'kue-plan-send':planSend();break;
    case 'kue-rnew':recipeSheet();break;
    case 'kue-rimp':importSheet();break;
    case 'kue-rimp-send':importSend();break;
    case 'kue-rimp-del':if(RI){RI.photos.splice(+id,1);b.closest('span')?.remove()}break;
    case 'kue-rf-add':RF.ing.push({name:'',qty:'',unit:'g',staple:false});rfIngRender();break;
    case 'kue-rf-del':RF.ing.splice(+id,1);if(!RF.ing.length)RF.ing.push({name:'',qty:'',unit:'g',staple:false});rfIngRender();break;
    case 'kue-rf-save':recipeSave();break;
    case 'kue-wish':ev.preventDefault();kueChange({type:'wish',item:id,value:b.dataset.v==='1'});break;
    case 'kue-check':kueChange({type:'check',item:id,value:b.dataset.v==='1'});break;
    case 'kue-invdel':if(confirmTwice(b,'Löschen?'))kueChange({type:'invdel',item:id});break;
    case 'rep-prev':S.repMonth=ymAdd(S.repMonth||today().slice(0,7),-1);renderReport();break;
    case 'rep-next':{const n=ymAdd(S.repMonth||today().slice(0,7),1);if(n<=today().slice(0,7)){S.repMonth=n;renderReport()}break}
    case 'mine-edit':{const e=S.priv.find(x=>x.id===id);if(!e)break;if(e.items?.length)receiptSheet(e,true);else expenseSheet(e,null,false,true);break}
    case 'mine-prev':S.mineMonth=ymAdd(S.mineMonth||today().slice(0,7),-1);renderMine();break;
    case 'mine-next':{const n=ymAdd(S.mineMonth||today().slice(0,7),1);if(n<=today().slice(0,7)){S.mineMonth=n;renderMine()}break}
    case 'rec-new':expenseSheet(null,null,true);break;
    case 'rec-edit':{const p=!!b.dataset.priv;const r=(p?S.privRec:S.recurring).find(x=>x.id===id);if(r)expenseSheet(r,null,true,p);break}
    case 'close':closeSheet();break;
    case 'settings':settingsSheet();break;
    case 'iam':iAm(id);break;
    case 'setup-save':createHousehold(b);break;
    case 'su-retry':lsSet('hh-id','');findHousehold();break;
    case 'logout':closeSheet();lsSet('hh-id','');lsSet('hh-me','');S.me=null;stopHousehold();signOut(auth);break;
    case 'au-toggle':S.authMode=S.authMode==='login'?'register':'login';renderAuth();break;
    case 'au-reset':authReset();break;
    case 'vf-check':verifyCheck();break;
    case 'vf-resend':try{await sendEmailVerification(auth.currentUser);$('#vf-msg').textContent='E-Mail ist unterwegs.'}catch(e){$('#vf-msg').textContent=authError(e)}break;
    case 'se-rm-mail':{const m=b.dataset.mail;if(!confirmTwice(b,'Sicher?'))return;
      if(await save(()=>S.db.doc('meta/household').update({emails:(S.meta.emails||[]).filter(x=>x!==m)}))){closeSheet();toast(m+' hat keinen Zugang mehr')}break}
    case 'toggle':{const it=S.shopping.find(x=>x.id===id);if(it)save(()=>S.db.doc('shopping/'+id).update({done:!it.done,doneAt:Date.now()}));break}
    case 'del-item':save(()=>S.db.doc('shopping/'+id).delete());break;
    case 'clear-done':{const d=S.shopping.filter(i=>i.done);if(!confirmTwice(b,`${d.length} entfernen?`))return;save(()=>Promise.all(d.map(i=>S.db.doc('shopping/'+i.id).delete())));break}
    case 'finish':{const d=S.shopping.filter(i=>i.done);const names=d.map(i=>i.name);
      const ok=await save(()=>Promise.all(d.map(i=>S.db.doc('shopping/'+i.id).delete())));
      if(ok){expenseSheet(null,{title:'Einkauf'+(names.length?': '+names.slice(0,4).join(', ')+(names.length>4?' …':''):''),category:'Lebensmittel'});setTimeout(()=>$('#ex-amount')?.focus(),50)}break}
    case 'upload':uploadSheet();break;
    case 'up-add':{const items=parseLines($('#up-text').value);if(!items.length){toast('Keine Artikel gefunden. Ein Artikel pro Zeile.');return}if(await addItems(items)){closeSheet();toast(`${items.length} Artikel hinzugefügt`)}break}
    case 'expense-new':expenseSheet(null);break;
    case 'expense-edit':{const e=S.expenses.find(x=>x.id===id);if(e?.items?.length)receiptSheet(e);else expenseSheet(e);break}
    case 'receipt':receiptSheet(null);break;
    case 'rc-stop':RC?.ctl?.abort();break;
    case 'rc-manual':RC.items.push({name:'',cents:0,category:'Lebensmittel',for:'all'});rcRender();break;
    case 'rc-add':rcSync();RC.items.push({name:'',cents:0,category:RC.items.at(-1)?.category||'Lebensmittel',for:'all'});rcRender();$('#rc-n-'+(RC.items.length-1))?.focus();break;
    case 'rc-rm':rcSync();RC.items.splice(+b.dataset.i,1);rcRender();break;
    case 'rc-save':rcSave();break;
    case 'rc-del':if(!confirmTwice(b))break;if(RC.origPriv){await privWrite('expenses',RC.id,null);closeSheet();toast('Bon gelöscht')}else if(await save(()=>S.db.doc('expenses/'+RC.id).delete())){closeSheet();toast('Bon gelöscht')}break;
    case 'ex-save':saveExpense();break;
    case 'ex-del':if(confirmTwice(b))deleteExpenseSheet();break;
    case 'settle':settleSheet(null,{from:b.dataset.from,to:b.dataset.to,c:+b.dataset.c});break;
    case 'settle-new':settleSheet(null);break;
    case 'settle-edit':settleSheet(S.expenses.find(x=>x.id===id));break;
    case 'st-save':saveSettle(id);break;
    case 'st-del':if(confirmTwice(b)&&await save(()=>S.db.doc('expenses/'+id).delete())){closeSheet();toast('Zahlung gelöscht')}break;
    case 'chore-new':choreSheet(null);break;
    case 'chore-edit':choreSheet(S.chores.find(x=>x.id===id));break;
    case 'ch-save':saveChore(id);break;
    case 'ch-del':if(confirmTwice(b)&&await save(()=>S.db.doc('chores/'+id).delete())){closeSheet();toast('Aufgabe gelöscht')}break;
    case 'chore-done':choreDone(id);break;
    case 'del-note':if(confirmTwice(b,'?'))save(()=>S.db.doc('notes/'+id).delete());break;
    case 'task-toggle':{const t=S.notes.find(x=>x.id===id);if(t)save(()=>S.db.doc('notes/'+id).update(t.done?{done:false,doneAt:null,doneBy:null}:{done:true,doneAt:Date.now(),doneBy:S.me||null}));break}
    case 'task-edit':{const t=S.notes.find(x=>x.id===id);if(t)taskSheet(t);break}
    case 'task-save':{const text=$('#tk-text').value.trim();if(!text){toast('Gib der Aufgabe einen Namen.');return}
      if(await save(()=>S.db.doc('notes/'+id).update({text:text.slice(0,300),who:$('#tk-who').value||'',due:$('#tk-due').value||''}))){closeSheet();toast('Aufgabe gespeichert')}break}
    case 'task-del':if(confirmTwice(b)&&await save(()=>S.db.doc('notes/'+id).delete())){closeSheet();toast('Aufgabe gelöscht')}break;
    case 'task-showdone':S.showDone=!S.showDone;renderTasks();break;
    case 'task-clear':{const d=S.notes.filter(n=>isTask(n)&&n.done);if(!confirmTwice(b,`${d.length} löschen?`))return;save(()=>Promise.all(d.map(n=>S.db.doc('notes/'+n.id).delete())));break}
    case 'se-save':{const ms=members().map(m=>({...m,name:$('#se-m-'+m.id).value.trim()||m.name}));const nn=$('#se-new')?.value.trim();
      if(nn){let k=ms.length+1;while(ms.some(m=>m.id==='m'+k))k++;ms.push({id:'m'+k,name:nn})}
      const me=$('#se-me').value;const nm=$('#se-mail').value.trim().toLowerCase();
      if(nm&&!MAIL_RE.test(nm)){toast('Die E-Mail-Adresse sieht nicht richtig aus.');return}
      const emails=[...new Set([...(S.meta.emails||[]),...(nm?[nm]:[])])];
      const ok=await save(()=>S.db.doc('meta/household').update({name:$('#se-name').value.trim()||'Unser Haushalt',members:ms,emails}));
      if(ok){closeSheet();if(me!==S.me)iAm(me);toast('Gespeichert')}break}
  }
});
$('#add-form').addEventListener('submit',async ev=>{ev.preventDefault();const n=$('#add-name').value.trim();if(!n)return;const q=$('#add-qty').value.trim();
  $('#add-name').value='';$('#add-qty').value='';$('#add-name').focus();
  const items=n.includes(',')&&!q?n.split(',').map(s=>s.trim()).filter(Boolean).map(x=>({name:x,qty:''})):[{name:n,qty:q}];addItems(items)});
$('#note-form').addEventListener('submit',async ev=>{ev.preventDefault();const t=$('#note-text').value.trim();if(!t)return;
  if(await save(()=>S.db.collection('notes').add({text:t.slice(0,2000),by:S.me||null,at:Date.now()})))$('#note-text').value=''});
$('#task-form').addEventListener('submit',async ev=>{ev.preventDefault();const t=$('#task-text').value.trim();if(!t){$('#task-text').focus();return}
  const doc={kind:'task',text:t.slice(0,300),who:$('#task-who').value||'',due:$('#task-due').value||'',done:false,by:S.me||null,at:Date.now()};
  $('#task-text').value='';$('#task-due').value='';$('#task-who').value='';
  if(await save(()=>S.db.collection('notes').add(doc)))toast('Aufgabe hinzugefügt')});

/* ---------- Firebase: Anmeldung, Haushalt, Speicher ---------- */
const MAIL_RE=/^[^@\s]+@[^@\s]+\.[^@\s]+$/;
let auth=null,fs=null,unsubs=[],bookTimer=null;

/* Small adapter so the rest of the app keeps its simple db.doc()/db.collection() calls.
   Writes return immediately: Firestore saves them on the phone first and syncs as soon as there is a connection. */
function makeDb(hid){
  const hRef=doc(fs,'households',hid);
  const ref=p=>p==='meta/household'?hRef:doc(hRef,...p.split('/'));
  const fire=p=>{p.catch(failWrite);return Promise.resolve()};
  const wrapDoc=r=>({
    set:d=>fire(setDoc(r,d)),
    update:d=>fire(updateDoc(r,d)),
    delete:()=>fire(deleteDoc(r)),
    onSnapshot:(next,err)=>onSnapshot(r,{includeMetadataChanges:true},s=>next({id:s.id,exists:s.exists(),data:()=>s.data(),metadata:s.metadata}),err)});
  return{
    doc:p=>wrapDoc(ref(p)),
    collection:c=>{const cr=collection(hRef,c);return{
      add:d=>{const r=doc(cr);return fire(setDoc(r,d)).then(()=>wrapDoc(r))},
      doc:id=>wrapDoc(id?doc(cr,id):doc(cr)),
      onSnapshot:(next,err)=>onSnapshot(cr,{includeMetadataChanges:true},next,err)}}};
}

function stopHousehold(){
  unsubs.forEach(u=>{try{u()}catch(e){}});unsubs=[];
  Object.assign(S,{kue:null,kueReady:false,kuePending:[],kueFotos:{},db:null,meta:null,metaReady:false,shopping:[],expenses:[],chores:[],notes:[],recurring:[],ready:{},slow:false,fail:null,priv:[],privReady:false,privErr:null,privRec:[],privRecReady:false,privRecErr:null});
}
/* Private entries live outside the household: users/{uid}/expenses and users/{uid}/recurring */
function startPrivate(){
  if(!S.uid)return;
  const refresh=()=>{if(S.expSub==='mine')renderMine()};
  unsubs.push(onSnapshot(collection(fs,'users',S.uid,'expenses'),{includeMetadataChanges:true},
    s=>{S.priv=s.docs.map(d=>({id:d.id,...d.data()}));S.privReady=true;S.privErr=null;refresh();if(!s.metadata.fromCache)bookPrivRecurring()},
    e=>{S.privErr=e?.code||'error';S.privReady=true;refresh()}));
  unsubs.push(onSnapshot(collection(fs,'users',S.uid,'recurring'),{includeMetadataChanges:true},
    s=>{S.privRec=s.docs.map(d=>({id:d.id,...d.data()}));S.privRecReady=true;S.privRecErr=null;refresh();if(!s.metadata.fromCache)bookPrivRecurring()},
    e=>{S.privRecErr=e?.code||'error';S.privRecReady=true;refresh()}));
}
function privWrite(coll,id,data){
  if(!S.uid)return Promise.resolve(false);
  const col=collection(fs,'users',S.uid,coll);
  const r=id?doc(col,id):doc(col);
  const p=data?setDoc(r,data):deleteDoc(r);
  p.catch(e=>{if(e?.code==='permission-denied'){if(coll==='recurring')S.privRecErr='permission-denied';else S.privErr='permission-denied';render()}failWrite(e)});
  return Promise.resolve(true);
}
function startHousehold(hid){
  stopHousehold();S.phase='app';
  const db=makeDb(hid);S.db=db;S.hid=hid;
  const timer=setTimeout(()=>{S.slow=true;render()},10000);
  const forget=()=>{clearTimeout(timer);lsSet('hh-id','');stopHousehold();findHousehold()};
  const onErr=e=>{if(e?.code==='permission-denied'){forget();return}clearTimeout(timer);S.fail='Die Daten konnten nicht geladen werden. Schließe die App und öffne sie neu.';render()};
  unsubs.push(db.doc('meta/household').onSnapshot(s=>{
    if(!s.exists&&!s.metadata.fromCache){forget();return}
    S.meta=s.exists?s.data():null;if(s.exists){S.metaReady=true;S.slow=false;clearTimeout(timer)}render()},onErr));
  for(const k of ['shopping','expenses','chores','notes','recurring'])unsubs.push(db.collection(k).onSnapshot(s=>{
    S[k]=s.docs.map(d=>({id:d.id,...d.data()}));S.ready[k]=true;if(k==='shopping')kueCartCleanup();render();
    if((k==='recurring'||k==='expenses')&&!s.metadata.fromCache)bookRecurring()},onErr));
  // Küche: Stand der Wochenküche und noch nicht übernommene Änderungen
  unsubs.push(onSnapshot(doc(fs,'households',hid,'kueche','stand'),s=>{
    try{S.kue=s.exists()?JSON.parse(s.data().json||'null'):null}catch(e){S.kue=null}S.kueReady=true;kueCartCleanup();renderKueche();renderShop()},
    e=>{S.kueReady=true;S.kue=null;renderKueche()}));
  unsubs.push(onSnapshot(collection(fs,'households',hid,'kuecheFotos'),s=>{
    const f={};s.docs.forEach(d=>f[d.id]=d.data().data);S.kueFotos=f;renderKueche();renderShop()},()=>{}));
  unsubs.push(onSnapshot(collection(fs,'households',hid,'kuecheAenderungen'),s=>{
    S.kuePending=s.docs.map(d=>({id:d.id,...d.data()}));renderKueche();renderShop()},()=>{}));
  startPrivate();
  render();
}
async function findHousehold(){
  const saved=lsGet('hh-id');
  if(saved){startHousehold(saved);return}
  S.phase='loading';render();
  try{
    const q=await getDocs(query(collection(fs,'households'),where('emails','array-contains',S.email)));
    if(!q.empty){const id=q.docs[0].id;lsSet('hh-id',id);startHousehold(id)}
    else{S.phase='setup';render();const n=$('#su-m1');if(n&&!n.value)n.focus()}
  }catch(e){S.phase='setup';render();toast('Suche nach deinem Haushalt: '+dbError(e),9000)}
}
/* Firestore errors in plain words, with the code so problems can be pinned down */
function dbError(e){
  const c=String(e?.code||e?.name||'unbekannt').replace(/^firestore\//,'');
  const why={
    'permission-denied':'Die Datenbank hat den Zugriff abgelehnt. Sind die Regeln aus firestore.rules in Firebase unter Firestore → Regeln veröffentlicht?',
    'unauthenticated':'Du bist nicht mehr angemeldet. Melde dich ab und wieder an.',
    'failed-precondition':'Die Firestore-Datenbank ist nicht eingerichtet. Lege sie in Firebase unter Firestore Database an (Standard-Edition, Datenbank-ID „(default)“).',
    'not-found':'Die Firestore-Datenbank wurde nicht gefunden. Lege sie in Firebase unter Firestore Database an (Datenbank-ID „(default)“).',
    'unavailable':'Die Datenbank ist nicht erreichbar. Prüfe die Internetverbindung.',
    'deadline-exceeded':'Die Datenbank antwortet nicht. Prüfe die Internetverbindung.',
    'timeout':'Die Datenbank antwortet nicht. Prüfe, ob die Firestore-Datenbank angelegt ist und das Handy Internet hat.',
    'invalid-argument':'Die Daten wurden nicht angenommen.'
  }[c]||'Unerwarteter Fehler.';
  return why+' (Fehler: '+c+')';
}
const withTimeout=(p,ms)=>Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej({code:'timeout'}),ms))]);
async function createHousehold(btn){
  const n1=$('#su-m1').value.trim(),n2=$('#su-m2').value.trim(),m2=$('#su-mail2').value.trim().toLowerCase();
  if(!n1||!n2){toast('Gib beide Namen ein.');return}
  if(m2&&!MAIL_RE.test(m2)){toast('Die E-Mail-Adresse sieht nicht richtig aus.');return}
  btn.disabled=true;
  const r=doc(collection(fs,'households'));
  try{
    await auth.currentUser.getIdToken(true);
    await withTimeout(setDoc(r,{name:$('#su-name').value.trim()||'Unser Haushalt',members:[{id:'m1',name:n1,uid:S.uid},{id:'m2',name:n2}],
      emails:[S.email,...(m2&&m2!==S.email?[m2]:[])],owner:S.uid,created:Date.now()}),15000);
    lsSet('hh-id',r.id);lsSet('hh-me','m1');S.me='m1';location.hash='kueche';startHousehold(r.id);
  }catch(e){toast('Haushalt anlegen: '+dbError(e),12000)}
  finally{btn.disabled=false}
}

/* Anmeldung */
function authError(e){
  const c=e?.code||'';
  if(/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c))return 'E-Mail oder Passwort stimmt nicht.';
  if(c.includes('email-already-in-use'))return 'Für diese E-Mail gibt es schon ein Konto. Melde dich an.';
  if(c.includes('weak-password'))return 'Das Passwort braucht mindestens 6 Zeichen.';
  if(c.includes('invalid-email')||c.includes('missing-email'))return 'Die E-Mail-Adresse sieht nicht richtig aus.';
  if(c.includes('missing-password'))return 'Gib ein Passwort ein.';
  if(c.includes('network-request-failed'))return 'Keine Internetverbindung.';
  if(c.includes('too-many-requests'))return 'Zu viele Versuche. Warte ein paar Minuten.';
  return 'Das hat nicht geklappt. Bitte noch einmal versuchen.';
}
function renderAuth(){
  const reg=S.authMode==='register';
  $('#au-h').textContent=reg?'Konto erstellen':'Anmelden';
  $('#au-p').textContent=reg?'Einmalig mit der E-Mail, die im Haushalt eingetragen ist. Danach bleibst du angemeldet.':'Mit deiner E-Mail und deinem Passwort.';
  $('#au-submit').textContent=reg?'Konto erstellen':'Anmelden';
  $('#au-toggle').textContent=reg?'Ich habe schon ein Konto':'Neues Konto erstellen';
  $('#au-pw').setAttribute('autocomplete',reg?'new-password':'current-password');
  $('#au-msg').textContent='';$('#au-msg').className='hint';
}
$('#auth-form').addEventListener('submit',async ev=>{
  ev.preventDefault();const btn=$('#au-submit'),msg=$('#au-msg');
  const email=$('#au-email').value.trim(),pw=$('#au-pw').value;
  btn.disabled=true;msg.className='hint';msg.textContent='';
  try{
    if(S.authMode==='register'){const c=await createUserWithEmailAndPassword(auth,email,pw);await sendEmailVerification(c.user)}
    else await signInWithEmailAndPassword(auth,email,pw);
  }catch(e){msg.className='hint bad';msg.textContent=authError(e)}
  finally{btn.disabled=false}
});
async function authReset(){
  const email=$('#au-email').value.trim(),msg=$('#au-msg');
  if(!MAIL_RE.test(email)){msg.className='hint bad';msg.textContent='Trag oben deine E-Mail ein, dann schicke ich dir einen Link zum Zurücksetzen.';return}
  try{await sendPasswordResetEmail(auth,email);msg.className='hint';msg.textContent='Falls es ein Konto gibt, ist der Link jetzt unterwegs.'}
  catch(e){msg.className='hint bad';msg.textContent=authError(e)}
}
async function verifyCheck(){
  const u=auth.currentUser,msg=$('#vf-msg');if(!u)return;
  try{await u.reload()}catch(e){msg.textContent=authError(e);return}
  if(!auth.currentUser.emailVerified){msg.textContent='Noch nicht bestätigt. Tippe zuerst auf den Link in der E-Mail.';return}
  await auth.currentUser.getIdToken(true);
  msg.textContent='';findHousehold();
}

/* Foto-Erkennung über den eigenen Scan-Server (Cloudflare Worker mit Claude-API) */
function shrink(file,max=1600){
  return new Promise((res,rej)=>{
    const url=URL.createObjectURL(file),img=new Image();
    img.onload=()=>{
      const k=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));
      const c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*k);c.height=Math.round(img.naturalHeight*k);
      c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg',0.85).split(',')[1]);
    };
    img.onerror=()=>{URL.revokeObjectURL(url);rej({code:'image_rejected'})};
    img.src=url;
  });
}
function looseJSON(t){
  t=String(t||'').trim();
  try{return JSON.parse(t)}catch(e){}
  const f=t.match(/```(?:json)?\s*([\s\S]*?)```/);if(f){try{return JSON.parse(f[1])}catch(e){}}
  const a=Math.min(...['{','['].map(ch=>{const i=t.indexOf(ch);return i<0?Infinity:i})),b=Math.max(t.lastIndexOf('}'),t.lastIndexOf(']'));
  if(a<b){try{return JSON.parse(t.slice(a,b+1))}catch(e){}}
  throw {code:'invalid_json'};
}
async function scanJSON(prompt,file,signal){
  if(!navigator.onLine)throw {code:'offline'};
  const image=await shrink(file);
  const token=await auth.currentUser.getIdToken();
  let r;
  try{r=await fetch(SCAN_URL,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({prompt,image,mediaType:'image/jpeg'}),signal})}
  catch(e){throw {code:e?.name==='AbortError'?'cancelled':'upstream_error'}}
  if(r.status===401||r.status===403){
    let why='';try{why=(await r.json()).error||''}catch(e){}
    let hint;
    if(r.status===403)hint=`Der Scan-Server kennt die E-Mail „${S.email}“ nicht. Sie muss genau so in ALLOWED_EMAILS stehen, danach in Cloudflare auf Deploy klicken.`;
    else if(/Projekt|Aussteller/.test(why))hint='FIREBASE_PROJECT_ID in Cloudflare passt nicht zur projectId in config.js. Wert vergleichen, dann auf Deploy klicken.';
    else if(/PROJECT_ID fehlt/.test(why))hint='In Cloudflare fehlt die Variable FIREBASE_PROJECT_ID oder sie ist noch nicht deployt.';
    else hint='Die Anmeldung wurde nicht erkannt. Melde dich in der App ab und wieder an.';
    throw {code:'not_granted',msg:hint+(why?` (Server: ${why})`:'')};
  }
  if(r.status===429||r.status===402)throw {code:'rate_limited'};
  if(!r.ok)throw {code:'upstream_error'};
  const {text}=await r.json();
  return looseJSON(text);
}

/* ---------- Boot ---------- */
function boot(){
  render();
  if(!firebaseConfig||!firebaseConfig.apiKey){S.phase='noconfig';render();return}
  const app=initializeApp(firebaseConfig);auth=getAuth(app);
  try{fs=initializeFirestore(app,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})})}
  catch(e){fs=getFirestore(app)}
  S.img=SCAN_URL?{mediaTypes:['image/*']}:null;
  renderAuth();
  onAuthStateChanged(auth,u=>{
    stopHousehold();
    if(!u){S.uid=null;S.email=null;S.phase='auth';render();return}
    S.uid=u.uid;S.email=(u.email||'').toLowerCase();
    if(!u.emailVerified){S.phase='verify';$('#vf-mail').textContent=u.email;render();return}
    findHousehold();
  });
  if(!bookTimer)bookTimer=setInterval(()=>{if(document.visibilityState==='visible')bookRecurring()},3600e3);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){render();bookRecurring();bookPrivRecurring()}});
}
boot();
})();
