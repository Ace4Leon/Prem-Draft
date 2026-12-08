'use strict';
// Prem Draft ACTION Beta v0.7 integration — private server-side module.
// Player attributes are experimental; never transmit this module or database via public assets.
const crypto=require('crypto');
const {simulate}=require('./actionEngine');
const v3=require('./actionAttributes.json');
const {PLAYER_DB}=require('./players');
const {positionalFit,qualityFor,simulateCompetition}=require('./allTimePremSimulation');
const PACK='all_time_prem_action_beta';
const VERSION='action-v0.7-prem-v16.6';
const indexes=new Map(v3.map(a=>[a.id,a]));
const original=PLAYER_DB.filter(p=>p.id<=294&&p.packs.includes('all_time_prem'));
if(indexes.size!==294||original.length!==294||v3.filter(p=>p.position==='GK').length!==30)throw new Error('ACTION v3 roster size invalid');
for(const player of original){
 const a=indexes.get(player.id);
 if(!a||a.name!==player.name||!Number.isFinite(a.overall)||a.overall<0||a.overall>100)
   throw new Error(`ACTION v3 roster identity or approved overall anchor invalid at id ${player.id}`);
}
const OUTFIELD=['passing','control','movement','defending','finishing','vision','pace','aerial'];
const GOALKEEPER=['gkShotStopping','gkCommand','gkDistribution','gkSweeping'];
// Validate the private experimental overlay independently of the newer v15 pack ratings:
// Action v3 has its own approved original 294-player Overall anchors.
for(const a of v3){
 const p=original.find(x=>x.id===a.id);
 if(!p||!a.player_profile||typeof a.player_profile!=='string'||
    ((a.position==='GK') !== p.positions.includes('GK'))||
    !(a.overall>0&&a.overall<=100))throw new Error(`ACTION v3 player identity/position/quality invalid: ${a.id}`);
 for(const k of a.position==='GK'?GOALKEEPER:OUTFIELD){
   if(!Number.isFinite(a[k])||a[k]<0||a[k]>100)throw new Error(`ACTION v3 ${a.name}: invalid ${k}`);
 }
}

