'use strict';
// Private RC1.1 support logic, previously separate experimental files.
const Familiarity=(()=>{

// Private shared role/side model. No OVR or team probability multiplier.
const weights={"GK":{"gkShotStopping":0.48,"gkCommand":0.2,"gkDistribution":0.19,"gkSweeping":0.13},"CB":{"defending":0.45,"aerial":0.2,"movement":0.12,"pace":0.08,"passing":0.08,"control":0.04,"vision":0.03},"FB":{"passing":0.17,"control":0.1,"movement":0.11,"defending":0.3,"vision":0.07,"pace":0.21,"aerial":0.04},"DM":{"passing":0.16,"control":0.1,"movement":0.13,"defending":0.4,"vision":0.12,"pace":0.04,"aerial":0.05},"CM":{"passing":0.29,"vision":0.19,"control":0.15,"movement":0.14,"defending":0.13,"pace":0.07,"finishing":0.03},"AM":{"vision":0.27,"passing":0.22,"control":0.19,"movement":0.13,"finishing":0.11,"pace":0.05,"defending":0.03},"WIDE":{"control":0.23,"pace":0.23,"movement":0.17,"finishing":0.16,"passing":0.1,"vision":0.09,"defending":0.02},"ST":{"finishing":0.31,"movement":0.2,"control":0.17,"pace":0.14,"aerial":0.1,"passing":0.05,"vision":0.03},"WM":{"passing":0.25,"control":0.17,"movement":0.15,"defending":0.02,"finishing":0.06,"vision":0.2,"pace":0.15},"WB":{"passing":0.25,"control":0.12,"movement":0.14,"defending":0.15,"vision":0.16,"pace":0.16,"aerial":0.02}};
const SLOTS=['GK','CB','LB','RB','LWB','RWB','DM','CM','AM','LM','RM','LW','RW','ST'];
const keys=['passing','control','movement','defending','finishing','vision','pace','aerial'];
const ROLE_COST={passing:3,control:4,movement:6,defending:6,finishing:2,vision:3,pace:0,aerial:0};
const SIDE_COST={passing:3,control:3,movement:2,defending:2,finishing:2,vision:1,pace:0,aerial:0};
const adjacent={ 'CB:FB':.65,'CB:DM':.65,'CM:DM':.35,'AM:CM':.35,'AM:ST':.65,'AM:WIDE':.5,'AM:WM':.45,'CM:WM':.45,'DM:FB':.65,'FB:WM':.5,'FB:WIDE':.8,'WIDE:WM':.25,'ST:WIDE':.45,'ST:WM':.75,'AM:DM':.85,'CB:CM':.85,'CM:FB':.65,'CM:WIDE':.65,'DM:WM':.75 };
function canonical(s){s=String(s).toUpperCase();if(['LCB','RCB'].includes(s))return'CB';if(['LCM','RCM'].includes(s))return'CM';if(['LDM','RDM','CDM'].includes(s))return'DM';if(['LAM','RAM','CAM'].includes(s))return'AM';if(['LST','RST','CF'].includes(s))return'ST';if(!SLOTS.includes(s))throw Error('Unknown slot '+s);return s;}
function role(s){s=canonical(s);return ['LB','RB','LWB','RWB'].includes(s)?'FB':['LM','RM'].includes(s)?'WM':['LW','RW'].includes(s)?'WIDE':s;}
function side(s){s=canonical(s);return ['LB','LWB','LM','LW'].includes(s)?'L':['RB','RWB','RM','RW'].includes(s)?'R':null;}
function known(p){const primary=p.primaryPosition??p.position;const eligible=p.eligiblePositions??p.eligible;if(!primary)return null;const list=Array.isArray(eligible)?eligible:String(eligible||primary).split(/,\s*/);return [...new Set([primary,...list].map(canonical))];}
function profile(p,slot){slot=canonical(slot);const list=known(p),zero=Object.fromEntries(keys.map(k=>[k,0]));if(!list||slot==='GK'||list.includes('GK'))return {roleCost:0,sideCost:0,source:null,loss:zero};const r=role(slot),s=side(slot);const flanks=list.map(side).filter(Boolean);const b=s&&flanks.length&&!flanks.includes(s)?1:0;let best=null;for(const from of list){const f=role(from),fs=side(from);let a=f===r?0:(adjacent[[f,r].sort().join(':')]??1);if(f===r&&r==='FB'&&from.includes('WB')!==slot.includes('WB'))a=.15;const loss=Object.fromEntries(keys.map(k=>[k,ROLE_COST[k]*a+SIDE_COST[k]*b]));const score=Object.values(loss).reduce((x,y)=>x+y,0);if(!best||score<best.score-1e-9)best={roleCost:a,sideCost:b,source:from,loss,score};}return best;}
function effective(p,slot=p.slot){const f=profile(p,slot);const result={...p};for(const k of keys)if(Number.isFinite(p[k]))result[k]=Math.max(0,p[k]-f.loss[k]);return result;}
function rate(p,slot){const e=effective(p,slot);return Object.entries(weights[canonical(slot).endsWith("WB")?"WB":role(slot)]).reduce((n,[k,w])=>n+e[k]*w,0);}
return {SLOTS,keys,weights,canonical,role,side,known,profile,effective,rate,ROLE_COST,SIDE_COST,adjacent};

})();
const Shooting=(()=>{
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));const logistic=z=>1/(1+Math.exp(-z));const logit=p=>Math.log(p/(1-p));
// All coordinates in attacking team's relative pitch frame. Neutral quality
// includes geometry and situation, but not finishing/keeper ability.
function geometry(at,defenders,keeper,context='open play'){
 const depth=clamp(105-at.x,.02,105), lateral=at.y-34, distance=Math.hypot(depth,lateral), angle=Math.atan2(7.32*depth,depth*depth+lateral*lateral-3.66**2)*180/Math.PI;
 const base=logistic(-1.00-.079*(distance-11)+1.25*Math.log(Math.max(.001,angle)/36.8));
 let pressure=0,neutralBlock=0,actualBlock=0;const blockers=new Map();
 for(const d of defenders){pressure+=Math.max(0,1-Math.hypot(d.x-at.x,d.y-at.y)/4.5);}
 function coverage(k){let total=0;for(let i=0;i<7;i++){const vx=105-at.x,vy=30.34+7.32*(i+.5)/7-at.y,n=vx*vx+vy*vy,u=((k.x-at.x)*vx+(k.y-at.y)*vy)/n;if(u>0&&u<=1.08){const gap=Math.hypot(k.x-at.x-u*vx,k.y-at.y-u*vy);const reach=1.05+3.8*clamp(u*Math.sqrt(n)/24-.14,0,.7);total+=clamp(1-gap/reach,0,1);}}return total/7;}
 for(let i=0;i<7;i++){
  const vx=105-at.x,vy=30.34+7.32*(i+.5)/7-at.y,n=vx*vx+vy*vy;let survive=1,actualSurvive=1;
  for(const d of defenders){const u=((d.x-at.x)*vx+(d.y-at.y)*vy)/n;if(u<=.015||u>=1)continue;
   const gap=Math.hypot(d.x-at.x-u*vx,d.y-at.y-u*vy),travel=u*Math.sqrt(n)/24;
   const reach=(1.0+4.5*clamp(.36+travel-.15,0,.85))*(context==='header'?.65:1);
   const chance=(context==='header'?.58:.83)*Math.sqrt(clamp(1-gap/reach,0,1)),actual=clamp((context==='header'?.58:.83)*Math.sqrt(clamp(1-gap/(reach*clamp(1+((d.pace??82)-82)*.008,.65,1.25)),0,1))*clamp(1+((d.defending??82)-82)*.012,.45,1.22),0,.95);
   survive*=1-chance;actualSurvive*=1-actual;if(actual>0)blockers.set(d.index,(blockers.get(d.index)||0)+actual);
  }neutralBlock+=1-survive;actualBlock+=1-actualSurvive;
 }
 const block=clamp(neutralBlock/7,0,.85),executionBlock=clamp(actualBlock/7,0,.85);
 const rx=105-Math.min(2.5,depth*.30),ry=34+(at.y-34)*(105-rx)/depth;
 const covered=coverage(keeper??{x:103,y:34}),referenceCoverage=coverage({x:rx,y:ry});
 const contextFactor=context==='header'?.68:context==='free kick'?.55:1;
 const unblocked=clamp(base*Math.exp(-(context==='header'?.24:.32)*Math.min(pressure,2.5)+.65*(referenceCoverage-covered))*contextFactor,.000001,.92);
 return {distance,angle,pressure,block,executionBlock,blockers:[...blockers.keys()],blockerWeights:Object.fromEntries(blockers),coverage:covered,referenceCoverage,unblocked,xg:unblocked*(1-block)};
}
function releaseChallenge(distance,defending=82,pace=82,control=82,press=1){return clamp(.48*clamp((3.4-distance)/3.4,0,1)*Math.exp((defending-82)*.012+(pace-82)*.005-(control-82)*.010)*press,0,.70);}

function resolve(g,{finishing=82,control=82,aerial=82,keeper=82,context='open play'}={}){
 const skill=context==='header'?(.65*aerial+.35*finishing):(.8*finishing+.2*control);
 const neutralTarget=clamp(Math.max(.22+.36*Math.sqrt(g.unblocked),g.unblocked/.94),.08,.99);
 const onTarget=logistic(logit(neutralTarget)+(skill-82)*.012);
 const neutralConditional=clamp(g.unblocked/neutralTarget,.000001,.999999);
 const conditionalGoal=logistic(logit(neutralConditional)+(skill-82)*.018-(keeper-82)*.020);
 const withoutKeeper=logistic(logit(neutralConditional)+(skill-82)*.018);
 return {onTarget,conditionalGoal,postShotChanceWithoutKeeper:withoutKeeper,expectedGoal:(1-(g.executionBlock??g.block))*onTarget*conditionalGoal};
}
function propensity(own,alternative,vision=82,role=1,style=1,scale=1){
 // Smooth absolute quality gate prevents the shoot/pass comparison turning a terrible shot into 50%.
 const gate=own*own/(own*own+.070*.070);const recognition=clamp(.75+(vision-60)*.006,.55,1);
 const comparison=logistic(12*(own-recognition*alternative));
 return clamp(.76*gate*(.35+.65*comparison)*role*style*scale,0,.85);
}

return {geometry,resolve,propensity,releaseChallenge};

})();
/* Prem Draft ACTION v1.3 PRE-BETA experimental engine. Standalone, not deployed.
 * 105 x 68 metre continuous coordinates, persistent positions for every player,
 * 18 derived zones for diagnostics only, selection from real receiver positions.
 * Pre-integration test candidate; never replaces production MATCH.
 */
const ENGINE_VERSION='action-realism-formation-rc2';
const PITCH={length:105,width:68};

/* Optional selection-only styles. Never alter ActionResolution probability.
 * Labels are experimental; 00 must map the precise live website options.
 * Each coefficient acts only on an available/physically legal choice.
 */
const STYLE_PRESETS=Object.freeze({
  balanced:{pass:{},carry:1,shoot:1,press:1,run:1,keeperLong:1},
  possession:{pass:{safe:1.22,lateral:1.18,progressive:.96,through:.83,long:.74,switch:.83,cross:.83},carry:.97,shoot:.98,press:1,run:.96,keeperLong:.78},
  direct:{pass:{safe:.78,lateral:.83,progressive:1.24,through:1.30,long:1.90,switch:1.37,cross:1.22},carry:.95,shoot:1.02,press:1,run:1.05,keeperLong:1.24},
  'high-press':{pass:{safe:.98,lateral:.98,progressive:1.025},carry:1,shoot:1,press:1.35,run:1.08,keeperLong:1},
  counter:{pass:{safe:.85,lateral:.85,progressive:1.17,through:1.35,long:1.40,switch:1.16,cross:1.09},carry:1.11,shoot:1.06,press:.92,run:1.14,keeperLong:1.09}
});
function normalizeStyle(tactics={}){
  const raw=typeof tactics==='string'?tactics:(tactics.playingStyle??tactics.playStyle??tactics.style??'balanced');
  const v=String(raw).toLowerCase().trim().replace(/[ _]+/g,'-');
  const aliases={'balanced':'balanced','neutral':'balanced','possession':'possession','possession-based':'possession',
    'direct':'direct','direct-play':'direct','high-press':'high-press','high-pressing':'high-press','pressing':'high-press',
    'counter':'counter','counter-attack':'counter','counter-attacking':'counter'};
  if(!aliases[v])throw Error('Unsupported playing style: '+raw);
  return aliases[v];
}

