'use strict';
/**
 * Private Action Sim team construction and assessment (RC1.1).
 * Keeps formation slots, positional familiarity, aggregate team ratings and
 * selection-drop-off checks together. Team ratings are descriptive only;
 * the match engine does not consume aggregate team ratings.
 * Never import this file from public browser code or send raw attributes.
 */
const Engine=require('./actionEngine');
const Familiarity=Engine.Familiarity;
const attributes=require('./actionAttributes.json');
// Exact production player-to-slot assignment; standalone RC1.1 showcase fixtures removed.
const Fixtures=(()=>{
function slotClass(s){if(s==='GK')return'GK';if(s.includes('CB'))return'CB';if(['LB','RB','LWB','RWB'].includes(s))return s.endsWith('B')?'FB':'FB';if(s.includes('DM'))return'DM';if(s.includes('CM'))return'CM';if(s.includes('AM'))return'AM';if(['LM','RM','LW','RW'].includes(s))return'WIDE';if(s.includes('ST'))return'ST';return s;}
function candidates(p,slot){const prim=p.position;const elig=(p.eligible||prim).split(/,\s*/);const want=slotClass(slot);if(slot==='GK')return prim==='GK'?4:0;
 if(prim==='GK')return 0;
 if(elig.includes(slot))return 6;
 if(want==='CB'&&elig.includes('CB'))return 4;
 if(want==='FB'&&elig.some(x=>['LB','RB'].includes(x)))return 4;
 if(want==='CM'&&elig.includes('CM'))return 4;
 if(want==='DM'&&elig.includes('DM'))return 4;
 if(want==='AM'&&elig.includes('AM'))return 4;
 if(want==='ST'&&elig.includes('ST'))return 4;
 if(want==='WIDE'&&elig.some(x=>['LW','RW','LM','RM'].includes(x)))return 4;
 if(want==='CM'&&prim==='DM'||want==='DM'&&prim==='CM')return 1.7;
 if(want==='ST'&&['AM','LW','RW'].includes(prim))return 1;
 return 0.05;}
function assign(record,slot){const role=slotClass(slot);const wasGK=record.position==='GK',nowGK=slot==='GK';const r={id:record.id,name:record.name,slot,profile:record.player_profile,role,primaryPosition:record.position,eligiblePositions:record.eligible};
 if(wasGK!==nowGK){Object.assign(r,{passing:25,control:25,movement:25,defending:25,finishing:25,vision:25,pace:25,aerial:25,
   gkShotStopping:25,gkCommand:25,gkDistribution:25,gkSweeping:25,internalSlotAssessment:70});}
 else if(nowGK)for(const f of ['gkShotStopping','gkCommand','gkDistribution','gkSweeping'])r[f]=record[f];
 else for(const f of ['passing','control','movement','defending','finishing','vision','pace','aerial'])r[f]=record[f];
 return r;}
return {assign};
})();
// Approved RC1.1 aggregate-rating component definitions.
const Original=(()=>{

// Experimental descriptive ratings only; no simulation inputs or outcomes modified.
const ROLES=['GK','CB','FB','WB','DM','CM','AM','WM','W','ST'];
function role(s){if(s==='GK')return 'GK';if(s.includes('CB'))return 'CB';if(['LB','RB'].includes(s))return 'FB';if(['LWB','RWB'].includes(s))return 'WB';if(s.includes('DM'))return 'DM';if(s.includes('CM'))return 'CM';if(['AM','CAM','LAM','RAM'].includes(s))return 'AM';if(['LM','RM'].includes(s))return 'WM';if(['LW','RW'].includes(s))return 'W';if(s.includes('ST')||s==='CF')return 'ST';throw Error(s);}
// [component name, unit weight, attribute weights, role exposure in ROLES order, GK attribute weights if present]
const SPEC={
 attack:[['conversion',.30,{finishing:.70,control:.15,aerial:.15},[0,.07,.12,.18,.10,.25,.60,.45,.85,1]],['creation',.30,{vision:.45,passing:.35,control:.20},[.05,.22,.55,.70,.40,.85,1,.85,.85,.40],{gkDistribution:1}],['movement',.20,{movement:.60,pace:.30,aerial:.10},[0,.08,.30,.55,.18,.40,.75,.70,1,1]],['penetration',.20,{control:.40,pace:.25,passing:.20,vision:.15},[.07,.35,.65,.85,.60,.85,.85,.90,1,.50],{gkDistribution:1}]],
 midfield:[['retention',.25,{control:.45,passing:.40,vision:.15},[.15,.45,.55,.65,.90,1,.75,.75,.45,.20],{gkDistribution:1}],['distribution',.25,{passing:.55,vision:.35,control:.10},[.20,.55,.60,.65,.90,1,.85,.75,.50,.20],{gkDistribution:1}],['progression',.20,{passing:.35,control:.30,vision:.20,pace:.15},[.10,.50,.70,.85,.85,1,.80,.80,.65,.25],{gkDistribution:1}],['recovery',.20,{defending:.65,movement:.20,pace:.15},[0,.35,.60,.60,1,.90,.45,.65,.30,.20]],['support',.10,{movement:.55,control:.20,pace:.15,vision:.10},[0,.30,.55,.70,.80,1,.80,.80,.55,.35]]],
 defence:[['intervention',.30,{defending:.75,pace:.15,aerial:.10},[0,1,.85,.80,.80,.45,.15,.30,.15,.10]],['positioning',.25,{defending:.65,movement:.25,pace:.10},[0,1,.90,.85,.85,.50,.15,.35,.15,.10]],['coverage',.20,{defending:.55,pace:.30,movement:.15},[0,1,1,.95,.90,.55,.20,.40,.20,.12]],['aerial',.10,{aerial:.75,defending:.20,movement:.05},[0,1,.40,.35,.70,.35,.10,.20,.12,.25]],['goalkeeping',.15,{},[1,0,0,0,0,0,0,0,0,0],{gkShotStopping:.65,gkCommand:.23,gkSweeping:.12}]]};
function weighted(p,w){let sum=0;for(const [a,k] of Object.entries(w)){if(!Number.isFinite(p[a])||p[a]<0||p[a]>100)throw Error('Invalid '+a+' for '+p.name);sum+=p[a]*k;}return sum;}
function rate(team){if(team.players.length!==11||new Set(team.players.map(p=>p.id)).size!==11||team.players.filter(p=>p.slot==='GK').length!==1)throw Error('Invalid XI');const out={};for(const [unit,cs] of Object.entries(SPEC)){let components={};let ar=0,hm=0;for(const [name,w,attrs,exposure,gk] of cs){let num=0,den=0,contributions=[];for(const p of team.players){let r=role(p.slot),e=exposure[ROLES.indexOf(r)];if(!e)continue;let a=weighted(p,r==='GK'?gk:attrs);num+=e*a;den+=e;contributions.push({name:p.name,slot:p.slot,exposure:e,ability:a,contribution:e*a});}if(!den)throw Error('No coverage '+name);let score=num/den;components[name]={score,coverage:num,reference:100*den,contributions};ar+=w*score;hm+=w/Math.max(.000001,score);}out[unit]={components,arithmetic:ar,harmonic:1/hm,score:.5*ar+.5/hm};}out.provisionalOverall=.34*out.attack.score+.33*out.midfield.score+.33*out.defence.score;return out;}
return {SPEC,ROLES,rate};

})();
// Approved ten formation layouts, duty exposures and reference evaluator.
const Shapes=(()=>{

// Experimental shared responsibility specification, relative pitch coordinates.
const {SPEC,ROLES}=Original;
const back4=['GK','LB','LCB','RCB','RB'], back3=['GK','LCB','CB','RCB'], front3=['LW','ST','RW'];
const shapes={
'4-3-3 Holding':[...back4,'DM','LCM','RCM',...front3],
'4-3-3 Flat':[...back4,'LCM','CM','RCM',...front3],
'4-3-3 Attack':[...back4,'LCM','RCM','AM',...front3],
'4-2-3-1':[...back4,'LDM','RDM','LW','AM','RW','ST'],
'4-4-2':[...back4,'LM','LCM','RCM','RM','LST','RST'],
'4-4-2 Diamond':[...back4,'DM','LCM','RCM','AM','LST','RST'],
'3-4-3':[...back3,'LWB','LCM','RCM','RWB',...front3],
'3-5-2':[...back3,'LWB','LCM','RCM','AM','RWB','LST','RST'],
'3-4-2-1':[...back3,'LWB','LCM','RCM','RWB','LAM','RAM','ST'],
'5-2-3':['GK','LB','LCB','CB','RCB','RB','LCM','RCM',...front3]};
const aliases={'4-3-3 Balanced':'4-3-3 Flat','4-3-1-2':'4-4-2 Diamond'};
const attackWeights={conversion:[0,.03,.06,.12,.05,.18,.70,.45,.95,1],creation:[.03,.12,.40,.60,.30,.65,1,.85,.95,.50],movement:[0,.04,.20,.45,.10,.30,.85,.70,1,1],penetration:[.04,.20,.45,.70,.40,.65,.90,.90,1,.60]};
const midWeights={retention:[.08,.25,.35,.45,.95,1,.80,.65,.28,.10],distribution:[.12,.35,.40,.45,.95,1,.90,.65,.32,.10],progression:[.06,.30,.48,.65,.90,1,.90,.75,.45,.15],recovery:[0,.22,.40,.50,1,.95,.30,.55,.15,.10],support:[0,.18,.35,.55,.85,1,.90,.75,.35,.18]};
const midUnit={retention:.20,distribution:.20,progression:.20,recovery:.30,support:.10};
function role(s){if(s==='GK')return'GK';if(s.includes('CB'))return'CB';if(s.includes('WB'))return'WB';if(['LB','RB'].includes(s))return'FB';if(s.includes('DM'))return'DM';if(s.includes('CM'))return'CM';if(s.includes('AM'))return'AM';if(['LM','RM'].includes(s))return'WM';if(['LW','RW'].includes(s))return'W';if(s.includes('ST'))return'ST';throw Error(s);}
function profile(formation,slot){const f=aliases[formation]||formation;if(!shapes[f]?.includes(slot))throw Error('Invalid formation/slot '+f+'/'+slot);const r=role(slot),i=ROLES.indexOf(r);const exposure={};for(const [unit,cs] of Object.entries(SPEC))for(const [name,, ,base] of cs)exposure[name]=(attackWeights[name]||midWeights[name]||base)[i];
// Formation-specific duty modifiers. Values are candidate exposure, not success bonuses.
let advance=0,retreat=0,width=0;
if(r==='FB'||r==='WB'){
 if(f==='4-4-2 Diamond'){advance=5;width=2;for(const k of ['creation','penetration','progression','movement'])exposure[k]*=1.35;}
 if(f==='4-4-2'){advance=-2;retreat=-1;for(const k of ['creation','penetration'])exposure[k]*=.85;}
 if(f==='5-2-3'){advance=-4;retreat=-2;for(const k of ['creation','penetration','movement'])exposure[k]*=.70;}
 if(r==='WB'){advance=f==='3-4-3'?3:5;retreat=-4;width=2;for(const k of ['coverage','positioning','recovery'])exposure[k]*=1.15;}
}
if(r==='CM'){
 if(['4-3-3 Attack','3-4-3','3-4-2-1','5-2-3','4-4-2'].includes(f)){retreat=-2;exposure.recovery*=1.2;exposure.coverage*=1.15;exposure.positioning*=1.15;}
 if(['4-3-3 Holding','4-4-2 Diamond'].includes(f)){advance=2;exposure.recovery*=.85;exposure.creation*=1.1;}
}
if(r==='WM'){retreat=-3;exposure.recovery*=1.15;exposure.coverage*=1.15;}
if(r==='CB'&&shapes[f].includes('CB')&&slot!=='CB'){width=1.5;exposure.coverage*=1.12;}
return {exposure,advance,retreat,width};}
function prepare(team){const f=aliases[team.formation]||team.formation;const slots=shapes[f];if(!slots)throw Error('Unsupported formation '+f);if(team.players.length!==11||new Set(team.players.map(p=>p.id)).size!==11||new Set(team.players.map(p=>p.slot)).size!==11||!slots.every(s=>team.players.some(p=>p.slot===s)))throw Error('Expected unique XI for '+f);return {...team,formation:f,players:slots.map(s=>({...team.players.find(p=>p.slot===s),duty:profile(f,s)}))};}
function rate(team){team=prepare(team);team={...team,players:team.players.map(p=>Familiarity.effective(p))};const result={};for(const [unit,cs] of Object.entries(SPEC)){let arithmetic=0,inv=0,components={};for(const [name,oldW,attrs,,gk] of cs){const q=unit==='midfield'?midUnit[name]:oldW;let sum=0,den=0;for(const p of team.players){const w=p.duty.exposure[name];if(!w)continue;const a=p.slot==='GK'?gk:attrs;let value=0;for(const [k,v] of Object.entries(a)){if(!Number.isFinite(p[k])||p[k]<0||p[k]>100)throw Error('Invalid attribute '+k);value+=p[k]*v;}sum+=w*value;den+=w;}const score=sum/den;components[name]={score,coverage:sum,reference:100*den};arithmetic+=q*score;inv+=q/Math.max(score,1e-6);}result[unit]={score:.5*arithmetic+.5/inv,components};}result.overall=.34*result.attack.score+.33*result.midfield.score+.33*result.defence.score;return result;}
return {shapes,aliases,profile,prepare,ratePrevious:rate,rate:(team)=>Collective.rate(team)};

})();
// Final private team-rating calculation (does not modify match outcomes).
const Collective=(()=>{

// Descriptive only. Input raw, trusted XI, not pre-adjusted attributes.
const S=Shapes, F=Familiarity, {SPEC}=Original, E=Engine;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const mean=(xs)=>xs.reduce((a,b)=>a+b,0)/xs.length;
const MID={retention:.20,distribution:.20,progression:.20,recovery:.30,support:.10};
const VOLUME={power:.15,min:.94,max:1.04};
// Fixed reference exposure: average across all ten shapes, NOT each team's own denominator.
const REFERENCE=Object.fromEntries(Object.values(SPEC).flat().map(([name])=>[name,mean(Object.keys(S.shapes).map(f=>S.shapes[f].reduce((sum,slot)=>sum+S.profile(f,slot).exposure[name],0)))]));
const ZONES=[12,34,56];
const zoneWeight=(y,z)=>Math.exp(-.5*((y-z)/15)**2);
const ZONE_REFERENCE=ZONES.map(z=>mean(Object.keys(S.shapes).map(f=>S.shapes[f].reduce((sum,slot)=>sum+S.profile(f,slot).exposure.coverage*zoneWeight(E.anchor(slot).y,z),0))));
function weighted(p,w){return Object.entries(w).reduce((s,[k,v])=>{if(!Number.isFinite(p[k])||p[k]<0||p[k]>100)throw Error(`Invalid attribute ${k} for ${p.name}`);return s+p[k]*v;},0);}
function combine(cs){const a=cs.reduce((s,c)=>s+c.weight*c.score,0);const h=cs.some(c=>c.score===0)?0:1/cs.reduce((s,c)=>s+c.weight/c.score,0);const weak=Math.min(...cs.map(c=>c.score));return .45*a+.40*h+.15*weak;}
function rate(raw){const t=S.prepare(raw),p=t.players.map(p=>F.effective(p));const cms=p.filter(x=>x.slot.includes('CM')),dms=p.filter(x=>x.slot.includes('DM'));const pool=dms.length?dms:cms;
 const screen=pool.slice().sort((a,b)=>b.defending-a.defending||a.slot.localeCompare(b.slot))[0];
 const support=cms.filter(x=>x!==screen).sort((a,b)=>(b.movement+b.vision)-(a.movement+a.vision)||a.slot.localeCompare(b.slot))[0];
 const out={formation:t.formation,style:E.normalizeStyle(t.tactics),styleAdjustment:0,screen:screen?.name??null,support:support?.name??null};
 for(const [unit,defs] of Object.entries(SPEC)){
   const components={};for(const [name,oldW,attrs,,gk] of defs){
     const weight=unit==='midfield'?MID[name]:oldW;
     const c=p.filter(x=>x.duty.exposure[name]>0).map(x=>({name:x.name,slot:x.slot,y:E.anchor(x.slot).y,exposure:x.duty.exposure[name],ability:weighted(x,x.slot==='GK'?gk:attrs)}));
     const exposure=c.reduce((s,x)=>s+x.exposure,0),coverage=c.reduce((s,x)=>s+x.exposure*x.ability,0);
     let quality=coverage/exposure;
     // The strongest eligible screen provides a bounded part of recovery/positioning,
     // reflecting the engine's personnel-dependent screening duty. Use max Defending
     // (not a discontinuous switch between differently weighted composite abilities).
     if(screen&&name==='recovery')quality=.85*quality+.15*screen.defending;
     if(screen&&name==='positioning')quality=.94*quality+.06*screen.defending;
     // Advanced support is selected by Movement/Vision in the engine. Use the
     // maximum of the non-screen pool only for reporting; no bonus calibrated yet.
     const factor=clamp(Math.pow(exposure/REFERENCE[name],VOLUME.power),VOLUME.min,VOLUME.max);
     const score=clamp(quality*factor,0,100);
     components[name]={score,weight,quality,coverage,exposure,referenceExposure:REFERENCE[name],volumeFactor:factor,contributors:c};
   }
   const base=combine(Object.values(components));let score=base;let zones=null;
   // Spatial defensive vulnerability: use actual anchor y, compact coverage kernels.
   // All relevant outfield defenders contribute; a weak local unit cannot be hidden entirely.
   if(unit==='defence'){
     const c=components.coverage.contributors;zones=ZONES.map((y,i)=>{const local=c.map(x=>({...x,w:x.exposure*zoneWeight(x.y,y)}));const exposure=local.reduce((s,x)=>s+x.w,0);const quality=local.reduce((s,x)=>s+x.w*x.ability,0)/exposure;return clamp(quality*clamp(Math.pow(exposure/ZONE_REFERENCE[i],VOLUME.power),VOLUME.min,VOLUME.max),0,100);});
     // Keep goalkeeper separate: replace only 10% of the overall defensive rating with weakest zone.
     score=.90*base+.10*Math.min(base,...zones);
   }
   out[unit]={score,base,components,zones};
 }
 // Raw, no calibration or display inflation. Provisional general-purpose composite.
 out.overall=.34*out.attack.score+.33*out.midfield.score+.33*out.defence.score;
 return out;
}
return {rate,REFERENCE,ZONE_REFERENCE,VOLUME,MID};

})();
// Private slot assessment and season xG/xGA reconciliation.
const Selectors=(()=>{

// Server-only helpers. Caller must authenticate/authorize the room, phase,
// manager, roster membership and actual formation slot before calling.
const Fam=Familiarity, F=Fixtures, S=Shapes, DB=attributes;
const byId=new Map(DB.map(p=>[String(p.id),p]));
const supported=new Set(Object.values(S.shapes).flat());
const bestSlots=[...new Set([...supported].map(Fam.canonical))];
function lookup(id){const p=byId.get(String(id));if(!p)throw Error('Unknown private Action player ID');return p;}
function rawSlotRating(p,slot){return Fam.rate(F.assign(p,slot),slot);}
const bestById=new Map(DB.map(p=>[String(p.id),Math.max(...bestSlots.map(s=>rawSlotRating(p,s)))]));
function wholeDrop(best,assigned){if(!Number.isFinite(best)||!Number.isFinite(assigned))throw Error('Invalid rating');return Math.floor(Math.max(0,best-assigned)+1e-9);}
function selectionDropOff(playerId,slot){if(!supported.has(slot))throw Error('Invalid Action formation slot');const p=lookup(playerId);return wholeDrop(bestById.get(String(p.id)),rawSlotRating(p,slot));}
// Canonical input: one record per finalized season fixture. Stable manager IDs,
// not display names; xG is full precision neutral engine stats[0/1].xg.
// Missing xG stays unavailable, never zero-filled. No mutation/sorting of table.
function seasonXgTotals(managerIds,completedFixtures){
 if(!Array.isArray(managerIds)||!Array.isArray(completedFixtures))throw Error('Expected manager IDs and finalized fixtures');
 const rows=new Map();for(const id of managerIds){if(id==null||String(id)===''||rows.has(String(id)))throw Error('Invalid or duplicate manager ID');rows.set(String(id),{xg:0,xga:0,played:0,missing:0});}
 const seen=new Set();for(const f of completedFixtures){
  if(f.fixtureId==null||String(f.fixtureId)===''||seen.has(String(f.fixtureId)))throw Error('Missing or duplicate finalized fixture ID');seen.add(String(f.fixtureId));
  const h=rows.get(String(f.homeManagerId)),a=rows.get(String(f.awayManagerId));if(!h||!a||h===a)throw Error('Invalid fixture participants');
  h.played++;a.played++;
  if(f.homeXg==null||f.awayXg==null){h.missing++;a.missing++;continue;}
  if(![f.homeXg,f.awayXg].every(x=>typeof x==='number'&&Number.isFinite(x)&&x>=0))throw Error('Invalid fixture xG');
  h.xg+=f.homeXg;h.xga+=f.awayXg;a.xg+=f.awayXg;a.xga+=f.homeXg;
 }
 return [...rows].map(([managerId,r])=>({managerId,xg:r.missing?null:r.xg,xga:r.missing?null:r.xga}));
}
return {selectionDropOff,seasonXgTotals,wholeDrop};

})();
// Thin website adapter; trusts server-selected private player IDs and full XI.