const SLOT_WEIGHTS={
 GK:{gkShotStopping:.55,gkCommand:.20,gkDistribution:.15,gkSweeping:.10},
 CB:{defending:.39,aerial:.20,passing:.12,control:.08,movement:.07,vision:.06,pace:.08},
 LB:{defending:.26,pace:.20,passing:.14,control:.10,movement:.15,vision:.10,aerial:.05},
 RB:{defending:.26,pace:.20,passing:.14,control:.10,movement:.15,vision:.10,aerial:.05},
 DM:{defending:.24,passing:.23,vision:.19,control:.15,movement:.10,aerial:.05,pace:.04},
 CM:{passing:.23,vision:.24,control:.21,movement:.12,defending:.11,pace:.06,finishing:.03},
 AM:{passing:.13,vision:.25,control:.21,movement:.17,finishing:.15,pace:.09},
 LM:{passing:.12,control:.14,movement:.18,pace:.24,vision:.12,finishing:.10,defending:.10},
 RM:{passing:.12,control:.14,movement:.18,pace:.24,vision:.12,finishing:.10,defending:.10},
 LW:{pace:.21,control:.23,movement:.18,finishing:.18,vision:.12,passing:.08},
 RW:{pace:.21,control:.23,movement:.18,finishing:.18,vision:.12,passing:.08},
 ST:{finishing:.37,movement:.20,control:.13,pace:.12,aerial:.09,vision:.06,passing:.03}
};
const UNIT={
 GK:{defence:1},CB:{defence:1},LB:{defence:.85,midfield:.15},RB:{defence:.85,midfield:.15},
 DM:{defence:.2,midfield:.8},CM:{midfield:1},AM:{midfield:.65,attack:.35},
 LM:{midfield:.75,attack:.25},RM:{midfield:.75,attack:.25},LW:{attack:1},RW:{attack:1},ST:{attack:1}
};
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const neutral={directness:0,press:.5,tempo:0,risk:0};
function actionPackPlayers(){return original.map(p=>({...p,playerProfile:indexes.get(p.id).player_profile}));}
function loadDeployed(entries){
 if(entries.length!==11||new Set(entries.map(x=>x.player.id)).size!==11||entries.filter(x=>x.slot==='GK').length!==1)throw new Error('ACTION Beta requires eleven distinct players and one goalkeeper slot.');
 return entries.map(({player,slot})=>{
  const row=indexes.get(player.id);if(!row)throw new Error(`ACTION Beta player ${player.id} is not in the approved 294-player database.`);
  if(!SLOT_WEIGHTS[slot])throw new Error(`Unsupported Action Sim formation position ${slot}`);
  const originalKeeper=row.position==='GK', assignedKeeper=slot==='GK', emergency=originalKeeper!==assignedKeeper;
  const attr=Object.fromEntries((assignedKeeper?GOALKEEPER:OUTFIELD).map(k=>[k,emergency?25:row[k]]));
  for(const [k,v] of Object.entries(attr))if(!Number.isFinite(v))throw new Error(`Missing approved ACTION attribute ${k} for ${row.name}`);
  const ability=Object.entries(SLOT_WEIGHTS[slot]).reduce((s,[k,w])=>s+w*attr[k],0);
  const fit=emergency?1:positionalFit(player,slot);
  const effective=emergency?70:clamp((.78*row.overall+.22*ability)*fit,0,100);
  return {id:player.id,name:player.name,slot,profile:row.player_profile,fit,effective,emergency,attrs:attr};
 });
}
function assess(entries){
 const players=loadDeployed(entries),sum={attack:0,midfield:0,defence:0},den={attack:0,midfield:0,defence:0};
 for(const p of players){for(const [unit,weight] of Object.entries(UNIT[p.slot])){sum[unit]+=p.effective*weight;den[unit]+=weight;}}
 const attack=sum.attack/den.attack,midfield=sum.midfield/den.midfield,defence=sum.defence/den.defence;
 const overall=.34*attack+.33*midfield+.33*defence;
 return {overall,attack,midfield,defence,details:players.map(p=>({slot:p.slot,player:{id:p.id,name:p.name},fit:p.fit,effective:p.effective,emergency:p.emergency}))};
}
function publicAssessment(a){return Object.fromEntries(['overall','attack','midfield','defence'].map(k=>[k,Math.round(clamp(a[k],0,100))]));}
function positionBand(slot){return slot==='GK'?0:['LB','RB','CB'].includes(slot)?1:['DM','CM'].includes(slot)?2:['LM','RM','AM','LW','RW'].includes(slot)?3:4;}
function positionLane(slot,i,total){
 if(['LB','LM','LW'].includes(slot))return 0;
 if(['RB','RM','RW'].includes(slot))return 2;
 if(total===1)return 1;
 return total===2?(i===0?0:2):i===0?0:i===total-1?2:1;
}
function engineTeam(name,entries){
 const deployed=loadDeployed(entries);
 const sorted=[...deployed].sort((a,b)=>(a.slot==='GK'?-100:positionBand(a.slot))-(b.slot==='GK'?-100:positionBand(b.slot)));
 if(sorted[0]?.slot!=='GK')throw new Error('ACTION goalkeeper is missing');
 const seen={};
 return {name,tactics:{...neutral},players:sorted.map((p,i)=>{
   const b=positionBand(p.slot),key=`${p.slot}:${b}`,offset=seen[key]||0,total=sorted.filter(x=>x.slot===p.slot).length;
   seen[key]=offset+1;
   const lane=positionLane(p.slot,offset,total);
   return {id:i,sourceId:p.id,name:p.name,position:p.slot,band:b,lane,
     // Exactly the effective action fields for the assigned role. No skill-level second tax.
     ...p.attrs, ...(p.slot==='GK'?{keeping:p.attrs.gkShotStopping}:{}),quality:p.effective};
 })};
}
function randomSeed(){return crypto.randomBytes(4).readUInt32LE(0)||1;}
function scorerEvents(st,players){
 const rows=[];for(const p of players){const count=st.individual[p.id]?.goals||0;for(let i=0;i<count;i++)rows.push({playerId:p.sourceId,player:p.name,minute:'',assist:null});}
 return rows;
}
function match(h,a,{seed=randomSeed(),fullTrace=false,knockout=false}={}){
 const inp=[h.actionTeam,a.actionTeam];
 const result=simulate(inp,{seed,trace:fullTrace,cfg:fullTrace?{maxTrace:50000}:{}});
 if(result.hitSafetyCap)throw new Error('ACTION simulator exceeded its maximum safe event count. Retry the season; no other engine was used.');
 if(fullTrace&&(result.traceTruncated||!result.trace?.length))throw new Error('ACTION full first-fixture trace incomplete; no season result was accepted.');
 const hs=result.stats[0],as=result.stats[1],total=hs.possessionSeconds+as.possessionSeconds;
 const homePossession=total?+(100*hs.possessionSeconds/total).toFixed(1):50;
 const awayPossession=+(100-homePossession).toFixed(1);
 const publicResult={homeId:h.id,awayId:a.id,homeName:h.name,awayName:a.name,
   homeGoals:result.score[0],awayGoals:result.score[1],homeScorers:scorerEvents(hs,inp[0].players),awayScorers:scorerEvents(as,inp[1].players),
   homeShots:hs.shots,awayShots:as.shots,homeXg:+hs.xg.toFixed(2),awayXg:+as.xg.toFixed(2),
   homePossession,awayPossession,
   actionPlayers:[hs,as].flatMap((s,i)=>inp[i].players.map(p=>({managerId:i?a.id:h.id,playerId:p.sourceId,player:p.name,
     ...Object.fromEntries(['passes','completed','shots','goals','xg','carries','takeons','takeonWins','regains','saves'].map(k=>[k,s.individual[p.id]?.[k]||0]))}))),
 };
 if(knockout){
   publicResult.winnerId=result.score[0]===result.score[1]?null:result.score[0]>result.score[1]?h.id:a.id;
   if(!publicResult.winnerId){
     // Resolve rare decisive-playoff draws using ACTION-based penalty contests, never MATCH.
     const score=[0,0];const rng=require('./actionEngine').rng32(seed^0x5b168a33);
     for(let round=0;round<16;round++){
       for(let t=0;t<2;t++){
         const shooters=inp[t].players.filter(p=>p.position!=='GK');
         const p=shooters[round%shooters.length],keeper=inp[1-t].players[0];
         const pGoal=clamp(.74+(p.finishing-82)*.006-(keeper.gkShotStopping-82)*.004,.30,.94);
         score[t]+=(rng()<pGoal)?1:0;
       }
       if(round>=4&&score[0]!==score[1])break;
     }
     if(score[0]===score[1])score[rng()<.5?0:1]++;
     publicResult.penalties={home:score[0],away:score[1]};publicResult.winnerId=score[0]>score[1]?h.id:a.id;
   }
 }
 return {result:publicResult,privateSeed:seed,trace:fullTrace?{seed,engineVersion:VERSION,isFullTrace:true,truncated:false,
   actionRecords:result.trace,eventCount:result.eventCount,auditRecordCount:result.traceRecordedCount}:null};
}
function runCompetition(managers,{official=true}={}){
 const teams=managers.map(m=>({id:m.id,name:m.name,assessment:m.assessment,actionTeam:engineTeam(m.name,m.entries)}));
 let first=null;let matchOrdinal=0;const fixtureSeeds=[];
 const schedule=simulateCompetition(teams,{matchFn:(h,a,opt={})=>{
   const isOfficialFirst=official&&matchOrdinal===0&&!opt.knockout;
   const fixture=match(h,a,{fullTrace:isOfficialFirst,knockout:!!opt.knockout});
   fixtureSeeds.push({matchOrdinal:matchOrdinal+1,homeId:h.id,awayId:a.id,seed:fixture.privateSeed,isPlayoff:!!opt.knockout});
   if(isOfficialFirst)first={...fixture.trace,fixtureId:`fixture-1`,gameweekNumber:1,
     homeManagerId:h.id,awayManagerId:a.id};
   matchOrdinal++;
   return fixture.result;
 }});
 // The previous simulation's player ratings/assists/TOTS are not measurements
 // from ACTION. Replace those aggregations with the actual recorded actions.
 const aggregate=new Map();
 for(const team of teams)for(const p of team.actionTeam.players){
  aggregate.set(`${team.id}:${p.sourceId}`,{managerId:team.id,managerName:team.name,playerId:p.sourceId,player:p.name,
    deployedSlot:p.position,apps:0,goals:0,shots:0,xg:0,passes:0,completed:0,carries:0,takeons:0,takeonWins:0,regains:0,saves:0});
 }
 for(const result of schedule.matches){for(const p of result.actionPlayers||[]){const entry=aggregate.get(`${p.managerId}:${p.playerId}`);if(!entry)throw new Error('ACTION stats attributed to unknown player');
  entry.apps++;for(const k of ['goals','shots','xg','passes','completed','carries','takeons','takeonWins','regains','saves'])entry[k]+=p[k]||0;
 }}
 const playerStats=[...aggregate.values()].map(p=>({...p,passAccuracy:p.passes?+(p.completed/p.passes*100).toFixed(1):null}));
 for(const m of schedule.matches)delete m.actionPlayers;
 for(const g of schedule.gameweeks)for(const m of g.matches)delete m.actionPlayers;
 for(const m of schedule.playoffs)delete m.actionPlayers;
 schedule.playerStats=playerStats;
 schedule.leaderboards={goals:[...playerStats].sort((a,b)=>b.goals-a.goals).slice(0,10),shots:[...playerStats].sort((a,b)=>b.shots-a.shots).slice(0,10),
   passes:[...playerStats].sort((a,b)=>b.completed-a.completed).slice(0,10),saves:[...playerStats].sort((a,b)=>b.saves-a.saves).slice(0,10)};
 schedule.teamOfSeason=null; schedule.actionVersion=VERSION;
 return {simulation:schedule,firstMatchDiagnostic:first,fixtureSeeds};
}
module.exports={PACK,VERSION,actionPackPlayers,loadDeployed,assess,publicAssessment,engineTeam,match,runCompetition};