const CFG={minutes:90,maxEvents:8500,passClock:[2.8,5.35],carryClock:[1.9,3.9],
  homeDelta:0,keeperSaveBase:0.48,shotChanceScale:1.12,goalConversionScale:1,
  movementScale:1,traceMax:50000,snapshotInterval:180,
  enableDiscipline:true,allowDismissals:false,enableOffside:true,enableSetPieces:true,personnelAttack:true,cornerRepair:true};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const sq=v=>v*v;
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const r2=v=>Math.round(v*100)/100;
const r3=v=>Math.round(v*1000)/1000;
function rng32(seed){let s=(Number(seed)>>>0)||1;return()=>{s=(s+0x6D2B79F5)>>>0;let t=Math.imul(s^(s>>>15),1|s);t^=t+Math.imul(t^(t>>>7),61|t);return ((t^(t>>>14))>>>0)/4294967296;};}
const randBetween=(r,a,b)=>a+(b-a)*r();
function weighted(items,w,r){if(!items.length)return null;const weights=items.map(x=>{const n=w(x);if(!Number.isFinite(n))throw Error('Non-finite receiver weight');return Math.max(0,n);});let total=weights.reduce((a,b)=>a+b,0);if(total<=0)return items[Math.floor(r()*items.length)];let v=r()*total;for(let i=0;i<items.length;i++)if((v-=weights[i])<=0)return items[i];return items[items.length-1];}
function categories(slot){const s=(slot||'').toUpperCase();if(s==='GK')return'GK';if(s.includes('CB'))return'CB';if(['LB','RB','LWB','RWB'].includes(s))return'FB';if(s.includes('DM'))return'DM';if(s.includes('CM'))return'CM';if(s.includes('AM'))return'AM';if(['LW','RW','LM','RM'].includes(s))return'WIDE';if(s.includes('ST')||s==='CF')return'ST';throw Error('Unsupported lineup slot '+s);}
// References are V5 mean effective attributes of natural/eligible role players.
// [finishing, deployed role rating, shooting suitability]. WB uses FB pool at WB.
const ATTACK_ROLE_REFERENCE={CB:[40.38,82.58,53.11],FB:[48.69,80.36,61.84],WB:[48.40,77.78,61.38],DM:[58.28,82.82,68],CM:[65.39,81.41,72.66],AM:[79.51,84.60,82.29],WM:[74.31,81.23,79.47],WIDE:[83.76,84.38,85.60],ST:[92.10,83.80,88.80]};
function attackPreference(p){
 const role=p.slot.endsWith('WB')?'WB':Familiarity.role(p.slot);
 if(['GK','CB','DM'].includes(role))return 1;
 const [finishRef,overallRef,skillRef]=ATTACK_ROLE_REFERENCE[role];
 const skill=.55*p.finishing+.25*p.movement+.15*p.control+.05*p.pace;
 const overall=Object.entries(Familiarity.weights[role]).reduce((n,[k,w])=>n+p[k]*w,0);
 const gate=clamp((p.finishing-finishRef+5)/10,0,1);
 const delta=.018*(skill-skillRef)+.008*Math.max(0,overall-overallRef)*gate;
 const limits=['FB','WB'].includes(role)?[.94,1.10]:role==='CM'?[.88,1.20]:role==='WM'?[.88,1.15]:role==='ST'?[.95,1.05]:role==='AM'?[.90,1.10]:[.90,1.15];
 return clamp(1+delta,...limits);
}
function directFreeKickEligible(at,direct){
 const depth=105-at.x, lateral=at.y-34, distance=Math.hypot(depth,lateral);
 const angle=Math.atan2(7.32*depth,depth*depth+lateral*lateral-3.66**2)*180/Math.PI;
 return direct&&depth>0&&distance>=16.5&&distance<=31&&angle>=10;
}
function cornerRestDefenders(own,taker){
 const score=p=>.60*p.defending+.40*p.pace-.42*(p.aerial-65)-.12*(p.finishing-60)+(['FB','DM'].includes(p.category)?5:p.category==='CB'?2:0);
 return own.filter(p=>p!==taker&&['CB','FB','DM','CM'].includes(p.category)).sort((a,b)=>score(b)-score(a)||a.slot.localeCompare(b.slot)).slice(0,3);
}
function cornerDeflectionChance(defenderX){return clamp(.50+.025*(defenderX-75),.50,.92);}
function crossedFreeKickEligible(at,direct){return direct&&at.x>=63&&at.x<97&&Math.hypot(105-at.x,at.y-34)<=49&&(Math.abs(at.y-34)>=10||at.x<77);}
function isCB(p){return categories(p.slot)==='CB';}
function anchor(slot){const s=slot.toUpperCase();const anchors={
  GK:[6,34],LB:[25,10],LWB:[32,8],LCB:[22,24],CB:[22,34],RCB:[22,44],RB:[25,58],RWB:[32,60],
  DM:[39,34],LDM:[40,25],RDM:[40,43],LCM:[48,20],CM:[48,34],RCM:[48,48],CAM:[65,34],AM:[65,34],LAM:[66,20],RAM:[66,48],
  LM:[59,10],RM:[59,58],LW:[75,10],RW:[75,58],LST:[81,25],ST:[84,34],RST:[81,43],CF:[80,34]};
  if(!(s in anchors))throw Error('Unknown formation slot '+s);return {x:anchors[s][0],y:anchors[s][1]};
}
function positionZone(x,y){return clamp(Math.floor(x/17.5),0,5)*3+clamp(Math.floor(y/(68/3)),0,2)+1;}
function segmentDistance(p,a,b){const v={x:b.x-a.x,y:b.y-a.y};const n=v.x*v.x+v.y*v.y;const u=n?clamp(((p.x-a.x)*v.x+(p.y-a.y)*v.y)/n,0,1):0;return {d:Math.hypot(p.x-a.x-u*v.x,p.y-a.y-u*v.y),u};}
const fmtMinute=s=>Math.max(1,Math.ceil(s/60));
const ActionRules=Object.freeze({
  offside({ballX,receiverX,defenderXs,exempt=false}={}){
    if(exempt)return false;
    if(!Array.isArray(defenderXs)||defenderXs.length<2)throw Error('Offside requires at least two defenders');
    const line=defenderXs.slice().sort((a,b)=>b-a)[1];
    return receiverX>52.5&&receiverX>ballX+.08&&receiverX>line+.08;
  },
  penaltyArea({relativeX,relativeY}={}){return relativeX>88.5&&relativeX<=105&&Math.abs(relativeY-34)<=20.16;},
  offsideExempt(kind){return ['goalKicks','throwIns','corners'].includes(kind);},
  // True touchline intersection: arbitrary interior coordinates NEVER become throws.
  touchlineCrossing(from,to){
    const dy=to.y-from.y;
    if(Math.abs(dy)<.00001)return null;
    const boundary=dy<0?0:PITCH.width;
    const u=(boundary-from.y)/dy;
    if(u<=0||u>1)return null;
    const x=from.x+(to.x-from.x)*u;
    if(x<0||x>PITCH.length)return null;
    return {x,y:boundary};
  },
  secondYellow(priorYellows){return priorYellows>=1;}
});

/* STAGE 2: independent, deterministic action-resolution probabilities.
 * Stage 1 (sensible, neutral action selection) is deliberately separate.
 * The functions here accept situation+abilities; they never choose the action.
 * They are exported for counterfactual testing with the SAME football situation.
 * Raw xG is a NEUTRAL chance-quality reference, not a goal quota.
 */
const ActionResolution=Object.freeze({
  home(p,side=0,delta=0){
    if(!Number.isFinite(p)||!Number.isFinite(delta))throw Error('Non-finite probability');
    if(p<=0)return 0; // physically impossible events stay impossible
    if(p>=1)return 1;
    return clamp(p+(side===0?delta:-delta),.002,.998);
  },
  pass({kind='lateral',passing=82,vision=82,receiverControl=82,receiverAerial=82,markerAerial=82,
        length=18,pressure=0,congestion=0,marking=0,opponentDefending=82,attackingX=50,actorRole='CM'}={}){
    const BASE={safe:.974,lateral:.964,progressive:.921,through:.755,long:.745,cross:.57,switch:.815};
    if(!(kind in BASE))throw Error('Unknown pass type '+kind);
    let chance=BASE[kind]+(passing-82)*.0064+(receiverControl-82)*.0017+
      (vision-82)*(['through','long','progressive','switch','cross'].includes(kind)?.0019:.0004);
    chance-=.025+pressure*.079+congestion*.060+marking*.055+Math.max(0,length-22)*.0017+
      Math.max(0,(opponentDefending-82)/12)*.007;
    if(attackingX<45&&(kind==='lateral'||kind==='safe'))chance+=.019;
    if(attackingX>57&&actorRole==='AM')chance-=.055;
    if(attackingX>57&&actorRole==='ST')chance-=.045;
    if(attackingX>55&&(actorRole==='CM'||actorRole==='DM'))chance-=.020;
    if(kind==='long'||kind==='cross')chance+=clamp((receiverAerial-82)*.0019-(markerAerial-82)*.0017,-.075,.075);
    return clamp(chance,.07,.982);
  },
  tackle({defending=82,control=82,pressure=0}={}){
    return clamp(.35+(defending-82)*.007-(control-82)*.005+pressure*.015,.12,.77);
  },
  takeon({control=82,pace=82,defending=82,pressure=0}={}){
    return clamp(.52+(control-82)*.008+(pace-82)*.003-(defending-82)*.008-pressure*.10,.14,.84);
  },
  carryLoss({control=82,pressure=0}={}){
    return clamp(.028+pressure*.09-(control-82)*.0012,.006,.14);
  },
  aerial({attackerAerial=82,defenderAerial=82,pressure=0}={}){
    return clamp(.53+(attackerAerial-82)*.010-(defenderAerial-82)*.009-pressure*.05,.14,.87);
  },
  interception({defending=82,vision=82}={}){
    // A low-defending attacker is considerably less capable of reading and
    // cutting out a pass than a genuine defensive specialist, even when close.
    return clamp(.32+(defending-82)*.0056-(vision-82)*.0012,.05,.65);
  },
  keeperDistribution({long=false,distribution=82,length=25}={}){
    return clamp((long?.69:.93)+(distribution-82)*.0042-Math.max(0,length-24)*.0013,.25,.982);
  },
  shot({xg=.11,blockChance=.10,finishing=82,keeperShotStopping=82,wide=0}={}){
    const onTarget=clamp(.415+(finishing-82)*.00375-wide*.0015,.24,.72);
    // Finishing and keeper differences change conversion in otherwise identical situations.
    const neutralConditional=clamp(xg/Math.max(.25,onTarget*(1-blockChance)),.009,.80);
    const conditionalGoal=clamp(neutralConditional*Math.exp((finishing-82)*.014-(keeperShotStopping-82)*.014),.009,.81);
    const withoutKeeper=clamp(neutralConditional*Math.exp((finishing-82)*.014),.009,.81);
    return {onTarget,conditionalGoal,expectedGoal:(1-blockChance)*onTarget*conditionalGoal,
      postShotChanceWithoutKeeper:withoutKeeper};
  },
  block({closeDefenders=0,distanceToGoal=16}={}){
    if(closeDefenders<=0)return 0;
    return clamp(.135+.072*closeDefenders+(distanceToGoal>25?.035:0),.10,.44);
  },
  keeperRebound({command=82}={}){return clamp(.20-(command-80)*.003,.10,.34);},
  keeperSweep({sweeping=82,receiverX=90,keeperDistance=12}={}){
    if(receiverX<=88||keeperDistance>=18)return 0;
    return clamp(.015+(sweeping-80)*.002,.008,.095);
  },
  penalty({finishing=82,keeperShotStopping=82}={}){
    const target=clamp(.88+(finishing-82)*.002,.80,.94);
    const conversionOnTarget=clamp(.855+(finishing-82)*.0035-(keeperShotStopping-82)*.0032,.70,.94);
    return {onTarget:target,conversionOnTarget,goal:target*conversionOnTarget};
  }
});

function rawStats(p){return {id:p.id,name:p.name,slot:p.slot,role:categories(p.slot),profile:p.profile||'',
  passes:0,completed:0,received:0,assists:0,goals:0,shots:0,onTarget:0,xg:0,
  carries:0,carryMetres:0,supportRuns:0,takeons:0,takeonWins:0,tackles:0,tackleAttempts:0,interceptions:0,
  blocks:0,clearances:0,recoveries:0,pressAttempts:0,fouls:0,foulsWon:0,
  saves:0,saveXg:0,postShotXgSaved:0,goalsConceded:0,keeperDistributions:0,uncreditedTurnovers:0,
  yellows:0,reds:0,offsides:0,penaltiesTaken:0,penaltiesScored:0,penaltiesSaved:0,
  directFreeKickShots:0,minutesPlayed:90,leaveMinute:null,emergencyKeeper:false,
  progressivePasses:0,progressiveCompleted:0,chancesCreated:0,expectedAssists:0,
  passingValue:0,defendingValue:0,takeonValue:0,ratingComponents:null,
  passesFromDefThird:0,passesFromMiddle:0,passesFromAttThird:0,receiveDefThird:0,
  cbOpenPlayAttThirdTouches:0,cbSetPieceBoxTouches:0,stDeepPasses:0,
  sumX:0,sumY:0,positionSamples:0,receivedZones:{},completedByType:{},
  matchRating:0,defconCBIT:0,defconCBIRT:0};}
function newTeamStats(t){return {name:t.name,goals:0,xg:0,shots:0,onTarget:0,passes:0,completed:0,assists:0,
  carries:0,supportRuns:0,takeons:0,takeonWins:0, tackles:0,interceptions:0,blocks:0,clearances:0,recoveries:0,
  saves:0,uncreditedTurnovers:0,fouls:0,corners:0,freeKicks:0,goalKicks:0,throwIns:0,possessionSeconds:0,
  penalties:0,penaltyGoals:0,offsides:0,yellows:0,reds:0,directFreeKickShots:0,
  byType:{},passOrigins:{},resolution:{},individual:t.players.map(rawStats)};}
function validate(teams){if(!Array.isArray(teams)||teams.length!==2)throw Error('Provide exactly two teams');for(const t of teams){if(t.players.length!==11)throw Error('Team must have 11 assigned players');if(t.players.filter(p=>p.slot==='GK').length!==1)throw Error('Exactly one assigned goalkeeper required');
  const ids=new Set();for(const p of t.players){if(ids.has(p.id))throw Error('Repeated player ID');ids.add(p.id);anchor(p.slot);for(const a of (p.slot==='GK'?['gkShotStopping','gkCommand','gkDistribution','gkSweeping']:['passing','control','movement','defending','finishing','vision','pace','aerial']))if(!Number.isFinite(p[a]))throw Error('Missing '+a+' for '+p.name);}}}
