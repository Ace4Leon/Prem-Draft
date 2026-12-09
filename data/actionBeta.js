'use strict';
/** Private Action Sim v1.3.1 adapter. Never serve this module or the attributes over HTTP. */
const crypto=require('crypto');
const {simulate,ENGINE_VERSION,normalizeStyle,rng32}=require('./actionEngine');
const attributes=require('./actionAttributes.json');
const {rateTeam}=require('./actionTeamAssessment');
const {PLAYER_DB}=require('./players');
const {simulateCompetition}=require('./allTimePremSimulation');
const PACK='all_time_prem_action_beta';
const VERSION=ENGINE_VERSION;
const indexes=new Map(attributes.map(p=>[p.id,p]));
const original=PLAYER_DB.filter(p=>p.id<=294&&p.packs.includes('all_time_prem'));
if(indexes.size!==294||original.length!==294||attributes.filter(p=>p.position==='GK').length!==30)
 throw Error('Action Sim private roster integrity check failed');
for(const p of original){const a=indexes.get(p.id);if(!a||a.name!==p.name)throw Error('Action Sim ID/name mismatch for '+p.id);}
const FIELD=['passing','control','movement','defending','finishing','vision','pace','aerial'];
const GK_FIELD=['gkShotStopping','gkCommand','gkDistribution','gkSweeping'];
for(const p of attributes){
 if(!p.player_profile||typeof p.player_profile!=='string')throw Error('Missing Action player profile');
 for(const k of p.position==='GK'?GK_FIELD:FIELD)if(!Number.isFinite(p[k])||p[k]<0||p[k]>100)throw Error('Bad Action private attribute '+p.id+':'+k);
}
// Owner-approved home advantage: +0.002 home / -0.002 away percentage-point
// change to applicable Action resolutions. Classic and MATCH are unaffected.
// Set ACTION_HOME_DELTA=0 to disable for staging or immediate rollback.
const HOME_DELTA=process.env.ACTION_HOME_DELTA==='0'?0:0.002;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const aggregateFields=['passes','completed','received','assists','goals','shots','onTarget','xg','carries',
 'takeons','takeonWins','tackles','interceptions','blocks','clearances','recoveries','saves','fouls','yellows',
 'offsides','chancesCreated','penaltiesTaken','penaltiesScored','penaltiesSaved','matchRating'];
const teamFields=['shots','onTarget','xg','passes','completed','assists','takeons','takeonWins','tackles',
 'interceptions','blocks','clearances','recoveries','saves','fouls','corners','freeKicks','throwIns','offsides',
 'penalties','penaltyGoals','yellows','reds'];
function actionPackPlayers(){return original.map(p=>({...p,playerProfile:indexes.get(p.id).player_profile}));}
function loadDeployed(entries){
 if(!Array.isArray(entries)||entries.length!==11||new Set(entries.map(e=>e.player?.id)).size!==11||entries.filter(e=>e.slot==='GK').length!==1)
  throw Error('Action requires exactly 11 distinct selected players including one goalkeeper slot');
 return entries.map(({player,slot})=>{
  const a=indexes.get(player.id);if(!a||a.name!==player.name)throw Error('Player is not in the private Action pack');
  const originalGK=a.position==='GK', assignedGK=slot==='GK',emergency=originalGK!==assignedGK;
  const fields=assignedGK?GK_FIELD:FIELD;
  const deployed={id:a.id,name:a.name,slot,profile:a.player_profile,originalPosition:a.position,
   ...(emergency?{internalSlotAssessment:70}:{})};
  for(const k of fields)deployed[k]=emergency?25:a[k];
  return deployed;
 });
}
function assess(entries){return rateTeam({players:loadDeployed(entries)});}
function publicAssessment(a){return Object.fromEntries(['overall','attack','midfield','defence'].map(k=>[k,Math.round(a[k])]));}
function engineTeam(name,entries,tactics={}){
 const style=normalizeStyle(tactics||{});
 return {name,tactics:{style},players:loadDeployed(entries).map(p=>{
   const {originalPosition,internalSlotAssessment,...safe}=p;
   return safe;
 })};
}
function randomSeed(){return crypto.randomBytes(4).readUInt32LE(0)||1;}
function visibleGoal(ev){return {playerId:ev.scorerId,player:ev.scorer,minute:ev.minute,assist:ev.assist||null,
 assistId:ev.assistId??null,kind:ev.kind,xg:ev.xg};}