// Production server-only Action adapter. Never load this module in public assets.
const DB=attributes,F=Fixtures,Fam=Familiarity,S=Shapes,E=Engine;
const CANDIDATE_VERSION='action-realism-formation-rc2';
const byId=new Map(DB.map(p=>[String(p.id),p]));
function lookup(id){const p=byId.get(String(id));if(!p)throw Error('Unknown private Action player ID');return p;}
// ids must be mapped from trusted server roster, never accept attributes/tactics modifiers from client.
function prepareXI({name,formation,lineup,playingStyle='balanced'}){
 if(!Array.isArray(lineup)||lineup.length!==11)throw Error('Complete XI required');
 if(!Object.hasOwn(S.shapes,formation))throw Error('Unsupported new Action formation');
 const players=lineup.map(({playerId,slot})=>F.assign(lookup(playerId),slot));
 return S.prepare({name:String(name),formation,players,tactics:{playingStyle:E.normalizeStyle(playingStyle)}});
}
function teamRatings(xi){const r=S.rate(prepareXI(xi));return {attack:Math.round(r.attack.score),midfield:Math.round(r.midfield.score),defence:Math.round(r.defence.score),overall:Math.round(r.overall)};}
function playerRating(id,slot){const p=lookup(id);if(!slot)return p.rawHierarchyOverall;return Math.round(Fam.rate(F.assign(p,slot),slot)*10)/10;}
// Server internal: result contains detailed statistics and diagnostic data. 00 must whitelist public fields.
function simulatePrivate(home,away,{seed,neutral=false}={}){return E.simulate([prepareXI(home),prepareXI(away)],{seed,snapshots:false,trace:false,cfg:{homeDelta:neutral?0:.002}});}
const {selectionDropOff,seasonXgTotals}=Selectors;
module.exports={selectionDropOff,seasonXgTotals,CANDIDATE_VERSION,formations:S.shapes,prepareXI,teamRatings,playerRating,simulatePrivate};
