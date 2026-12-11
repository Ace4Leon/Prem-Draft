'use strict';
/** Private Action Sim v1.3.1 adapter. Never serve this module or the attributes over HTTP. */
const crypto=require('crypto');
const {simulate,ENGINE_VERSION,normalizeStyle,rng32}=require('./actionEngine');
const PRIVATE=require('./actionTeamAssessment');
const ACTION_SHAPES=PRIVATE.formations;
const attributes=require('./actionAttributes.json');
const {PLAYER_DB}=require('./players');
const {simulateCompetition}=require('./allTimePremSimulation');
const PACK='all_time_prem_action_beta';
const VERSION=PRIVATE.CANDIDATE_VERSION;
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
function actionPackPlayers(){return original.map(p=>{const candidate=indexes.get(p.id);return {...p,positions:String(candidate.eligible||candidate.position).split(/,\s*/),playerProfile:candidate.player_profile};});}
// All Action lineup assignments are validated against the ten canonical, unique slots.
// Never use client-provided numerical data or a legacy 29-formation mapping here.
function privateXI(name,formation,entries,tactics={}){
 if(!Object.hasOwn(ACTION_SHAPES,formation))throw Error('Unsupported Action formation');
 if(!Array.isArray(entries)||entries.length!==11)throw Error('Complete Action XI required');
 return PRIVATE.prepareXI({name,formation,playingStyle:normalizeStyle(tactics),lineup:entries.map(({player,slot})=>{
  const record=indexes.get(Number(player?.id));
  if(!record||record.name!==player.name)throw Error('Player not in private Action roster');
  return {playerId:record.id,slot};
 })});
}
function assess(entries,formation){
 const xi=privateXI('Team',formation,entries);
 return PRIVATE.teamRatings({name:'Team',formation,lineup:entries.map(x=>({playerId:x.player.id,slot:x.slot}))});
}
function publicAssessment(a){return Object.fromEntries(['overall','attack','midfield','defence'].map(k=>[k,Math.round(a[k])]));}
function engineTeam(name,entries,tactics={},formation){return privateXI(name,formation,entries,tactics);}
function selectionDropOff(playerId,slot){return PRIVATE.selectionDropOff(playerId,slot);}
function randomSeed(){return crypto.randomBytes(4).readUInt32LE(0)||1;}
function visibleGoal(ev){return {playerId:ev.scorerId,player:ev.scorer,minute:ev.minute,assist:ev.assist||null,
 assistId:ev.assistId??null,kind:ev.kind,xg:ev.xg};}
function match(h,a,{seed=randomSeed(),fullTrace=false,knockout=false,neutral=false}={}){
 const r=simulate([h.actionTeam,a.actionTeam],{seed,trace:fullTrace,snapshots:false,cfg:{homeDelta:neutral?0:HOME_DELTA}});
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
  homeXg:hs.xg,awayXg:as.xg,homePossession:hp,awayPossession:ap,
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
function runCompetition(managers,{official=true,onProgress=null}={}){
 const teams=managers.map(m=>({id:m.id,name:m.name,assessment:m.assessment,
  actionTeam:engineTeam(m.name,m.entries,m.tactics,m.formation)}));
 let first=null,ordinal=0;const fixtureSeeds=[];
 const schedule=simulateCompetition(teams,{skipPlayerStats:true,matchFn:(h,a,opts={})=>{
  const traceThis=official&&ordinal===0&&!opts.knockout;
  const out=match(h,a,{fullTrace:traceThis,knockout:!!opts.knockout,neutral:!!opts.neutral});
  fixtureSeeds.push({matchOrdinal:ordinal+1,homeId:h.id,awayId:a.id,seed:out.privateSeed,isPlayoff:!!opts.knockout});
  if(traceThis)first={...out.trace,fixtureId:'fixture-1',gameweekNumber:1,homeManagerId:h.id,awayManagerId:a.id,
   schemaVersion:'action-rc1.1-first-fixture-1',candidateVersion:VERSION,databaseVersion:'action-v5-294',
   homeDelta:HOME_DELTA,teams:[h,a].map(t=>({managerId:t.id,name:t.name,formation:t.actionTeam.formation,
     playingStyle:normalizeStyle(t.actionTeam.tactics),lineup:t.actionTeam.players.map(p=>({playerId:p.id,slot:p.slot}))}))};
  ordinal++;
  if(typeof onProgress==='function'&&(ordinal===1||ordinal%4===0))onProgress(ordinal);
  return out.result;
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
 // Validated once per finalized fixture, before removing private per-match aggregation fields.
 // Preserve full-precision xG; do not count exhibition playoff fixtures.
 const xg=PRIVATE.seasonXgTotals(teams.map(t=>t.id),schedule.matches.map(f=>({
  fixtureId:f.matchNumber,homeManagerId:f.homeId,awayManagerId:f.awayId,
  homeXg:Number.isFinite(f.homeXg)?f.homeXg:null,
  awayXg:Number.isFinite(f.awayXg)?f.awayXg:null
 })));
 const byManager=new Map(xg.map(r=>[r.managerId,r]));
 for(const row of schedule.table){const totals=byManager.get(String(row.id));row.xg=totals.xg;row.xga=totals.xga;}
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
module.exports={PACK,VERSION,HOME_DELTA,FORMATIONS:ACTION_SHAPES,actionPackPlayers,assess,publicAssessment,
 engineTeam,selectionDropOff,match,runCompetition,normalizeStyle};

// Run a complete Action season in a separate Node worker when requested by
// the server. This keeps Socket.IO responsive during CPU-heavy simulation.
// The private engine, rules, player attributes and first-match audit stay
// server-side; no new public endpoints or files are introduced.
const {isMainThread,parentPort,workerData}=require('node:worker_threads');
if(!isMainThread&&workerData?.premDraftTask==='action-season'){
  try{
    const result=runCompetition(workerData.managers,{official:!!workerData.official,onProgress:completed=>parentPort.postMessage({type:'progress',completed})});
    parentPort.postMessage({ok:true,result});
  }catch(error){
    parentPort.postMessage({ok:false,error:String(error?.message||error)});
  }
}