function match(h,a,{seed=randomSeed(),fullTrace=false,knockout=false,neutral=false}={}){
 const r=simulate([h.actionTeam,a.actionTeam],{seed,trace:fullTrace,snapshots:false,cfg:{homeDelta:neutral?0:HOME_DELTA,
  ...(fullTrace?{traceMax:50000}:{})}});
 if(r.hitSafetyCap||r.error)throw Error('Action simulator failure: '+(r.error||'safety cap'));
 if(fullTrace&&(!r.trace?.length||r.traceTruncated))throw Error('First-match trace is incomplete');
 const [hs,as]=r.stats,sec=hs.possessionSeconds+as.possessionSeconds;
 const hp=sec?+(100*hs.possessionSeconds/sec).toFixed(1):50,ap=+(100-hp).toFixed(1);
 const goalsHome=r.goals.filter(g=>g.team===0).map(visibleGoal);
 const goalsAway=r.goals.filter(g=>g.team===1).map(visibleGoal);
 if(goalsHome.length!==r.score[0]||goalsAway.length!==r.score[1])throw Error('Action score and events do not match');
 const teams=[hs,as].map((st,i)=>({name:i?a.name:h.name,
  ...Object.fromEntries(teamFields.map(k=>[k,st[k]||0])),possession:i?ap:hp,
  passAccuracy:st.passes?+(st.completed/st.passes*100).toFixed(1):0}));
 const playerRows=[hs,as].flatMap((st,i)=>st.individual.map(p=>({managerId:i?a.id:h.id,
  playerId:p.id,player:p.name,deployedSlot:p.slot,apps:1,
  ...Object.fromEntries(aggregateFields.map(k=>[k,p[k]??0]))})));
 // Only public measured match statistics are included; hidden abilities remain private.
 const events=[...r.goals].sort((x,y)=>(x.exactMinute??x.minute)-(y.exactMinute??y.minute)).map(g=>({minute:g.minute,exactMinute:g.exactMinute,side:g.team,
  scorer:g.scorer,scorerId:g.scorerId,assist:g.assist||null,assistId:g.assistId??null,kind:g.kind}));
 const potm=r.playerOfMatch?{player:r.playerOfMatch.name,team:r.playerOfMatch.team===0?h.name:a.name,
  managerId:r.playerOfMatch.team===0?h.id:a.id,
  playerId:(r.stats[r.playerOfMatch.team]?.individual||[]).find(p=>p.name===r.playerOfMatch.name&&p.slot===r.playerOfMatch.slot)?.id??null,
  rating:r.playerOfMatch.rating,slot:r.playerOfMatch.slot}:null;
 const output={homeId:h.id,awayId:a.id,homeName:h.name,awayName:a.name,
  homeGoals:r.score[0],awayGoals:r.score[1],homeScorers:goalsHome,awayScorers:goalsAway,
  homeShots:hs.shots,awayShots:as.shots,homeShotsOnTarget:hs.onTarget,awayShotsOnTarget:as.onTarget,
  homeXg:+hs.xg.toFixed(2),awayXg:+as.xg.toFixed(2),homePossession:hp,awayPossession:ap,
  homeSaves:hs.saves,awaySaves:as.saves,playerOfMatch:potm,
  matchDetails:{goals:events,teams,players:playerRows,homeId:h.id,awayId:a.id},actionPlayers:playerRows};
 if(knockout){output.winnerId=r.score[0]===r.score[1]?null:r.score[0]>r.score[1]?h.id:a.id;
  if(!output.winnerId){const scores=[0,0],random=rng32(seed^0x5b168a33);
   for(let round=0;round<20;round++){
    for(let t=0;t<2;t++){
     const roster=[h,a][t].actionTeam.players,shooters=roster.filter(p=>p.slot!=='GK');
     const p=shooters[round%shooters.length],keeper=[h,a][1-t].actionTeam.players.find(p=>p.slot==='GK');
     scores[t]+=random()<clamp(.74+(p.finishing-82)*.006-(keeper.gkShotStopping-82)*.004,.30,.94)?1:0;
    }
    if(round>=4&&scores[0]!==scores[1])break;
   }
   if(scores[0]===scores[1])scores[random()<.5?0:1]++;
   output.penalties={home:scores[0],away:scores[1]};output.winnerId=scores[0]>scores[1]?h.id:a.id;
  }
 }
 return {result:output,privateSeed:seed,trace:fullTrace?{
  seed,engineVersion:VERSION,isFullTrace:true,truncated:false,actionRecords:r.trace,
  actionCount:r.actionCount,traceCount:r.trace.length}:null};
}
function runCompetition(managers,{official=true}={}){
 const teams=managers.map(m=>({id:m.id,name:m.name,assessment:m.assessment,
  actionTeam:engineTeam(m.name,m.entries,m.tactics)}));
 let first=null,ordinal=0;const fixtureSeeds=[];
 const schedule=simulateCompetition(teams,{skipPlayerStats:true,matchFn:(h,a,opts={})=>{
  const traceThis=official&&ordinal===0&&!opts.knockout;
  const out=match(h,a,{fullTrace:traceThis,knockout:!!opts.knockout,neutral:!!opts.neutral});
  fixtureSeeds.push({matchOrdinal:ordinal+1,homeId:h.id,awayId:a.id,seed:out.privateSeed,isPlayoff:!!opts.knockout});
  if(traceThis)first={...out.trace,fixtureId:'fixture-1',gameweekNumber:1,homeManagerId:h.id,awayManagerId:a.id};
  ordinal++;return out.result;
 }});
 const stats=new Map();
 for(const team of teams)for(const p of team.actionTeam.players)stats.set(`${team.id}:${p.id}`,{
  managerId:team.id,managerName:team.name,playerId:p.id,player:p.name,deployedSlot:p.slot,
  apps:0,goals:0,assists:0,shots:0,onTarget:0,xg:0,passes:0,completed:0,carries:0,takeons:0,
  takeonWins:0,tackles:0,interceptions:0,blocks:0,clearances:0,recoveries:0,saves:0,fouls:0,
  yellows:0,offsides:0,chancesCreated:0,matchRatingSum:0});
 for(const fixture of schedule.matches)for(const p of fixture.actionPlayers||[]){
  const s=stats.get(`${p.managerId}:${p.playerId}`);if(!s)throw Error('Unrecognized Action statistics player');
  s.apps++;
  for(const key of ['goals','assists','shots','onTarget','xg','passes','completed','carries','takeons',
   'takeonWins','tackles','interceptions','blocks','clearances','recoveries','saves','fouls','yellows','offsides','chancesCreated'])s[key]+=p[key]||0;
  s.matchRatingSum+=p.matchRating||0;
 }
 const playerStats=[...stats.values()].map(({matchRatingSum,...s})=>({...s,
  passAccuracy:s.passes?+(s.completed/s.passes*100).toFixed(1):null,
  avgRating:s.apps?+(matchRatingSum/s.apps).toFixed(2):0}));
 for(const m of schedule.matches)delete m.actionPlayers;
 for(const g of schedule.gameweeks)for(const m of g.matches)delete m.actionPlayers;
 for(const m of schedule.playoffs)delete m.actionPlayers;
 schedule.playerStats=playerStats;
 schedule.leaderboards={goals:[...playerStats].sort((a,b)=>b.goals-a.goals).slice(0,10),
  assists:[...playerStats].sort((a,b)=>b.assists-a.assists).slice(0,10),
  shots:[...playerStats].sort((a,b)=>b.shots-a.shots).slice(0,10),
  saves:[...playerStats].filter(p=>p.deployedSlot==='GK').sort((a,b)=>b.saves-a.saves).slice(0,10),
  rating:[...playerStats].sort((a,b)=>b.avgRating-a.avgRating).slice(0,10)};
 schedule.teamOfSeason=null;schedule.actionVersion=VERSION;schedule.homeDelta=HOME_DELTA;
 return {simulation:schedule,firstMatchDiagnostic:first,fixtureSeeds};
}
module.exports={PACK,VERSION,HOME_DELTA,actionPackPlayers,loadDeployed,assess,publicAssessment,
 engineTeam,match,runCompetition,normalizeStyle};