function simulate(input,options={}){
  validate(input);const cfg={...CFG,...(options.cfg||{})};const seed=options.seed??42;const rnd=rng32(seed);
  cfg.allowDismissals=false; // beta policy: all 22 starters remain eligible.
  const teams=input.map((it,i)=>({name:it.name,formation:it.formation,players:it.players.map((p,j)=>({ ...(options.familiarity===false?p:Familiarity.effective(p)),team:i,index:j,slot:p.slot.toUpperCase(),anchor:anchor(p.slot),category:categories(p.slot),x:0,y:0,runUntil:0,runX:0,runY:0,recoverUntil:0,sentOff:false})),tactics:{...it.tactics},style:normalizeStyle(it.tactics)}));
  for(const team of teams)for(const p of team.players)p.attackPreference=cfg.personnelAttack?attackPreference(p):1;
  const stats=teams.map(newTeamStats), trace=[],goalEvents=[],snapshots=[],shotEvents=[];
  const disciplinaryEvents=[],offsideEvents=[],setPieceEvents=[];
  const traceEnabled=!!options.trace,snapEnabled=options.snapshots!==false;let t=0,half=0,nextSnapshot=0,debugDismissalFired=false;
  let possession=0,carrier=null,ball={x:52.5,y:34},actions=0,phase='kickoff',liveSetPiece=false,setPieceKind=null,setPieceDirect=true;
  let lastPass=null,score=stats.map(x=>x.goals),error=null,halftime=false,cornerRecoverUntil=0;
  let pendingThrow=null,lastTurnoverAt=-1e6,lastTurnoverTeam=null;
  function preferences(ti=possession){return STYLE_PRESETS[teams[ti].style];}
  function isFastBreak(ti=possession){return ti===lastTurnoverTeam&&t-lastTurnoverAt<11;}
  let firstKickoff=0;
  function direction(ti){return ((half===0&&ti===0)||(half===1&&ti===1))?1:-1;}
  function onPitch(ti){return teams[ti].players.filter(p=>!p.sentOff);}
  function onPitchOutfield(ti){return onPitch(ti).filter(p=>p.category!=='GK');}
  function keeper(ti){return onPitch(ti).find(p=>p.category==='GK');}
  function toGlobal(ti,p){return direction(ti)===1?{x:p.x,y:p.y}:{x:105-p.x,y:68-p.y};}
  function toRelative(ti,p){return direction(ti)===1?{x:p.x,y:p.y}:{x:105-p.x,y:68-p.y};}
  function out(ti,p){return toRelative(ti,p);}
  function probFor(base,ti){return ActionResolution.home(base,ti,cfg.homeDelta);}
  function trial(ti,key,prob,hit){if(!Number.isFinite(prob))throw Error('Non-finite trial probability');let e=stats[ti].resolution[key]??={attempts:0,expected:0,actual:0};e.attempts++;e.expected+=prob;e.actual+=hit?1:0;}
  function sample(){if(!snapEnabled)return;let names=[];for(const team of teams)for(const p of team.players){if(p.sentOff)continue;const s=stats[p.team].individual[p.index];let relative=toRelative(p.team,p);s.sumX+=relative.x;s.sumY+=relative.y;s.positionSamples++;
      names.push({id:p.id,name:p.name,slot:p.slot,team:p.team,x:r2(p.x),y:r2(p.y)});}
    snapshots.push({minute:r2(t/60),half:half+1,team:possession,phase:teams.map((_,i)=>shapePhase(i)),setPiece:setPieceKind,ball:{x:r2(ball.x),y:r2(ball.y)},players:names});}
  function log(type,detail={}){if(!traceEnabled||trace.length>=cfg.traceMax)return;let p=carrier||null;let rel=toRelative(possession,ball);trace.push({minute:r2(t/60),second:r2(t),team:teams[possession].name,teamIndex:possession,actor:p?.name||'',actorId:p?.id??null,role:p?.category||'',type,phase,x:r2(ball.x),y:r2(ball.y),attackingX:r2(rel.x),zone:positionZone(rel.x,rel.y),...detail});}
  function resetPositions(){for(const team of teams)for(const p of team.players){if(p.sentOff)continue;const start={...p.anchor,x:Math.min(p.anchor.x,p.category==='GK'?16:51)};const a=toGlobal(p.team,start);p.x=a.x;p.y=a.y;p.runUntil=0;p.recoverUntil=0;}}
  // v1.2: phase-sensitive GROUP positions, derived from actual ball location.
  // The numbers describe broad football geometry, NOT action-count quotas.
  // They are deliberately continuous: x/y and passing/pressing mechanics remain spatial.
  const SHAPE_IN={
    GK:[6,9,13],CB:[20,39,56],FB:[27,46,69],DM:[38,52,67],
    CM:[46,61,79],AM:[60,74,89],WIDE:[68,79,92],ST:[77,86,96]};
  const SHAPE_OUT={
    GK:[6,9,12],CB:[12,29,40],FB:[17,35,48],DM:[25,44,57],
    CM:[31,49,63],AM:[41,59,72],WIDE:[41,58,73],ST:[51,67,78]};
  function shapeX(role,ballX,own){
    const xs=(own?SHAPE_IN:SHAPE_OUT)[role]||SHAPE_OUT.CM;
    if(ballX<=55)return xs[0]+clamp((ballX-20)/35,0,1)*(xs[1]-xs[0]);
    return xs[1]+clamp((ballX-55)/30,0,1)*(xs[2]-xs[1]);
  }
  function shapePhase(ti){
    const bx=toRelative(ti,ball).x;
    return ti===possession?(bx<38?'build':bx<71?'progress':'attack')
      :(bx<37?'low-block':bx<69?'mid-block':'high-block');
  }
  function targetPosition(p,moveCtx){
    // Preserve the temporary dead-ball deployment during delivery. Normal movement resumes at shot/turnover.
    if(cfg.cornerRepair&&liveSetPiece&&['corners','freeKicks'].includes(setPieceKind))return {x:p.x,y:p.y};
    const inPossession=p.team===possession;
    const relBall=toRelative(p.team,ball),a=p.anchor,role=p.category;
    const mode=shapePhase(p.team);
    let lx=shapeX(role,relBall.x,inPossession);
    // Formation still matters: a DM in a double pivot, left-sided CM, etc.
    const nominalX={GK:6,CB:22,FB:27,DM:40,CM:48,AM:65,WIDE:70,ST:82}[role]||50;
    lx+=(a.x-nominalX)*.46;
    let ly=a.y+(relBall.y-34)*(inPossession?.17:.20);
    // Players retain their base lanes but respond to the ball and nearby unit:
    // a winger on the ball side offers width, the far winger moves into a
    // supporting half-space, midfielders stagger to create passing triangles.
    const sameSide=(a.y<34)===(relBall.y<34);
    if(inPossession){
      if(role==='WIDE'&&relBall.x>52){ly+=(sameSide?(a.y<34?-2.5:2.5):(34-ly)*.32);}
      if(role==='CM'){ly+=(sameSide?3:-3)*(a.y<34?1:-1);}
      if(role==='AM'&&relBall.x>63){ly+=(relBall.y-34)*.10;}
      if(role==='ST'&&relBall.x>62){ly+=(a.y-34)*.11;}
    }else if(['WIDE','AM','ST'].includes(role)){
      // Defending forwards help form lines rather than remaining motionless.
      lx-=relBall.x<38?5:relBall.x<60?2:0;
    }
    if(!inPossession){
      // The settled defensive block is compact: wide players recover inside,
      // strikers join the first defensive line rather than camping upfield.
      ly+=(34-ly)*({FB:.22,DM:.06,CM:.13,AM:.16,WIDE:.27,ST:.22}[role]||0);
      if(role!=='GK'&&carrier&&carrier.team!==p.team){
        // One realistic ball-facing challenger; another provides nearby cover.
        const myDist=moveCtx[p.team].distanceToBall.get(p);
        // Same ball and player positions throughout one movement step.
        const closest=moveCtx[p.team].nearestToBall;
        if(closest[0]===p&&myDist<(role==='ST'?14:17)&&['DM','CM','FB','CB','AM','WIDE','ST'].includes(role)){
          // Forwards press nearby buildup receivers, not only midfielders.
          // They never chase an opponent goalkeeper across the whole pitch:
          // the spatial proximity and bounded shift must already justify it.
          const maxAdvance=role==='ST'?5.5:7;
          lx+=clamp((relBall.x-lx)*(role==='ST'?.34:.30),-maxAdvance,maxAdvance);
          ly+=clamp((relBall.y-ly)*.34,-6,6);
        }else if(closest[1]===p&&myDist<14&&['DM','CM','FB','CB'].includes(role)){
          // Cover a line rather than allowing two defenders to chase the carrier.
          ly+=clamp((relBall.y-ly)*.12,-2.5,2.5);
        }
      }
    }else{
      const ballY=relBall.y;
      if(role==='FB'){
        const wingback=/Wing.Back/i.test(p.profile||'')||p.slot.includes('WB');
        const onBallSide=(a.y<34)===(ballY<34);
        lx+=(wingback?4:1)+(onBallSide&&relBall.x>57?5:0);
        if(!onBallSide&&relBall.x>66)lx-=7; // retain cover on weak side
      }
      // Coverage-aware supporting units. A formation missing a dedicated
      // attacking midfielder should not be trapped endlessly circulating at
      // the back. The supporting CM advances with the ball while a teammate
      // screens. No arbitrary boosts to completion, tackling or finishing.
      const {mates,hasAM,mids,pivots,wingers,strikers}=moveCtx[p.team];
      // 5-2-3: three CBs and the screening CM retain cover; the ball-side FB
      // provides an outlet when advancing from the middle third. Opposite FB holds.
      if(teams[p.team].formation==='5-2-3'&&role==='FB'&&sameSide){
        lx+=5*clamp((relBall.x-30)/22,0,1);
      }
      if(teams[p.team].formation==='5-2-3'&&role==='WIDE'&&sameSide&&relBall.x<68){
        lx-=6*clamp((68-relBall.x)/25,0,1);
      }
      if(role==='CM'){
        const {screen,advancingCM}=moveCtx[p.team];
        if(p===screen&&relBall.x>57)lx-=Math.min(5,(relBall.x-57)*.18);
        if(relBall.x>54&&p===advancingCM){
          const support=clamp((relBall.x-54)/24,0,1);
          lx+=(hasAM?9:13)*support;
          // Stay within reachable distance of the ball for combinations.
          lx=Math.min(lx,relBall.x+16);
        }
      }
      if(role==='DM'){
        // One of two pivots is allowed to support from midfield while the
        // other holds; a lone DM normally protects the transition.
        if(pivots.length>=2){
          const mobile=moveCtx[p.team].mobilePivot;
          if(p===mobile){
            const noCentralMids=mids.length===0;
            // In a genuine double-pivot without CMs, one pivot occupies the
            // intermediate midfield pocket, instead of two identical anchors
            // recycling the ball behind the attacking line all game.
            lx+=clamp((relBall.x-(noCentralMids?32:47))*(noCentralMids?.43:.24),0,noCentralMids?15:9);
            if(relBall.x>73&&p.movement>86)lx+=3;
          }
        }
      }
      if(role==='FB'&&p.slot.includes('WB')&&wingers.length===0&&relBall.x>56){
        // Wing-backs provide width when no natural winger exists. Only the
        // ball-side player aggressively overlaps; far side protects cover.
        const onBallSide=(a.y<34)===(relBall.y<34);
        lx+=onBallSide?clamp((relBall.x-56)*.22,0,8):0;
      }
      if(role==='AM'&&pivots.length>=2&&mids.length===0&&relBall.x<67){
        // A central No.10 supports between the lines while the mobile pivot
        // advances. Still moves only at physical speed, not teleported.
        lx-=clamp((67-relBall.x)*.19,0,5.5);
      }
      if(role==='ST'){
        if(/Deep.Lying Forward/i.test(p.profile||''))lx-=7;
        // One striker drops to link the midfield when there is no No.10.
        // With only two central midfielders and four natural attackers,
        // that supporting striker has to drop further to prevent a 25m
        // disconnect between the units. The other striker stays high.
        else if(strikers.length>=2&&p===moveCtx[p.team].linkStriker&&relBall.x<76){
          const needsLink=!hasAM&&mids.length<=2&&wingers.length>=2;
          lx-=clamp((76-relBall.x)*(needsLink?.43:.18),0,needsLink?15:7);
        }
      }
      if(role==='WIDE'&&strikers.length>=2&&mids.length===2&&!hasAM&&pivots.length===0&&relBall.x<69){
        // In the early phases of a four-forward shape, the far-side wide
        // attacker can move into a half-space to support central progression.
        const farSide=(a.y<34)!==(relBall.y<34);
        if(farSide){lx-=clamp((69-relBall.x)*.22,0,8);ly+=(34-ly)*.28;}
      }
      if(role==='WIDE'&&['LW','RW'].includes(p.slot)){
        const progress=clamp((relBall.x-53)/27,0,1);
        // Ball-side outlet retains width until advanced; weak-side winger attacks far post.
        const inward=sameSide?.27:.55;
        ly+=(34-ly)*progress*inward;
        lx+=progress*(sameSide?0:1.0);
      }else if(role==='WIDE'&&relBall.x>70)ly+=(34-ly)*.10;
      if(role==='CM'&&relBall.x>68){
        const {lateCM:late}=moveCtx[p.team];
        if(p===late){ly+=(34-ly)*.23;lx+=clamp((relBall.x-68)*.55,0,hasAM?9:12)*clamp(.85+(p.finishing-65)*.012,.60,1.30);}
      }
      if(role==='AM'&&relBall.x>65){lx-=2; if(p.movement>91)lx+=1.5;}
      // Protect rest-defence during open play: the centre-backs and a screening
      // midfielder advance, but cannot all join the final attacking line.
      if(role==='CB')lx=Math.min(lx,64);
      if(role==='DM')lx=Math.min(lx,74);
      // Restrict unrealistic long-lived offside positioning, but don't
      // teleport a footballer who is momentarily recovering from a corner.
      if(['ST','WIDE','AM'].includes(role)){
        const line=moveCtx[p.team].defenderLine;
        const buffer=(role==='ST'?7.0:role==='WIDE'?6.5:7.2);
        lx=Math.min(lx,Math.max(relBall.x-2.6,line-buffer));
      }
    }
    if(p.duty&&role!=='GK'){const shift=inPossession?p.duty.advance:p.duty.retreat;lx+=shift;ly+=Math.sign(a.y-34)*p.duty.width*(inPossession?1:.5);if(inPossession&&['ST','WIDE','AM'].includes(role)){const line=moveCtx[p.team].defenderLine;lx=Math.min(lx,Math.max(relBall.x-2.6,line-(role==='ST'?7.0:role==='WIDE'?6.5:7.2)));}}
    // Recover goal-side in the defensive third, with the ball-side defender
    // closing the carrier and other defenders retaining their coverage lanes.
    if(!inPossession&&['CB','FB'].includes(role)&&relBall.x<35){
      const goalSide=Math.max(3,relBall.x-(role==='CB'?4:2));
      lx=Math.min(lx,goalSide);
      if(role==='CB')ly+=(34-ly)*.16;
      const closest=onPitchOutfield(p.team).slice().sort((u,v)=>dist(u,ball)-dist(v,ball))[0];
      if(p===closest&&dist(p,ball)<12){lx=goalSide;ly+=clamp((relBall.y-ly)*.60,-10,10);}
    }
    if(role==='GK'){if(!inPossession){const depth=Math.max(.5,relBall.x);lx=Math.min(clamp(1.5+depth*.10,1.5,12),Math.max(.5,depth*.65));ly=34+(relBall.y-34)*lx/depth;}else lx=clamp(lx,4,16);}
    const formation=teams[p.team].formation;
    if(inPossession){
      const progress=clamp((relBall.x-55)/20,0,1);
      if(role==='ST'&&['4-4-2','4-4-2 Diamond','3-5-2'].includes(formation))ly+=(34-ly)*.55*progress;
      if(formation==='4-4-2'&&['LM','RM'].includes(p.slot)){
        if(relBall.x<60){
          const support=clamp((60-relBall.x)/16,0,1);
          lx+=(Math.min(lx,shapeX('CM',relBall.x,true)+(sameSide?2:8))-lx)*support;
        }
        if(!sameSide){
          ly+=(34-ly)*.68*progress;
          const line=onPitch(1-p.team).map(q=>toRelative(p.team,q).x).sort((u,v)=>v-u)[1]??101;
          lx=Math.min(lx+5*progress,Math.max(relBall.x-2.6,line-6.5));
        }else lx+=3*clamp((relBall.x-38)/26,0,1);
      }
      if(formation==='4-4-2'&&role==='ST'&&relBall.x<72){
        const link=onPitchOutfield(p.team).filter(q=>q.category==='ST').sort((u,v)=>(v.passing+v.control+v.vision)-(u.passing+u.control+u.vision)||u.slot.localeCompare(v.slot))[0];
        const line=moveCtx[p.team].defenderLine;
        if(p===link)lx=Math.min(lx,Math.max(relBall.x+3,line-17));
      }
      if(['3-4-3','3-5-2','3-4-2-1'].includes(formation)&&p.slot.endsWith('WB')&&sameSide)lx+=3*clamp((relBall.x-30)/25,0,1);
      if(['4-3-3 Holding','4-4-2 Diamond'].includes(formation)&&role==='DM'&&relBall.x<58)lx+=2.5*clamp((relBall.x-25)/18,0,1);
      if(formation==='3-4-2-1'&&role==='AM'&&!sameSide)ly+=(34-ly)*.22*progress;
    }else if(formation==='5-2-3'&&relBall.x<55){
      if(role==='CB'&&p.slot!=='CB')ly+=(relBall.y-34)*.09;
      if(role==='CM'){
        const screen=onPitchOutfield(p.team).filter(q=>q.category==='CM').sort((u,v)=>v.defending-u.defending||u.slot.localeCompare(v.slot))[0];
        if(p===screen){lx-=4*clamp((55-relBall.x)/25,0,1);ly+=(34-ly)*.30;}
      }
    }
    if(inPossession&&p.runUntil>t){lx=p.runX;ly=p.runY;}
    return toGlobal(p.team,{x:clamp(lx,2,103),y:clamp(ly,2,66)});
  }
  // At a corner, a dead-ball stoppage permits whole-team repositioning.
  // Only one CB is nominated as aerial target; at least three players hold
  // defensive cover and the opposition's forwards drop to countering positions.
  function arrangeCorner(ti,headers,taker){
    if(cfg.cornerRepair){
      const own=onPitchOutfield(ti),foe=onPitchOutfield(1-ti),rest=cornerRestDefenders(own,taker);
      if(rest.length<3)throw Error('Corner requires three viable rest defenders');
      const at=(p,x,y)=>{const xy=toGlobal(p.team,{x,y});p.x=xy.x;p.y=xy.y;p.runUntil=0;};
      const score=p=>.80*p.aerial+.12*p.movement+.08*p.finishing;
      const targets=own.filter(p=>p!==taker&&!rest.includes(p)).sort((a,b)=>score(b)-score(a)||a.slot.localeCompare(b.slot)).slice(0,5);
      const lanes=[[96,32],[95,25],[95,42],[92,36],[92,46]];
      rest.forEach((p,i)=>at(p,67+i*2,17+i*17));
      targets.forEach((p,i)=>at(p,...lanes[i]));
      for(const p of own)if(p!==taker&&!rest.includes(p)&&!targets.includes(p))at(p,80,34);
      at(keeper(ti),16,34);
      // Five strongest aerial defenders contest the box, others cover outlets.
      const markers=foe.slice().sort((a,b)=>(.6*b.aerial+.4*b.defending)-(.6*a.aerial+.4*a.defending)||a.slot.localeCompare(b.slot));
      targets.forEach((p,i)=>{const q=toRelative(ti,p);at(markers[i],105-q.x-(i%2?.4:1.0),68-q.y+(i%2?2.8:-2.8));});
      markers.slice(targets.length).forEach((p,i)=>at(p,15+i*4,12+i*11));
      at(keeper(1-ti),3,34);
      log('corner team deployment',{restDefenders:rest.map(p=>p.name),headers:targets.map(p=>p.name)});
      return;
    }
    const own=onPitchOutfield(ti),foe=onPitchOutfield(1-ti),header=headers[0];
    const rest=own.filter(p=>p!==header&&p!==taker&&['CB','FB','DM'].includes(p.category))
      .sort((a,b)=>(a.category==='CB'?0:a.category==='FB'?1:2)-(b.category==='CB'?0:b.category==='FB'?1:2)).slice(0,3);
    if(rest.length<2)throw Error('Corner requires viable rest defence');
    const at=(p,x,y)=>{const xy=toGlobal(p.team,{x,y});p.x=xy.x;p.y=xy.y;};
    for(let i=0;i<rest.length;i++)at(rest[i],i===0?69:i===1?71:74,clamp(17+i*17,8,60));
    for(const p of own){
      if(p===taker||rest.includes(p)||p.category==='GK'||p===header)continue;
      const x={CB:82,FB:79,DM:76,CM:83,AM:90,WIDE:87,ST:94}[p.category]||80;
      at(p,x,clamp(p.anchor.y,15,53));
    }
    if(header)at(header,93,32);
    const kg=keeper(ti);if(kg)at(kg,16,34);
    // Defending corner: no counter-attacker is left permanently near
    // the opposition's penalty area, and central markers stay home.
    for(const p of foe){
      const x={CB:12,FB:15,DM:23,CM:26,AM:35,WIDE:36,ST:40}[p.category]||29;
      at(p,x,clamp(p.anchor.y+(34-p.anchor.y)*.21,6,62));
    }
    const k=keeper(1-ti);if(k)at(k,5,34);
    log('corner team deployment',{restDefenders:rest.map(p=>p.name),header:header?.name||null});
  }
  // Neutral off-ball support runs. These alter *opportunity and positioning*,
  // never an individual success probability. Limited to one active attacking
  // movement at a time and selected from the actual situation (no role quotas).
  function startSupportRun(){
    if(liveSetPiece||setPieceKind||!carrier||carrier.category==='GK')return;
    const b=toRelative(possession,ball);
    if(b.x<49||b.x>92||rnd()>.060*preferences().run*(teams[possession].style==='counter'&&isFastBreak()?1.13:1))return;
    const active=onPitchOutfield(possession).filter(p=>p.runUntil>t);
    if(active.length>=1)return;
    const opposingLine=onPitch(1-possession).map(p=>toRelative(possession,p).x).sort((a,z)=>z-a)[1]??100;
    const choices=onPitchOutfield(possession).filter(p=>p!==carrier&&p.runUntil<=t&&p.category!=='CB');
    const weights={ST:.65,WIDE:2.0,AM:.60,CM:2.8,FB:.45,DM:0};
    const runWeight=p=>{
      const pos=toRelative(possession,p),x=pos.x;
      const room=opposingLine+1-x;
      const cat=(weights[p.category]||0)*(1+Math.max(0,p.duty?.advance||0)*.08);
      if(room<3||x>b.x+34)return 0;
      if(p.category==='CM'&&!onPitchOutfield(possession).some(q=>q.category==='DM')&&p===onPitchOutfield(possession).filter(q=>q.category==='CM').sort((u,v)=>v.defending-u.defending||u.slot.localeCompare(v.slot))[0])return 0;
      const moving=clamp((p.movement-55)/45,.3,1.25);
      return cat*moving*clamp(.85+(p.pace-75)*.012,.6,1.2)*(p.category==='FB'&&b.x<64?.42:1)*p.attackPreference;
    };
    const runner=weighted(choices.filter(p=>runWeight(p)>0),runWeight,rnd);
    if(!runner)return;
    const pos=toRelative(possession,runner);
    const timed=clamp((runner.movement-55)/50,.15,.9);
    const beyond=rnd()<timed?-.3:7.5; // better movers time their break nearer the line, lower overrun
    const forward=Math.min(b.x+({ST:25,WIDE:29,AM:20,CM:23,FB:12,DM:11}[runner.category]||10),opposingLine+beyond);
    if(forward<pos.x+5)return;
    const aim={x:clamp(forward,2,102),y:clamp(pos.y+(34-pos.y)*(['LW','RW'].includes(runner.slot)?.55:runner.category==='WIDE'?.22:runner.category==='CM'?.30:.10),3,65)};
    runner.runX=aim.x;runner.runY=aim.y;runner.runUntil=t+randBetween(rnd,9,14);
    stats[possession].individual[runner.index].supportRuns++;stats[possession].supportRuns++;
    log('support run started',{runner:runner.name,role:runner.category,targetX:r2(aim.x),targetY:r2(aim.y)});
  }
  function moveStep(dt,controlledCarrier=null){
    // Preserve all 22 spatial locations and move no faster than credible speeds.
    // Cache formation membership and proximity for the duration of this step.
    // Player positions are updated only after every destination has been computed.
    const moveCtx=teams.map((_,ti)=>{
      const mates=onPitchOutfield(ti);
      const mids=mates.filter(q=>q.category==='CM'),pivots=mates.filter(q=>q.category==='DM');
      const wingers=mates.filter(q=>q.category==='WIDE'),strikers=mates.filter(q=>q.category==='ST');
      const screen=mids.length>=2&&!pivots.length?mids.slice().sort((a,b)=>b.defending-a.defending||a.slot.localeCompare(b.slot))[0]:null;
      const distanceToBall=new Map(mates.map(q=>[q,dist(q,ball)]));
      return {mates,mids,pivots,wingers,strikers,hasAM:mates.some(q=>q.category==='AM'),screen,distanceToBall,
        advancingCM:mids.filter(q=>q!==screen).sort((a,b)=>(.5*b.movement+.5*b.vision)-(.5*a.movement+.5*a.vision)||a.slot.localeCompare(b.slot))[0],
        lateCM:mids.filter(q=>q!==screen).sort((a,b)=>(b.movement+b.finishing)-(a.movement+a.finishing)||a.slot.localeCompare(b.slot))[0],
        mobilePivot:pivots.slice().sort((a,b)=>b.movement-a.movement||a.slot.localeCompare(b.slot))[0],
        linkStriker:strikers.slice().sort((a,b)=>a.movement-b.movement||a.slot.localeCompare(b.slot))[0],
        nearestToBall:mates.slice().sort((u,v)=>distanceToBall.get(u)-distanceToBall.get(v)),
        defenderLine:onPitch(1-ti).map(q=>toRelative(ti,q).x).sort((a,b)=>b-a)[1]??101};
    });
    const moves=[];const factor=cfg.movementScale;for(const side of teams)for(const p of side.players){if(p.sentOff||p===controlledCarrier)continue;const dest=targetPosition(p,moveCtx);let d=dist(p,dest);if(d<1e-6)continue;
      const pace=p.category==='GK'?(p.gkSweeping||65):p.pace;
      const maxV=(p.category==='GK'?1.7:2.15+clamp((pace-65)/35,0,.95)) *factor*(p.recoverUntil>t&&p.category==='CB'?1.3:1);
      let sprint=1;
      if(p.team===possession&&['ST','WIDE','AM'].includes(p.category)){
        const x=toRelative(p.team,p).x,bx=toRelative(p.team,ball).x;
        const line=moveCtx[p.team].defenderLine;
        if(p.runUntil>t&&toRelative(p.team,dest).x>x+1)sprint=1.4;
        else if(x>52.5&&x>bx+.1&&x>line-3.0)sprint=2.1; // physically limited sprint back onside
        else if(x>toRelative(p.team,dest).x+3)sprint=1.3;
      }
      const m=Math.min(d,maxV*dt*sprint);moves.push([p,clamp(p.x+(dest.x-p.x)*m/d,0,105),clamp(p.y+(dest.y-p.y)*m/d,0,68)]);
    }
    for(const [p,x,y] of moves){p.x=x;p.y=y;}
  }
  function moveAll(dt,flight=null){
    const start=t; let elapsed=0;
    try {while(elapsed<dt){const step=Math.min(0.5,dt-elapsed);t=start+elapsed;
      if(flight){const f=clamp((elapsed+step-flight.delay)/Math.max(.01,dt-flight.delay),0,1);const dest=flight.to;
        ball={x:flight.from.x+(dest.x-flight.from.x)*f,y:flight.from.y+(dest.y-flight.from.y)*f};
        if(flight.carrier){flight.carrier.x=ball.x;flight.carrier.y=ball.y;}}
      moveStep(step,flight?.carrier);elapsed+=step;
      if(flight?.observe)flight.observe(ball);
    }}
    finally {t=start;}
  }
  function advance(min,max,playing=true,flight=null){const dt=randBetween(rnd,min,max);if(flight)flight.delay=flight.carrier?0:Math.max(0,dt-dist(flight.from,flight.to)/17);moveAll(dt,flight);if(playing)stats[possession].possessionSeconds+=dt;t+=dt;
    if(snapEnabled&&t>=nextSnapshot){sample();nextSnapshot=t+cfg.snapshotInterval;}
    return dt;}
  function closestDefenders(at,foe=1-possession){return onPitchOutfield(foe).map(p=>({p,d:dist(p,at)})).sort((a,b)=>a.d-b.d);}
  function nearestOwn(ti,at,except=null){return onPitchOutfield(ti).filter(p=>p!==except).map(p=>({p,d:dist(p,at)})).sort((a,b)=>a.d-b.d)[0]?.p||keeper(ti);}
  function accumulateRegain(ti,who,type){const ps=stats[ti].individual[who.index];ps[type]++;stats[ti][type]++;}
  function transition(ti,who,type,at=ball){if(!who||who.sentOff)throw Error('Invalid possession winner');
    const attackerX=toRelative(possession,at).x;
    if(ti!==possession&&['CB','FB','DM'].includes(who.category)&&!liveSetPiece&&attackerX>88&&dist(who,at)<4&&type!=='interceptions'&&rnd()<.055){stats[ti].clearances++;stats[ti].individual[who.index].clearances++;restart('corners',possession,at,{deflectedBy:who.name,reason:'pressure clearance behind'});return;}
    if(type==='tackles'||type==='interceptions'||type==='recoveries'){
      const importance=attackerX>80?1.5:attackerX>61?1.16:1;
      const contribution=type==='tackles'?.15:type==='interceptions'?.125:.035;
      stats[ti].individual[who.index].defendingValue+=contribution*importance;
    }
    if(ti!==possession){lastTurnoverAt=t;lastTurnoverTeam=ti;}
    possession=ti;carrier=who;const pickup=dist(who,at)>7?{x:who.x,y:who.y}:at;ball={x:clamp(pickup.x,1,104),y:clamp(pickup.y,1,67)};lastPass=null;phase='transition';liveSetPiece=false;setPieceKind=null;
    if(type&&['tackles','interceptions','recoveries'].includes(type))accumulateRegain(ti,who,type);else if(type==='uncreditedTurnovers'){stats[ti].uncreditedTurnovers++;stats[ti].individual[who.index].uncreditedTurnovers++;}log(type||'possession change',{actor:who.name});}
  function kickoff(ti,label){pendingThrow=null;possession=ti;phase='kickoff';ball={x:52.5,y:34};lastPass=null;liveSetPiece=false;setPieceKind=null;resetPositions();
    carrier=onPitch(ti).find(p=>p.category==='ST')||onPitch(ti).find(p=>p.category==='AM')||onPitchOutfield(ti)[0];
    log(label,{kickoff:true});const rec=onPitch(ti).find(p=>p.category==='CM')||onPitch(ti).find(p=>p.category==='DM')||onPitch(ti).find(p=>p.category==='CB')||onPitchOutfield(ti)[0];
    const from=carrier;const per=stats[ti].individual[from.index];per.passes++;per.completed++;stats[ti].passes++;stats[ti].completed++;
    stats[ti].byType['kickoff']??={attempts:0,completed:0};stats[ti].byType.kickoff.attempts++;stats[ti].byType.kickoff.completed++;
    advance(1,1.6);carrier=rec;const dst=toGlobal(ti,{x:43,y:34});rec.x=dst.x;rec.y=dst.y;ball={x:rec.x,y:rec.y};stats[ti].individual[rec.index].received++;
    log('kickoff pass',{from:from.name,to:rec.name,success:true,prob:1});lastPass={team:ti,from,receiver:rec,at:t};phase='build';}
  function restart(kind,ti,at=ball,detail={}){possession=ti;lastPass=null;phase='restart';liveSetPiece=false;setPieceKind=kind;setPieceDirect=detail.direct!==false;
    stats[ti][kind]++;advance(kind==='goalKicks'?9:kind==='corners'?17:kind==='freeKicks'?12:10,kind==='corners'?28:kind==='goalKicks'?22:22,false);
    ball=kind==='throwIns'?{x:clamp(at.x,0,105),y:at.y===0?0:68}:{x:clamp(at.x,2,103),y:clamp(at.y,2,66)};
    if(kind==='goalKicks'){carrier=keeper(ti);const b=toGlobal(ti,{x:9,y:34});ball={...b};carrier.x=b.x;carrier.y=b.y;log('goal kick');return;}
    if(kind==='penalties'){
      const takers=onPitchOutfield(ti).slice().sort((a,b)=>(b.finishing*.85+b.control*.15)-(a.finishing*.85+a.control*.15));
      carrier=takers[0]||nearestOwn(ti,ball);const spot=toGlobal(ti,{x:94,y:34});ball={...spot};carrier.x=spot.x;carrier.y=spot.y;
      setPieceEvents.push({type:'penalty',team:ti,minute:fmtMinute(t),taker:carrier.name,reason:detail.reason||'foul'});
      log('penalty awarded',{taker:carrier.name,reason:detail.reason||'foul'});return;
    }
    if(kind==='corners'){
      // Temporary genuine set-piece deployment: strongest aerial CBs move into the box.
      let side=onPitchOutfield(ti).filter(p=>p.category!=='CB').sort((a,b)=>(b.passing+b.vision)-(a.passing+a.vision));
      carrier=side[0]||onPitchOutfield(ti)[0];const cornerSide=toRelative(ti,at).y<34?3:65;
      const opposing=toGlobal(ti,{x:103,y:cornerSide});ball=opposing;carrier.x=opposing.x;carrier.y=opposing.y;
      let headers=onPitchOutfield(ti).filter(p=>p.category==='CB').sort((a,b)=>b.aerial-a.aerial).slice(0,1);
      arrangeCorner(ti,headers,carrier);
      if(headers[0])headers[0].runUntil=0;
      liveSetPiece=true;setPieceEvents.push({type:'corner',team:ti,minute:fmtMinute(t),taker:carrier.name,deflectedBy:detail.deflectedBy??null,reason:detail.reason??null});log('corner',{targetCbs:headers.map(p=>p.name)});return;
    }
    if(kind==='freeKicks'){
      const takers=onPitchOutfield(ti).slice().sort((a,b)=>{
        const ra=toRelative(ti,ball),distanceGoal=105-ra.x;
        const isShooting=cfg.cornerRepair?directFreeKickEligible(ra,setPieceDirect):setPieceDirect&&distanceGoal<30&&Math.abs(ra.y-34)<22;
        const av=isShooting?a.finishing*.55+a.control*.15+a.vision*.3:a.passing*.64+a.vision*.36;
        const bv=isShooting?b.finishing*.55+b.control*.15+b.vision*.3:b.passing*.64+b.vision*.36;
        return bv-av;
      });
      carrier=takers[0]||nearestOwn(ti,ball);carrier.x=ball.x;carrier.y=ball.y;
      setPieceEvents.push({type:setPieceDirect?'directFreeKick':'indirectFreeKick',team:ti,minute:fmtMinute(t),taker:carrier.name,reason:detail.reason||'foul'});
      log(setPieceDirect?'direct free kick':'indirect free kick',{taker:carrier.name,reason:detail.reason||'foul'});return;
    }
    // Throw-in delivery is compulsory on the *next* action. The thrower is at
    // the touchline, and the ball remains exactly on the boundary until release.
    if(kind!=='throwIns')throw Error('Unhandled restart '+kind);
    if(ball.y!==0&&ball.y!==68)throw Error('Throw-in location is not a touchline');
    carrier=nearestOwn(ti,ball);
    carrier.x=ball.x;carrier.y=ball.y;
    pendingThrow={team:ti,at:{...ball},taker:carrier};
    setPieceEvents.push({type:'throwIn',team:ti,minute:fmtMinute(t),x:r2(ball.x),y:ball.y,taker:carrier.name,lastTouch:detail.lastTouch??null,delivery:null});
    log('throw-in awarded',{x:r2(ball.x),y:ball.y,taker:carrier.name});}
  function attemptThrowIn(){
    if(!pendingThrow||possession!==pendingThrow.team||setPieceKind!=='throwIns')throw Error('Invalid pending throw-in');
    const state=pendingThrow,ti=state.team,thrower=state.taker,st=stats[ti],sp=st.individual[thrower.index];
    if(state.at.y!==0&&state.at.y!==68)throw Error('Throw location lost');
    const choices=onPitchOutfield(ti).filter(p=>p!==thrower);
    const to=weighted(choices,p=>{
      const d=dist(p,state.at),marked=closestDefenders(p)[0]?.d??30;
      return Math.exp(-sq((d-11)/14))*(d<3?.08:1)*(.6+clamp(marked,0,9)/15);
    },rnd);
    if(!to)throw Error('No receiver available for throw-in');
    const length=dist(to,state.at),marker=closestDefenders(to)[0];
    // Throw-in completion may depend on positioning, but does not use the
    // normal foot-pass execution formula. Tactical styles give NO success bonus.
    const chance=probFor(clamp(.956-Math.max(0,length-10)*.007-(marker?.d<4?.055:0),.67,.976),ti);
    advance(1.8,3.4);
    // The thrower stays on the touchline until releasing the ball, even while
    // teammates and defenders move during the restart setup.
    thrower.x=state.at.x;thrower.y=state.at.y;ball={...state.at};
    const completed=rnd()<chance;
    sp.passes++;st.passes++;sp.passesFromMiddle+=(toRelative(ti,state.at).x>=35&&toRelative(ti,state.at).x<=70)?1:0;
    st.byType.throwIn??={attempts:0,completed:0};st.byType.throwIn.attempts++;
    trial(ti,'throwInDelivery',chance,completed);
    pendingThrow=null;setPieceKind=null;phase='transition';lastPass=null;
    if(completed){
      sp.completed++;st.completed++;st.byType.throwIn.completed++;
      st.individual[to.index].received++;carrier=to;ball={x:to.x,y:to.y};
      log('throw-in delivered',{from:thrower.name,to:to.name,fromX:r2(state.at.x),fromY:state.at.y,prob:r3(chance)});
    }else{
      const def=nearestOwn(1-ti,to);log('throw-in intercepted',{from:thrower.name,to:to.name,fromX:r2(state.at.x),fromY:state.at.y});
      transition(1-ti,def,'uncreditedTurnovers',to);
    }
    const e=setPieceEvents.slice().reverse().find(q=>q.type==='throwIn'&&q.delivery===null);
    if(e)e.delivery={to:to.name,completed,minute:r2(t/60),fromX:r2(state.at.x),fromY:state.at.y};
  }
  function attemptFreeKick(){
    const ti=possession,at=toRelative(ti,ball),distanceToGoal=105-at.x;
    // Indirect restarts (offsides) cannot score straight into the goal.
    const eligible=cfg.cornerRepair?directFreeKickEligible(at,setPieceDirect):setPieceDirect&&distanceToGoal>=17&&distanceToGoal<=31&&Math.abs(at.y-34)<=21;
    if(eligible&&rnd()<clamp(.27+(31-distanceToGoal)*.009,.23,.40)){
      stats[ti].directFreeKickShots++;stats[ti].individual[carrier.index].directFreeKickShots++;
      const taker=carrier.name;setPieceKind=null;phase='set-piece-shot';
      log('free kick shot taken',{taker});shot('free kick');return;
    }
    if(crossedFreeKickEligible(at,setPieceDirect)&&rnd()<.65){arrangeCorner(ti,[],carrier);liveSetPiece=true;attemptCorner('free kick cross');return;}
    const choice=decidePass(carrier,ball);
    // A dead-ball delivery has a chance to be played short. It is NOT a
    // guaranteed dangerous cross or a fictional goal from an indirect kick.
    if(choice){passAction(choice);return;}
    const own=nearestOwn(ti,ball,carrier);
    if(own){carrier=own;ball={x:own.x,y:own.y};setPieceKind=null;phase='progress';}
  }
  function attemptPenalty(){
    const ti=possession,shooter=carrier,goalkeeper=keeper(1-ti),outfield=stats[ti].individual[shooter.index];
    const neutralXg=.76;
    const chance=ActionResolution.penalty({finishing:shooter.finishing,keeperShotStopping:goalkeeper.gkShotStopping});
    const onP=probFor(chance.onTarget,ti),goalP=probFor(chance.conversionOnTarget,ti);
    setPieceKind=null;phase='penalty';lastPass=null;
    stats[ti].shots++;stats[ti].xg+=neutralXg;outfield.shots++;outfield.xg+=neutralXg;outfield.penaltiesTaken++;
    const se={minute:r2(t/60),shooter:shooter.name,team:ti,xg:neutralXg,kind:'penalty',x:r2(ball.x),y:r2(ball.y),
      blockProbability:0,onTargetProbability:r3(onP),goalGivenTargetProbability:r3(goalP),result:null};shotEvents.push(se);
    advance(2.4,4.1);const onTarget=rnd()<onP;trial(ti,'penaltyOnTarget',onP,onTarget);
    if(!onTarget){se.result='off';log('penalty missed',{taker:shooter.name});restart('goalKicks',1-ti);return;}
    outfield.onTarget++;stats[ti].onTarget++;const scored=rnd()<goalP;trial(ti,'penaltyConversion',goalP,scored);
    if(scored){se.result='goal';outfield.penaltiesScored++;stats[ti].penaltyGoals++;awardGoal(shooter,neutralXg,'penalty');return;}
    se.result='saved';const kp=stats[1-ti].individual[goalkeeper.index];kp.saves++;kp.penaltiesSaved++;kp.saveXg+=neutralXg;
    kp.postShotXgSaved+=chance.conversionOnTarget;stats[1-ti].saves++;
    log('penalty saved',{taker:shooter.name,keeper:goalkeeper.name});
    if(rnd()<ActionResolution.keeperRebound({command:goalkeeper.gkCommand})*.45){const rec=nearestOwn(ti,ball,shooter);carrier=rec;ball={x:rec.x,y:rec.y};phase='rebound';}
    else{possession=1-ti;carrier=goalkeeper;ball={x:goalkeeper.x,y:goalkeeper.y};phase='build';}
  }
  function attemptCorner(origin='corner'){const ti=possession;const taker=carrier;const deliveryAt=toRelative(ti,ball);const team=teams[ti];const candidates=onPitchOutfield(ti).filter(p=>p!==taker&&(cfg.cornerRepair?ActionRules.penaltyArea({relativeX:toRelative(ti,p).x,relativeY:toRelative(ti,p).y}):(p.category==='CB'||p.category==='ST'||p.category==='AM')));
    const validTargets=origin==='corner'?candidates:candidates.filter(p=>!ActionRules.offside({ballX:toRelative(ti,ball).x,receiverX:toRelative(ti,p).x,defenderXs:onPitch(1-ti).map(q=>toRelative(ti,q).x)}));
    if(!validTargets.length)throw Error('No legal set-piece target');
    const target=weighted(validTargets,p=>cfg.cornerRepair?Math.max(.05,((p.aerial-35)/35)**2)*(1+clamp((toRelative(ti,p).x-90)*.06,0,.4)):Math.max(.05,(p.aerial-40)/25)*(p.category==='CB'?1.2:1),rnd)||nearestOwn(ti,ball,taker);
    const targetAt=toRelative(ti,target);if(origin==='free kick cross'){const e=setPieceEvents.slice().reverse().find(q=>q.team===ti&&q.type==='directFreeKick');if(e)e.cross={x:deliveryAt.x,y:deliveryAt.y,target:target.name,targetX:targetAt.x,targetY:targetAt.y};}
    advance(2.4,4.5);const base=clamp((cfg.cornerRepair?(origin==='corner'?.65:.57):.41)+(taker.passing-80)*.005+(taker.vision-80)*.004,.20,cfg.cornerRepair?.88:.65);const success=probFor(base,ti);
    stats[ti].passes++;stats[ti].individual[taker.index].passes++;const by=stats[ti].byType[origin]??={attempts:0,completed:0};by.attempts++;
    const delivered=rnd()<success;trial(ti,origin==='corner'?'cornerDelivery':'freeKickCrossDelivery',success,delivered);
    if(delivered){stats[ti].completed++;stats[ti].individual[taker.index].completed++;by.completed++;stats[ti].individual[target.index].received++;
      ball={x:target.x,y:target.y};carrier=target;lastPass={team:ti,from:taker,receiver:target,at:t};log('corner delivered',{from:taker.name,to:target.name,prob:r3(success)});
      const marker=closestDefenders(ball)[0];const aerialBase=ActionResolution.aerial({attackerAerial:target.aerial,defenderAerial:marker?.p.aerial??82,pressure:marker?.d<5?.18:0});
      const aerialP=probFor(marker?.d<8?aerialBase:.89,ti);const won=rnd()<aerialP;trial(ti,'aerialDuels',aerialP,won);
      if(won&&rnd()<(cfg.cornerRepair?.91:.67)){log('aerial duel won',{by:target.name,prob:r3(aerialP)});shot('header',origin);}else{
        const def=marker?.p||nearestOwn(1-ti,ball);log(won?'corner second ball':'aerial duel lost',{by:target.name,against:def.name,prob:r3(aerialP)});
        stats[1-ti].clearances++;stats[1-ti].individual[def.index].clearances++;if(!won&&rnd()<.22)restart('corners',ti,ball,{deflectedBy:def.name,reason:'aerial clearance behind'});else transition(1-ti,def,'uncreditedTurnovers');}
    }else{log('delivery missed target',{from:taker.name,prob:r3(success)});const def=closestDefenders(target)[0]?.p||nearestOwn(1-ti,target);if(dist(def,target)<6&&rnd()<.24){stats[1-ti].clearances++;stats[1-ti].individual[def.index].clearances++;restart('corners',ti,target,{deflectedBy:def.name,reason:'delivery clearance behind'});}else transition(1-ti,def,'uncreditedTurnovers',target);}
    for(const p of team.players){if(p.category==='CB'){p.runUntil=0;if(p!==taker&&toRelative(ti,p).x>73)p.recoverUntil=t+24;}}
    if(!cfg.cornerRepair||setPieceKind!=='corners')liveSetPiece=false;
  }
  function awardGoal(shooter,xg,context){const ti=possession;const sg=stats[ti],s=sg.individual[shooter.index];sg.goals++;s.goals++;
    let ass=null;if(lastPass&&lastPass.team===ti&&lastPass.receiver===shooter&&lastPass.from!==shooter&&t-lastPass.at<=35&&context!=='rebound'){
      ass=lastPass.from;sg.assists++;sg.individual[ass.index].assists++;
    }
    const goal={minute:fmtMinute(t),exactMinute:r2(t/60),team:ti,teamName:teams[ti].name,scorer:shooter.name,scorerId:shooter.id,assist:ass?ass.name:null,assistId:ass?ass.id:null,xg:r3(xg),kind:context};goalEvents.push(goal);
    stats[1-ti].individual[keeper(1-ti).index].goalsConceded++;
    log('GOAL',{...goal,score:stats.map(s=>s.goals)});score=stats.map(s=>s.goals);
    // Dead-ball restart repositions both teams credibly, without run-to-position events.
    advance(15,31,false);kickoff(1-ti,'kickoff after goal');}
  function shotGeometry(ti,at,context='open play'){
    return Shooting.geometry(toRelative(ti,at),onPitchOutfield(1-ti).map(p=>({...toRelative(ti,p),index:p.index,pace:p.pace,defending:p.defending})),toRelative(ti,keeper(1-ti)),context);
  }
  function shotResolve(g,p,k,context='open play'){return Shooting.resolve(g,{finishing:p.finishing,control:p.control,aerial:p.aerial,keeper:k.gkShotStopping,context});}
  function opportunity(actor,at,ti){
    const directGeometry=shotGeometry(ti,at),directResolved=shotResolve(directGeometry,actor,keeper(1-ti));
    // Players do not perfectly perceive every defender's reachable shot corridor.
    // Vision improves recognition without changing the actual shot probability.
    const recognition=clamp(.68+(actor.vision-82)*.008,.40,.85);
    const direct=directResolved.onTarget*directResolved.conditionalGoal*(1-directGeometry.executionBlock*recognition);
    let best=0;const targets=decidePass(actor,at,true),rr=toRelative(ti,at),foe=closestDefenders(at)[0];
    const line=onPitch(1-ti).map(q=>toRelative(ti,q).x);const pressure=foe?clamp((11-foe.d)/11,0,1):0;
    for(const z of targets){const p=z.p,r=toRelative(ti,p);if(p.category==='GK'||r.x<70||ActionRules.offside({ballX:rr.x,receiverX:r.x,defenderXs:line,exempt:ActionRules.offsideExempt(setPieceKind)}))continue;
      const marker=closestDefenders(p)[0]?.p;const prob=ActionResolution.pass({kind:z.kind,passing:actor.passing,vision:actor.vision,receiverControl:p.control,receiverAerial:p.aerial,markerAerial:marker?.aerial??82,length:z.d,pressure,congestion:z.geom.congestion,marking:z.geom.marking,opponentDefending:foe?.p.defending??82,attackingX:rr.x,actorRole:actor.category});
      // Approximate opportunity survival over travel time (not ball-flight simulation).
      const travel=z.d/17;const receive=clamp((z.geom.nearest-1.2*travel)/7,.12,.95);
      const value=prob*receive*shotResolve(shotGeometry(ti,p,z.kind==='cross'?'header':'open play'),p,keeper(1-ti),z.kind==='cross'?'header':'open play').expectedGoal;
      z.opportunity=value;best=Math.max(best,value);
    }
    const wideIntent=['LW','RW'].includes(actor.slot)?1:teams[ti].formation==='4-4-2'&&['LM','RM'].includes(actor.slot)&&rr.x>70?.65:0;
    const ahead=toGlobal(ti,{x:Math.min(99,rr.x+6),y:rr.y+wideIntent*clamp((34-rr.y)*.25,-5,5)});
    const lane=closestDefenders(ahead)[0]?.d??0;
    const carryValue=rr.x<94&&lane>2.5?shotResolve(shotGeometry(ti,ahead),actor,keeper(1-ti)).expectedGoal*clamp(.35+.045*lane-.22*pressure,.15,.75):0;
    return {direct,best:Math.max(best,carryValue),targets,carryValue,distance:directGeometry.distance};
  }
  function shot(context='open play',origin=null){
    if(pendingThrow||setPieceKind==='throwIns')throw Error('Shot attempted before legal throw-in delivery: pending='+(!!pendingThrow)+' set='+setPieceKind+' phase='+phase+' t='+t);
    const ti=possession,shooter=carrier,at={...ball},relative=toRelative(ti,at),gk=keeper(1-ti),foes=closestDefenders(at);
    setPieceKind=null;
    const g=shotGeometry(ti,at,context);const xg=g.xg;liveSetPiece=false;
    const shotBlockers=foes.filter(x=>g.blockers.includes(x.p.index));const blockLocations=new Map(shotBlockers.map(x=>[x.p.index,toRelative(ti,x.p).x]));
    const resolved=shotResolve(g,shooter,gk,context);
    // Keep tiny conditional probabilities tiny; no old .002 floor for impossible-looking shots.
    const adjusted=(p,side)=>p<=0?0:clamp(p+(side===0?cfg.homeDelta:-cfg.homeDelta),0,1);
    const blockProb=adjusted(g.executionBlock,1-ti),onTargetProb=adjusted(resolved.onTarget,ti),goalProb=adjusted(resolved.conditionalGoal,ti);
    stats[ti].shots++;stats[ti].xg+=xg;const ps=stats[ti].individual[shooter.index];ps.shots++;ps.xg+=xg;
    if(lastPass&&lastPass.team===ti&&lastPass.receiver===shooter&&lastPass.from!==shooter&&t-lastPass.at<=35){
      const creator=stats[ti].individual[lastPass.from.index];creator.chancesCreated++;creator.expectedAssists+=xg;
    }
    const shotEvent={minute:r2(t/60),shooter:shooter.name,team:ti,xg:r3(xg),kind:context,origin:origin||(context==='free kick'?'direct free kick':'open play'),x:r2(at.x),y:r2(at.y),
      distance:r2(g.distance),angle:r2(g.angle),goalSideDefenders:foes.filter(q=>toRelative(ti,q.p).x>relative.x).length,nearestDefenderDistance:r2(foes[0]?.d??100),keeperDistance:r2(dist(gk,at)),keeperCoverage:g.coverage,referenceKeeperCoverage:g.referenceCoverage,neutralBlockProbability:g.block,pressure:g.pressure,neutralXgExact:xg,expectedGoal:(1-blockProb)*onTargetProb*goalProb,blockProbability:r3(blockProb),onTargetProbability:r3(onTargetProb),goalGivenTargetProbability:r3(goalProb),result:null};
    shotEvents.push(shotEvent);
    advance(1.1,2.3);log('shot',{player:shooter.name,kind:context,xg:r3(xg),block:r3(blockProb),onTarget:r3(onTargetProb),conversion:r3(goalProb)});
    const blocked=rnd()<blockProb;trial(1-ti,'blocks',blockProb,blocked);
    if(blocked){
      shotEvent.result='blocked';const def=weighted(shotBlockers,x=>g.blockerWeights[x.p.index]||0,rnd)?.p;if(!def)throw Error("Block without blocker");stats[1-ti].individual[def.index].blocks++;stats[1-ti].blocks++;log('shot blocked',{by:def.name});lastPass=null;
      if(rnd()<(cfg.cornerRepair?cornerDeflectionChance(blockLocations.get(def.index)):.53))restart('corners',ti,at,{deflectedBy:def.name,reason:'blocked shot'});else if(rnd()<.14){phase='rebound';carrier=nearestOwn(ti,at,shooter);ball={x:carrier.x,y:carrier.y};}else transition(1-ti,def,'uncreditedTurnovers',at);return;
    }
    const onTarget=rnd()<onTargetProb;trial(ti,'shotsOnTarget',onTargetProb,onTarget);
    if(!onTarget){shotEvent.result='off';log('shot off target',{player:shooter.name});lastPass=null;
      // Without a represented defensive touch, a missed shot is a goal kick.
      restart('goalKicks',1-ti,toGlobal(1-ti,{x:8,y:34}));return;
    }
    stats[ti].onTarget++;ps.onTarget++;
    const scored=rnd()<goalProb;trial(ti,'finishing',goalProb,scored);
    if(scored){shotEvent.result='goal';awardGoal(shooter,xg,context);return;}
    shotEvent.result='saved';const kp=stats[1-ti].individual[gk.index];kp.saves++;kp.saveXg+=xg;stats[1-ti].saves++;
    kp.postShotXgSaved=(kp.postShotXgSaved||0)+resolved.postShotChanceWithoutKeeper;
    log('goalkeeper save',{keeper:gk.name,shotXg:r3(xg),chanceWithoutKeeper:r3(resolved.postShotChanceWithoutKeeper)});lastPass=null;
    const rebound=clamp(ActionResolution.keeperRebound({command:gk.gkCommand})+.12+(g.distance>22?-.04:0),.15,.55);
    if(rnd()<rebound){if(rnd()<(cfg.cornerRepair?.81:.47))restart('corners',ti,at,{deflectedBy:gk.name,reason:'goalkeeper save'});else{phase='rebound';const rec=nearestOwn(ti,at,shooter);carrier=rec;ball={x:rec.x,y:rec.y};log('shot rebound',{receiver:rec.name});}}
    else{possession=1-ti;carrier=gk;ball={x:gk.x,y:gk.y};phase='build';}
  }
  // The receiver is chosen from actual current positions; team phase determines
  // which positional units are naturally available, NOT a quota of final stats.
  function decidePass(actor,at,all=false){
    const ti=possession, rr=toRelative(ti,at), targets=[];
    const line=onPitch(1-ti).map(p=>toRelative(ti,p).x).sort((a,b)=>b-a)[1]??105;
    const currentRoles=onPitchOutfield(ti);
    const hasDoublePivotWithoutCM=currentRoles.filter(q=>q.category==='DM').length>=2&&currentRoles.every(q=>q.category!=='CM');
    // When the first line is broken, a double-pivot team must have access
    // to its No.10 and wide attackers rather than indefinitely restarting
    // the CB↔GK cycle in the middle third.
    const stage=rr.x<(hasDoublePivotWithoutCM?43:52)?'build':rr.x<74?'progress':'final';
    const ROLE={
      build:{GK:1.65,CB:3.94,FB:3.4,DM:1.68,CM:2.14,AM:.42,WIDE:.57,ST:.1},
      progress:{GK:.38,CB:2.36,FB:1.83,DM:.92,CM:1.63,AM:1.55,WIDE:1.76,ST:.84},
      final:{GK:.06,CB:.17,FB:1.12,DM:.50,CM:1.12,AM:1.45,WIDE:1.52,ST:1.42}
    };
    for(const p of onPitch(ti)){
      if(p===actor)continue;
      const dst=toRelative(ti,p), d=dist(at,p), dx=dst.x-rr.x;
      const dy=Math.abs(dst.y-rr.y);
      if(d<3||d>53)continue;
      if(p.category==='GK'&&rr.x>51)continue;
      // Do not repeatedly manufacture long diagonals between faraway players.
      let kind=dy>29?'switch':dx>10&&d>34?'long':dx>7&&dst.x>79&&rr.x>58?'through':dx>6?'progressive':dx< -5?'safe':'lateral';
      if(Math.abs(rr.y-34)>14&&dst.x>83&&dy>10&&dx> -5)kind='cross';
      let weight=(.16+Math.exp(-sq((d-17)/23)))*(.98+clamp(dx,-33,33)/120);
      // A visibly offside player is almost never a sensible target; the small
      // residual chance captures mistimed runs without dictating offside quotas.
      if(!['goalKicks','throwIns','corners'].includes(setPieceKind)&&dst.x>52.5&&dst.x>rr.x&&dst.x>line){
        const recognition=clamp(1-(actor.vision-65)*.012,.35,1.2);
        weight*=(dst.x>line+1?.65:.90)*recognition;
      }
      // A double pivot's more mobile member becomes a midfield connector
      // if no CM is selected. This influences receiving opportunities only.
      const pivotMates=onPitchOutfield(ti);
      const pivotGroup=pivotMates.filter(q=>q.category==='DM');
      const noCM=pivotMates.every(q=>q.category!=='CM');
      const mobilePivot=pivotGroup.slice().sort((u,v)=>v.movement-u.movement||u.slot.localeCompare(v.slot))[0];
      const dynamicRole=p.category==='DM'&&pivotGroup.length>=2&&noCM&&p===mobilePivot?'CM':p.category;
      weight*=ROLE[stage][dynamicRole];
      if(stage!=='final'&&p.category==='CB'&&currentRoles.filter(q=>q.category==='CB').length===3)weight*=2/3;
      // During early buildup, a wide midfielder is a viable midfielder rather than a distant winger.
      if(stage==='build'&&['LM','RM'].includes(p.slot)&&dx>0&&d<34)weight*=2.2;
      const form=teams[ti].formation;
      if(stage!=='final'&&dx>1&&d<34){
        if(form==='5-2-3'&&['CM','FB'].includes(p.category)&&['CB','FB'].includes(actor.category))weight*=1.16;
        if(form==='5-2-3'&&stage==='progress'&&['WIDE','ST'].includes(p.category)&&['FB','CM'].includes(actor.category))weight*=1.35;
        if(form==='4-4-2'&&['LM','RM'].includes(p.slot)&&['FB','CM'].includes(actor.category))weight*=1.20;
        if(form==='4-2-3-1'&&p===mobilePivot&&actor.category==='CB')weight*=1.12;
        if(['4-3-3 Holding','4-4-2 Diamond'].includes(form)&&p.category==='DM'&&actor.category==='CB')weight*=1.18;
        if(['3-4-3','3-5-2','3-4-2-1'].includes(form)&&p.slot.endsWith('WB')&&['CB','CM'].includes(actor.category))weight*=1.14;
      }
      if(p.duty&&stage!=="build")weight*=1+Math.max(0,p.duty.advance)*.05;
      if(stage==='build'&&noCM&&pivotGroup.length>=2){
        // A double pivot without CMs needs a progression route: the
        // advancing pivot is a viable near-line receiver, not endlessly
        // bypassed in favour of another routine CB/GK recycle.
        if(p===mobilePivot&&dx>1&&d<36)weight*=1.55;
        if(p.category==='AM'&&dx>0&&d<35)weight*=1.24;
        if(p.category==='CB'&&actor.category==='CB')weight*=.81;
        if(p.category==='GK'&&actor.category==='CB')weight*=.80;
      }
      // In narrow formations, purposeful near-side combinations should still
      // be selectable. A striker/wing-back in real space can be an outlet,
      // without changing the execution probability of the attempted pass.
      const tMates=onPitchOutfield(ti);
      const isNarrow=!tMates.some(q=>q.category==='WIDE'||q.category==='AM');
      if(isNarrow&&stage!=='build'){
        if(p.category==='FB'&&dx>0&&d<29)weight*=1.28;
        if(p.category==='ST'&&dx>0&&d<34)weight*=1.22;
        if(p.category==='CM'&&dx>0&&d<27)weight*=1.18;
      }
      // Stage 1 only: a style changes preferences, never ability to execute.
      const style=teams[ti].style,tempo=(style==='counter'&&!isFastBreak(ti))?.40:1;
      const bias=preferences(ti).pass[kind]??1;
      weight*=1+(bias-1)*tempo;
      if(kind==='long')weight*=.18;
      if(kind==='through')weight*=p.runUntil>t?2.0:.92;
      if(kind==='cross')weight*=1.4;
      if(kind==='switch')weight*=.47;
      if(stage==='build'&&d>33)weight*=.3;
      if(stage==='final'&&p.category==='CM'&&dst.x>73)weight*=1.65;
      if(p===actor.lastReceiver)weight*=.31;
      // Football buildup is not an endless CB↔CB↔GK carousel. At each step
      // look for an open support player in the next line before recycling.
      if(stage==='build'&&actor.category==='CB'){
        if(p.category==='CB')weight*=.60;
        if(p.category==='GK')weight*=.70;
        if(p.category==='FB'||p.category==='DM'||p.category==='CM')weight*=1.42;
      }
      if(stage==='build'&&actor.category==='GK'&&p.category==='CB')weight*=1.26;
      if(stage==='build'&&actor.category==='FB'){
        if(p.category==='GK')weight*=.73;
        if(['CM','DM'].includes(p.category))weight*=1.65;
      }
      if(stage==='progress'&&['CM','DM'].includes(actor.category)){
        if(['WIDE','AM','ST'].includes(p.category))weight*=1.7;
        if(['CB','FB'].includes(p.category))weight*=.75;
      }
      if(stage==='final'&&actor.category==='CM'){
        if(['WIDE','ST','AM'].includes(p.category))weight*=1.4;
      }
      if(p.category==='GK'&&actor.lastReceiver===p)weight*=.16;
      if(stage==='final'&&actor.category==='AM'){if(p.category==='CM')weight*=.65;if(p.category==='ST'||p.category==='WIDE')weight*=1.45;}
      if(stage==='final'&&actor.category==='ST'){if(p.category==='CM')weight*=1.10;if(p.category==='WIDE'||p.category==='AM')weight*=1.32;}
      const geom=passingGeometry(at,p);
      weight*=Math.exp(-geom.congestion*.58-geom.marking*.24);
      // Passing to a well marked or unreachable player should be unattractive.
      if(geom.nearest<2.5)weight*=.36;
      const movement=clamp(.91+((p.category==='GK'?p.gkSweeping:p.movement)-80)*.0025,.82,1.10);
      // Preference is a bounded multiplier, not a target quota; never bypass geometry.
      targets.push({p,d,dx,dy,kind,geom,weight:weight*movement});
    }
    return all?targets:weighted(targets,x=>x.weight,rnd);
  }
  function passingGeometry(from,receiver){const to={x:receiver.x,y:receiver.y};const defenders=onPitchOutfield(1-possession);let block=0;
    let bestLine=null;for(const p of defenders){const sd=segmentDistance(p,from,to);if(sd.u>.09&&sd.u<.96){block+=Math.exp(-sq(sd.d)/42)*Math.sin(Math.PI*sd.u);if(!bestLine||sd.d<bestLine.d)bestLine={p,d:sd.d,u:sd.u};}}
    const nearest=closestDefenders(to)[0]?.d??40;
    return {congestion:clamp(block/1.65,0,2),marking:clamp((11-nearest)/11,0,1),nearest,receiverDistance:dist(from,to),bestLine};}
  function passAction(selected){const ti=possession,p=carrier,st=stats[ti],ps=st.individual[p.index],dst=selected.p,g=selected.geom,kind=selected.kind;
    const rel=toRelative(ti,ball);const length=selected.d;
    const exempt=ActionRules.offsideExempt(setPieceKind);
    const recvRel=toRelative(ti,dst),defensiveLine=onPitch(1-ti).map(q=>toRelative(ti,q).x).sort((a,b)=>b-a);
    // At the instant the ball is PLAYED. No offside for a direct receipt
    // from a throw-in, corner or goal kick; the receiver must become active.
    const offside=cfg.enableOffside&&ActionRules.offside({ballX:rel.x,receiverX:recvRel.x,
      defenderXs:onPitch(1-ti).map(q=>toRelative(ti,q).x),exempt});
    setPieceKind=null;
    const foe=closestDefenders(ball)[0];const pressure=foe?clamp((11-foe.d)/11,0,1):0;
    const marker=closestDefenders(dst)[0]?.p;
    const chance=probFor(ActionResolution.pass({kind,passing:p.passing,vision:p.vision,
      receiverControl:dst.category==='GK'?dst.gkDistribution:dst.control,
      receiverAerial:dst.aerial??82,markerAerial:marker?.aerial??82,
      length,pressure,congestion:g.congestion,marking:g.marking,
      opponentDefending:foe?.p.defending??82,attackingX:rel.x,actorRole:p.category}),ti);
    const goalward=recvRel.x-rel.x;
    const progressive=goalward>=10&&recvRel.x>37;
    if(progressive)ps.progressivePasses++;
    ps.passes++;st.passes++;const by=st.byType[kind]??={attempts:0,completed:0};by.attempts++;
    if(rel.x<35)ps.passesFromDefThird++;else if(rel.x>70)ps.passesFromAttThird++;else ps.passesFromMiddle++;
    if(p.category==='ST'&&rel.x<35)ps.stDeepPasses++;
    st.passOrigins[p.category]??={attempts:0,completed:0};st.passOrigins[p.category].attempts++;
    const wasAt={...ball};advance(...cfg.passClock,true,{from:wasAt,to:{x:dst.x,y:dst.y}});
    // Keeper sweeping is a small, separate event driven by actual proximity.
    // No goalkeeper is teleported across the pitch to collect a through pass.
    if(kind==='through'){
      const gk=keeper(1-ti);
      const rcv=toRelative(ti,dst);
      const gkDistance=dist(gk,dst);
      const sweepChance=ActionResolution.keeperSweep({sweeping:gk.gkSweeping,receiverX:rcv.x,keeperDistance:gkDistance});
      if(sweepChance&&rnd()<probFor(sweepChance,1-ti)){
        log('keeper swept through pass',{keeper:gk.name,to:dst.name,keeperDistance:r2(gkDistance)});
        possession=1-ti;carrier=gk;ball={x:gk.x,y:gk.y};lastPass=null;phase='build';return;
      }
    }
    const completed=rnd()<chance;trial(ti,'passes',chance,completed);
    const legalCompletion=completed&&!offside;
    ps.passingValue+=legalCompletion?( .003+.046*(1-chance))*(progressive?1.18:1):-(.040*chance);
    if(completed&&offside){
      const event={minute:fmtMinute(t),exactMinute:r2(t/60),team:ti,player:dst.name,
        receiverX:r2(recvRel.x),ballX:r2(rel.x),defensiveLineX:r2(defensiveLine[1]??105)};
      st.offsides++;st.individual[dst.index].offsides++;offsideEvents.push(event);
      log('offside',{...event,passer:p.name});
      restart('freeKicks',1-ti,{x:dst.x,y:dst.y},{direct:false,reason:'offside'});return;
    }
    if(completed){ps.completed++;st.completed++;by.completed++;st.passOrigins[p.category].completed++;
      if(progressive)ps.progressiveCompleted++;
      dst.lastReceiver=p;carrier=dst;ball={x:dst.x,y:dst.y};st.individual[dst.index].received++;
      const at=toRelative(ti,ball);const ds=st.individual[dst.index];ds.receivedZones[positionZone(at.x,at.y)]=(ds.receivedZones[positionZone(at.x,at.y)]||0)+1;
      if(at.x<35)ds.receiveDefThird++;if(dst.category==='CB'&&at.x>70){if(liveSetPiece)ds.cbSetPieceBoxTouches++;else ds.cbOpenPlayAttThirdTouches++;}
      lastPass={team:ti,from:p,receiver:dst,at:t};phase=at.x>=70?'attack':at.x<=35?'build':'progress';
      log('pass completed',{actor:p.name,actorId:p.id,role:p.category,from:p.name,to:dst.name,kind,length:r2(length),prob:r3(chance),congestion:r2(g.congestion),marking:r2(g.marking),receiverX:r2(dst.x),receiverY:r2(dst.y)});return;
    }
    log('pass incomplete',{from:p.name,to:dst.name,kind,length:r2(length),prob:r3(chance),congestion:r2(g.congestion)});
    lastPass=null;
    const defender=closestDefenders(dst)[0], laneDef=g.bestLine;
    // Credited interception requires a defender genuinely in the flight corridor;
    // the majority of failed passes must NOT become automatic interceptions.
    if(laneDef&&laneDef.d<2.55&&rnd()<probFor(ActionResolution.interception({defending:laneDef.p.defending,vision:p.vision}),1-ti)){
      transition(1-ti,laneDef.p,'interceptions',laneDef.p);return;
    }
    // A failed delivery can only produce a corner when a real defender
    // intervenes in a reachable flight corridor and turns it behind.
    // The defender's speed and the pass travel distance affect reach;
    // there is no unexplained corner from a clean, missed cross.
    const crossReach=laneDef?Math.min(5.6,1.3+selected.d*.095+clamp((laneDef.p.pace-82)*.014,-.3,.35)):0;
    if(kind==='cross'&&laneDef&&laneDef.u>.10&&laneDef.u<.96&&laneDef.d<crossReach&&
       toRelative(ti,dst).x>81&&rnd()<.59){
      log('cross deflected behind',{defender:laneDef.p.name,distance:r2(laneDef.d),reach:r2(crossReach)});
      restart('corners',ti,dst,{deflectedBy:laneDef.p.name,reason:'cross deflected behind'});return;
    }
    // A failed pass may overshoot a *physical* touchline. Don't fabricate
    // throw-ins at the intended receiver's interior location. Most failed
    // central passes remain loose balls / turnovers.
    const fallOff=(kind==='switch'||kind==='cross')?.23:.11;
    if(rnd()<fallOff){
      const dy=dst.y-wasAt.y;
      if(Math.abs(dy)>3){
        // Extending the flight line models a missed pass carrying past its
        // target; it must cross y=0/68 before a throw can be awarded.
        const flightScale=1+randBetween(rnd,.2,1.4);
        const end={x:wasAt.x+(dst.x-wasAt.x)*flightScale,y:wasAt.y+dy*flightScale};
        const exit=ActionRules.touchlineCrossing(wasAt,end);
        if(exit){restart('throwIns',1-ti,exit,{lastTouch:p.name,reason:'pass over touchline'});return;}
      }
    }
    if(defender&&defender.d<3.1&&rnd()<probFor(clamp(.19+(defender.p.defending-82)*.0040,.07,.38),1-ti)){
      const inFlight=segmentDistance(defender.p,wasAt,dst).d<2.2;
      transition(1-ti,defender.p,inFlight?'interceptions':'recoveries',dst);return;
    }
    if(rnd()<.095){const own=nearestOwn(ti,dst,p);carrier=own;ball={x:own.x,y:own.y};log('loose ball retained',{by:own.name});return;}
    // An opponent may collect a loose ball, but not every such possession switch
    // represents a statistical 'ball recovery' in the Opta/FPL sense.
    const winner=nearestOwn(1-ti,dst);
    transition(1-ti,winner,rnd()<.29?'recoveries':'uncreditedTurnovers',dst);
  }
  function carryAction(){const ti=possession,p=carrier,ps=stats[ti].individual[p.index],st=stats[ti],at={...ball};let nearby=closestDefenders(at)[0];
    const targetRel=toRelative(ti,at);const forward=randBetween(rnd,4,12),jitter=randBetween(rnd,-4,4);
    const wideIntent=['LW','RW'].includes(p.slot)?1:teams[ti].formation==='4-4-2'&&['LM','RM'].includes(p.slot)&&targetRel.x>70?.65:0;
    const cut=wideIntent>0&&targetRel.x>59&&Math.abs(targetRel.y-34)>9;
    const lateral=cut?wideIntent*clamp((34-targetRel.y)*.26,-6,6)+jitter*.35:jitter;
    const goalrel={x:clamp(targetRel.x+(cut?forward*.78:forward),1,104),y:clamp(targetRel.y+lateral,2,66)};
    const target=toGlobal(ti,goalrel);const d=dist(at,target);const encounters=new Map();
    const observe=b=>{for(const q of onPitchOutfield(1-ti)){const gap=dist(q,b);const prior=encounters.get(q);if(!prior||gap<prior.d)encounters.set(q,{p:q,d:gap,u:dist(at,b)/Math.max(.01,d),atEnd:dist(q,target),contact:{...b}});}};
    observe(at);advance(...cfg.carryClock,true,{from:at,to:target,carrier:p,observe});ps.carries++;st.carries++;ps.carryMetres+=d;
    const pressure=nearby?clamp((6-nearby.d)/6,0,1):0;
    // A take-on may develop against a defender closing the CARRY PATH,
    // not only somebody already standing within touching distance of the ball.
    nearby=closestDefenders(at)[0];
    const corridor=[...encounters.values()].filter(x=>x.u>=0&&x.u<=1.001&&x.d<4.6).sort((a,b)=>a.d-b.d);
    const challenger=corridor[0]||null;
    const contestRate=p.category==='AM'?.65:p.category==='ST'?.50:p.category==='WIDE'?.46:p.category==='CM'?.20:p.category==='DM'?.23:.35;
    let contested=!!challenger&&rnd()<Math.max(contestRate, targetRel.x>85?clamp(.35+(4.6-challenger.d)*.12,0,.90):0);
    if(contested)nearby={p:challenger.p,d:challenger.d};
    if(contested){ps.takeons++;st.takeons++;let def=nearby.p;stats[1-ti].individual[def.index].tackleAttempts++;let success=probFor(ActionResolution.takeon({control:p.control,pace:p.pace,defending:def.defending,pressure}),ti);
      const won=rnd()<success;trial(ti,'takeons',success,won);
      if(won){ps.takeonWins++;st.takeonWins++;ps.takeonValue+=.07+(1-success)*.09;ball=target;p.x=ball.x;p.y=ball.y;log('take-on won',{against:def.name,prob:r3(success)});return;}
      // A path contest can be lost without bodily contact. Use sampled contact
      // position, not the eventual carry destination, for an actual foul.
      const contactRel=toRelative(ti,challenger.contact);
      if(challenger.d<=1.8&&rnd()<.13*(ActionRules.penaltyArea({relativeX:contactRel.x,relativeY:contactRel.y})?.65:1)){foul(ti,def,p,'take-on',{at:challenger.contact,distance:challenger.d});return;}
      ps.takeonValue-=.045;log('take-on lost',{against:def.name,prob:r3(success)});transition(1-ti,def,(challenger.d<3.8&&dist(def,challenger.contact)<7)?'tackles':'uncreditedTurnovers',def);return;
    }
    let fail=probFor(ActionResolution.carryLoss({control:p.control,pressure}),1-ti);
    if(rnd()<fail){const def=nearby?.p||nearestOwn(1-ti,at);log('carry lost',{to:def.name});transition(1-ti,def,nearby&&nearby.d<3.5?'recoveries':'uncreditedTurnovers',at);return;}
    ball=target;p.x=ball.x;p.y=ball.y;log('carry',{metres:r2(d),toX:r2(ball.x),toY:r2(ball.y)});
  }
  function sendOff(player,reason){
    if(!cfg.allowDismissals)return;
    if(player.sentOff)return;
    const ti=player.team,ps=stats[ti].individual[player.index];player.sentOff=true;player.sentOffAt=t/60;ps.reds++;stats[ti].reds++;
    ps.leaveMinute=r2(t/60);ps.minutesPlayed=r2(t/60);player.runUntil=0;
    disciplinaryEvents.push({type:'red',minute:fmtMinute(t),exactMinute:r2(t/60),team:ti,player:player.name,reason});
    log('red card',{player:player.name,reason,remaining:onPitch(ti).length});
    // A dismissals-induced reshuffle closes local gaps without magically
    // replacing the missing outfielder or sending a CB to press upfield.
    const gap={...player.anchor};
    if(player.category==='GK'){
      const replacement=onPitchOutfield(ti).slice().sort((a,b)=>
        (a.category==='CB'?0:1)-(b.category==='CB'?0:1)||a.defending-b.defending)[0];
      if(!replacement)throw Error('Unable to replace dismissed goalkeeper');
      const r=stats[ti].individual[replacement.index];r.emergencyKeeper=true;
      replacement.category='GK';replacement.anchor={x:6,y:34};replacement.gkShotStopping=25;replacement.gkCommand=25;
      replacement.gkDistribution=25;replacement.gkSweeping=25;
      replacement.runUntil=0;replacement.x=toGlobal(ti,replacement.anchor).x;replacement.y=toGlobal(ti,replacement.anchor).y;
      disciplinaryEvents.push({type:'emergencyGK',minute:fmtMinute(t),team:ti,player:replacement.name});
      log('emergency goalkeeper',{player:replacement.name});
    }else{
      for(const q of onPitchOutfield(ti)){
        const d=dist(q.anchor,gap);const influence=clamp(1-d/48,0,.8)*.33;
        q.anchor={x:clamp(q.anchor.x+(gap.x-q.anchor.x)*influence,12,87),
          y:clamp(q.anchor.y+(gap.y-q.anchor.y)*influence,5,63)};
      }
    }
  }
  function caution(ti,p,reason){
    const ps=stats[ti].individual[p.index];if(ps.yellows>=1&&!cfg.allowDismissals)return;ps.yellows++;stats[ti].yellows++;
    disciplinaryEvents.push({type:'yellow',minute:fmtMinute(t),exactMinute:r2(t/60),team:ti,player:p.name,reason});
    log('yellow card',{player:p.name,reason,yellows:ps.yellows});
    if(cfg.allowDismissals&&ActionRules.secondYellow(ps.yellows-1))sendOff(p,'second yellow');
  }
  function foul(winner,defender,attacker,source='challenge',contact=null){
    const at=contact?.at??ball;const contactDistance=contact?.distance??dist(defender,ball);
    const ti=1-winner,attacking=toRelative(winner,at),ps=stats[ti].individual[defender.index];
    stats[ti].fouls++;ps.fouls++;stats[winner].individual[attacker.index].foulsWon++;
    const inBox=contactDistance<=3.7&&ActionRules.penaltyArea({relativeX:attacking.x,relativeY:attacking.y});
    const breakaway=attacking.x>73&&attacker.category!=='CB';
    const lastMan=breakaway&&closestDefenders(ball,ti).filter(x=>x.p!==defender&&toRelative(winner,x.p).x>attacking.x-2).length<=1;
    const challengeWeight=source==='tackle'?.07:source==='take-on'?.045:.01;
    const reckless=clamp((.15+challengeWeight+(breakaway?.075:0))*(ps.yellows?.44:1),.035,.32);
    log('foul',{by:defender.name,against:attacker.name,source,penalty:inBox,contactDistance:r2(contactDistance),contactX:r2(at.x),contactY:r2(at.y)});
    // Contextual offences only: reckless challenges and promising attacks.
    // A direct red is extremely rare, primarily for a clear last-man offence.
    if(cfg.enableDiscipline){
      // IFAB DOGSO penalty-area mitigation: an attempt to challenge for
      // the ball is a caution, not an automatic red, when a penalty is given.
      const mitigatedDOGSO=inBox&&lastMan&&['tackle','take-on'].includes(source);
      const directRed=lastMan&&!mitigatedDOGSO?.019:.0008;
      if(cfg.allowDismissals&&rnd()<directRed)sendOff(defender,lastMan?'denial of obvious scoring opportunity':'serious foul play');
      else if(rnd()<(mitigatedDOGSO?.83:reckless))caution(ti,defender,mitigatedDOGSO?'DOGSO penalty mitigation':breakaway?'promising attack':'reckless challenge');
    }
    if(inBox&&cfg.enableSetPieces)restart('penalties',winner,at,{reason:'defensive foul in penalty area'});
    else restart('freeKicks',winner,at,{direct:true,reason:'foul'});
  }
  function goalkeeperAction(){
    const ti=possession,p=carrier,ps=stats[ti].individual[p.index],st=stats[ti];
    const candidates=onPitchOutfield(ti);
    setPieceKind=null;
    const long=rnd()<clamp((.31-(p.gkDistribution-82)*.001)*preferences(ti).keeperLong,.14,.52);
    const receiver=weighted(candidates,q=>{
      const r=toRelative(ti,q),d=dist(p,q);
      if(long)return (q.category==='WIDE'||q.category==='ST'?1.25:q.category==='CM'||q.category==='DM'?.85:.45)*Math.exp(-sq((d-35)/26));
      return ({CB:2.6,FB:1.8,DM:1.5,CM:1.25,AM:.15,WIDE:.25,ST:.06}[q.category]||.2)*Math.exp(-sq((d-17)/22));
    },rnd)||candidates[0];
    const d=dist(p,receiver),base=long?.69:.93;
    let prob=probFor(ActionResolution.keeperDistribution({long,distribution:p.gkDistribution,length:d}),ti);
    ps.passes++;ps.keeperDistributions++;st.passes++;const kind=long?'keeper long':'keeper short';const by=st.byType[kind]??={attempts:0,completed:0};by.attempts++;
    advance(2.3,5.2);
    const completed=rnd()<prob;trial(ti,'keeperPasses',prob,completed);trial(ti,'passes',prob,completed);
    ps.passingValue+=completed?.003+.046*(1-prob):-(.040*prob);
    if(completed){ps.completed++;st.completed++;by.completed++;stats[ti].individual[receiver.index].received++;
      carrier=receiver;ball={x:receiver.x,y:receiver.y};lastPass={team:ti,from:p,receiver,at:t};log(kind,{actor:p.name,actorId:p.id,role:p.category,from:p.name,to:receiver.name,success:true,prob:r3(prob)});
    }else{const def=nearestOwn(1-ti,receiver);log(kind,{from:p.name,to:receiver.name,success:false,prob:r3(prob)});transition(1-ti,def,rnd()<.16?'recoveries':'uncreditedTurnovers',receiver);}
  }
  function computeRatings(){
    const all=[];
    for(let ti=0;ti<2;ti++)for(const p of teams[ti].players){
      const x=stats[ti].individual[p.index];
      x.defconCBIT=x.clearances+x.blocks+x.interceptions+x.tackles;
      x.defconCBIRT=x.defconCBIT+x.recoveries;
      x.minutesPlayed=p.sentOff?r2(p.sentOffAt??t/60):90;
      const role=x.emergencyKeeper?'GK':x.role;
      const passAcc=x.passes?x.completed/x.passes:0;
      // The score is entirely EVENT-DERIVED, never from hidden player quality.
      // Risk-adjusted successful difficult passes contribute more than safe
      // recycling; important defensive interventions gain situational credit.
      const passing=clamp(x.passingValue,-.65,.78);
      const creativity=clamp(x.expectedAssists*.85+x.chancesCreated*.035,0,.88);
      const ballWork=clamp(x.carryMetres*.00045+x.received*.0016,0,.24);
      const goalBonus=x.goals*(role==='ST'||role==='WIDE'?.88:1.02);
      const assistBonus=x.assists*.58;
      const shotWork=clamp(x.xg*.10+x.shots*.008,0,.27);
      const dribble=clamp(x.takeonValue,-.22,.52);
      const defensiveBase=x.defendingValue+x.blocks*.125+x.clearances*.042;
      const roleWeight=['CB','FB','DM'].includes(role)?1.10:role==='CM'?1:role==='GK'?.12:.65;
      const defensive=clamp(defensiveBase*roleWeight,0,1.70);
      const goalkeeper=role==='GK'?clamp(x.postShotXgSaved*.56+x.saves*.045+x.penaltiesSaved*.35,0,1.95)-x.goalsConceded*.115:0;
      const discipline=x.yellows*.12+x.reds*.95+x.fouls*.025;
      const mistakes=x.offsides*.035;
      const teamOutcome=(stats[ti].goals>stats[1-ti].goals?.09:stats[ti].goals<stats[1-ti].goals?-.07:0);
      const components={passing,creativity,ballWork,goalBonus,assistBonus,shotWork,dribble,defensive,goalkeeper,discipline,mistakes,teamOutcome};
      x.ratingComponents=Object.fromEntries(Object.entries(components).map(([k,v])=>[k,r3(v)]));
      x.matchRating=r2(clamp(6.25+Object.entries(components).reduce((v,[k,n])=>v+(['discipline','mistakes'].includes(k)?-n:n),0),4.1,10));
      x.passAccuracy=x.passes?r2(100*passAcc):0;
      x.avgX=x.positionSamples?r2(x.sumX/x.positionSamples):null;
      x.avgY=x.positionSamples?r2(x.sumY/x.positionSamples):null;
      all.push({team:ti,...x});
    }
    all.sort((a,b)=>b.matchRating-a.matchRating||b.goals-a.goals||b.assists-a.assists);
    return all[0]||null;
  }
  resetPositions();kickoff(firstKickoff,'first-half kickoff');nextSnapshot=0;
  while(t<cfg.minutes*60&&actions<cfg.maxEvents){
    if(!halftime&&t>=2700&&!pendingThrow){halftime=true;half=1;possession=1-firstKickoff;log('half-time');kickoff(possession,'second-half kickoff');continue;}
    actions++;
    // Developer test harness ONLY: force a dismissal to verify the uncommon
    // goalkeeper-red pathway. Never used in ordinary or website simulations.
    if(cfg.allowDismissals&&options.debugDismissal&&!debugDismissalFired&&t>=(options.debugDismissal.minute||0)*60){
      const d=options.debugDismissal,ti=d.team||0,p=teams[ti].players.find(q=>q.slot===d.slot&&!q.sentOff);
      if(!p)throw Error('Invalid developer dismissal target');
      debugDismissalFired=true;sendOff(p,'DEVELOPER TEST INJECTION');
      if(carrier===p)restart('freeKicks',1-ti,ball,{reason:'developer test injection'});
    }
    if(!carrier)throw Error('Missing ball carrier');
    if(phase==='restart'&&pendingThrow){attemptThrowIn();continue;}
    if(phase==='restart'&&liveSetPiece){attemptCorner();continue;}
    if(phase==='restart'&&setPieceKind==='penalties'){attemptPenalty();continue;}
    if(phase==='restart'&&setPieceKind==='freeKicks'){attemptFreeKick();continue;}
    if(carrier.category==='GK'){goalkeeperAction();continue;}
    startSupportRun();
    const ti=possession,position=toRelative(ti,ball),nearest=closestDefenders(ball)[0];
    const danger=position.x>67;const shooter=carrier;const role=shooter.category;
    const opposingKeeper=keeper(1-ti),keeperGap=dist(opposingKeeper,ball);
    if(position.x>93&&Math.abs(position.y-34)<13&&keeperGap<3.5){
      const collect=clamp(.55*(1-keeperGap/3.5)*Math.exp((opposingKeeper.gkSweeping-82)*.012+(opposingKeeper.gkCommand-82)*.008-(shooter.control-82)*.010),0,.75);
      if(rnd()<probFor(collect,1-ti)){log('keeper smothered ball',{keeper:opposingKeeper.name,distance:r2(keeperGap)});transition(1-ti,opposingKeeper,'uncreditedTurnovers',opposingKeeper);continue;}
    }
    // Every eligible footballer can shoot from a physically plausible location.
    // Late-arriving midfielders, overlapping backs and advanced attackers have
    // different opportunity frequencies, but no position is locked out.
    // Neutral role tendencies operate at action selection, not outcome.
    // A forward facing goal is more likely to shoot than a covering CM or
    // full-back at the same location; individual Finishing still decides
    // execution quality after the shot is chosen.
    const shootRole={ST:.47,WIDE:.96,AM:.48,CM:1.02,DM:.36,FB:.68,CB:.09}[role]||.3;
    const opp=position.x>65?opportunity(shooter,ball,ti):null;
    const shotChance=opp?Shooting.propensity(opp.direct,opp.best,shooter.vision,shootRole,preferences(ti).shoot,cfg.shotChanceScale)*(opp.carryValue>opp.direct?clamp(opp.direct/opp.carryValue,.35,1):1)*(opp.best>opp.direct*.6?1-.30*clamp((opp.distance-17)/13,0,1):1):.00003;
    if(rnd()<shotChance){
      if(nearest&&nearest.d<3.4&&rnd()<Shooting.releaseChallenge(nearest.d,nearest.p.defending,nearest.p.pace,shooter.control,preferences(1-ti).press)){
        const def=nearest.p;stats[1-ti].individual[def.index].tackleAttempts++;
        const success=probFor(ActionResolution.tackle({defending:def.defending,control:shooter.control,pressure:clamp((3.4-nearest.d)/3.4,0,1)}),1-ti);
        const won=rnd()<success;trial(1-ti,'tackles',success,won);
        if(won){log('shot release prevented',{defender:def.name,shooter:shooter.name});transition(1-ti,def,'tackles');continue;}
      }shot();continue;
    }
    // Challenge requires actual proximity, never a defender 20 m away.
    const nearbyChallengers=closestDefenders(ball).filter(x=>x.d<3.25);
    const challenge=weighted(nearbyChallengers,x=>Math.pow(4.0-x.d,1.8)*(x.p.category==='DM'?1.24:1),rnd);
    const challengeDistance=challenge?dist(challenge.p,ball):100;
    // Pressing is increased only when a real defender is physically nearby;
    // the defender's tackle success remains entirely attribute-based.
    if(challenge&&rnd()<.082*(challenge.p.category==='DM'?1.35:challenge.p.category==='CM'?1.15:1)*preferences(1-ti).press){
      const def=challenge.p;const ps=stats[1-ti].individual[def.index];ps.tackleAttempts++;
      const success=probFor(ActionResolution.tackle({defending:def.defending,control:carrier.control,pressure:clamp((3.25-challengeDistance)/3.25,0,1)}),1-ti);
      const won=rnd()<success;trial(1-ti,'tackles',success,won);
      if(won){log('tackle won',{defender:def.name,prob:r3(success),distance:r2(challengeDistance)});transition(1-ti,def,'tackles');continue;}
      log('tackle evaded',{by:carrier.name,defender:def.name,prob:r3(success)});
      if((!ActionRules.penaltyArea({relativeX:position.x,relativeY:position.y})||challengeDistance<=1.8)&&rnd()<.17*(ActionRules.penaltyArea({relativeX:position.x,relativeY:position.y})?.48:1)){foul(ti,def,carrier,'tackle');continue;}
    }
    if(nearest&&nearest.d<(ActionRules.penaltyArea({relativeX:position.x,relativeY:position.y})?1.8:4.0)&&rnd()<.055*preferences(1-ti).press*(ActionRules.penaltyArea({relativeX:position.x,relativeY:position.y})?.47:1)){foul(ti,nearest.p,carrier);continue;}
    if(['CB','FB','DM'].includes(role)&&position.x<29&&nearest&&nearest.d<13&&rnd()<.075){
      const ti2=possession,who=carrier;stats[ti2].clearances++;stats[ti2].individual[who.index].clearances++;
      const clearSpot=toGlobal(ti2,{x:randBetween(rnd,46,74),y:randBetween(rnd,7,61)});advance(1.6,3.3);
      log('clearance',{by:who.name,length:r2(dist(ball,clearSpot))});
      const teammate=nearestOwn(ti2,clearSpot),enemy=nearestOwn(1-ti2,clearSpot);
      if(dist(teammate,clearSpot)+4<dist(enemy,clearSpot)&&rnd()<probFor(.7,ti2)){carrier=teammate;ball={x:teammate.x,y:teammate.y};lastPass=null;}
      else transition(1-ti2,enemy,rnd()<.35?'recoveries':'uncreditedTurnovers',enemy);continue;
    }
    const wide=role==='WIDE'||role==='FB';const carryChoice=clamp(.18+(wide?.07:0)+(role==='AM'?.04:0)+(role==='CB'?-.08:0)+(danger?(['ST','AM'].includes(role)?-.02:.06):0)+(carrier.control-82)*.0012+(opp&&opp.carryValue>opp.direct?.11:0)+(['LW','RW'].includes(carrier.slot)&&danger?.03:0),.07,.46);
    if(rnd()<clamp(carryChoice*preferences(ti).carry,.045,.42)){carryAction();continue;}
    const target=opp?weighted(opp.targets,z=>z.weight*(1+8*(z.opportunity||0)),rnd):decidePass(carrier,ball,0);
    if(!target){carryAction();continue;}
    passAction(target);
  }
  if(actions>=cfg.maxEvents)error='Reached action safety cap';
  if(snapEnabled)sample();const potm=computeRatings();
  return {version:ENGINE_VERSION,seed,teams:teams.map(x=>x.name),score:stats.map(s=>s.goals),stats,
    goals:goalEvents,shots:shotEvents,discipline:disciplinaryEvents,offsides:offsideEvents,setPieces:setPieceEvents,
    playerOfMatch:potm?{name:potm.name,team:potm.team,slot:potm.slot,rating:potm.matchRating}:null,
    trace:traceEnabled?trace:undefined,snapshots:snapEnabled?snapshots:undefined,
    hitSafetyCap:!!error,error,actionCount:actions,clockMinutes:r2(t/60),traceTruncated:traceEnabled&&trace.length>=cfg.traceMax,
    teamPositionDiagnostics:stats.map(st=>({name:st.name,passesByRole:st.individual.reduce((a,p)=>{a[p.role]=(a[p.role]||0)+p.passes;return a;},{}),
      deepStrikerPasses:st.individual.filter(p=>p.role==='ST').reduce((a,p)=>a+p.stDeepPasses,0),
      advancedCBTouches:st.individual.filter(p=>p.role==='CB').reduce((a,p)=>a+p.cbOpenPlayAttThirdTouches,0)}))};
}
function aggregate(matches){const n=matches.length;if(!n)throw Error('No samples');const sum=(cb)=>matches.reduce((a,m)=>a+cb(m),0);
  const metrics=['goals','shots','xg','passes','completed','tackles','interceptions','recoveries','uncreditedTurnovers','clearances','blocks','saves','corners','fouls','offsides','penalties','penaltyGoals','directFreeKickShots','yellows','reds','freeKicks'];let perMatch={};for(const m of metrics)perMatch[m]=sum(r=>r.stats[0][m]+r.stats[1][m])/n;
  const positions={};for(const m of matches)for(const side of m.stats)for(const p of side.individual){
    const r=positions[p.role]??={appearances:0,passes:0,completed:0,received:0,shots:0,goals:0,tackles:0,interceptions:0,recoveries:0,clearances:0,takeons:0,takeonWins:0,saves:0,
      matchRating:0,yellows:0,reds:0,offsides:0,progressiveCompleted:0,chancesCreated:0,expectedAssists:0};
    r.appearances++;for(const key of Object.keys(r))if(key!=='appearances')r[key]+=p[key]||0;
  }
  const perPosition=Object.entries(positions).map(([role,r])=>({role,n:r.appearances,
    passes:r.passes/r.appearances,passAccuracy:100*r.completed/Math.max(1,r.passes),received:r.received/r.appearances,
    shots:r.shots/r.appearances,goals:r.goals/r.appearances,tackles:r.tackles/r.appearances,
    interceptions:r.interceptions/r.appearances,recoveries:r.recoveries/r.appearances,
    clearances:r.clearances/r.appearances,takeons:r.takeons/r.appearances,takeonWins:r.takeonWins/r.appearances,
    saves:r.saves/r.appearances,matchRating:r.matchRating/r.appearances,yellows:r.yellows/r.appearances,
    reds:r.reds/r.appearances,offsides:r.offsides/r.appearances,progressiveCompleted:r.progressiveCompleted/r.appearances,
    chancesCreated:r.chancesCreated/r.appearances,expectedAssists:r.expectedAssists/r.appearances})).sort((a,b)=>['GK','CB','FB','DM','CM','AM','WIDE','ST'].indexOf(a.role)-['GK','CB','FB','DM','CM','AM','WIDE','ST'].indexOf(b.role));
  const resolution={};for(const m of matches)for(const side of m.stats)for(const [k,r] of Object.entries(side.resolution)){const a=resolution[k]??={attempts:0,expected:0,actual:0};a.attempts+=r.attempts;a.expected+=r.expected;a.actual+=r.actual;}
  return {games:n,resolution,perPosition,perMatch:{...perMatch,passAccuracy:100*perMatch.completed/Math.max(1,perMatch.passes)},homeWinPct:100*matches.filter(m=>m.score[0]>m.score[1]).length/n,
    awayWinPct:100*matches.filter(m=>m.score[0]<m.score[1]).length/n,drawPct:100*matches.filter(m=>m.score[0]===m.score[1]).length/n,
    homeGoals:sum(m=>m.score[0])/n,awayGoals:sum(m=>m.score[1])/n,
    position:{deepST:sum(m=>m.teamPositionDiagnostics.reduce((a,x)=>a+x.deepStrikerPasses,0))/n,advancedCB:sum(m=>m.teamPositionDiagnostics.reduce((a,x)=>a+x.advancedCBTouches,0))/n},
    potmByRole:matches.reduce((a,m)=>{const p=m.stats[m.playerOfMatch.team].individual.find(x=>x.name===m.playerOfMatch.name);if(p)a[p.role]=(a[p.role]||0)+1;return a;},{}),
    failed:matches.filter(m=>m.hitSafetyCap).length};}
if(typeof module!=='undefined')module.exports={attackPreference,crossedFreeKickEligible,directFreeKickEligible,cornerRestDefenders,cornerDeflectionChance,simulate,aggregate,CFG,ENGINE_VERSION,rng32,anchor,positionZone,ActionResolution,ActionRules,STYLE_PRESETS,normalizeStyle,Familiarity};
