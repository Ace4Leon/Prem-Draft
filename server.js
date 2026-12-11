const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const crypto = require('crypto');
let PgPool=null;
try{({Pool:PgPool}=require('pg'));}catch{}
const { PACKS, PLAYER_DB } = require('./data/players');
const { ALL_TIME_PREM_V15_POSITIONS, V14_CHAOS_PACKS_BY_ID, V14_MASTER_MAX_ID } = require('./data/allTimePremV15');
const { assessLineup, publicAssessment, simulateCompetition, positionalFit } = require('./data/allTimePremSimulation');
const MATCH = require('./data/matchBeta');
const ACTION = require('./data/actionBeta');
const { Worker } = require('node:worker_threads');
const { gamesPerTeam } = require('./data/balancedSeason');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const STARTING_BUDGET = 100;
const START_TIMER = 15;
const RESET_TIMER = 10;
const NOMINATION_TIMER = 20;
const BLIND_TIE_TIMER = 10;
const PRIORITY_TIE_TIMER = 10;
const MIN_BID = 1;
const RECONNECT_GRACE_MS = 2 * 60 * 1000;
const DEFAULT_PACK = 'all_time_prem';
const DEFAULT_MODE = 'freeform';

const HISTORY_DB_URL = process.env.DATABASE_URL || '';
const ADMIN_CODE = String(process.env.ADMIN_CODE || '').trim();
let historyPool=null;
let historyDbReady=false;
let historyDbInitPromise=null;

function newProfileId(){ return `p_${crypto.randomBytes(8).toString('hex')}`; }
function newCompetitionId(){ return `c_${crypto.randomBytes(10).toString('hex')}`; }
function recoveryPrefix(name){
  const raw=String(name||'MANAGER').toUpperCase().replace(/[^A-Z0-9]/g,'');
  return (raw.slice(0,3)+'XXX').slice(0,3);
}
async function initHistoryDb(){
  if(historyDbInitPromise)return historyDbInitPromise;
  historyDbInitPromise=(async()=>{
    if(!HISTORY_DB_URL||!PgPool){console.log('Prem Draft history database not configured; permanent records disabled.');return false;}
    try{
      historyPool=new PgPool({connectionString:HISTORY_DB_URL,max:3,idleTimeoutMillis:30000});
      historyPool.on?.('error',err=>console.error('Prem Draft history pool error:',err.message));
      await historyPool.query(`CREATE TABLE IF NOT EXISTS prem_draft_profiles (
        profile_id TEXT PRIMARY KEY,
        recovery_code TEXT UNIQUE NOT NULL,
        default_name TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
      await historyPool.query(`CREATE TABLE IF NOT EXISTS prem_draft_competitions (
        competition_id TEXT PRIMARY KEY,
        completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        room_code TEXT,
        mode TEXT NOT NULL,
        pack TEXT NOT NULL,
        rivalry_key TEXT NOT NULL,
        participant_profile_ids JSONB NOT NULL,
        data JSONB NOT NULL,
        excluded BOOLEAN NOT NULL DEFAULT FALSE,
        excluded_at TIMESTAMPTZ
      )`);
      await historyPool.query(`CREATE TABLE IF NOT EXISTS prem_draft_profile_aliases (
        alias_code TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL REFERENCES prem_draft_profiles(profile_id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
      await historyPool.query('ALTER TABLE prem_draft_competitions ADD COLUMN IF NOT EXISTS excluded BOOLEAN NOT NULL DEFAULT FALSE');
      await historyPool.query('ALTER TABLE prem_draft_competitions ADD COLUMN IF NOT EXISTS excluded_at TIMESTAMPTZ');
      await historyPool.query('CREATE INDEX IF NOT EXISTS prem_draft_competitions_rivalry_idx ON prem_draft_competitions (rivalry_key)');
      await historyPool.query('CREATE INDEX IF NOT EXISTS prem_draft_competitions_completed_idx ON prem_draft_competitions (completed_at DESC)');
      historyDbReady=true;
      console.log('Prem Draft permanent history database ready.');
      return true;
    }catch(err){
      console.error('Prem Draft history database unavailable:',err.message);
      historyDbReady=false;
      return false;
    }
  })();
  return historyDbInitPromise;
}
initHistoryDb();

// Action Beta has independent schema initialization: a Beta-specific database
// error must never disable the existing Official Records database.
let actionDbReady=false;
async function initActionDb(){
 if(!await initHistoryDb())return false;
 if(actionDbReady)return true;
 try{
  // Fully isolated Action Beta history; never unioned into Official Records.
  await historyPool.query(`CREATE TABLE IF NOT EXISTS prem_draft_action_beta_competitions (
    competition_id TEXT PRIMARY KEY,
    completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    room_code TEXT,
    mode TEXT NOT NULL,
    engine_version TEXT NOT NULL,
    rating_model_version TEXT NOT NULL,
    participant_profile_ids JSONB NOT NULL,
    data JSONB NOT NULL,
    private_fixture_seeds JSONB NOT NULL DEFAULT '[]'::jsonb
  )`);
  await historyPool.query("ALTER TABLE prem_draft_action_beta_competitions ADD COLUMN IF NOT EXISTS private_fixture_seeds JSONB NOT NULL DEFAULT '[]'::jsonb");
  await historyPool.query('CREATE INDEX IF NOT EXISTS prem_draft_action_beta_completed_idx ON prem_draft_action_beta_competitions (completed_at DESC)');
  actionDbReady=true;
  return true;
 }catch(err){
  console.error('Action Beta Records schema unavailable:',err.message);
  return false;
 }
}

function cleanRecoveryCode(code){return String(code||'').trim().toUpperCase().replace(/\s+/g,'');}
function profilePublic(row){
  if(!row)return null;
  return {profileId:row.profile_id,recoveryCode:row.recovery_code,defaultName:row.default_name};
}
async function profileByCode(code){
  if(!await initHistoryDb())return null;
  const c=cleanRecoveryCode(code);if(!c)return null;
  let {rows}=await historyPool.query('SELECT profile_id,recovery_code,default_name FROM prem_draft_profiles WHERE recovery_code=$1',[c]);
  if(rows[0])return rows[0];
  ({rows}=await historyPool.query(`SELECT p.profile_id,p.recovery_code,p.default_name
    FROM prem_draft_profile_aliases a JOIN prem_draft_profiles p ON p.profile_id=a.profile_id
    WHERE a.alias_code=$1`,[c]));
  return rows[0]||null;
}
async function createPermanentProfile(name){
  if(!await initHistoryDb())return null;
  const defaultName=cleanName(name),prefix=recoveryPrefix(defaultName),profileId=newProfileId();
  for(let tries=0;tries<60;tries++){
    const code=`${prefix}-${100+Math.floor(Math.random()*900)}`;
    try{
      const aliasCheck=await historyPool.query('SELECT 1 FROM prem_draft_profile_aliases WHERE alias_code=$1 LIMIT 1',[code]);
      if(aliasCheck.rowCount)continue;
      const {rows}=await historyPool.query('INSERT INTO prem_draft_profiles(profile_id,recovery_code,default_name) VALUES($1,$2,$3) RETURNING profile_id,recovery_code,default_name',[profileId,code,defaultName]);
      return rows[0];
    }catch(err){if(err.code!=='23505')throw err;}
  }
  throw new Error('Could not generate a unique recovery code.');
}
async function renamePermanentProfile(code,name){
  if(!await initHistoryDb())return null;
  const profile=await profileByCode(code);if(!profile)return null;
  const defaultName=cleanName(name);
  const {rows}=await historyPool.query('UPDATE prem_draft_profiles SET default_name=$2,updated_at=NOW() WHERE profile_id=$1 RETURNING profile_id,recovery_code,default_name',[profile.profile_id,defaultName]);
  return rows[0]||null;
}

// Records helpers are deliberately separate from the public player-assessment API.
function draftSizeOf(c){return (c.data?.participants||c.participant_profile_ids||[]).length;}
function matchDraftSize(c,sizes){
  if(!Array.isArray(sizes))return true;
  return sizes.includes(String(draftSizeOf(c))) || (draftSizeOf(c)>=5&&sizes.includes('5+'));
}
function historicalTopRatingCredits(comp){
  const participants=(comp.data?.participants||[]).filter(p=>p.profileId);
  const values=participants.map(p=>({id:p.profileId,value:Number(p.teamOverallPrecise??p.teamRating?.overall)})).filter(p=>Number.isFinite(p.value));
  if(!values.length)return new Map();
  const max=Math.max(...values.map(p=>p.value));
  // Historical integer ties share credit. New games use unrounded values.
  const winners=values.filter(p=>Math.abs(p.value-max)<1e-9);
  return new Map(winners.map(p=>[p.id,1/winners.length]));
}
function emptySplit(){return {p:0,w:0,d:0,l:0,gf:0,ga:0,pts:0,winPct:0,ppg:0,gfPerGame:0,gaPerGame:0};}
function addSplit(split,scored,conceded){
  split.p++;split.gf+=scored;split.ga+=conceded;
  if(scored>conceded){split.w++;split.pts+=3;}else if(scored<conceded){split.l++;}else{split.d++;split.pts++;}
}
function finaliseSplit(s){s.winPct=s.p?100*s.w/s.p:0;s.drawPct=s.p?100*s.d/s.p:0;s.lossPct=s.p?100*s.l/s.p:0;s.ppg=s.p?s.pts/s.p:0;s.gfPerGame=s.p?s.gf/s.p:0;s.gaPerGame=s.p?s.ga/s.p:0;return s;}
function profileVenueSplits(comps,profileId,opponentId=null){
  const home=emptySplit(),away=emptySplit();
  for(const c of comps)for(const m of c.data?.matches||[]){
    if(m.homeProfileId===profileId&&(!opponentId||m.awayProfileId===opponentId))addSplit(home,Number(m.homeGoals)||0,Number(m.awayGoals)||0);
    if(m.awayProfileId===profileId&&(!opponentId||m.homeProfileId===opponentId))addSplit(away,Number(m.awayGoals)||0,Number(m.homeGoals)||0);
  }
  return {home:finaliseSplit(home),away:finaliseSplit(away)};
}
function safeHistoricalDetail(d){
  // Never send the precise rating used to rank teams through historical endpoints.
  for(const p of d.participants||[])delete p.teamOverallPrecise;
  return d;
}

function blankCareer(profileId,name){return {profileId,name,drafts:0,titles:0,p:0,w:0,d:0,l:0,gf:0,ga:0,gd:0,pts:0,ppg:0,topRatedCredit:0,topRatedTitleCredit:0};}
function aggregateHistoryCompetitions(comps,nameMap,sortMode='titles'){
  const rows=new Map();
  const ensure=(id,fallback='Manager')=>{
    if(!rows.has(id))rows.set(id,blankCareer(id,nameMap.get(id)||fallback));
    return rows.get(id);
  };
  for(const comp of comps){
    const d=comp.data||{};
    for(const p of d.participants||[])ensure(p.profileId,p.displayName).drafts++;
    if(d.championProfileId)ensure(d.championProfileId).titles++;
    for(const [id,credit] of historicalTopRatingCredits(comp)){
      const r=ensure(id);r.topRatedCredit+=credit;
      if(d.championProfileId===id)r.topRatedTitleCredit+=credit;
    }
    for(const m of d.matches||[]){
      const h=ensure(m.homeProfileId,m.homeName),a=ensure(m.awayProfileId,m.awayName);if(!h||!a)continue;
      h.p++;a.p++;h.gf+=m.homeGoals;h.ga+=m.awayGoals;a.gf+=m.awayGoals;a.ga+=m.homeGoals;
      if(m.homeGoals>m.awayGoals){h.w++;a.l++;h.pts+=3;}else if(m.homeGoals<m.awayGoals){a.w++;h.l++;a.pts+=3;}else{h.d++;a.d++;h.pts++;a.pts++;}
    }
  }
  for(const r of rows.values()){
    r.gd=r.gf-r.ga;r.ppg=r.p?r.pts/r.p:0;
    r.titlePercentage=r.drafts?100*r.titles/r.drafts:0;
    r.highestRatedPercentage=r.drafts?100*r.topRatedCredit/r.drafts:0;
    r.topRatedConversionPercentage=r.topRatedCredit?100*r.topRatedTitleCredit/r.topRatedCredit:0;
    r.winPercentage=r.p?100*r.w/r.p:0;r.drawPercentage=r.p?100*r.d/r.p:0;r.lossPercentage=r.p?100*r.l/r.p:0;
    r.goalsForPerGame=r.p?r.gf/r.p:0;r.goalsAgainstPerGame=r.p?r.ga/r.p:0;r.gdPerGame=r.p?r.gd/r.p:0;
  }
  const out=[...rows.values()];
  if(sortMode==='ppg')return out.sort((a,b)=>b.ppg-a.ppg||b.titles-a.titles||b.gd-a.gd||b.pts-a.pts||b.gf-a.gf||a.name.localeCompare(b.name));
  return out.sort((a,b)=>b.titles-a.titles||b.pts-a.pts||b.gd-a.gd||b.gf-a.gf||a.name.localeCompare(b.name));
}
function publicCareer(r){
  return {profileId:r.profileId,name:r.name,ppg:r.ppg,titlePercentage:r.titlePercentage,
    highestRatedPercentage:r.highestRatedPercentage,topRatedConversionPercentage:r.topRatedConversionPercentage,
    winPercentage:r.winPercentage,drawPercentage:r.drawPercentage,lossPercentage:r.lossPercentage,
    goalsForPerGame:r.goalsForPerGame,goalsAgainstPerGame:r.goalsAgainstPerGame,gdPerGame:r.gdPerGame};
}
async function loadHistoryDataset(){
  if(!await initHistoryDb())return null;
  const [profilesRes,compsRes]=await Promise.all([
    historyPool.query('SELECT profile_id,default_name FROM prem_draft_profiles'),
    historyPool.query('SELECT competition_id,completed_at,mode,pack,rivalry_key,participant_profile_ids,data FROM prem_draft_competitions WHERE excluded=FALSE ORDER BY completed_at DESC')
  ]);
  const nameMap=new Map(profilesRes.rows.map(r=>[r.profile_id,r.default_name]));
  return {nameMap,competitions:compsRes.rows};
}
function rivalryGroupsFromDataset(dataset){
  const groups=new Map();
  for(const c of dataset.competitions){
    const ids=Array.isArray(c.participant_profile_ids)?c.participant_profile_ids:(c.data?.participants||[]).map(p=>p.profileId).sort();
    if(!ids?.length)continue;
    if(!groups.has(c.rivalry_key))groups.set(c.rivalry_key,{key:c.rivalry_key,profileIds:ids,drafts:0,lastPlayed:c.completed_at,modes:new Set(),packs:new Set()});
    const g=groups.get(c.rivalry_key);g.drafts++;g.modes.add(c.mode);g.packs.add(c.pack);if(new Date(c.completed_at)>new Date(g.lastPlayed))g.lastPlayed=c.completed_at;
  }
  return [...groups.values()].map(g=>({
    key:g.key,profileIds:g.profileIds,names:g.profileIds.map(id=>dataset.nameMap.get(id)||'Manager').sort((a,b)=>a.localeCompare(b)),drafts:g.drafts,lastPlayed:g.lastPlayed,
    modes:[...g.modes],packs:[...g.packs]
  })).sort((a,b)=>b.drafts-a.drafts||new Date(b.lastPlayed)-new Date(a.lastPlayed));
}
async function recordsSummaryPayload(){
  const dataset=await loadHistoryDataset();if(!dataset)return null;
  return {allTime:aggregateHistoryCompetitions(dataset.competitions,dataset.nameMap,'ppg').map(publicCareer),groups:rivalryGroupsFromDataset(dataset),profiles:[...dataset.nameMap.entries()].map(([profileId,name])=>({profileId,name})).sort((a,b)=>a.name.localeCompare(b.name))};
}
async function allRecordsPayload(modes,packs,managerIds=null,requireAll=false,sizes=null){
  const dataset=await loadHistoryDataset();if(!dataset)return null;
  const allowedModes=new Set(Array.isArray(modes)?modes.filter(x=>MODE_LABELS[x]):Object.keys(MODE_LABELS));
  const allowedPacks=new Set(Array.isArray(packs)?packs.filter(x=>x==='chaos'||Object.prototype.hasOwnProperty.call(PACKS,x)):[...Object.keys(PACKS),'chaos']);
  const selected=new Set(Array.isArray(managerIds)?managerIds.filter(id=>dataset.nameMap.has(id)):[]);
  const filtered=dataset.competitions.filter(c=>{
    if(!allowedModes.has(c.mode)||!allowedPacks.has(c.pack)||!matchDraftSize(c,sizes))return false;
    if(!selected.size)return true;
    const ids=Array.isArray(c.participant_profile_ids)?c.participant_profile_ids:(c.data?.participants||[]).map(p=>p.profileId);
    return ids.length>0&&ids.every(id=>selected.has(id))&&(!requireAll||[...selected].every(id=>ids.includes(id)));
  });
  const drafts=filtered.map(c=>{
    const d=c.data||{},participants=[...(d.participants||[])].sort((a,b)=>(a.rank||999)-(b.rank||999));
    const names=participants.map(p=>({profileId:p.profileId,name:dataset.nameMap.get(p.profileId)||p.displayName||'Manager',rank:p.rank||null}));
    const champion=names.find(p=>p.profileId===d.championProfileId)||names.find(p=>p.rank===1);
    return {competitionId:c.competition_id,completedAt:c.completed_at,mode:c.mode,pack:c.pack,champion:champion?.name||'—',participants:names};
  });
  return {
    table:aggregateHistoryCompetitions(filtered,dataset.nameMap,'ppg').map(publicCareer),
    matchingDrafts:filtered.length,
    matchingMatches:filtered.reduce((n,c)=>n+(c.data?.matches?.length||0),0),
    drafts
  };
}
// v13: all Records queries read historical snapshots; none mutate the database.
function filteredHistoryCompetitions(dataset,modes,packs,sizes=null){
  const allowedModes=new Set(Array.isArray(modes)?modes.filter(x=>MODE_LABELS[x]):Object.keys(MODE_LABELS));
  const allowedPacks=new Set(Array.isArray(packs)?packs.filter(x=>x==='chaos'||Object.hasOwn(PACKS,x)):[...Object.keys(PACKS),'chaos']);
  return dataset.competitions.filter(c=>allowedModes.has(c.mode)&&allowedPacks.has(c.pack)&&matchDraftSize(c,sizes));
}
function directH2H(comps,one,two){
  const result={one,two,w:0,d:0,l:0,gf:0,ga:0,meetings:0,sharedDrafts:0,winPercentage:0};
  for(const comp of comps){
    const ids=Array.isArray(comp.participant_profile_ids)?comp.participant_profile_ids:(comp.data?.participants||[]).map(p=>p.profileId);
    if(!ids.includes(one)||!ids.includes(two))continue;
    result.sharedDrafts++;
    for(const m of comp.data?.matches||[]){
      if(!((m.homeProfileId===one&&m.awayProfileId===two)||(m.homeProfileId===two&&m.awayProfileId===one)))continue;
      const home=m.homeProfileId===one;
      const scored=Number(home?m.homeGoals:m.awayGoals),conceded=Number(home?m.awayGoals:m.homeGoals);
      if(!Number.isFinite(scored)||!Number.isFinite(conceded))continue;
      result.meetings++;result.gf+=scored;result.ga+=conceded;
      if(scored>conceded)result.w++;else if(scored<conceded)result.l++;else result.d++;
    }
  }
  result.winPercentage=result.meetings?100*result.w/result.meetings:0;
  return result;
}
async function recordsH2HPayload(one,two,modes,packs,sizes=null){
  const dataset=await loadHistoryDataset();if(!dataset)return null;
  if(!one||!two||one===two||!dataset.nameMap.has(one)||!dataset.nameMap.has(two))throw new Error('Select two different existing managers.');
  const comps=filteredHistoryCompetitions(dataset,modes,packs,sizes);
  const h2h=directH2H(comps,one,two);
  return {...h2h,...profileVenueSplits(comps,one,two),ppg:h2h.meetings?(h2h.w*3+h2h.d)/h2h.meetings:0,
    goalsForPerGame:h2h.meetings?h2h.gf/h2h.meetings:0,goalsAgainstPerGame:h2h.meetings?h2h.ga/h2h.meetings:0,
    oneName:dataset.nameMap.get(one),twoName:dataset.nameMap.get(two)};
}
async function recordsManagerProfilePayload(profileId,modes,packs,sizes=null){
  const dataset=await loadHistoryDataset();if(!dataset)return null;
  if(!dataset.nameMap.has(profileId))throw new Error('Manager not found.');
  const filtered=filteredHistoryCompetitions(dataset,modes,packs,sizes);
  const comps=filtered.filter(c=>(c.data?.participants||[]).some(p=>p.profileId===profileId));
  const career=aggregateHistoryCompetitions(comps,dataset.nameMap,'ppg').find(x=>x.profileId===profileId)||blankCareer(profileId,dataset.nameMap.get(profileId));
  const perPlayer=new Map(),seasons=[];
  for(const c of comps){
    const d=c.data||{},own=d.participants.find(p=>p.profileId===profileId);
    if(!own)continue;
    const squad=new Map();
    for(const p of own.squad||[]){
      const key=JSON.stringify([c.pack,p.name]),prev=perPlayer.get(key)||{pack:c.pack,name:p.name,drafts:0,totalSpend:0,highestSpend:0,goals:0,assists:0,appearances:0,cleanSheets:0,saves:0};
      const price=Number(p.price)||0;prev.drafts++;prev.totalSpend+=price;prev.highestSpend=Math.max(prev.highestSpend,price);perPlayer.set(key,prev);
      squad.set(p.name,prev);
    }
    for(const st of d.playerStats||[]){
      if(st.profileId!==profileId && st.managerId!==own.managerId)continue;
      const p=squad.get(st.player);if(!p)continue;
      p.goals+=Number(st.goals)||0;p.assists+=Number(st.assists)||0;p.appearances+=Number(st.apps)||0;
      p.cleanSheets+=Number(st.cleanSheets)||0;p.saves+=Number(st.saves)||0;
    }
    const table=(d.finalTable||[]).find(r=>r.profileId===profileId||r.id===own.managerId);
    seasons.push({competitionId:c.competition_id,completedAt:c.completed_at,pack:c.pack,mode:c.mode,rank:own.rank,
      teamRating:Number(own.teamRating?.overall)||0,points:Number(table?.points??table?.pts)||0,gd:Number(table?.gd)||0});
  }
  const players=[...perPlayer.values()].map(p=>({...p,averageSpend:p.drafts?p.totalSpend/p.drafts:0}));
  const rivals=[...new Set(comps.flatMap(c=>(c.data?.participants||[]).map(p=>p.profileId)))].filter(id=>id!==profileId).map(id=>{
    const d=directH2H(comps,profileId,id);return {...d,name:dataset.nameMap.get(id)||'Manager'};
  }).filter(r=>r.meetings).sort((a,b)=>b.meetings-a.meetings||b.w-a.w);
  seasons.sort((a,b)=>b.teamRating-a.teamRating||new Date(b.completedAt)-new Date(a.completedAt));
  return {profileId,name:dataset.nameMap.get(profileId),career:publicCareer(career),venue:profileVenueSplits(comps,profileId),
    players:players.sort((a,b)=>b.drafts-a.drafts||a.name.localeCompare(b.name)),bestSeasons:seasons,rivals};
}


// Player statistics come from finished official competitions, never from player profile ratings.
async function recordsFootballersPayload(modes,packs,sizes=null){
  const dataset=await loadHistoryDataset();if(!dataset)return null;
  const comps=filteredHistoryCompetitions(dataset,modes,packs,sizes);
  const rows=new Map();
  for(const c of comps){
    const d=c.data||{};
    for(const participant of d.participants||[]){
      const stats=(d.playerStats||[]).filter(st=>st.profileId===participant.profileId || (!st.profileId&&st.managerId===participant.managerId));
      for(const player of participant.squad||[]){
        const key=JSON.stringify([c.pack,player.id??player.name]);
        if(!rows.has(key))rows.set(key,{key,pack:c.pack,name:player.name,position:player.positions?.[0]||'',drafted:0,
          appearances:0,goals:0,assists:0,cleanSheets:0,saves:0,ratingWeighted:0,ratingApps:0,spend:0,
          highestPrice:0,highestBuyer:null,owners:{},titles:0});
        const r=rows.get(key),price=Number(player.price)||0;
        r.drafted++;r.spend+=price;
        if(price>r.highestPrice){r.highestPrice=price;r.highestBuyer=dataset.nameMap.get(participant.profileId)||participant.displayName;}
        const ownerId=participant.profileId;
        if(!r.owners[ownerId])r.owners[ownerId]={profileId:ownerId,name:dataset.nameMap.get(ownerId)||participant.displayName,
          drafted:0,spend:0,goals:0,assists:0,appearances:0};
        const o=r.owners[ownerId];o.drafted++;o.spend+=price;
        if(d.championProfileId===ownerId)r.titles++;
        const st=stats.find(x=>(x.playerId!=null&&player.id!=null&&String(x.playerId)===String(player.id))||x.player===player.name);
        if(!st)continue;
        const apps=Number(st.apps)||0;
        r.appearances+=apps;r.goals+=Number(st.goals)||0;r.assists+=Number(st.assists)||0;
        r.saves+=Number(st.saves)||0;r.cleanSheets+=Number(st.cleanSheets)||0;
        if(Number.isFinite(Number(st.avgRating))&&apps){r.ratingWeighted+=Number(st.avgRating)*apps;r.ratingApps+=apps;}
        o.appearances+=apps;o.goals+=Number(st.goals)||0;o.assists+=Number(st.assists)||0;
      }
    }
  }
  return {players:[...rows.values()].map(r=>{
    const owners=Object.values(r.owners).sort((a,b)=>b.drafted-a.drafted||b.spend-a.spend||a.name.localeCompare(b.name));
    const {ratingWeighted,ratingApps,owners:rawOwners,...safe}=r;
    return {...safe,avgPrice:r.drafted?r.spend/r.drafted:0,avgRating:ratingApps?ratingWeighted/ratingApps:0,
      goalsPerGame:r.appearances?r.goals/r.appearances:0,assistsPerGame:r.appearances?r.assists/r.appearances:0,
      mostFrequentOwner:owners[0]||null,highestLifetimeSpender:[...owners].sort((a,b)=>b.spend-a.spend)[0]||null,owners};
  })};
}

async function rivalryPayload(key,modes,packs,sizes=null){
  const dataset=await loadHistoryDataset();if(!dataset)return null;
  const allowedModes=new Set(Array.isArray(modes)?modes.filter(x=>MODE_LABELS[x]):Object.keys(MODE_LABELS));
  const allowedPacks=new Set(Array.isArray(packs)?packs.filter(x=>x==='chaos'||Object.prototype.hasOwnProperty.call(PACKS,x)):[...Object.keys(PACKS),'chaos']);
  const all=dataset.competitions.filter(c=>c.rivalry_key===key);
  const filtered=all.filter(c=>allowedModes.has(c.mode)&&allowedPacks.has(c.pack)&&matchDraftSize(c,sizes));
  const profileIds=all[0]?(Array.isArray(all[0].participant_profile_ids)?all[0].participant_profile_ids:(all[0].data?.participants||[]).map(p=>p.profileId).sort()):[];
  const drafts=filtered.map(c=>{
    const d=c.data||{},participants=[...(d.participants||[])].sort((a,b)=>(a.rank||999)-(b.rank||999));
    const names=participants.map(p=>({profileId:p.profileId,name:dataset.nameMap.get(p.profileId)||p.displayName||'Manager',rank:p.rank||null}));
    const champion=names.find(p=>p.profileId===d.championProfileId)||names.find(p=>p.rank===1);
    return {competitionId:c.competition_id,completedAt:c.completed_at,mode:c.mode,pack:c.pack,champion:champion?.name||'—',participants:names};
  });
  return {
    key,profileIds,names:profileIds.map(id=>dataset.nameMap.get(id)||'Manager').sort((a,b)=>a.localeCompare(b)),
    table:aggregateHistoryCompetitions(filtered,dataset.nameMap).map(publicCareer),matchingDrafts:filtered.length,
    matchingMatches:filtered.reduce((n,c)=>n+(c.data?.matches?.length||0),0),drafts
  };
}
function adminCodeMatches(input){
  if(!ADMIN_CODE)return false;
  const a=Buffer.from(String(input||'')),b=Buffer.from(ADMIN_CODE);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
async function adminCompetitionList(){
  if(!await initHistoryDb())return null;
  const {rows}=await historyPool.query('SELECT competition_id,completed_at,mode,pack,excluded,data FROM prem_draft_competitions ORDER BY completed_at DESC LIMIT 500');
  return rows.map(r=>{
    const d=r.data||{},participants=Array.isArray(d.participants)?d.participants:[];
    const champion=participants.find(p=>p.profileId&&p.profileId===d.championProfileId)||participants.find(p=>p.rank===1);
    return {
      competitionId:r.competition_id,
      completedAt:r.completed_at,
      mode:r.mode,
      pack:r.pack,
      simulationEngine:d.simulationEngine||'classic',
      excluded:!!r.excluded,
      managers:participants.map(p=>p.displayName||'Manager'),
      champion:champion?.displayName||'—'
    };
  });
}

async function competitionDetailPayload(competitionId){
  if(!await initHistoryDb())return null;
  const {rows}=await historyPool.query(`SELECT competition_id,completed_at,mode,pack,data
    FROM prem_draft_competitions WHERE competition_id=$1 AND excluded=FALSE LIMIT 1`,[String(competitionId||'')]);
  if(!rows[0])return null;
  const r=rows[0],d=JSON.parse(JSON.stringify(r.data||{}));
  const profileIds=[...new Set((d.participants||[]).map(p=>p.profileId).filter(Boolean))];
  let nameMap=new Map();
  if(profileIds.length){
    const names=await historyPool.query('SELECT profile_id,default_name FROM prem_draft_profiles WHERE profile_id=ANY($1::text[])',[profileIds]);
    nameMap=new Map(names.rows.map(x=>[x.profile_id,x.default_name]));
  }
  const managerNames=new Map();
  safeHistoricalDetail(d);
  for(const p of d.participants||[]){
    const current=nameMap.get(p.profileId)||p.displayName||'Manager';p.displayName=current;if(p.managerId)managerNames.set(p.managerId,current);
  }
  for(const row of d.finalTable||[])row.name=nameMap.get(row.profileId)||managerNames.get(row.id)||row.name;
  for(const st of d.playerStats||[])st.managerName=nameMap.get(st.profileId)||managerNames.get(st.managerId)||st.managerName;
  for(const m of [...(d.matches||[]),...(d.playoffs||[])]){
    m.homeName=nameMap.get(m.homeProfileId)||m.homeName;m.awayName=nameMap.get(m.awayProfileId)||m.awayName;
  }
  for(const p of d.teamOfSeason?.players||[])p.managerName=managerNames.get(p.managerId)||p.managerName;
  for(const h of d.draftHistory||[])h.winnerName=managerNames.get(h.winnerId)||h.winnerName;
  return {competitionId:r.competition_id,completedAt:r.completed_at,mode:r.mode,pack:r.pack,data:d};
}
async function adminProfileList(){
  if(!await initHistoryDb())return null;
  const [profilesRes,aliasesRes,compsRes]=await Promise.all([
    historyPool.query('SELECT profile_id,recovery_code,default_name,created_at,updated_at FROM prem_draft_profiles ORDER BY LOWER(default_name),created_at'),
    historyPool.query('SELECT alias_code,profile_id FROM prem_draft_profile_aliases ORDER BY alias_code'),
    historyPool.query('SELECT completed_at,participant_profile_ids FROM prem_draft_competitions')
  ]);
  const aliases=new Map();
  for(const a of aliasesRes.rows){if(!aliases.has(a.profile_id))aliases.set(a.profile_id,[]);aliases.get(a.profile_id).push(a.alias_code);}
  const usage=new Map();
  for(const c of compsRes.rows){
    const ids=Array.isArray(c.participant_profile_ids)?c.participant_profile_ids:[];
    for(const id of ids){
      if(!usage.has(id))usage.set(id,{drafts:0,lastPlayed:null});
      const u=usage.get(id);u.drafts++;if(!u.lastPlayed||new Date(c.completed_at)>new Date(u.lastPlayed))u.lastPlayed=c.completed_at;
    }
  }
  return profilesRes.rows.map(r=>({
    profileId:r.profile_id,recoveryCode:r.recovery_code,defaultName:r.default_name,
    aliases:aliases.get(r.profile_id)||[],drafts:usage.get(r.profile_id)?.drafts||0,lastPlayed:usage.get(r.profile_id)?.lastPlayed||null
  }));
}
function replaceProfileIdDeep(value,fromId,toId){
  if(value===fromId)return toId;
  if(Array.isArray(value))return value.map(v=>replaceProfileIdDeep(v,fromId,toId));
  if(value&&typeof value==='object'){
    const out={};for(const [k,v] of Object.entries(value))out[k]=replaceProfileIdDeep(v,fromId,toId);return out;
  }
  return value;
}
async function adminMergeProfiles(survivorId,duplicateId){
  if(!await initHistoryDb())return {ok:false,error:'Permanent Records are not connected.'};
  survivorId=String(survivorId||'');duplicateId=String(duplicateId||'');
  if(!survivorId||!duplicateId||survivorId===duplicateId)return {ok:false,error:'Choose two different profiles.'};
  // Beta schema is optional. Even if it cannot initialize, do not break
  // historical Official Records administration.
  const canMergeActionRecords=await initActionDb();
  const client=await historyPool.connect();
  try{
    await client.query('BEGIN');
    const {rows:profiles}=await client.query('SELECT profile_id,recovery_code,default_name FROM prem_draft_profiles WHERE profile_id=ANY($1::text[]) FOR UPDATE',[[survivorId,duplicateId]]);
    const survivor=profiles.find(p=>p.profile_id===survivorId),duplicate=profiles.find(p=>p.profile_id===duplicateId);
    if(!survivor||!duplicate){await client.query('ROLLBACK');return {ok:false,error:'One of those profiles no longer exists.'};}
    const {rows:allComps}=await client.query('SELECT competition_id,completed_at,participant_profile_ids,data FROM prem_draft_competitions FOR UPDATE');
    const actionComps=canMergeActionRecords?(await client.query('SELECT competition_id,completed_at,participant_profile_ids,data FROM prem_draft_action_beta_competitions FOR UPDATE')).rows:[];
    const conflicts=allComps.filter(c=>{
      const ids=Array.isArray(c.participant_profile_ids)?c.participant_profile_ids:[];
      return ids.includes(survivorId)&&ids.includes(duplicateId);
    });
    const actionConflicts=actionComps.filter(c=>Array.isArray(c.participant_profile_ids)&&c.participant_profile_ids.includes(survivorId)&&c.participant_profile_ids.includes(duplicateId));
    if(conflicts.length||actionConflicts.length){
      await client.query('ROLLBACK');
      return {ok:false,conflict:true,error:'These profiles appeared together in an official draft, so they cannot be merged safely.',conflicts:[...conflicts,...actionConflicts].slice(0,10).map(c=>({competitionId:c.competition_id,completedAt:c.completed_at}))};
    }
    const affected=allComps.filter(c=>(Array.isArray(c.participant_profile_ids)?c.participant_profile_ids:[]).includes(duplicateId));
    for(const c of affected){
      const ids=(Array.isArray(c.participant_profile_ids)?c.participant_profile_ids:[]).map(id=>id===duplicateId?survivorId:id);
      const unique=[...new Set(ids)].sort();
      const data=replaceProfileIdDeep(c.data||{},duplicateId,survivorId);
      await client.query('UPDATE prem_draft_competitions SET participant_profile_ids=$2::jsonb,rivalry_key=$3,data=$4::jsonb WHERE competition_id=$1',
        [c.competition_id,JSON.stringify(unique),unique.join('|'),JSON.stringify(data)]);
    }
    for(const c of actionComps.filter(c=>Array.isArray(c.participant_profile_ids)&&c.participant_profile_ids.includes(duplicateId))){
      const ids=[...new Set(c.participant_profile_ids.map(id=>id===duplicateId?survivorId:id))].sort();
      const data=replaceProfileIdDeep(c.data||{},duplicateId,survivorId);
      await client.query('UPDATE prem_draft_action_beta_competitions SET participant_profile_ids=$2::jsonb,data=$3::jsonb WHERE competition_id=$1',
        [c.competition_id,JSON.stringify(ids),JSON.stringify(data)]);
    }
    await client.query('UPDATE prem_draft_profile_aliases SET profile_id=$1 WHERE profile_id=$2',[survivorId,duplicateId]);
    await client.query('DELETE FROM prem_draft_profiles WHERE profile_id=$1',[duplicateId]);
    await client.query(`INSERT INTO prem_draft_profile_aliases(alias_code,profile_id) VALUES($1,$2)
      ON CONFLICT(alias_code) DO UPDATE SET profile_id=EXCLUDED.profile_id`,[duplicate.recovery_code,survivorId]);
    await client.query('COMMIT');
    return {ok:true,survivor:profilePublic(survivor),mergedCode:duplicate.recovery_code,affectedDrafts:affected.length};
  }catch(err){
    try{await client.query('ROLLBACK');}catch{}
    console.error('Profile merge failed:',err.message);
    return {ok:false,error:'Could not merge those profiles.'};
  }finally{client.release();}
}

function historyCompetitionPayload(room,simulation){
  const managers=[...room.managers.values()];
  const managerMap=new Map(managers.map(m=>[m.id,m]));
  const rankByManager=new Map((simulation.table||[]).map((r,i)=>[r.id,i+1]));
  const toProfile=id=>managerMap.get(id)?.profileId||null;
  const participants=managers.map(m=>({
    profileId:m.profileId,displayName:m.name,managerId:m.id,color:m.color||null,rank:rankByManager.get(m.id)||null,
    formation:isFreeformLike(room.mode)?m.finalFormation:m.formation,budget:m.budget,
    teamRating:room.teamAssessments?.get(m.id)?publicAssessment(room.teamAssessments.get(m.id)):null,
    teamOverallPrecise:room.teamAssessments?.get(m.id)?.overall??null,
    squad:m.squad.map(publicPlayer),lineup:Array.isArray(m.lineup)?[...m.lineup]:[]
  }));
  const matches=(simulation.matches||[]).map(m=>({
    homeProfileId:toProfile(m.homeId),awayProfileId:toProfile(m.awayId),homeName:m.homeName,awayName:m.awayName,
    matchNumber:m.matchNumber||null,gameweekNumber:m.gameweekNumber||null,
    homeGoals:m.homeGoals,awayGoals:m.awayGoals,homeScorers:m.homeScorers,awayScorers:m.awayScorers,
    homeShotsOnTarget:m.homeShotsOnTarget,awayShotsOnTarget:m.awayShotsOnTarget,homeSaves:m.homeSaves,awaySaves:m.awaySaves,playerOfMatch:m.playerOfMatch
  }));
  return {
    version:'v15',simulationEngine:room.simulationEngine||'classic',participants,championProfileId:toProfile(simulation.championId),matches,
    playoffs:(simulation.playoffs||[]).map(m=>({
      homeProfileId:toProfile(m.homeId),awayProfileId:toProfile(m.awayId),homeName:m.homeName,awayName:m.awayName,
      homeGoals:m.homeGoals,awayGoals:m.awayGoals,homeScorers:m.homeScorers,awayScorers:m.awayScorers,
      homeShotsOnTarget:m.homeShotsOnTarget,awayShotsOnTarget:m.awayShotsOnTarget,homeSaves:m.homeSaves,awaySaves:m.awaySaves,
      playerOfMatch:m.playerOfMatch,wentExtraTime:!!m.wentExtraTime,penalties:m.penalties||null
    })),
    finalTable:(simulation.table||[]).map((r,i)=>({...r,profileId:toProfile(r.id),rank:i+1})),
    playerStats:(simulation.playerStats||[]).map(p=>({...p,profileId:toProfile(p.managerId)})),
    teamOfSeason:simulation.teamOfSeason||null,
    draftHistory:completeDraftHistory(room)
  };
}
// Action Beta records contain only public fixture and team statistics. Never save
// first-fixture trace, original player overall or hidden ability attributes here.
function actionHistoryPayload(room,simulation){
 const managers=[...room.managers.values()],byId=new Map(managers.map(m=>[m.id,m]));
 const profile=id=>byId.get(id)?.profileId||`guest:${room.code}:${id}`;
 const rank=new Map((simulation.table||[]).map((row,i)=>[row.id,i+1]));
 const participants=managers.map(m=>({profileId:profile(m.id),managerId:m.id,
  displayName:m.name,color:m.color||null,rank:rank.get(m.id)||null,
  formation:m.finalFormation,budget:m.budget,style:m.tactics?.style||'balanced',
  teamRating:ACTION.publicAssessment(room.teamAssessments.get(m.id)),
  squad:m.squad.map(publicPlayer),lineup:Array.isArray(m.lineup)?[...m.lineup]:[]}));
 const safeMatch=m=>({homeId:m.homeId,awayId:m.awayId,homeProfileId:profile(m.homeId),awayProfileId:profile(m.awayId),
  homeName:m.homeName,awayName:m.awayName,matchNumber:m.matchNumber||null,gameweekNumber:m.gameweekNumber||null,
  homeGoals:m.homeGoals,awayGoals:m.awayGoals,homeScorers:m.homeScorers,awayScorers:m.awayScorers,
  homeShots:m.homeShots,awayShots:m.awayShots,homeShotsOnTarget:m.homeShotsOnTarget,
  awayShotsOnTarget:m.awayShotsOnTarget,homeXg:m.homeXg,awayXg:m.awayXg,
  homePossession:m.homePossession,awayPossession:m.awayPossession,homeSaves:m.homeSaves,awaySaves:m.awaySaves,
  playerOfMatch:m.playerOfMatch||null,matchDetails:m.matchDetails||null,
  ...(m.penalties?{penalties:m.penalties}:{})});
 return {schemaVersion:'action-beta-history-1',engineVersion:ACTION.VERSION,
  ratingModelVersion:'action-collective-rc1.1',homeDelta:ACTION.HOME_DELTA,
  simulationEngine:'action_beta',participants,championProfileId:profile(simulation.championId),
  finalTable:(simulation.table||[]).map((r,i)=>({...r,profileId:profile(r.id),rank:i+1})),
  matches:(simulation.matches||[]).map(safeMatch),playoffs:(simulation.playoffs||[]).map(safeMatch),
  playerStats:(simulation.playerStats||[]).map(x=>({...x,profileId:profile(x.managerId)})),
  draftHistory:completeDraftHistory(room)};
}
async function saveActionCompetition(room,simulation){
 if(room.pack!==ACTION.PACK||room.simulationEngine!=='action_beta')throw Error('Invalid Action Beta save');
 if(!await initActionDb())return {status:'unavailable',message:'Action Sim Beta Records are not connected.'};
 const id=room.officialCompetitionId||(room.officialCompetitionId=newCompetitionId());
 const payload=actionHistoryPayload(room,simulation),ids=payload.participants.map(x=>x.profileId).sort();
 try{
  await historyPool.query(`INSERT INTO prem_draft_action_beta_competitions
   (competition_id,room_code,mode,engine_version,rating_model_version,participant_profile_ids,data,private_fixture_seeds)
   VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb) ON CONFLICT (competition_id) DO NOTHING`,
   [id,room.code,room.mode,ACTION.VERSION,'action-collective-rc1.1',JSON.stringify(ids),JSON.stringify(payload),JSON.stringify(room.actionFixtureSeeds||[])]);
  return {status:'saved',message:'Action season saved to separate Action Sim Beta Records (not Official Records).'};
 }catch(e){console.error('Action Beta history save failed:',e.message);return {status:'error',message:'The season finished, but Action Beta history could not be saved.'};}
}
async function actionHistoryOverview(){
 if(!await initActionDb())return null;
 const [profiles,records]=await Promise.all([
  historyPool.query('SELECT profile_id,default_name FROM prem_draft_profiles'),
  historyPool.query('SELECT competition_id,completed_at,mode,engine_version,data FROM prem_draft_action_beta_competitions ORDER BY completed_at DESC')]);
 const names=new Map(profiles.rows.map(x=>[x.profile_id,x.default_name]));
 const managers=new Map(),players=new Map(),versus=new Map(),drafts=[];
 for(const rec of records.rows){
  const d=rec.data||{},p=d.participants||[];
  const nameFor=id=>names.get(id)||p.find(x=>x.profileId===id)?.displayName||'Manager';
  drafts.push({competitionId:rec.competition_id,completedAt:rec.completed_at,mode:rec.mode,
   champion:nameFor(d.championProfileId),participants:p.map(x=>({profileId:x.profileId,name:nameFor(x.profileId),rank:x.rank})),
   managerCount:p.length,matchCount:(d.matches||[]).length,engineVersion:rec.engine_version});
  for(const entry of p){
   const key=entry.profileId,row=managers.get(key)||{profileId:key,name:nameFor(key),drafts:0,titles:0,
    p:0,w:0,d:0,l:0,gf:0,ga:0,pts:0};
   row.drafts++;if(key===d.championProfileId)row.titles++;
   managers.set(key,row);
  }
  for(const match of d.matches||[]){
   const h=managers.get(match.homeProfileId),a=managers.get(match.awayProfileId);
   if(!h||!a)continue;
   h.p++;a.p++;h.gf+=match.homeGoals;h.ga+=match.awayGoals;a.gf+=match.awayGoals;a.ga+=match.homeGoals;
   if(match.homeGoals>match.awayGoals){h.w++;a.l++;h.pts+=3;}
   else if(match.homeGoals<match.awayGoals){a.w++;h.l++;a.pts+=3;}
   else{h.d++;a.d++;h.pts++;a.pts++;}
   const key=[match.homeProfileId,match.awayProfileId].sort().join('|');
   const head=versus.get(key)||{one:[match.homeProfileId,match.awayProfileId].sort()[0],two:[match.homeProfileId,match.awayProfileId].sort()[1],meetings:0,oneWins:0,twoWins:0,draws:0,oneGoals:0,twoGoals:0};
   head.meetings++;
   const firstHome=head.one===match.homeProfileId;head.oneGoals+=firstHome?match.homeGoals:match.awayGoals;
   head.twoGoals+=firstHome?match.awayGoals:match.homeGoals;
   if(match.homeGoals===match.awayGoals)head.draws++;
   else if((firstHome?match.homeGoals>match.awayGoals:match.awayGoals>match.homeGoals))head.oneWins++;else head.twoWins++;
   versus.set(key,head);
  }
  for(const st of d.playerStats||[]){
   const key=String(st.playerId);const row=players.get(key)||{playerId:st.playerId,name:st.player,
    apps:0,goals:0,assists:0,shots:0,xg:0,passes:0,completed:0,tackles:0,interceptions:0,saves:0};
   for(const field of ['apps','goals','assists','shots','xg','passes','completed','tackles','interceptions','saves'])row[field]+=Number(st[field])||0;
   players.set(key,row);
  }
 }
 const table=[...managers.values()].map(x=>({...x,ppg:x.p?x.pts/x.p:0,
  winPercentage:x.p?100*x.w/x.p:0,titlePercentage:x.drafts?100*x.titles/x.drafts:0,
  goalsForPerGame:x.p?x.gf/x.p:0,goalsAgainstPerGame:x.p?x.ga/x.p:0})).sort((a,b)=>b.ppg-a.ppg||b.titles-a.titles);
 const footballers=[...players.values()].map(p=>({...p,passAccuracy:p.passes?100*p.completed/p.passes:0}))
  .sort((a,b)=>b.goals-a.goals||b.assists-a.assists);
 return {table,footballers,h2h:[...versus.values()].map(x=>({...x,oneName:names.get(x.one)||managers.get(x.one)?.name||'Manager',twoName:names.get(x.two)||managers.get(x.two)?.name||'Manager'})),
  drafts,profiles:table.map(x=>({profileId:x.profileId,name:x.name})),matchingDrafts:drafts.length};
}
async function actionHistoryDetail(id){
 if(!await initActionDb())return null;
 const {rows}=await historyPool.query(`SELECT competition_id,completed_at,mode,engine_version,rating_model_version,data
  FROM prem_draft_action_beta_competitions WHERE competition_id=$1`,[String(id||'').slice(0,80)]);
 const r=rows[0];if(!r)return null;
 return {competitionId:r.competition_id,completedAt:r.completed_at,mode:r.mode,
  engineVersion:r.engine_version,ratingModelVersion:r.rating_model_version,data:r.data};
}

async function saveOfficialCompetition(room,simulation){
  if(room.pack===ACTION.PACK)return {status:'practice',message:'Action Sim Beta is excluded from permanent Records.'};
  if(room.saveToHistory===false)return {status:'practice',message:'Practice game — this official simulation was not saved to All-Time Records.'};
  if(!await initHistoryDb())return {status:'unavailable',message:'Permanent Records are not connected.'};
  const managers=[...room.managers.values()];
  if(managers.some(m=>!m.profileId))return {status:'ineligible',message:'This season was not saved because at least one manager was playing without a permanent profile.'};
  const competitionId=room.officialCompetitionId||(room.officialCompetitionId=newCompetitionId());
  const profileIds=managers.map(m=>m.profileId).sort();
  const rivalryKey=profileIds.join('|');
  const payload=historyCompetitionPayload(room,simulation);
  const client=await historyPool.connect();
  try{
    await client.query('BEGIN');
    await client.query(`INSERT INTO prem_draft_competitions(competition_id,room_code,mode,pack,rivalry_key,participant_profile_ids,data)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb) ON CONFLICT (competition_id) DO NOTHING`,
      [competitionId,room.code,room.mode,room.pack,rivalryKey,JSON.stringify(profileIds),JSON.stringify(payload)]);
    await client.query('COMMIT');
    return {status:'saved',message:'Official season saved to All-Time Records.'};
  }catch(err){
    try{await client.query('ROLLBACK');}catch{}
    console.error('Could not save Prem Draft history:',err.message);
    return {status:'error',message:'The season finished, but permanent history could not be saved.'};
  }finally{client.release();}
}

const MODE_LABELS = {
  freeform: 'Freeform Mode',
  nomination: 'Nomination Draft',
  blind: 'Blind Bid Draft',
  priority: 'Priority Bid',
  hard: 'Hard Mode (Legacy)'
};

const MANAGER_COLOURS = ['#2563eb','#f97316','#16a34a','#9333ea','#db2777','#0891b2','#ca8a04','#dc2626'];
function nextManagerColour(room){
  const used=new Set([...room.managers.values()].map(m=>m.color).filter(Boolean));
  return MANAGER_COLOURS.find(c=>!used.has(c))||MANAGER_COLOURS[room.managers.size%MANAGER_COLOURS.length];
}
const POSITION_ORDER = ['GK','LB','CB','RB','DM','CM','AM','LM','RM','LW','RW','ST'];
const FREEFORM_LIKE_MODES = new Set(['freeform','nomination','blind','priority']);
function isFreeformLike(mode){ return FREEFORM_LIKE_MODES.has(mode); }

// Hard Mode is intentionally unchanged from v3.
const HARD_FORMATIONS = {
  '4-4-2': ['GK','LB','CB','CB','RB','LM','CM','CM','RM','ST','ST'],
  '4-3-3': ['GK','LB','CB','CB','RB','CM','CM','CM','LW','ST','RW'],
  '4-2-3-1': ['GK','LB','CB','CB','RB','DM','DM','LW','AM','RW','ST'],
  '3-5-2': ['GK','CB','CB','CB','LM','DM','DM','AM','RM','ST','ST'],
  '3-4-3': ['GK','CB','CB','CB','LM','CM','CM','RM','LW','ST','RW'],
  '5-3-2': ['GK','LB','CB','CB','CB','RB','CM','CM','CM','ST','ST']
};

// Freeform formations are only used AFTER the auction. Position eligibility is ignored.
const FREEFORM_FORMATIONS = {
  '3-1-4-2': ['GK','CB','CB','CB','DM','LM','CM','CM','RM','ST','ST'],
  '3-4-1-2': ['GK','CB','CB','CB','LM','CM','CM','RM','AM','ST','ST'],
  '3-4-2-1': ['GK','CB','CB','CB','LM','CM','CM','RM','AM','AM','ST'],
  '3-4-3': ['GK','CB','CB','CB','LM','CM','CM','RM','LW','ST','RW'],
  '3-5-2': ['GK','CB','CB','CB','LM','DM','DM','AM','RM','ST','ST'],
  '4-1-2-1-2 Narrow': ['GK','LB','CB','CB','RB','DM','CM','CM','AM','ST','ST'],
  '4-1-2-1-2 Wide': ['GK','LB','CB','CB','RB','DM','LM','RM','AM','ST','ST'],
  '4-1-3-2': ['GK','LB','CB','CB','RB','DM','LM','CM','RM','ST','ST'],
  '4-1-4-1': ['GK','LB','CB','CB','RB','DM','LM','CM','CM','RM','ST'],
  '4-2-1-3': ['GK','LB','CB','CB','RB','DM','DM','AM','LW','ST','RW'],
  '4-2-2-2': ['GK','LB','CB','CB','RB','DM','DM','AM','AM','ST','ST'],
  '4-2-3-1 Wide': ['GK','LB','CB','CB','RB','DM','DM','LM','AM','RM','ST'],
  '4-2-3-1 Narrow': ['GK','LB','CB','CB','RB','DM','DM','AM','AM','AM','ST'],
  '4-2-4': ['GK','LB','CB','CB','RB','CM','CM','LW','ST','ST','RW'],
  '4-3-1-2': ['GK','LB','CB','CB','RB','CM','CM','CM','AM','ST','ST'],
  '4-3-2-1': ['GK','LB','CB','CB','RB','CM','CM','CM','AM','AM','ST'],
  '4-3-3 Defend': ['GK','LB','CB','CB','RB','DM','DM','CM','LW','ST','RW'],
  '4-3-3 Holding': ['GK','LB','CB','CB','RB','DM','CM','CM','LW','ST','RW'],
  '4-3-3 Attack': ['GK','LB','CB','CB','RB','CM','CM','AM','LW','ST','RW'],
  '4-3-3 Balanced': ['GK','LB','CB','CB','RB','CM','CM','CM','LW','ST','RW'],
  '4-4-1-1': ['GK','LB','CB','CB','RB','LM','CM','CM','RM','AM','ST'],
  '4-4-2': ['GK','LB','CB','CB','RB','LM','CM','CM','RM','ST','ST'],
  '4-4-2 Holding': ['GK','LB','CB','CB','RB','LM','DM','DM','RM','ST','ST'],
  '4-5-1': ['GK','LB','CB','CB','RB','LM','CM','CM','CM','RM','ST'],
  '4-5-1 Attack': ['GK','LB','CB','CB','RB','LM','AM','AM','CM','RM','ST'],
  '5-2-1-2': ['GK','LB','CB','CB','CB','RB','CM','CM','AM','ST','ST'],
  '5-2-3': ['GK','LB','CB','CB','CB','RB','CM','CM','LW','ST','RW'],
  '5-3-2': ['GK','LB','CB','CB','CB','RB','CM','CM','CM','ST','ST'],
  '5-4-1': ['GK','LB','CB','CB','CB','RB','LM','CM','CM','RM','ST']
};

// Compatibility: older saved competitions may still refer to the retired formation.
FREEFORM_FORMATIONS['4-3-3 Wide']=[...FREEFORM_FORMATIONS['4-3-3 Balanced']];
const SELECTABLE_FREEFORM_FORMATIONS=Object.keys(FREEFORM_FORMATIONS).filter(f=>f!=='4-3-3 Wide');
const ACTION_FORMATIONS=ACTION.FORMATIONS;

const FREEFORM_BASE_433 = ['GK','LB','CB','CB','RB','CM','CM','CM','LW','ST','RW'];
const FREEFORM_CORE_POSITIONS = ['GK','LB','CB','RB','CM','LW','RW','ST'];
const FREEFORM_RANDOM_POSITIONS = ['LB','CB','RB','DM','CM','AM','LM','RM','LW','RW','ST'];

const rooms = new Map();

function newManagerId(){ return `m_${crypto.randomBytes(8).toString('hex')}`; }
function newReconnectToken(){ return crypto.randomBytes(24).toString('hex'); }
function managerIdForSocket(socket){ return socket.data.managerId || null; }
function managerForSocket(room,socket){
  const id=managerIdForSocket(socket), m=id?room?.managers.get(id):null;
  // A stale socket must never gain bidding/commissioner authority after a seat transfer.
  return m?.connected&&m.socketId===socket.id&&socket.data.room===room.code?m:null;
}
function socketIsHost(room,socket){ return !!room&&managerForSocket(room,socket)?.id===room.hostId; }
const ACTIVE_MODES=new Set(['freeform','nomination','blind','priority']);
const RECOVERY_REQUEST_MS=5*60*1000;
function activeRecoveryRequests(room,approverId){
  if(!room.recoveryRequests)return [];
  const now=Date.now();
  for(const [id,req] of room.recoveryRequests){
    if(req.createdAt+RECOVERY_REQUEST_MS<now||!io.sockets.sockets.get(req.requesterSocketId))room.recoveryRequests.delete(id);
  }
  return [...room.recoveryRequests.entries()].filter(([,req])=>req.approverId===approverId)
    .map(([requestId,req])=>({requestId,managerName:room.managers.get(req.managerId)?.name||'Manager',
      approverRole:room.hostId===approverId?'host':'designated manager'}));
}
function cancelSeatRequests(room,managerId){
  if(!room.recoveryRequests)return;
  for(const [requestId,req] of room.recoveryRequests){
    if(req.managerId===managerId){
      io.to(req.requesterSocketId).emit('draftSeatRecoveryDenied',{message:'The seat is no longer available for recovery.'});
      room.recoveryRequests.delete(requestId);
    }
  }
}
function bindSeatToSocket(room,m,socket,{rotateToken=false}={}){
  // A valid reconnect token changes this socket from viewer to manager.
  const watchingRoom=rooms.get(socket.data.spectatorRoom);
  watchingRoom?.spectators?.delete(socket.id);socket.data.spectatorRoom=null;
  if(watchingRoom&&watchingRoom!==room)emitState(watchingRoom);
  if(m.disconnectTimer){clearTimeout(m.disconnectTimer);m.disconnectTimer=null;}
  if(room.nominationFinalPickManagerId===m.id){clearTimeout(room.offlineFinalPickTimer);room.offlineFinalPickTimer=null;}
  if(m.socketId&&m.socketId!==socket.id){
    const old=io.sockets.sockets.get(m.socketId);
    if(old){old.leave(room.code);old.data.room=null;old.data.managerId=null;
      old.emit('sessionReplaced',{message:'This draft seat was recovered on another device.'});}
  }
  if(rotateToken)m.reconnectToken=newReconnectToken();
  m.socketId=socket.id;m.connected=true;
  socket.data.room=room.code;socket.data.managerId=m.id;socket.join(room.code);
  cancelSeatRequests(room,m.id);
}
function scheduleLobbyDisconnect(room,m){
  if(m.disconnectTimer)clearTimeout(m.disconnectTimer);
  if(room.phase!=='lobby'||m.connected)return;
  m.disconnectTimer=setTimeout(()=>{
    const live=rooms.get(room.code), current=live?.managers.get(m.id);
    if(live?.phase!=='lobby'||current!==m||current.connected)return;
    removeLobbyManager(live,m.id,{notify:false});
  },RECONNECT_GRACE_MS);
}
function cleanupOfflineLobbySeats(room){
  for(const m of room.managers.values())if(!m.connected)scheduleLobbyDisconnect(room,m);
}


function roomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  do { out = Array.from({length:6},()=>chars[Math.floor(Math.random()*chars.length)]).join(''); } while (rooms.has(out));
  return out;
}
function cleanName(s){ return String(s||'').trim().slice(0,20) || 'Manager'; }
function shuffle(a){
  const out=[...a];
  for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}
  return out;
}
function randomChoice(a){ return a[Math.floor(Math.random()*a.length)]; }
function packPlayers(pack){
  if(pack==='chaos'){
    // Chaos is deliberately kept on its pre-v15 roster and original pack memberships.
    return PLAYER_DB.filter(p=>p.id<=V14_MASTER_MAX_ID).map(p=>{
      const original=V14_CHAOS_PACKS_BY_ID[p.id];
      return original ? {...p,packs:original} : p;
    });
  }
  if(pack===ACTION.PACK)return ACTION.actionPackPlayers();
  const players=PLAYER_DB.filter(p=>p.packs.includes(pack));
  if(pack!=='all_time_prem') return players;
  // Positional eligibility is pack-specific: do not silently alter Current/World packs.
  return players.map(p=>ALL_TIME_PREM_V15_POSITIONS[p.name]
    ? {...p,positions:ALL_TIME_PREM_V15_POSITIONS[p.name]} : p);
}
function packCounts(){
  const counts={chaos:packPlayers('chaos').length};
  for(const key of Object.keys(PACKS)) counts[key]=packPlayers(key).length;
  counts[ACTION.PACK]=294;
  return counts;
}
function publicPlayer(p){
  if(!p) return null;
  return {id:p.id,name:p.name,positions:p.positions,assignedPosition:p.assignedPosition,price:p.price,forced:!!p.forced,...(p.playerProfile?{playerProfile:p.playerProfile}:{})};
}
function managerPublic(m,room,viewerId){
  const blindSecret=(room?.mode==='blind' || (room?.mode==='priority'&&room?.priorityVisibility==='hidden')) && ['draft','team_build'].includes(room.phase) && m.id!==viewerId;
  if(blindSecret){
    return {
      id:m.id,
      name:m.name,
      color:m.color||null,
      connected:!!m.connected,
      formation:null,
      ready:m.ready,
      budget:null,
      squad:[],
      squadCount:null,
      hidden:true,
      finalFormation:null,
      lineup:[],
      teamReady:m.teamReady,tactics:null
    };
  }
  return {
    id:m.id,
    name:m.name,
    color:m.color||null,
    connected:!!m.connected,
    formation:m.formation,
    ready:m.ready,
    budget:m.budget,
    squad:m.squad.map(publicPlayer),
    squadCount:m.squad.length,
    hidden:false,
    finalFormation:m.finalFormation,
    lineup:m.lineup,
    teamReady:m.teamReady,
    tactics:room.phase==='team_build' && m.id!==viewerId?null:(m.tactics||{})
  };
}
function freeformScarcityWarnings(room){
  if(room.mode!=='freeform' || room.phase!=='draft' || !room.current) return [];
  const warnings=[];
  const current=room.current.player;
  const future=futurePlayers(room);
  for(const pos of [...new Set(current.positions)]){
    const lacking=[...room.managers.values()].filter(m=>m.squad.length<11 && !m.squad.some(p=>p.positions.includes(pos)));
    if(!lacking.length) continue;
    const remainingAfter=future.filter(p=>p.positions.includes(pos)).length;
    const remainingIncludingCurrent=remainingAfter+1;
    if(remainingIncludingCurrent<=lacking.length){
      warnings.push({
        position:pos,
        managersLacking:lacking.length,
        remainingIncludingCurrent,
        remainingAfter
      });
    }
  }
  return warnings;
}
function sessionPublic(room){
  const history=room.sessionHistory||{drafts:0,matches:[],titles:{}};
  const managers=[...room.managers.values()];
  const rows=new Map(managers.map(m=>[m.id,{id:m.id,name:m.name,drafts:history.drafts,titles:history.titles?.[m.id]||0,p:0,w:0,d:0,l:0,gf:0,ga:0,gd:0,pts:0}]));
  for(const match of history.matches||[]){
    const h=rows.get(match.homeId),a=rows.get(match.awayId);if(!h||!a)continue;
    h.p++;a.p++;h.gf+=match.homeGoals;h.ga+=match.awayGoals;a.gf+=match.awayGoals;a.ga+=match.homeGoals;
    if(match.homeGoals>match.awayGoals){h.w++;a.l++;h.pts+=3;}else if(match.homeGoals<match.awayGoals){a.w++;h.l++;a.pts+=3;}else{h.d++;a.d++;h.pts++;a.pts++;}
  }
  for(const r of rows.values())r.gd=r.gf-r.ga;
  const table=[...rows.values()].sort((a,b)=>b.titles-a.titles||b.pts-a.pts||b.gd-a.gd||b.gf-a.gf||a.name.localeCompare(b.name));
  const headToHead=[];
  for(let i=0;i<managers.length;i++)for(let j=i+1;j<managers.length;j++){
    const a=managers[i],b=managers[j];let aWins=0,bWins=0,draws=0,aGoals=0,bGoals=0;
    for(const m of history.matches||[]){
      if(m.homeId===a.id&&m.awayId===b.id){aGoals+=m.homeGoals;bGoals+=m.awayGoals;if(m.homeGoals>m.awayGoals)aWins++;else if(m.homeGoals<m.awayGoals)bWins++;else draws++;}
      else if(m.homeId===b.id&&m.awayId===a.id){aGoals+=m.awayGoals;bGoals+=m.homeGoals;if(m.awayGoals>m.homeGoals)aWins++;else if(m.awayGoals<m.homeGoals)bWins++;else draws++;}
    }
    headToHead.push({managerAId:a.id,managerAName:a.name,managerBId:b.id,managerBName:b.name,aWins,bWins,draws,aGoals,bGoals});
  }
  return {drafts:history.drafts||0,table,headToHead};
}
function recordSessionCompetition(room,simulation){
  if(!room.sessionHistory)room.sessionHistory={drafts:0,matches:[],titles:{}};
  room.sessionHistory.drafts++;
  for(const m of simulation.matches||[]){
    room.sessionHistory.matches.push({homeId:m.homeId,awayId:m.awayId,homeGoals:m.homeGoals,awayGoals:m.awayGoals});
  }
  if(simulation.championId)room.sessionHistory.titles[simulation.championId]=(room.sessionHistory.titles[simulation.championId]||0)+1;
}

function nominationAvailablePlayers(room){
  if(room.mode!=='nomination') return [];
  const ids=room.nominationAvailableIds || new Set();
  return room.pool.filter(p=>ids.has(p.id)).map(publicPlayer);
}

function priorityPositionCounts(room){
  const future=room.pool.slice(room.auctionIndex);
  const groups={GK:['GK'],CB:['CB'],FB:['LB','RB','LWB','RWB'],MID:['DM','CM','AM'],WING:['LM','RM','LW','RW'],ST:['ST']};
  return Object.fromEntries(Object.entries(groups).map(([k,positions])=>[k,future.filter(p=>p.positions?.some(pos=>positions.includes(pos))).length]));
}
function priorityCurrentPublic(room,viewerId){
  const c=room.current;if(!c)return null;
  const me=room.managers.get(viewerId);
  const hidden=room.priorityVisibility==='hidden';
  if(c.priorityStage==='result'){
    const allocations=(c.priorityAllocations||[]).filter(a=>!hidden||a.managerId===viewerId).map(a=>({
      managerId:a.managerId,managerName:room.managers.get(a.managerId)?.name||'Manager',player:publicPlayer(c.priorityBoard.find(p=>p.id===a.playerId)),price:a.price,via:a.via||'bid'
    }));
    return {priorityStage:'result',priorityRound:c.priorityRound,priorityBoard:c.priorityBoard.map(publicPlayer),priorityAllocations:allocations,priorityVisibility:room.priorityVisibility,viewerId,paused:!!room.paused};
  }
  if(c.priorityStage==='tiebreak'){
    const eligible=(c.priorityTieEligibleIds||[]).includes(viewerId);
    return {
      priorityStage:'tiebreak',priorityRound:c.priorityRound,priorityBoard:c.priorityBoard.map(publicPlayer),timeLeft:c.timeLeft,viewerId,
      priorityTiePlayer:publicPlayer(c.priorityBoard.find(p=>p.id===c.priorityTiePlayerId)),priorityTiebreakEligible:eligible,
      myPriorityTieBid:eligible?Number(c.priorityTieBids?.get(viewerId)||c.priorityTieMin?.get(viewerId)||MIN_BID):null,
      priorityTieMin:eligible?Number(c.priorityTieMin?.get(viewerId)||MIN_BID):null,
      myPriorityLocked:eligible?c.priorityLockedIds?.has(viewerId)||false:false,
      priorityMaxBid:me?maxBidFreeform(me):0,priorityVisibility:room.priorityVisibility,paused:!!room.paused
    };
  }
  const bids=c.priorityBids?.get(viewerId)||new Map();
  return {
    priorityStage:'bidding',priorityRound:c.priorityRound,priorityBoard:c.priorityBoard.map(publicPlayer),timeLeft:c.timeLeft,viewerId,
    myPrioritySkip:c.prioritySkippedIds?.has(viewerId)||false,prioritySkipsUsed:me?.prioritySkipsUsed||0,prioritySquadCount:me?.squad.length||0,
    priorityCanSkip:!!me&&me.squad.length<11&&(me.prioritySkipsUsed||0)<3&&(11-me.squad.length)<=14-c.priorityRound,
    myPriorityBids:Object.fromEntries(c.priorityBoard.map(p=>[p.id,Number(bids.get(p.id)||MIN_BID)])),
    myPriorityLocked:c.priorityLockedIds?.has(viewerId)||false,priorityMaxBid:me?maxBidFreeform(me):0,
    priorityVisibility:room.priorityVisibility,priorityRemainingPositions:hidden?null:priorityPositionCounts(room),paused:!!room.paused
  };
}
// Add only genuinely unseen pool entries. Historical rows already record no-sales.
// Never disclose future players until the auction has ended.
function completeDraftHistory(room){
  const prior=room.draftHistory||[],end=room.pool.slice(room.auctionIndex);
  if(room.mode==='priority'){
    const rows=[...prior];
    for(let i=0;i<end.length;i+=room.managers.size){
      rows.push({type:'priorityUnshown',round:Math.floor((room.auctionIndex+i)/room.managers.size)+1,board:end.slice(i,i+room.managers.size).map(publicPlayer)});
    }
    return rows;
  }
  const rows=[...prior];
  if(room.mode==='nomination'){
    const seen=new Set(rows.map(r=>r.player?.id));
    const remaining=nominationAvailablePlayers(room).filter(p=>!seen.has(p.id));
    for(const player of remaining)rows.push({player:publicPlayer(player),notNominated:true,noSale:true});
  }else for(const player of end)rows.push({player:publicPlayer(player),notAuctioned:true,noSale:true});
  return rows;
}

function actionOwnerDropoffs(m){
 if(!m?.finalFormation||!Object.hasOwn(ACTION_FORMATIONS,m.finalFormation))return [];
 const slots=ACTION_FORMATIONS[m.finalFormation],owned=new Set(m.squad.map(p=>p.id));
 const seen=new Set();const result=[];
 for(let i=0;i<slots.length;i++){
  const id=m.lineup?.[i];if(!owned.has(id)||seen.has(id))continue;
  seen.add(id);
  result.push({slotIndex:i,playerId:id,dropOff:ACTION.selectionDropOff(id,slots[i])});
 }
 return result;
}
function roomPublic(room,viewerId){
  const ratingsVisible = (room.phase==='reveal' || room.phase==='results');
  const teamRatings = ratingsVisible && room.teamAssessments
    ? Object.fromEntries([...room.teamAssessments.entries()].map(([id,a])=>[id,room.pack===ACTION.PACK?ACTION.publicAssessment(a):publicAssessment(a)]))
    : null;
  const rankedTeams=ratingsVisible&&room.teamAssessments
    ? [...room.teamAssessments.entries()].sort((a,b)=>b[1].overall-a[1].overall)
    : [];
  const teamRanking=rankedTeams.map(([id,a],i)=>({id,rank:i>0&&Math.abs(a.overall-rankedTeams[0][1].overall)<1e-9?1:i+1,
    topRated:Math.abs(a.overall-rankedTeams[0][1].overall)<1e-9}));
  let current=null;
  if(room.current){
    if(room.mode==='priority'){
      current=priorityCurrentPublic(room,viewerId);
    } else if(room.mode==='blind'){
      const myBid=room.current.blindBids?.get(viewerId) ?? 0;
      const myLocked=room.current.blindLockedIds?.has(viewerId) || false;
      const tieIds=room.current.blindTieEligibleIds || [];
      current={
        player:publicPlayer(room.current.player),
        timeLeft:room.current.timeLeft,
        blindStage:room.current.blindStage||1,
        myBlindBid:myBid,
        myBlindLocked:myLocked,
        blindTiebreakEligible:tieIds.length ? tieIds.includes(viewerId) : true,
        blindMinBid:tieIds.length && tieIds.includes(viewerId) ? (room.current.blindCarryMin?.get(viewerId)||0) : 0,
        blindEndgame:!skippingCurrentIsSafeFreeform(room),
        paused:!!room.paused
      };
    } else {
      current={
        player: publicPlayer(room.current.player),
        bid: room.current.bid,
        bidderId: room.current.bidderId,
        timeLeft: room.current.timeLeft,
        mandatoryIds: room.current.mandatoryIds,
        bidPosition: room.current.bidPosition,
        scarcityWarnings: freeformScarcityWarnings(room),
        outIds: [...(room.current.outIds || new Set())],
        eligibleIds: currentContenders(room).map(m=>m.id),
        paused:!!room.paused
      };
    }
  }
  const nomination=room.mode==='nomination' ? {
    availablePlayers:nominationAvailablePlayers(room),
    nominatorId:room.nominationNominatorId||null,
    timeLeft:room.current?null:(room.nominationTimeLeft??null),
    finalPickManagerId:room.nominationFinalPickManagerId||null,
    order:(room.nominationOrder||[]).map(id=>({id,name:room.managers.get(id)?.name||'Manager'}))
  } : null;
  const showDraftHistory=['team_build','reveal','results','finished'].includes(room.phase);
  return {
    viewerId,
    code: room.code,
    spectatorCount:room.spectators?.size||0,
    hostId: room.hostId,
    phase: room.phase,
    mode: room.mode,
    simulationEngine:room.simulationEngine||'classic',
    matchStyles:room.simulationEngine==='match_beta'?Object.fromEntries(Object.entries(MATCH.STYLE).map(([id,s])=>[id,s.label])):null,
    tacticPreview:room.phase==='team_build'&&room.simulationEngine==='match_beta'?privateTacticalPreview(room,viewerId):null,
    tacticalReveals:ratingsVisible&&room.simulationEngine==='match_beta'&&room.matchProfiles?Object.fromEntries([...room.matchProfiles.entries()].map(([id,v])=>[id,{style:v.style,styleLabel:v.styleLabel,ratings:MATCH.tacticalSuitabilityLabels(v.assessment,v.selection),roles:Object.fromEntries(Object.entries(v.picks).map(([role,d])=>[role,{name:d.player.name}]))}])):null,
    modeLabels: MODE_LABELS,
    recoveryRequests: activeRecoveryRequests(room,viewerId),
    priorityVisibility: room.priorityVisibility||'visible',
    pack: room.pack,
    packLabels: {...PACKS,[ACTION.PACK]:'All-Time Premier League — Action Sim (Beta)',chaos:'Chaos Mode'},
    packCounts: packCounts(),
    freeformFormations: room.pack===ACTION.PACK?Object.keys(ACTION_FORMATIONS):SELECTABLE_FREEFORM_FORMATIONS,
    simulationAvailable: true,
    actionBeta:room.pack===ACTION.PACK,
    // This field is NOT broadcast: roomPublic is constructed per viewer.
    // Only the owner receives integer position loss for their own drafted lineup.
    actionSelectionDropoffs: room.phase==='team_build'&&room.pack===ACTION.PACK&&viewerId&&room.managers.has(viewerId)
      ? actionOwnerDropoffs(room.managers.get(viewerId)) : null,
    teamRatings,
    teamRanking,
    simulation: room.phase==='results' ? publicSimulation(room.simulation,room.simulationEngine,room.simulationRevealCount||0) : null,
    simulationRevealCount: room.phase==='results' ? (room.simulationRevealCount||0) : 0,
    simulationStarting:!!room.simulationStarting,
    simulationCompletedFixtures:room.simulationStarting?room.simulationCompletedFixtures||0:0,
    simulationTotalFixtures:room.simulationStarting?room.simulationTotalFixtures||0:0,
    simulationKind:room.simulationKind||'official',
    exhibitionNumber:room.exhibitionNumber||0,
    sessionStats: sessionPublic(room),
    historySaveStatus: room.historySaveStatus||null,
    historySaveMessage: room.historySaveMessage||null,
    saveToHistory: room.pack===ACTION.PACK?false:room.saveToHistory!==false,
    managers: [...room.managers.values()].map(m=>managerPublic(m,room,viewerId)),
    current,
    nomination,
    paused:!!room.paused,
    draftHistory:showDraftHistory ? completeDraftHistory(room) : null,
    auctionIndex: room.auctionIndex,
    shownCount: room.shownCount || 0,
    poolSize: room.initialPoolSize || room.pool.length
  };
}
function publicSimulation(sim,engine,revealCount=Infinity){
  if(!sim)return sim;
  if(engine==='action_beta'){
    // Hide unrevealed Action Sim fixtures and season outcomes from ordinary sockets.
    const total=sim.gameweeks?.length||0,shown=Math.min(total,Math.max(0,revealCount));
    if(shown>=total)return sim;
    const visible=(sim.gameweeks||[]).slice(0,shown).flatMap(g=>g.matches||[]);
    return {...sim,matches:visible,
      gameweeks:(sim.gameweeks||[]).map((g,i)=>i<shown?g:{number:g.number,byeIds:g.byeIds,matches:[]}),
      progressTables:(sim.progressTables||[]).slice(0,shown),
      table:[],championId:null,playoffs:[],playerStats:[],leaderboards:{},teamOfSeason:null};
  }
  if(engine!=='match_beta')return sim;
  // The audit-only replay seed and internal xG/chance calculations must never
  // leave the server in ordinary room state, including nested gameweek games.
  const safeMatch=({matchSeed,betaAudit,...publicMatch})=>publicMatch;
  return {...sim,
    matches:(sim.matches||[]).map(safeMatch),
    gameweeks:(sim.gameweeks||[]).map(g=>({...g,matches:(g.matches||[]).map(safeMatch)})),
    playoffs:(sim.playoffs||[]).map(safeMatch)};
}
// Spectators receive a separate allowlisted state. Never reuse roomPublic here:
// it contains manager-specific bidding, team-building and auction information.
function spectatorPublic(room){
  const phase=room.phase;
  const visibleTeams=['reveal','results','finished'].includes(phase);
  const managers=[...room.managers.values()].map(m=>({
    id:m.id,name:m.name,color:m.color||null,connected:!!m.connected,
    ...(visibleTeams?{formation:m.finalFormation||m.formation||null,
      squad:m.squad.map(publicPlayer),lineup:Array.isArray(m.lineup)?[...m.lineup]:[]}:{}),
    ...(phase==='lobby'?{ready:!!m.ready}:{}),
    ...(phase==='team_build'?{teamReady:!!m.teamReady}:{})
  }));
  let current=null;
  if(phase==='draft'&&room.current){
    const c=room.current;
    if(room.mode==='priority')current={stage:c.priorityStage||'bidding',
      round:c.priorityRound||null,players:(c.priorityBoard||[]).map(publicPlayer),
      ...(c.priorityStage==='tiebreak'?{player:publicPlayer(c.priorityBoard?.find(p=>p.id===c.priorityTiePlayerId))}:{}),
      timeLeft:c.timeLeft??null};
    else current={stage:room.mode==='blind'?(c.blindStage||1):'auction',
      player:publicPlayer(c.player),timeLeft:c.timeLeft??null};
  }
  const out={spectator:true,code:room.code,phase,mode:room.mode,
    modeLabel:MODE_LABELS[room.mode]||room.mode,packLabel:room.pack===ACTION.PACK?'All-Time Premier League — Action Sim (Beta)':PACKS[room.pack]||'Chaos Mode',
    simulationEngine:room.simulationEngine||'classic',
    simulationStarting:!!room.simulationStarting,
    simulationCompletedFixtures:room.simulationStarting?room.simulationCompletedFixtures||0:0,
    simulationTotalFixtures:room.simulationStarting?room.simulationTotalFixtures||0:0,
    participants:managers,watching:room.spectators?.size||0,
    shownCount:room.shownCount||0,poolSize:room.initialPoolSize||0,
    current,paused:!!room.paused};
  if(phase==='results'&&room.simulation){
    const sim=room.simulation;
    const total=sim.gameweeks?.length||sim.matches?.length||0;
    const shown=Math.max(0,Math.min(total,room.simulationRevealCount||0));
    // A match is made public ONLY when its gameweek has been revealed.
    // No unrevealed scores, final tables or champion are sent early.
    const safeMatch=m=>({homeId:m.homeId,awayId:m.awayId,
      homeName:m.homeName,awayName:m.awayName,
      homeGoals:m.homeGoals,awayGoals:m.awayGoals,
      gameweekNumber:m.gameweekNumber||null,matchNumber:m.matchNumber||null,
      wentExtraTime:!!m.wentExtraTime,penalties:m.penalties||null});
    const weeks=(sim.gameweeks||[]).slice(0,shown);
    const publicMatches=sim.gameweeks?.length?weeks.flatMap(g=>g.matches||[]):(sim.matches||[]).slice(0,shown);
    out.season={shown,total,kind:room.simulationKind||'official',
      exhibitionNumber:room.exhibitionNumber||0,
      matches:publicMatches.map(safeMatch),
      ...(shown>=total&&total>0?{finished:true,championId:sim.championId,
        table:(sim.table||[]).map(r=>({id:r.id,name:r.name,p:r.p,w:r.w,d:r.d,l:r.l,
          gf:r.gf,ga:r.ga,gd:r.gd,pts:r.pts})),
        playoffs:(sim.playoffs||[]).map(safeMatch)}:{})};
  }
  return out;
}
function emitState(room){
  // Spectator payload is identical for every viewer; construct once per update.
  if(room.spectators?.size){
    for(const sid of room.spectators){
      const watcher=io.sockets.sockets.get(sid);
      if(!watcher||watcher.data.spectatorRoom!==room.code)room.spectators.delete(sid);
    }
    if(room.spectators.size){
      const publicView=spectatorPublic(room);
      for(const sid of room.spectators)io.sockets.sockets.get(sid)?.emit('spectatorState',publicView);
    }
  }
  for(const m of room.managers.values()){
    if(m.socketId) io.to(m.socketId).emit('state',roomPublic(room,m.id));
  }
}

// ---------------- Hard Mode position logic (v3 behaviour) ----------------
function openSlots(m){
  if(!m.formation) return [];
  const remaining = [...HARD_FORMATIONS[m.formation]];
  for(const p of m.squad){
    const assigned = p.assignedPosition || p.positions?.[0];
    const idx = remaining.indexOf(assigned);
    if(idx >= 0) remaining.splice(idx, 1);
  }
  return remaining;
}
function positionChoices(player,m){
  const open = openSlots(m);
  return player.positions.filter(pos => open.includes(pos));
}
function playerFitsManagerHard(player,m){ return positionChoices(player,m).length > 0; }
function maxBidHard(m){
  const slots = openSlots(m).length;
  return Math.max(0, m.budget - Math.max(0, slots-1)*MIN_BID);
}
function slotEntries(room){
  const out=[];
  for(const m of room.managers.values()) openSlots(m).forEach((pos,i)=>out.push({key:`${m.id}:${pos}:${i}`,managerId:m.id,pos}));
  return out;
}
function canMatchPlayersToSlots(players, slots){
  if(slots.length===0) return true;
  if(players.length < slots.length) return false;
  const match = new Map();
  function dfs(slotIndex, seen){
    const slot=slots[slotIndex];
    for(const p of players){
      if(seen.has(p.id) || !p.positions.includes(slot.pos)) continue;
      seen.add(p.id);
      if(!match.has(p.id) || dfs(match.get(p.id), seen)){
        match.set(p.id, slotIndex);
        return true;
      }
    }
    return false;
  }
  for(let i=0;i<slots.length;i++) if(!dfs(i,new Set())) return false;
  return true;
}
function slotsAfterAssignment(room, managerId, pos){
  const slots=slotEntries(room);
  const idx=slots.findIndex(s=>s.managerId===managerId && s.pos===pos);
  if(idx<0) return null;
  slots.splice(idx,1);
  return slots;
}
function futurePlayers(room){ return room.pool.slice(room.auctionIndex); }
function feasibleAssignment(room, managerId, pos){
  const slots=slotsAfterAssignment(room,managerId,pos);
  return !!slots && canMatchPlayersToSlots(futurePlayers(room),slots);
}
function bestAssignmentFor(room, player, m){
  for(const pos of positionChoices(player,m)) if(feasibleAssignment(room,m.id,pos)) return pos;
  return null;
}
function skippingCurrentIsSafeHard(room){ return canMatchPlayersToSlots(futurePlayers(room),slotEntries(room)); }
function forcedManagerOptionsHard(room, player){
  const options=[];
  for(const m of room.managers.values()){
    if(maxBidHard(m)<MIN_BID) continue;
    const pos=bestAssignmentFor(room,player,m);
    if(pos) options.push({manager:m,pos});
  }
  return options;
}
function computeMandatoryHard(room, player){
  if(skippingCurrentIsSafeHard(room)) return [];
  return forcedManagerOptionsHard(room,player).map(x=>x.manager.id);
}

// ---------------- Freeform Mode logic ----------------
function freeformEmptySpots(room){
  let total=0;
  for(const m of room.managers.values()) total += Math.max(0,11-m.squad.length);
  return total;
}
function maxBidFreeform(m){
  const slots=Math.max(0,11-m.squad.length);
  return Math.max(0,m.budget-Math.max(0,slots-1)*MIN_BID);
}
function skippingCurrentIsSafeFreeform(room){
  return futurePlayers(room).length >= freeformEmptySpots(room);
}
function forcedManagerOptionsFreeform(room){
  return [...room.managers.values()].filter(m=>m.squad.length<11 && maxBidFreeform(m)>=MIN_BID);
}
function chooseForcedManagerFreeform(room){
  const options=forcedManagerOptionsFreeform(room);
  if(!options.length)return null;
  const mostOpen=Math.max(...options.map(m=>11-m.squad.length));
  const tied=options.filter(m=>11-m.squad.length===mostOpen);
  // When managers are level this is deliberately pure, equal randomness: no host/order/history weighting.
  return randomChoice(tied);
}
function computeMandatoryFreeform(room){
  if(skippingCurrentIsSafeFreeform(room)) return [];
  return forcedManagerOptionsFreeform(room).map(m=>m.id);
}

function allComplete(room){ return [...room.managers.values()].every(m=>m.squad.length===11); }
function allTeamsReady(room){ return [...room.managers.values()].every(m=>m.teamReady); }


// Auction participation / early resolution. A player is always visible for at least
// five seconds (15 -> 10) before an auction can resolve early.
function managerCanBidCurrent(room,m){
  const c=room.current;
  if(!c || !m) return false;
  const nextBid=c.bid+1;
  if(room.mode==='freeform'||room.mode==='nomination'){
    return m.squad.length<11 && maxBidFreeform(m)>=nextBid;
  }
  if(!playerFitsManagerHard(c.player,m)) return false;
  if(maxBidHard(m)<nextBid) return false;
  return !!bestAssignmentFor(room,c.player,m);
}
function currentContenders(room){
  return [...room.managers.values()].filter(m=>managerCanBidCurrent(room,m));
}
function maybeResolveCurrent(room){
  const c=room.current;
  if(!c || c.timeLeft>RESET_TIMER) return false;
  const contenders=currentContenders(room);
  const outIds=c.outIds || new Set();
  if(c.bidderId){
    const rivals=contenders.filter(m=>m.id!==c.bidderId);
    if(rivals.every(m=>outIds.has(m.id))){
      finishOpenAuction(room);
      return true;
    }
  } else if(contenders.length===0 || contenders.every(m=>outIds.has(m.id))){
    finishOpenAuction(room);
    return true;
  }
  return false;
}

function tierAwareShuffle(candidates){
  // Keep randomness while mixing quality tiers so generated pools are not accidentally all stars/depth.
  const buckets=new Map();
  for(const p of candidates){
    if(!buckets.has(p.tier)) buckets.set(p.tier,[]);
    buckets.get(p.tier).push(p);
  }
  const ordered=[];
  const tiers=[...buckets.keys()].sort((a,b)=>a-b);
  while(ordered.length<candidates.length){
    for(const t of tiers){
      const b=buckets.get(t);
      if(b.length){
        const i=Math.floor(Math.random()*b.length);
        ordered.push(b.splice(i,1)[0]);
      }
    }
  }
  return shuffle(ordered);
}

function buildHardPool(room){
  const db=packPlayers(room.pack);
  const needs={};
  for(const m of room.managers.values()) for(const p of HARD_FORMATIONS[m.formation]) needs[p]=(needs[p]||0)+1;
  const positions=Object.keys(needs).sort((a,b)=>{
    const ca=db.filter(p=>p.positions.includes(a)).length;
    const cb=db.filter(p=>p.positions.includes(b)).length;
    return ca-cb;
  });

  for(let attempt=0; attempt<300; attempt++){
    const selected=[]; const selectedIds=new Set();
    let failed=false;
    for(const pos of positions){
      const want=needs[pos]+1;
      const candidates=tierAwareShuffle(db.filter(p=>p.positions.includes(pos) && !selectedIds.has(p.id)));
      if(candidates.length < want){ failed=true; break; }
      for(const p of candidates.slice(0,want)){ selected.push(p); selectedIds.add(p.id); }
    }
    if(failed) continue;
    const slots=[];
    for(const m of room.managers.values()) HARD_FORMATIONS[m.formation].forEach((pos,i)=>slots.push({key:`${m.id}:${pos}:${i}`,managerId:m.id,pos}));
    if(canMatchPlayersToSlots(selected,slots)) return shuffle(selected);
  }
  throw new Error('Could not build a balanced player pool for these formations and this pack.');
}

function weightedRandomFreeformPosition(gkTarget, managerCount){
  // GK has its own restrained rule: always at least N+1, with only a small chance of N+2.
  if(gkTarget < managerCount+2 && Math.random()<0.08) return 'GK';
  const weighted=[
    'LB','LB','CB','CB','CB','RB','RB',
    'DM','CM','CM','CM','AM','LM','RM',
    'LW','LW','RW','RW','ST','ST','ST'
  ];
  return randomChoice(weighted);
}

function makeFreeformTargets(managerCount){
  const targets=[];
  for(let i=0;i<managerCount;i++) targets.push(...FREEFORM_BASE_433);

  // Each manager adds four depth slots. Odd-numbered managers (1st, 3rd, 5th...)
  // deliberately add one CB and one ST; even-numbered managers add four random slots.
  let randomSlots=0;
  for(let i=0;i<managerCount;i++){
    if(i%2===0){
      targets.push('CB','ST');
      randomSlots+=2;
    } else {
      randomSlots+=4;
    }
  }

  // Guarantee at least one skippable option above the 4-3-3 baseline for each core position.
  const baseCounts={};
  for(const p of FREEFORM_BASE_433) baseCounts[p]=(baseCounts[p]||0)+managerCount;
  const currentCounts={};
  for(const p of targets) currentCounts[p]=(currentCounts[p]||0)+1;
  const missingExtra=shuffle(FREEFORM_CORE_POSITIONS.filter(p=>(currentCounts[p]||0)<(baseCounts[p]||0)+1));
  for(const pos of missingExtra){
    if(randomSlots<=0) break;
    targets.push(pos);
    currentCounts[pos]=(currentCounts[pos]||0)+1;
    randomSlots--;
  }

  while(randomSlots>0){
    const pos=weightedRandomFreeformPosition(currentCounts.GK||0,managerCount);
    if(pos==='GK' && (currentCounts.GK||0)>=managerCount+2) continue;
    targets.push(pos);
    currentCounts[pos]=(currentCounts[pos]||0)+1;
    randomSlots--;
  }

  if(targets.length!==managerCount*15) throw new Error('Freeform pool target generation failed.');
  return targets;
}

function selectUniquePlayersForTargets(db,targets){
  const indexed=targets.map((pos,i)=>({pos,i}));
  indexed.sort((a,b)=>{
    const ca=db.filter(p=>p.positions.includes(a.pos)).length;
    const cb=db.filter(p=>p.positions.includes(b.pos)).length;
    return ca-cb || a.i-b.i;
  });
  const selected=[];
  const selectedIds=new Set();
  for(const t of indexed){
    const candidates=tierAwareShuffle(db.filter(p=>p.positions.includes(t.pos) && !selectedIds.has(p.id)));
    if(!candidates.length) return null;
    const pick=candidates[0];
    selected.push(pick);
    selectedIds.add(pick.id);
  }
  return selected;
}

function hasFreeformCoverage(pool,managerCount){
  if(pool.length!==managerCount*15) return false;
  // Distinct-player matching proves everyone could theoretically build a normal 4-3-3.
  const baselineSlots=[];
  for(let i=0;i<managerCount;i++) FREEFORM_BASE_433.forEach((pos,j)=>baselineSlots.push({key:`${i}:${pos}:${j}`,pos}));
  if(!canMatchPlayersToSlots(pool,baselineSlots)) return false;
  // And each core position has at least one more eligible player than the strict 4-3-3 minimum.
  const baseNeed={GK:managerCount,LB:managerCount,CB:2*managerCount,RB:managerCount,CM:3*managerCount,LW:managerCount,RW:managerCount,ST:managerCount};
  return FREEFORM_CORE_POSITIONS.every(pos=>pool.filter(p=>p.positions.includes(pos)).length>=baseNeed[pos]+1);
}

function buildFreeformPool(room){
  const db=packPlayers(room.pack);
  const managerCount=room.managers.size;
  for(let attempt=0;attempt<500;attempt++){
    const targets=makeFreeformTargets(managerCount);
    const selected=selectUniquePlayersForTargets(db,targets);
    if(selected && hasFreeformCoverage(selected,managerCount)) return shuffle(selected);
  }
  throw new Error('Could not build a balanced Freeform pool for this pack. Try another player pack.');
}

function buildNominationPool(room){
  const base=buildFreeformPool(room);
  const db=packPlayers(room.pack);
  const selectedIds=new Set(base.map(p=>p.id));
  const extraCount=room.managers.size*3;
  const extras=[];
  const weighted=['GK','LB','CB','CB','RB','DM','CM','CM','AM','LM','RM','LW','RW','ST','ST'];
  for(let i=0;i<extraCount;i++){
    const pos=randomChoice(weighted);
    let candidates=db.filter(p=>!selectedIds.has(p.id) && p.positions.includes(pos) && Number(p.tier||4)>=2);
    if(!candidates.length) candidates=db.filter(p=>!selectedIds.has(p.id) && p.positions.includes(pos));
    if(!candidates.length) candidates=db.filter(p=>!selectedIds.has(p.id) && Number(p.tier||4)>=2);
    if(!candidates.length) candidates=db.filter(p=>!selectedIds.has(p.id));
    if(!candidates.length) throw new Error('Could not build a large enough Nomination player pool for this pack.');
    const pick=randomChoice(candidates);
    extras.push(pick);selectedIds.add(pick.id);
  }
  const orderIndex=pos=>{const i=POSITION_ORDER.indexOf(pos);return i<0?999:i;};
  return [...base,...extras].sort((a,b)=>orderIndex(a.positions?.[0])-orderIndex(b.positions?.[0]) || a.name.localeCompare(b.name));
}

// Priority v13: 11 per manager form a real assignable 4-3-3 Balanced core;
// 3 extra outfielders per manager create tactical options without extra keepers.
function buildPriorityPool(room){
  const db=packPlayers(room.pack),n=room.managers.size;
  const coreTargets=Array.from({length:n},()=>FREEFORM_BASE_433).flat();
  const outfieldDb=db.filter(p=>p.positions?.[0]!=='GK');
  const groupPositions={CB:['CB'],ST:['ST'],FB:['LB','RB'],WING:['LW','RW','LM','RM'],MID:['DM','CM','AM']};
  const weightedExtras=['CB','CB','CB','ST','ST','ST','FB','WING','MID'];
  for(let attempt=0;attempt<250;attempt++){
    const core=selectUniquePlayersForTargets(db,coreTargets);
    if(!core || core.filter(p=>p.positions[0]==='GK').length!==n)continue;
    const ids=new Set(core.map(p=>p.id)),extras=[];
    const extraGroups=shuffle(['CB','ST','FB','WING','MID']);
    while(extraGroups.length<3*n)extraGroups.push(randomChoice(weightedExtras));
    let ok=true;
    for(const group of shuffle(extraGroups)){
      const choices=tierAwareShuffle(outfieldDb.filter(p=>!ids.has(p.id)&&p.positions.some(pos=>groupPositions[group].includes(pos))));
      if(!choices.length){ok=false;break;}
      const chosen=choices[0];extras.push(chosen);ids.add(chosen.id);
    }
    if(!ok)continue;
    const result=shuffle([...core,...extras]);
    if(result.length===14*n&&new Set(result.map(p=>p.id)).size===result.length)return result;
  }
  throw new Error('Could not build a viable 14-round Priority Bid player pool for this pack.');
}

function buildPool(room){
  if(room.mode==='hard') return buildHardPool(room);
  if(room.mode==='nomination') return buildNominationPool(room);
  if(room.mode==='priority') return buildPriorityPool(room);
  return buildFreeformPool(room);
}

function hardLineupEntries(m){
  const slots=HARD_FORMATIONS[m.formation]||[];
  const used=new Set();
  return slots.map(slot=>{
    let idx=m.squad.findIndex((p,i)=>!used.has(i)&&(p.assignedPosition||p.positions?.[0])===slot);
    if(idx<0) idx=m.squad.findIndex((p,i)=>!used.has(i)&&p.positions?.includes(slot));
    if(idx<0) throw new Error(`Could not build ${m.name}'s Hard Mode XI for simulation.`);
    used.add(idx);
    return {player:m.squad[idx],slot};
  });
}

function bestFitLineup(m,formation,pack=null){
  const slots=(pack===ACTION.PACK?ACTION_FORMATIONS:FREEFORM_FORMATIONS)[formation]||[];
  const players=m.squad||[];
  if(slots.length!==11||players.length!==11) return players.map(p=>p.id);
  const size=1<<players.length;
  const dp=new Array(size).fill(-Infinity);
  const parent=new Array(size).fill(null);
  dp[0]=0;
  const bitCount=mask=>{let n=0;while(mask){mask&=mask-1;n++;}return n;};
  for(let mask=0;mask<size;mask++){
    if(!Number.isFinite(dp[mask])) continue;
    const slotIndex=bitCount(mask);
    if(slotIndex>=slots.length) continue;
    for(let i=0;i<players.length;i++){
      if(mask&(1<<i)) continue;
      const next=mask|(1<<i);
      const score=dp[mask]+(pack===ACTION.PACK?-ACTION.selectionDropOff(players[i].id,slots[slotIndex]):positionalFit(players[i],slots[slotIndex]));
      if(score>dp[next]+1e-9){
        dp[next]=score;
        parent[next]={prev:mask,playerIndex:i};
      }
    }
  }
  const lineup=new Array(11);
  let mask=size-1;
  for(let slotIndex=10;slotIndex>=0;slotIndex--){
    const step=parent[mask];
    if(!step) return players.map(p=>p.id);
    lineup[slotIndex]=players[step.playerIndex].id;
    mask=step.prev;
  }
  return lineup;
}

function freeformLineupEntries(m,pack=null){
  const slots=(pack===ACTION.PACK?ACTION_FORMATIONS:FREEFORM_FORMATIONS)[m.finalFormation]||[];
  if(slots.length!==11||!Array.isArray(m.lineup)||m.lineup.length!==11) throw new Error(`Could not build ${m.name}'s Freeform XI for simulation.`);
  return slots.map((slot,i)=>{
    const player=m.squad.find(p=>p.id===m.lineup[i]);
    if(!player) throw new Error(`Could not find a selected player in ${m.name}'s XI.`);
    return {player,slot};
  });
}
function privateTacticalPreview(room,viewerId){
  const m=room.managers.get(viewerId);if(!m||!m.finalFormation)return null;
  try{
    const entries=isFreeformLike(room.mode)?freeformLineupEntries(m):hardLineupEntries(m);
    const assessment=assessLineup(entries,room.pack),style=m.tactics?.style||'balanced';
    const roleOptions=MATCH.optionsFor(assessment,style);
    // Do not reveal numerical suitability scores, hidden player ratings,
    // traits, or an identified optimal alternative during team building.
    const safeOptions=Object.fromEntries(Object.entries(roleOptions).map(([role,list])=>[role,list.map(({id,name,slot})=>({id,name,slot}))]));
    return {options:safeOptions,indicators:MATCH.tacticalSuitabilityLabels(assessment,m.tactics||{})};
  }catch{return null;}
}

function teamsForSimulation(room){
  return [...room.managers.values()].map(m=>({id:m.id,name:m.name,assessment:room.teamAssessments.get(m.id),
    ...(room.simulationEngine==='match_beta'?{matchProfile:room.matchProfiles.get(m.id)}:{})}));
}
// Action Sim runs in a worker: no additional files, dependencies or engines.
// Deliberately never fall back to Classic/MATCH if the worker fails.
const ACTION_SIM_WORKER_TIMEOUT_MS=120000;
function actionSimulationManagers(room){
  return [...room.managers.values()].map(m=>({id:m.id,name:m.name,formation:m.finalFormation,
    assessment:room.teamAssessments.get(m.id),entries:freeformLineupEntries(m,ACTION.PACK),tactics:m.tactics}));
}
function runActionInWorker(managers,official,onProgress){
  return new Promise((resolve,reject)=>{
    let worker;
    try{worker=new Worker(path.join(__dirname,'data/actionBeta.js'),
      {workerData:{premDraftTask:'action-season',managers,official}});}
    catch(err){reject(err);return;}
    let finished=false;
    const timer=setTimeout(()=>finish(new Error('Action simulation exceeded its 120-second safety limit. No result was saved.')),ACTION_SIM_WORKER_TIMEOUT_MS);
    function finish(error,result){
      if(finished)return;finished=true;clearTimeout(timer);
      if(error){worker.terminate().catch(()=>{});reject(error);}else resolve(result);
    }
    worker.on('message',msg=>{if(msg?.type==='progress'){if(!finished)onProgress?.(msg.completed);return;}if(msg?.ok)finish(null,msg.result);else finish(new Error(msg?.error||'Action engine worker failed'));});
    worker.on('error',error=>finish(error));
    worker.on('exit',code=>{if(!finished)finish(new Error('Action engine worker exited unexpectedly: '+code));});
  });
}
async function runSelectedEngineAsync(room,{official=false}={}){
  if(room.pack===ACTION.PACK){
    if(room.simulationEngine!=='action_beta')throw Error('ACTION pack cannot use another simulation engine.');
    const out=await runActionInWorker(actionSimulationManagers(room),official,completed=>{
      room.simulationCompletedFixtures=completed;emitState(room);
    });
    if(official){room.actionFirstTrace=out.firstMatchDiagnostic;room.actionFixtureSeeds=out.fixtureSeeds;}
    return out.simulation;
  }
  return runSelectedEngine(room,{official});
}
function runSelectedEngine(room,{official=false}={}){
  if(room.pack===ACTION.PACK){
    if(room.simulationEngine!=='action_beta')throw new Error('ACTION pack cannot use another simulation engine.');
    const managers=[...room.managers.values()].map(m=>({id:m.id,name:m.name,formation:m.finalFormation,assessment:room.teamAssessments.get(m.id),entries:freeformLineupEntries(m,ACTION.PACK),tactics:m.tactics}));
    const out=ACTION.runCompetition(managers,{official});
    if(official){room.actionFirstTrace=out.firstMatchDiagnostic;room.actionFixtureSeeds=out.fixtureSeeds;}
    return out.simulation;
  }
  const teams=teamsForSimulation(room);
  if(room.simulationEngine!=='match_beta')return simulateCompetition(teams);
  const out=simulateCompetition(teams,{matchFn:MATCH.simulateMatch});
  out.betaVersion='MATCH-V7-v16.2';
  return out;
}
function buildTeamAssessments(room){
  const map=new Map();
  for(const m of room.managers.values()){
    const entries=isFreeformLike(room.mode) ? (room.pack===ACTION.PACK?freeformLineupEntries(m,ACTION.PACK):freeformLineupEntries(m)) : hardLineupEntries(m);
    map.set(m.id,room.pack===ACTION.PACK?ACTION.assess(entries,m.finalFormation):assessLineup(entries,room.pack));
  }
  return map;
}
function enterReveal(room){
  room.teamAssessments=buildTeamAssessments(room);
  room.matchProfiles=room.simulationEngine==='match_beta'?new Map([...room.managers.values()].map(m=>{const a=room.teamAssessments.get(m.id);MATCH.validateManualSelections(a,m.tactics||{});return [m.id,MATCH.prepare(a,m.tactics||{})];})):null;
  room.simulation=null;
  room.phase='reveal';
  emitState(room);
}
function enterPostDraft(room){
  clearTimeout(room.offlineFinalPickTimer);room.offlineFinalPickTimer=null;
  clearInterval(room.timer); room.timer=null; room.current=null;
  if(isFreeformLike(room.mode)||room.simulationEngine==='match_beta'){
    room.phase='team_build';
    for(const m of room.managers.values()){
      if(isFreeformLike(room.mode)){m.finalFormation=null;m.lineup=[];}
      else {m.finalFormation=m.formation;m.lineup=hardLineupEntries(m).map(x=>x.player.id);}
      m.tactics={style:'balanced',creator:null,scorer:null,anchor:null};
      m.teamReady=false;
    }
    emitState(room);
  } else {
    enterReveal(room);
  }
}

function recordDraftHistory(room,c,winnerId=null,price=0,forced=false){
  if(!room.draftHistory) room.draftHistory=[];
  room.draftHistory.push({
    player:publicPlayer(c.player),
    winnerId,
    winnerName:winnerId ? (room.managers.get(winnerId)?.name||'Manager') : null,
    price:Number(price)||0,
    forced:!!forced,
    noSale:!winnerId
  });
}
function sendAuctionNotice(room,id,message,type='info'){
  const m=room.managers.get(id);
  if(m?.socketId) io.to(m.socketId).emit('auctionNotice',{message,type});
}
function startOpenAuctionTimer(room){
  clearInterval(room.timer);
  room.timer=setInterval(()=>{
    if(!room.current) return;
    if(room.paused) return;
    room.current.timeLeft--;
    if(room.current.timeLeft<=0) finishOpenAuction(room);
    else if(!maybeResolveCurrent(room)) io.to(room.code).emit('tick',{timeLeft:room.current.timeLeft});
  },1000);
}
function startSequentialNext(room){
  if(allComplete(room)) return enterPostDraft(room);
  let player=null;
  while(room.auctionIndex < room.pool.length){
    const candidate=room.pool[room.auctionIndex++];
    if(room.mode==='hard'){
      if([...room.managers.values()].some(m=>playerFitsManagerHard(candidate,m))){player=candidate;break;}
    }else{
      if([...room.managers.values()].some(m=>m.squad.length<11)){player=candidate;break;}
    }
  }
  if(!player){
    room.phase='finished';room.current=null;clearInterval(room.timer);room.timer=null;emitState(room);return;
  }
  room.shownCount=(room.shownCount||0)+1;
  if(room.mode==='blind'){
    room.current={
      player,timeLeft:START_TIMER,blindStage:1,
      blindBids:new Map([...room.managers.values()].filter(m=>m.squad.length<11).map(m=>[m.id,0])),
      blindLockedIds:new Set(),blindTieEligibleIds:[],blindCarryMin:new Map()
    };
    emitState(room);startBlindTimer(room);return;
  }
  room.current={player,bid:0,bidderId:null,bidPosition:null,timeLeft:START_TIMER,mandatoryIds:[],outIds:new Set(),openingBid:0,openingBidderId:null};
  room.current.mandatoryIds=room.mode==='freeform' ? computeMandatoryFreeform(room) : computeMandatoryHard(room,player);
  emitState(room);startOpenAuctionTimer(room);
}
function nominationIncomplete(room){return [...room.managers.values()].filter(m=>m.squad.length<11);}
// Nomination's final £1m pick has no auction clock. If the last remaining
// manager disconnects, assign one available player automatically after a short
// delay, then repeat until their squad is complete. The reserved seat remains.
function scheduleOfflineNominationFinalPick(room){
  clearTimeout(room.offlineFinalPickTimer);room.offlineFinalPickTimer=null;
  if(room.phase!=='draft'||room.mode!=='nomination'||!room.nominationFinalPickManagerId)return;
  const m=room.managers.get(room.nominationFinalPickManagerId);
  if(!m||m.connected||m.squad.length>=11)return;
  room.offlineFinalPickTimer=setTimeout(()=>{
    room.offlineFinalPickTimer=null;
    const live=room.managers.get(m.id);
    if(room.phase!=='draft'||room.paused||room.current||!live||live.connected||room.nominationFinalPickManagerId!==m.id)return;
    const available=room.pool.filter(p=>room.nominationAvailableIds?.has(p.id));
    if(!available.length||live.budget<MIN_BID){emitState(room);return;}
    const player=available[0];room.nominationAvailableIds.delete(player.id);
    live.budget-=MIN_BID;live.squad.push({...player,price:MIN_BID});
    recordDraftHistory(room,{player},live.id,MIN_BID,true);
    if(live.squad.length===11)enterPostDraft(room);
    else {emitState(room);scheduleOfflineNominationFinalPick(room);}
  },NOMINATION_TIMER*1000);
}
function startNominationTurn(room){
  clearInterval(room.timer);room.timer=null;room.current=null;room.nominationFinalPickManagerId=null;
  if(allComplete(room)) return enterPostDraft(room);
  const incomplete=nominationIncomplete(room);
  if(incomplete.length===1){
    room.nominationNominatorId=null;room.nominationTimeLeft=null;room.nominationFinalPickManagerId=incomplete[0].id;emitState(room);scheduleOfflineNominationFinalPick(room);return;
  }
  const order=room.nominationOrder||[];
  if(!order.length){room.phase='finished';emitState(room);return;}
  let found=null;
  for(let step=1;step<=order.length;step++){
    const idx=(room.nominationCursor+step+order.length)%order.length;
    const m=room.managers.get(order[idx]);
    if(m&&m.squad.length<11){found={id:m.id,idx};break;}
  }
  if(!found){return enterPostDraft(room);}
  room.nominationCursor=found.idx;room.nominationNominatorId=found.id;room.nominationTimeLeft=NOMINATION_TIMER;
  emitState(room);
  room.timer=setInterval(()=>{
    if(room.paused)return;
    if(room.current){clearInterval(room.timer);room.timer=null;return;}
    room.nominationTimeLeft--;
    if(room.nominationTimeLeft<=0){
      clearInterval(room.timer);room.timer=null;
      const available=room.pool.filter(p=>room.nominationAvailableIds?.has(p.id));
      if(!available.length){room.phase='finished';emitState(room);return;}
      const player=randomChoice(available);
      const m=room.managers.get(room.nominationNominatorId);
      if(!m)return startNominationTurn(room);
      startNominationAuction(room,m,player,MIN_BID);
    }else io.to(room.code).emit('nominationTick',{timeLeft:room.nominationTimeLeft});
  },1000);
}
function startNominationAuction(room,m,player,openingBid){
  clearInterval(room.timer);room.timer=null;room.nominationTimeLeft=null;room.nominationNominatorId=null;
  room.nominationAvailableIds?.delete(player.id);
  room.shownCount=(room.shownCount||0)+1;
  room.current={player,bid:openingBid,bidderId:m.id,bidPosition:null,timeLeft:START_TIMER,mandatoryIds:[],outIds:new Set(),openingBid,openingBidderId:m.id};
  emitState(room);startOpenAuctionTimer(room);
}
function advanceAfterAuction(room){
  if(room.mode==='nomination') setTimeout(()=>startNominationTurn(room),1200);
  else setTimeout(()=>startSequentialNext(room),1200);
}
function finishOpenAuction(room){
  clearInterval(room.timer);room.timer=null;
  const c=room.current;if(!c)return;
  let winnerId=null,price=0,forced=false;
  if(c.bidderId){
    const m=room.managers.get(c.bidderId);
    if(isFreeformLike(room.mode)){
      if(m&&m.squad.length<11){m.budget-=c.bid;m.squad.push({...c.player,price:c.bid});winnerId=m.id;price=c.bid;}
    }else if(m&&c.bidPosition&&positionChoices(c.player,m).includes(c.bidPosition)){
      m.budget-=c.bid;m.squad.push({...c.player,assignedPosition:c.bidPosition,price:c.bid});winnerId=m.id;price=c.bid;
    }
  }else if(room.mode==='freeform'&&!skippingCurrentIsSafeFreeform(room)){
    const pick=chooseForcedManagerFreeform(room);
    if(pick){pick.budget-=MIN_BID;pick.squad.push({...c.player,price:MIN_BID,forced:true});winnerId=pick.id;price=MIN_BID;forced=true;}
  }else if(room.mode==='hard'&&!skippingCurrentIsSafeHard(room)){
    const options=forcedManagerOptionsHard(room,c.player);
    if(options.length){const pick=randomChoice(options);pick.manager.budget-=MIN_BID;pick.manager.squad.push({...c.player,assignedPosition:pick.pos,price:MIN_BID,forced:true});winnerId=pick.manager.id;price=MIN_BID;forced=true;}
  }
  recordDraftHistory(room,c,winnerId,price,forced);
  room.current=null;emitState(room);advanceAfterAuction(room);
}
function blindParticipants(room,c=room.current){
  if(!c)return[];
  if((c.blindStage||1)===2) return (c.blindTieEligibleIds||[]).map(id=>room.managers.get(id)).filter(Boolean);
  return [...room.managers.values()].filter(m=>m.squad.length<11);
}
function allBlindLocked(room){
  const c=room.current;if(!c)return false;
  const ps=blindParticipants(room,c);return ps.length>0&&ps.every(m=>c.blindLockedIds?.has(m.id));
}
function maybeResolveBlind(room){
  const c=room.current;if(!c||room.mode!=='blind')return false;
  if((c.blindStage||1)===1&&c.timeLeft>RESET_TIMER)return false;
  if(allBlindLocked(room)){resolveBlindRound(room);return true;}
  return false;
}
function startBlindTimer(room){
  clearInterval(room.timer);
  room.timer=setInterval(()=>{
    if(!room.current)return;
    if(room.paused)return;
    room.current.timeLeft--;
    if(room.current.timeLeft<=0) resolveBlindRound(room);
    else if(!maybeResolveBlind(room)) io.to(room.code).emit('tick',{timeLeft:room.current.timeLeft});
  },1000);
}
function resolveBlindRound(room){
  clearInterval(room.timer);room.timer=null;
  const c=room.current;if(!c)return;
  const participants=blindParticipants(room,c);
  const values=participants.map(m=>({m,bid:Number(c.blindBids?.get(m.id)||0)}));
  const max=Math.max(0,...values.map(x=>x.bid));
  const top=values.filter(x=>x.bid===max&&max>0);
  if((c.blindStage||1)===1&&top.length>1){
    c.blindStage=2;c.blindTieEligibleIds=top.map(x=>x.m.id);c.blindCarryMin=new Map(top.map(x=>[x.m.id,x.bid]));
    c.blindLockedIds=new Set();c.timeLeft=BLIND_TIE_TIMER;
    c.blindSettledNoticeIds=new Set(values.filter(x=>!c.blindTieEligibleIds.includes(x.m.id)).map(x=>x.m.id));
    for(const x of values){
      if(c.blindTieEligibleIds.includes(x.m.id)) sendAuctionNotice(room,x.m.id,`Highest bid tied for ${c.player.name} — tiebreak.`,`tie`);
      else if(x.bid>0) sendAuctionNotice(room,x.m.id,`You didn’t win ${c.player.name}.`,`lost`);
      else sendAuctionNotice(room,x.m.id,`Auction closed for ${c.player.name}.`,`closed`);
    }
    emitState(room);startBlindTimer(room);return;
  }
  let winner=null,price=0,forced=false;
  if(top.length===1){winner=top[0].m;price=max;}
  else if(top.length>1){winner=randomChoice(top).m;price=max;}
  else if(!skippingCurrentIsSafeFreeform(room)){
    winner=chooseForcedManagerFreeform(room);price=winner?MIN_BID:0;forced=!!winner;
  }
  if(winner){winner.budget-=price;winner.squad.push({...c.player,price,forced});}
  for(const m of room.managers.values()){
    if(c.blindSettledNoticeIds?.has(m.id))continue;
    const bid=Number(c.blindBids?.get(m.id)||0);
    if(winner&&m.id===winner.id) sendAuctionNotice(room,m.id,forced?`You were assigned ${c.player.name} for £1m.`:`You won ${c.player.name} for £${price}m.`,`won`);
    else if(bid>0) sendAuctionNotice(room,m.id,`You didn’t win ${c.player.name}.`,`lost`);
    else sendAuctionNotice(room,m.id,`Auction closed for ${c.player.name}.`,`closed`);
  }
  recordDraftHistory(room,c,winner?.id||null,price,forced);
  room.current=null;emitState(room);setTimeout(()=>startSequentialNext(room),1200);
}


function priorityRoundTimer(managerCount){
  return ({2:30,3:40,4:45,5:50,6:55,7:65,8:70})[managerCount]||Math.max(30,10+7*managerCount);
}
function priorityParticipants(room,c=room.current){
  if(!c)return[];
  if(c.priorityStage==='tiebreak')return (c.priorityTieEligibleIds||[]).map(id=>room.managers.get(id)).filter(Boolean);
  return [...room.managers.values()].filter(m=>m.squad.length<11);
}
function allPriorityLocked(room){
  const c=room.current;if(!c)return false;
  const ps=priorityParticipants(room,c);
  return ps.length>0&&ps.every(m=>c.priorityLockedIds?.has(m.id));
}
function startPriorityTimer(room){
  clearInterval(room.timer);
  room.timer=setInterval(()=>{
    const c=room.current;if(!c||room.mode!=='priority'||c.priorityStage==='result')return;
    if(room.paused)return;
    c.timeLeft--;
    if(c.timeLeft<=0){
      if(c.priorityStage==='tiebreak')resolvePriorityTiebreak(room);
      else beginPriorityResolution(room);
    }else{
      io.to(room.code).emit('tick',{timeLeft:c.timeLeft});
    }
  },1000);
}
function startPriorityRound(room){
  clearInterval(room.timer);room.timer=null;
  if(allComplete(room))return enterPostDraft(room);
  const n=room.managers.size;
  const board=room.pool.slice(room.auctionIndex,room.auctionIndex+n);
  if(board.length!==n){room.phase='finished';room.current=null;emitState(room);return;}
  room.auctionIndex+=n;room.shownCount=(room.shownCount||0)+1;
  const bids=new Map();
  for(const m of room.managers.values())if(m.squad.length<11)bids.set(m.id,new Map(board.map(p=>[p.id,MIN_BID])));
  room.current={
    priorityStage:'bidding',priorityRound:room.shownCount,priorityBoard:board,timeLeft:priorityRoundTimer(n),
    priorityBids:bids,priorityLockedIds:new Set(),prioritySkippedIds:new Set(),priorityRemainingManagerIds:[...room.managers.values()].filter(m=>m.squad.length<11).map(m=>m.id),priorityRemainingPlayerIds:board.map(p=>p.id),
    priorityAllocations:[],priorityTiebreaks:[]
  };
  emitState(room);startPriorityTimer(room);
}
function priorityBidFor(c,managerId,playerId){if(!c.priorityBids?.has(managerId))return null;if(c.prioritySkippedIds?.has(managerId))return 0;return Number(c.priorityBids?.get(managerId)?.get(playerId)||MIN_BID);}
function priorityAllocate(c,managerId,playerId,price,via='bid'){
  c.priorityAllocations.push({managerId,playerId,price:Number(price)||MIN_BID,via});
  c.priorityRemainingManagerIds=c.priorityRemainingManagerIds.filter(id=>id!==managerId);
  c.priorityRemainingPlayerIds=c.priorityRemainingPlayerIds.filter(id=>id!==playerId);
}
function beginPriorityResolution(room){
  clearInterval(room.timer);room.timer=null;
  const c=room.current;if(!c||room.mode!=='priority'||c.priorityStage==='result')return;
  if(c.priorityStage==='bidding')c.priorityStage='allocating';
  continuePriorityAllocation(room);
}
function continuePriorityAllocation(room){
  const c=room.current;if(!c||room.mode!=='priority')return;
  c.priorityRemainingManagerIds=c.priorityRemainingManagerIds.filter(id=>!c.prioritySkippedIds?.has(id));
  while(c.priorityRemainingManagerIds.length){
    const mids=[...c.priorityRemainingManagerIds],pids=[...c.priorityRemainingPlayerIds];
    let max=MIN_BID;
    for(const mid of mids)for(const pid of pids)max=Math.max(max,priorityBidFor(c,mid,pid));
    if(max<=MIN_BID){
      const shuffledPlayers=shuffle(pids);
      const shuffledManagers=shuffle(mids);
      shuffledManagers.forEach((mid,i)=>priorityAllocate(c,mid,shuffledPlayers[i],MIN_BID,'random-1m'));
      return finishPriorityRound(room);
    }
    const groups=new Map();
    for(const mid of mids){
      for(const pid of pids){
        if(priorityBidFor(c,mid,pid)!==max)continue;
        if(!groups.has(pid))groups.set(pid,[]);
        groups.get(pid).push(mid);
      }
    }
    const uniques=[];const ties=[];
    for(const [pid,managerIds] of groups.entries()){
      if(managerIds.length===1)uniques.push({pid,mid:managerIds[0]});else ties.push({pid,managerIds});
    }
    // Equal top bids for different players can resolve together; a manager cannot appear twice here because
    // their above-£1 bids are unique within the sheet.
    for(const u of uniques){
      if(c.priorityRemainingManagerIds.includes(u.mid)&&c.priorityRemainingPlayerIds.includes(u.pid))priorityAllocate(c,u.mid,u.pid,max,'bid');
    }
    const tie=ties.find(t=>c.priorityRemainingPlayerIds.includes(t.pid)&&t.managerIds.filter(id=>c.priorityRemainingManagerIds.includes(id)).length>1);
    if(tie){
      const eligible=tie.managerIds.filter(id=>c.priorityRemainingManagerIds.includes(id));
      c.priorityStage='tiebreak';c.priorityTiePlayerId=tie.pid;c.priorityTieEligibleIds=eligible;
      c.priorityTieMin=new Map(eligible.map(id=>[id,max]));c.priorityTieBids=new Map(eligible.map(id=>[id,max]));c.priorityLockedIds=new Set();c.timeLeft=PRIORITY_TIE_TIMER;
      for(const id of eligible)sendAuctionNotice(room,id,`£${max}m tie for ${c.priorityBoard.find(p=>p.id===tie.pid)?.name||'this player'} — 10 second tiebreak.`,`tie`);
      emitState(room);startPriorityTimer(room);return;
    }
    if(!uniques.length){
      // Defensive fallback; the loop should only get here if a malformed state slipped through.
      const shuffledPlayers=shuffle(c.priorityRemainingPlayerIds),shuffledManagers=shuffle(c.priorityRemainingManagerIds);
      shuffledManagers.forEach((mid,i)=>priorityAllocate(c,mid,shuffledPlayers[i],MIN_BID,'fallback'));
      return finishPriorityRound(room);
    }
  }
  finishPriorityRound(room);
}
function resolvePriorityTiebreak(room){
  clearInterval(room.timer);room.timer=null;
  const c=room.current;if(!c||room.mode!=='priority'||c.priorityStage!=='tiebreak')return;
  const eligible=(c.priorityTieEligibleIds||[]).filter(id=>c.priorityRemainingManagerIds.includes(id));
  const vals=eligible.map(id=>({id,bid:Number(c.priorityTieBids?.get(id)||c.priorityTieMin?.get(id)||MIN_BID)}));
  const max=Math.max(...vals.map(x=>x.bid));const top=vals.filter(x=>x.bid===max);
  const winner=top.length===1?top[0]:randomChoice(top);
  const playerId=c.priorityTiePlayerId;
  c.priorityTiebreaks.push({playerId,firstBid:Number(c.priorityTieMin?.get(eligible[0])||MIN_BID),bids:vals.map(x=>({managerId:x.id,amount:x.bid})),winnerId:winner.id,finalPrice:max,randomSecondTie:top.length>1});
  priorityAllocate(c,winner.id,playerId,max,top.length>1?'tiebreak-random':'tiebreak');
  delete c.priorityTiePlayerId;delete c.priorityTieEligibleIds;delete c.priorityTieMin;delete c.priorityTieBids;c.priorityLockedIds=new Set();c.priorityStage='allocating';
  continuePriorityAllocation(room);
}
function finishPriorityRound(room){
  clearInterval(room.timer);room.timer=null;
  const c=room.current;if(!c)return;
  for(const id of c.prioritySkippedIds||[]){const m=room.managers.get(id);if(m)m.prioritySkipsUsed=(m.prioritySkipsUsed||0)+1;}
  const allocations=(c.priorityAllocations||[]).map(a=>{
    const m=room.managers.get(a.managerId),player=c.priorityBoard.find(p=>p.id===a.playerId);
    if(m&&player){m.budget-=a.price;m.squad.push({...player,price:a.price});}
    return {...a,managerName:m?.name||'Manager',player:publicPlayer(player)};
  });
  const bidRows=[...room.managers.values()].map(m=>({
    managerId:m.id,managerName:m.name,bids:c.priorityBoard.map(p=>({playerId:p.id,playerName:p.name,amount:priorityBidFor(c,m.id,p.id)}))
  }));
  if(!room.draftHistory)room.draftHistory=[];
  room.draftHistory.push({type:'priorityRound',round:c.priorityRound,board:c.priorityBoard.map(publicPlayer),bids:bidRows,allocations,skippedManagerIds:[...(c.prioritySkippedIds||[])],tiebreaks:c.priorityTiebreaks||[],visibility:room.priorityVisibility||'visible'});
  c.priorityAllocations=allocations;c.priorityStage='result';c.timeLeft=null;
  emitState(room);
  setTimeout(()=>{if(room.current===c){room.current=null;if(allComplete(room))enterPostDraft(room);else startPriorityRound(room);}},4000);
}
function restartPriorityRound(room){
  const c=room.current;if(!c||room.mode!=='priority'||c.priorityStage==='result')return false;
  const bids=new Map();for(const m of room.managers.values())if(m.squad.length<11)bids.set(m.id,new Map(c.priorityBoard.map(p=>[p.id,MIN_BID])));
  c.priorityStage='bidding';c.priorityBids=bids;c.priorityLockedIds=new Set();c.prioritySkippedIds=new Set();c.priorityRemainingManagerIds=[...bids.keys()];c.priorityRemainingPlayerIds=c.priorityBoard.map(p=>p.id);
  c.priorityAllocations=[];c.priorityTiebreaks=[];delete c.priorityTiePlayerId;delete c.priorityTieEligibleIds;delete c.priorityTieMin;delete c.priorityTieBids;c.timeLeft=priorityRoundTimer(room.managers.size);
  emitState(room);startPriorityTimer(room);return true;
}

function resetManagerForDraft(m){
  m.budget=STARTING_BUDGET;
  m.prioritySkipsUsed=0;
  m.squad=[];
  m.finalFormation=null;
  m.lineup=[];
  m.teamReady=false;
  m.tactics={style:'balanced',creator:null,scorer:null,anchor:null};
}
function removeLobbyManager(room,managerId,{notify=true,message='You were removed from the lobby.'}={}){
  if(!room||room.phase!=='lobby')return false;
  const m=room.managers.get(managerId);if(!m)return false;
  if(m.disconnectTimer){clearTimeout(m.disconnectTimer);m.disconnectTimer=null;}
  if(m.socketId){
    const s=io.sockets.sockets.get(m.socketId);
    if(s){
      if(notify)s.emit('removedFromLobby',{message});
      s.leave(room.code);s.data.room=null;s.data.managerId=null;
    }
  }
  room.managers.delete(managerId);
  if(room.mode==='nomination')room.nominationOrder=(room.nominationOrder||[]).filter(id=>id!==managerId);
  if(room.hostId===managerId)room.hostId=[...room.managers.keys()][0]||null;
  if(room.managers.size===0){
    for(const sid of room.spectators||[]){const watcher=io.sockets.sockets.get(sid);
      if(watcher){watcher.data.spectatorRoom=null;watcher.emit('spectatorRoomClosed');}}
    room.spectators?.clear();clearInterval(room.timer);rooms.delete(room.code);return true;}
  emitState(room);return true;
}

function validLineup(m,pack=null){
  if(!m.finalFormation || !(pack===ACTION.PACK?ACTION_FORMATIONS:FREEFORM_FORMATIONS)[m.finalFormation]) return false;
  if(!Array.isArray(m.lineup) || m.lineup.length!==11) return false;
  const squadIds=m.squad.map(p=>p.id);
  const ids=m.lineup.filter(x=>x!==null && x!==undefined);
  return ids.length===11 && new Set(ids).size===11 && ids.every(id=>squadIds.includes(id));
}

io.on('connection', socket=>{
  socket.on('recordsStatus', async (_,cb)=>{
    try{await initHistoryDb();cb?.({ok:true,connected:!!historyDbReady,adminConfigured:!!ADMIN_CODE});}catch{cb?.({ok:true,connected:false,adminConfigured:!!ADMIN_CODE});}
  });
  socket.on('recordsAdminLogin', ({code},cb)=>{
    if(!ADMIN_CODE)return cb?.({ok:false,error:'Admin access is not configured on the server.'});
    if(!adminCodeMatches(code))return cb?.({ok:false,error:'Incorrect admin code.'});
    socket.data.recordsAdmin=true;cb?.({ok:true});
  });
  socket.on('recordsAdminList', async (_,cb)=>{
    if(!socket.data.recordsAdmin)return cb?.({ok:false,error:'Admin access required.'});
    try{const competitions=await adminCompetitionList();if(!competitions)return cb?.({ok:false,error:'Permanent Records are not connected.'});cb?.({ok:true,competitions,modeLabels:MODE_LABELS,packLabels:{...PACKS,chaos:'Chaos Mode'}});}catch(err){console.error('Admin records list error:',err.message);cb?.({ok:false,error:'Could not load saved games.'});}
  });
  socket.on('recordsAdminSetExcluded', async ({competitionId,excluded},cb)=>{
    if(!socket.data.recordsAdmin)return cb?.({ok:false,error:'Admin access required.'});
    if(!await initHistoryDb())return cb?.({ok:false,error:'Permanent Records are not connected.'});
    try{
      const {rowCount}=await historyPool.query('UPDATE prem_draft_competitions SET excluded=$2,excluded_at=CASE WHEN $2 THEN NOW() ELSE NULL END WHERE competition_id=$1',[String(competitionId||''),!!excluded]);
      if(!rowCount)return cb?.({ok:false,error:'Saved game not found.'});
      cb?.({ok:true});
    }catch(err){console.error('Admin records update error:',err.message);cb?.({ok:false,error:'Could not update this saved game.'});}
  });
  socket.on('recordsAdminProfiles', async (_,cb)=>{
    if(!socket.data.recordsAdmin)return cb?.({ok:false,error:'Admin access required.'});
    try{const profiles=await adminProfileList();if(!profiles)return cb?.({ok:false,error:'Permanent Records are not connected.'});cb?.({ok:true,profiles});}
    catch(err){console.error('Admin profile list error:',err.message);cb?.({ok:false,error:'Could not load profiles.'});}
  });
  socket.on('recordsAdminRenameProfile', async ({profileId,name},cb)=>{
    if(!socket.data.recordsAdmin)return cb?.({ok:false,error:'Admin access required.'});
    if(!await initHistoryDb())return cb?.({ok:false,error:'Permanent Records are not connected.'});
    try{
      const {rows}=await historyPool.query('UPDATE prem_draft_profiles SET default_name=$2,updated_at=NOW() WHERE profile_id=$1 RETURNING profile_id,recovery_code,default_name',[String(profileId||''),cleanName(name)]);
      if(!rows[0])return cb?.({ok:false,error:'Profile not found.'});
      cb?.({ok:true,profile:profilePublic(rows[0])});
    }catch(err){console.error('Admin profile rename error:',err.message);cb?.({ok:false,error:'Could not rename this profile.'});}
  });
  socket.on('recordsAdminMergeProfiles', async ({survivorId,duplicateId},cb)=>{
    if(!socket.data.recordsAdmin)return cb?.({ok:false,error:'Admin access required.'});
    const result=await adminMergeProfiles(survivorId,duplicateId);cb?.(result);
  });
  socket.on('profileCreate', async ({name},cb)=>{
    try{const row=await createPermanentProfile(name);if(!row)return cb?.({ok:false,error:'Permanent Records are not configured yet.'});cb?.({ok:true,profile:profilePublic(row)});}catch(err){cb?.({ok:false,error:'Could not create the manager profile.'});}
  });
  socket.on('profileRecover', async ({code},cb)=>{
    try{const row=await profileByCode(code);if(!row)return cb?.({ok:false,error:'Profile code not found.'});cb?.({ok:true,profile:profilePublic(row)});}catch{cb?.({ok:false,error:'Could not recover the manager profile.'});}
  });
  socket.on('profileRename', async ({code,name},cb)=>{
    try{const row=await renamePermanentProfile(code,name);if(!row)return cb?.({ok:false,error:'Profile code not found.'});cb?.({ok:true,profile:profilePublic(row)});}catch{cb?.({ok:false,error:'Could not update the manager name.'});}
  });
  socket.on('actionRecordsOverview',async (_,cb)=>{
    try{const payload=await actionHistoryOverview();if(!payload)return cb?.({ok:false,error:'Action Sim Beta Records are not connected.'});cb?.({ok:true,...payload});}
    catch(err){console.error('Action records overview error:',err.message);cb?.({ok:false,error:'Could not load Action Beta history.'});}
  });
  socket.on('actionRecordsCompetition',async ({competitionId}={},cb)=>{
    try{const data=await actionHistoryDetail(competitionId);if(!data)return cb?.({ok:false,error:'Action competition not found.'});cb?.({ok:true,competition:data});}
    catch(err){console.error('Action records detail error:',err.message);cb?.({ok:false,error:'Could not open Action competition.'});}
  });
  socket.on('recordsSummary', async (_,cb)=>{
    try{const payload=await recordsSummaryPayload();if(!payload)return cb?.({ok:false,error:'Permanent Records are not configured yet.'});cb?.({ok:true,...payload,modeLabels:MODE_LABELS,packLabels:{...PACKS,chaos:'Chaos Mode'},recordsConnected:!!historyDbReady,adminConfigured:!!ADMIN_CODE});}catch(err){console.error('Records summary error:',err.message);cb?.({ok:false,error:'Could not load All-Time Records.'});}
  });
  socket.on('recordsAll', async ({modes,packs,managerIds,requireAll,sizes},cb)=>{
    try{const payload=await allRecordsPayload(modes,packs,managerIds,requireAll,sizes);if(!payload)return cb?.({ok:false,error:'Permanent Records are not configured yet.'});cb?.({ok:true,...payload});}catch(err){console.error('All records error:',err.message);cb?.({ok:false,error:'Could not load filtered All-Time Records.'});}
  });
  socket.on('recordsH2H', async ({one,two,modes,packs,sizes},cb)=>{
    try{const payload=await recordsH2HPayload(one,two,modes,packs,sizes);if(!payload)return cb?.({ok:false,error:'Permanent Records unavailable.'});cb?.({ok:true,...payload});}
    catch(err){cb?.({ok:false,error:err.message||'Could not load H2H.'});}
  });
  socket.on('recordsManagerProfile', async ({profileId,modes,packs,sizes},cb)=>{
    try{const payload=await recordsManagerProfilePayload(profileId,modes,packs,sizes);if(!payload)return cb?.({ok:false,error:'Permanent Records unavailable.'});cb?.({ok:true,...payload});}
    catch(err){cb?.({ok:false,error:err.message||'Could not load manager profile.'});}
  });
  socket.on('recordsGroup', async ({key,modes,packs,sizes},cb)=>{
    try{const payload=await rivalryPayload(String(key||''),modes,packs,sizes);if(!payload)return cb?.({ok:false,error:'Permanent Records are not configured yet.'});cb?.({ok:true,...payload});}catch(err){console.error('Rivalry records error:',err.message);cb?.({ok:false,error:'Could not load this rivalry group.'});}
  });
  socket.on('recordsFootballers', async ({modes,packs,sizes},cb)=>{
    try{const payload=await recordsFootballersPayload(modes,packs,sizes);if(!payload)return cb?.({ok:false,error:'Permanent Records unavailable.'});cb?.({ok:true,...payload});}
    catch(err){console.error('Footballer records error:',err.message);cb?.({ok:false,error:'Could not load footballer records.'});}
  });
  socket.on('recordsCompetition', async ({competitionId},cb)=>{
    try{
      const competition=await competitionDetailPayload(competitionId);
      if(!competition)return cb?.({ok:false,error:'Saved draft not found or excluded.'});
      cb?.({ok:true,competition,modeLabels:MODE_LABELS,packLabels:{...PACKS,chaos:'Chaos Mode'}});
    }catch(err){console.error('Historical draft load error:',err.message);cb?.({ok:false,error:'Could not load this saved draft.'});}
  });
  socket.on('watchRoom', ({code}={},cb)=>{
    if(socket.data.managerId||socket.data.room)return cb?.({ok:false,error:'You are already a manager in a room.'});
    code=String(code||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,6);
    const room=rooms.get(code);
    if(!room)return cb?.({ok:false,error:'Room not found. Check the room code.'});
    if(!room.spectators)room.spectators=new Set();
    if(!room.spectators.has(socket.id)&&room.spectators.size>=80)return cb?.({ok:false,error:'This room already has the maximum number of spectators.'});
    const old=rooms.get(socket.data.spectatorRoom);
    if(old&&old!==room){old.spectators?.delete(socket.id);emitState(old);}
    socket.data.spectatorRoom=room.code;room.spectators.add(socket.id);
    cb?.({ok:true,state:spectatorPublic(room)});emitState(room);
  });
  socket.on('stopWatching', (_,cb)=>{
    const old=rooms.get(socket.data.spectatorRoom);
    old?.spectators?.delete(socket.id);socket.data.spectatorRoom=null;
    cb?.({ok:true});if(old)emitState(old);
  });
  socket.on('createRoom', async ({name,profileCode},cb)=>{
    if(socket.data.room||socket.data.managerId)return cb?.({ok:false,error:'Already participating in another room.'});
    const code=roomCode();
    let profile=null;try{profile=profileCode?await profileByCode(profileCode):null;}catch{}
    if(profileCode&&historyDbReady&&!profile)return cb?.({ok:false,error:'Your saved manager profile could not be found. Recover or create a profile and try again.'});
    const managerId=newManagerId(), reconnectToken=newReconnectToken();
    const m={id:managerId,profileId:profile?.profile_id||null,profileDefaultName:profile?.default_name||null,name:cleanName(name||profile?.default_name),color:MANAGER_COLOURS[0],formation:null,ready:false,budget:STARTING_BUDGET,squad:[],finalFormation:null,lineup:[],teamReady:false,tactics:{style:'balanced',creator:null,scorer:null,anchor:null},reconnectToken,socketId:socket.id,connected:true,disconnectTimer:null};
    const room={
      code,hostId:managerId,phase:'lobby',mode:DEFAULT_MODE,simulationEngine:'match_beta',pack:DEFAULT_PACK,managers:new Map([[managerId,m]]),
      pool:[],initialPoolSize:0,auctionIndex:0,shownCount:0,current:null,timer:null,paused:false,
      teamAssessments:null,simulation:null,officialSimulation:null,simulationKind:'official',exhibitionNumber:0,simulationRevealCount:0,
      draftHistory:[],sessionHistory:{drafts:0,matches:[],titles:{}},historySaveStatus:null,historySaveMessage:null,officialCompetitionId:null,simulationStarting:false,saveToHistory:true,
      priorityVisibility:'visible',spectators:new Set(),
      nominationAvailableIds:new Set(),nominationOrder:[],nominationCursor:-1,nominationNominatorId:null,nominationTimeLeft:null,nominationFinalPickManagerId:null
    };
    const former=rooms.get(socket.data.spectatorRoom);former?.spectators?.delete(socket.id);socket.data.spectatorRoom=null;
    if(former)emitState(former);
    rooms.set(code,room);socket.join(code);socket.data.room=code;socket.data.managerId=managerId;
    cb?.({ok:true,code,managerId,reconnectToken,state:roomPublic(room,managerId)});emitState(room);
  });

  socket.on('joinRoom', async ({code,name,profileCode},cb)=>{
    if(socket.data.managerId||socket.data.room)return cb?.({ok:false,error:'Already participating in a room.'});
    code=String(code||'').toUpperCase();const room=rooms.get(code);
    if(!room||room.phase!=='lobby')return cb?.({ok:false,error:'Room not found or draft already started.'});
    let profile=null;try{profile=profileCode?await profileByCode(profileCode):null;}catch{}
    if(profileCode&&historyDbReady&&!profile)return cb?.({ok:false,error:'Your saved manager profile could not be found. Recover or create a profile and try again.'});
    if(profile&&[...room.managers.values()].some(m=>m.profileId===profile.profile_id))return cb?.({ok:false,error:'That permanent manager profile is already in this room.'});
    const managerId=newManagerId(), reconnectToken=newReconnectToken();
    const m={id:managerId,profileId:profile?.profile_id||null,profileDefaultName:profile?.default_name||null,name:cleanName(name||profile?.default_name),color:nextManagerColour(room),formation:null,ready:false,budget:STARTING_BUDGET,squad:[],finalFormation:null,lineup:[],teamReady:false,tactics:{style:'balanced',creator:null,scorer:null,anchor:null},reconnectToken,socketId:socket.id,connected:true,disconnectTimer:null};
    const former=rooms.get(socket.data.spectatorRoom);former?.spectators?.delete(socket.id);socket.data.spectatorRoom=null;
    if(former&&former!==room)emitState(former);
    room.managers.set(managerId,m);socket.join(code);socket.data.room=code;socket.data.managerId=managerId;
    cb?.({ok:true,managerId,reconnectToken,state:roomPublic(room,managerId)});emitState(room);
  });

  socket.on('resumeSession', ({code,token},cb)=>{
    code=String(code||'').toUpperCase();const room=rooms.get(code);
    if(!room||!token)return cb?.({ok:false});
    const m=[...room.managers.values()].find(x=>x.reconnectToken===token);
    if(!m)return cb?.({ok:false});
    bindSeatToSocket(room,m,socket);
    cb?.({ok:true,managerId:m.id,state:roomPublic(room,m.id)});emitState(room);
  });

  socket.on('requestDraftSeatRecovery', async ({code,profileCode}={},cb)=>{
    code=String(code||'').trim().toUpperCase();
    const room=rooms.get(code);
    if(!room||room.phase==='lobby')return cb?.({ok:false,error:'No active draft found. Use Join for rooms still in the lobby.'});
    if(socket.data.managerId||socket.data.spectatorRoom)return cb?.({ok:false,error:'Leave your existing session before recovering another seat.'});
    // Per-socket throttle avoids using this route for recovery-code enumeration.
    const now=Date.now(), throttle=socket.data.seatRecoveryThrottle||{attempts:0,until:now+60000};
    if(now>throttle.until){throttle.attempts=0;throttle.until=now+60000;}
    if(++throttle.attempts>5){socket.data.seatRecoveryThrottle=throttle;return cb?.({ok:false,error:'Too many attempts. Try again later.'});}
    socket.data.seatRecoveryThrottle=throttle;
    let profile=null;
    try{profile=await profileByCode(profileCode);}catch{}
    const target=profile&&[...room.managers.values()].find(m=>m.profileId===profile.profile_id);
    // Identical generic failure prevents revealing room membership by testing codes.
    if(!target||target.connected)return cb?.({ok:false,error:'No disconnected draft seat could be recovered with that profile.'});
    const approver=target.id===room.hostId
      ? [...room.managers.values()].find(m=>m.id!==target.id&&m.connected)
      : room.managers.get(room.hostId);
    if(!approver?.connected)return cb?.({ok:false,error:'An authorised approver is not connected. Resume on the original device or ask the host to reconnect first.'});
    if(!room.recoveryRequests)room.recoveryRequests=new Map();
    // One active request per seat; cap room-wide pending requests.
    activeRecoveryRequests(room,approver.id);
    for(const req of room.recoveryRequests.values())if(req.managerId===target.id)
      return cb?.({ok:false,error:'A recovery request for this seat is already awaiting approval.'});
    if(room.recoveryRequests.size>=room.managers.size)return cb?.({ok:false,error:'Too many pending requests. Try later.'});
    const requestId=crypto.randomBytes(16).toString('hex');
    room.recoveryRequests.set(requestId,{requesterSocketId:socket.id,managerId:target.id,approverId:approver.id,createdAt:now});
    cb?.({ok:true,message:`Recovery requested for ${target.name}. Waiting for approval.`});emitState(room);
  });

  socket.on('decideDraftSeatRecovery', ({requestId,approve}={},cb)=>{
    const room=rooms.get(socket.data.room),approver=managerForSocket(room,socket);
    const req=room?.recoveryRequests?.get(String(requestId||''));
    if(!room||!approver||!req||req.approverId!==approver.id)return cb?.({ok:false,error:'Not authorised to handle this recovery.'});
    room.recoveryRequests.delete(requestId);
    const target=room.managers.get(req.managerId),requester=io.sockets.sockets.get(req.requesterSocketId);
    if(Date.now()-req.createdAt>RECOVERY_REQUEST_MS||!requester||!target||target.connected||room.phase==='lobby'){
      if(requester)requester.emit('draftSeatRecoveryDenied',{message:'Recovery expired or the manager has already rejoined.'});
      emitState(room);return cb?.({ok:false,error:'Recovery request expired or is no longer valid.'});
    }
    if(!approve){requester.emit('draftSeatRecoveryDenied',{message:'Seat recovery was declined by the approver.'});
      emitState(room);return cb?.({ok:true});}
    if(requester.data.room||requester.data.managerId||requester.data.spectatorRoom){emitState(room);return cb?.({ok:false,error:'Requesting device already has a room session.'});}
    bindSeatToSocket(room,target,requester,{rotateToken:true});
    requester.emit('draftSeatRecovered',{managerId:target.id,reconnectToken:target.reconnectToken,state:roomPublic(room,target.id)});
    cb?.({ok:true});emitState(room);
  });

  socket.on('leaveLobby', (_,cb)=>{
    const room=rooms.get(socket.data.room),managerId=managerIdForSocket(socket);
    if(!room||room.phase!=='lobby'||!managerId)return cb?.({ok:false,error:'You can only leave cleanly from the lobby.'});
    removeLobbyManager(room,managerId,{notify:false});
    socket.leave(room.code);socket.data.room=null;socket.data.managerId=null;
    cb?.({ok:true});
  });

  socket.on('removeLobbyManager', ({managerId},cb)=>{
    const room=rooms.get(socket.data.room);
    if(!room||room.phase!=='lobby'||!socketIsHost(room,socket))return cb?.({ok:false,error:'Only the host can remove managers from the lobby.'});
    managerId=String(managerId||'');
    if(!managerId||managerId===room.hostId)return cb?.({ok:false,error:'Use Back to Home if you want to leave the lobby yourself.'});
    if(!room.managers.has(managerId))return cb?.({ok:false,error:'That manager is no longer in the lobby.'});
    removeLobbyManager(room,managerId,{notify:true,message:'The host removed you from this lobby. You can rejoin with the room code at any time.'});
    cb?.({ok:true});
  });

  socket.on('setPack', ({pack})=>{
    const room=rooms.get(socket.data.room);const valid=pack==='chaos'||Object.prototype.hasOwnProperty.call(PACKS,pack);
    if(!room||room.phase!=='lobby'||!socketIsHost(room,socket)||!valid && pack!==ACTION.PACK)return;
    if(pack===ACTION.PACK&& !['freeform','blind'].includes(room.mode))room.mode='freeform';
    const enteringAction=room.pack!==ACTION.PACK&&pack===ACTION.PACK;
    const leavingAction=room.pack===ACTION.PACK&&pack!==ACTION.PACK;
    if(enteringAction){room.previousEngine=room.simulationEngine;room.previousSaveToHistory=room.saveToHistory;}
    if(leavingAction)room.simulationEngine=room.previousEngine||'match_beta';
    room.pack=pack;
    if(pack===ACTION.PACK){room.simulationEngine='action_beta';room.saveToHistory=false;}
    else if(leavingAction){room.saveToHistory=room.previousSaveToHistory!==false;room.previousEngine=null;room.previousSaveToHistory=null;}
    else if(room.simulationEngine==='action_beta'){room.simulationEngine='match_beta';room.saveToHistory=true;}
    for(const m of room.managers.values())m.ready=false;emitState(room);
  });

  socket.on('setMode', ({mode},cb)=>{
    const room=rooms.get(socket.data.room);
    if(!room||room.phase!=='lobby'||!socketIsHost(room,socket)||!ACTIVE_MODES.has(mode))return cb?.({ok:false,error:'Invalid game mode.'});
    if(room.pack===ACTION.PACK&&!['freeform','blind'].includes(mode))return cb?.({ok:false,error:'ACTION Beta only supports Freeform and Blind Bid.'});
    room.mode=mode;
    for(const m of room.managers.values()){m.ready=false;if(mode!=='hard')m.formation=null;}
    emitState(room);
  });

  socket.on('setPriorityVisibility', ({visibility},cb)=>{
    const room=rooms.get(socket.data.room);
    if(!room||room.phase!=='lobby'||!socketIsHost(room,socket)||room.mode!=='priority')return cb?.({ok:false,error:'Priority Bid visibility can only be changed by the host in the lobby.'});
    if(!['visible','hidden'].includes(visibility))return cb?.({ok:false,error:'Choose Visible or Hidden.'});
    room.priorityVisibility=visibility;for(const m of room.managers.values())m.ready=false;cb?.({ok:true});emitState(room);
  });

  socket.on('setSimulationEngine', ({engine},cb)=>{
    const room=rooms.get(socket.data.room);
    if(!room||room.phase!=='lobby'||!socketIsHost(room,socket))return cb?.({ok:false,error:'Only the host can select the engine in the lobby.'});
    if(room.pack===ACTION.PACK)return cb?.({ok:false,error:'Action Sim Beta is the required engine for this experimental pack.'});
    if(!['classic','match_beta'].includes(engine))return cb?.({ok:false,error:'Invalid simulation engine.'});
    room.simulationEngine=engine;room.saveToHistory=true;
    for(const m of room.managers.values())m.ready=false;
    cb?.({ok:true});emitState(room);
  });

  socket.on('setSaveToHistory', ({save},cb)=>{
    const room=rooms.get(socket.data.room);
    if(!room||room.phase!=='lobby'||!socketIsHost(room,socket))return cb?.({ok:false,error:'Only the host can change this before the draft starts.'});
    if(room.pack===ACTION.PACK)return cb?.({ok:false,error:'Action Sim Beta never writes to permanent Records.'});
    room.saveToHistory=save!==false;cb?.({ok:true});emitState(room);
  });

  socket.on('setFormation', ({formation})=>{
    const room=rooms.get(socket.data.room);
    if(!room||room.phase!=='lobby'||room.mode!=='hard'||!HARD_FORMATIONS[formation])return;
    const m=managerForSocket(room,socket);if(!m)return;
    m.formation=formation;m.ready=false;emitState(room);
  });

  socket.on('setReady', ({ready})=>{
    const room=rooms.get(socket.data.room);if(!room||room.phase!=='lobby')return;
    const m=managerForSocket(room,socket);if(!m)return;
    if(room.mode==='hard'&&!m.formation)return;
    m.ready=!!ready;emitState(room);
  });

  socket.on('startDraft', (_,cb)=>{
    const room=rooms.get(socket.data.room);if(!room||!socketIsHost(room,socket))return;
    if(room.managers.size<2)return cb?.({ok:false,error:'At least 2 managers are required.'});
    if(room.pack===ACTION.PACK&&(room.simulationEngine!=='action_beta'||!['freeform','blind'].includes(room.mode)))return cb?.({ok:false,error:'Action Sim Beta requires Freeform or Blind Bid and its own engine.'});
    if([...room.managers.values()].some(m=>!m.ready))return cb?.({ok:false,error:'Everyone must be ready.'});
    if(room.mode==='hard'&&[...room.managers.values()].some(m=>!m.formation))return cb?.({ok:false,error:'Everyone must choose a formation and be ready.'});
    for(const m of room.managers.values())resetManagerForDraft(m);
    room.teamAssessments=null;room.matchProfiles=null;room.actionFirstTrace=null;room.actionFixtureSeeds=null;room.simulation=null;room.officialSimulation=null;room.simulationKind='official';room.exhibitionNumber=0;room.simulationRevealCount=0;
    room.draftHistory=[];room.historySaveStatus=null;room.historySaveMessage=null;room.officialCompetitionId=null;room.simulationStarting=false;room.paused=false;room.current=null;clearInterval(room.timer);room.timer=null;
    try{room.pool=buildPool(room);}catch(e){return cb?.({ok:false,error:e.message});}
    room.initialPoolSize=room.pool.length;room.auctionIndex=0;room.shownCount=0;room.phase='draft';
    if(room.mode==='nomination'){
      room.nominationAvailableIds=new Set(room.pool.map(p=>p.id));room.nominationOrder=shuffle([...room.managers.keys()]);room.nominationCursor=-1;
      room.nominationNominatorId=null;room.nominationTimeLeft=null;room.nominationFinalPickManagerId=null;
    }
    cb?.({ok:true});
    if(room.mode==='nomination')startNominationTurn(room);
    else if(room.mode==='priority')startPriorityRound(room);
    else startSequentialNext(room);
  });

  socket.on('bid', ({amount},cb)=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);const c=room?.current;
    if(!room||room.phase!=='draft'||!m||!c||room.mode==='blind'||room.mode==='priority')return;
    if(room.paused)return cb?.({ok:false,error:'The draft is paused.'});
    let cap=0;
    if(room.mode==='freeform'||room.mode==='nomination'){
      if(m.squad.length>=11)return cb?.({ok:false,error:'Your squad is already complete.'});
      cap=maxBidFreeform(m);
    }else{
      if(!playerFitsManagerHard(c.player,m))return cb?.({ok:false,error:'This player does not fit an open position in your formation.'});
      const assignPos=bestAssignmentFor(room,c.player,m);
      if(!assignPos)return cb?.({ok:false,error:'Buying this player in your remaining slots would make it impossible for all teams to complete an XI.'});
      c.bidPosition=assignPos;cap=maxBidHard(m);
    }
    let bid=Number(amount);const min=c.bid+1;if(!Number.isFinite(bid))bid=min;bid=Math.floor(bid);
    if(bid<min)return cb?.({ok:false,error:`Minimum bid is £${min}m.`});
    if(bid>cap)return cb?.({ok:false,error:`Your maximum safe bid is £${cap}m.`});
    c.bid=bid;c.bidderId=m.id;c.outIds?.delete(m.id);if(c.timeLeft<RESET_TIMER)c.timeLeft=RESET_TIMER;
    cb?.({ok:true});if(!maybeResolveCurrent(room))emitState(room);
  });

  socket.on('setAuctionOut', ({out},cb)=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);const c=room?.current;
    if(!room||room.phase!=='draft'||!m||!c||room.mode==='blind'||room.mode==='priority')return cb?.({ok:false,error:'No active open auction.'});
    if(room.paused)return cb?.({ok:false,error:'The draft is paused.'});
    if(c.bidderId===m.id&&out)return cb?.({ok:false,error:'You are currently winning this player.'});
    if(out&&!managerCanBidCurrent(room,m))return cb?.({ok:false,error:'You cannot bid on this player.'});
    if(!c.outIds)c.outIds=new Set();if(out)c.outIds.add(m.id);else c.outIds.delete(m.id);
    cb?.({ok:true});if(!maybeResolveCurrent(room))emitState(room);
  });

  socket.on('nominatePlayer', ({playerId,openingBid},cb)=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);
    if(!room||room.phase!=='draft'||room.mode!=='nomination'||room.current||room.nominationFinalPickManagerId)return cb?.({ok:false,error:'It is not a nomination turn.'});
    if(room.paused)return cb?.({ok:false,error:'The draft is paused.'});
    if(room.nominationNominatorId!==managerIdForSocket(socket))return cb?.({ok:false,error:'It is not your turn to nominate.'});
    const pid=Number(playerId);const player=room.pool.find(p=>p.id===pid&&room.nominationAvailableIds?.has(p.id));
    if(!player)return cb?.({ok:false,error:'That player is no longer available.'});
    let bid=Math.floor(Number(openingBid));if(!Number.isFinite(bid)||bid<MIN_BID)return cb?.({ok:false,error:'Opening bid must be at least £1m.'});
    const cap=maxBidFreeform(m);if(bid>cap)return cb?.({ok:false,error:`Your maximum safe opening bid is £${cap}m.`});
    cb?.({ok:true});startNominationAuction(room,m,player,bid);
  });

  socket.on('nominationFinalPick', ({playerId},cb)=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);
    if(!room||room.phase!=='draft'||room.mode!=='nomination'||room.nominationFinalPickManagerId!==managerIdForSocket(socket)||!m)return;
    if(room.paused)return cb?.({ok:false,error:'The draft is paused.'});
    if(m.squad.length>=11)return cb?.({ok:false,error:'Your squad is complete.'});
    const pid=Number(playerId);const player=room.pool.find(p=>p.id===pid&&room.nominationAvailableIds?.has(p.id));
    if(!player)return cb?.({ok:false,error:'That player is no longer available.'});
    if(m.budget<MIN_BID)return cb?.({ok:false,error:'You do not have £1m available.'});
    room.nominationAvailableIds.delete(player.id);m.budget-=MIN_BID;m.squad.push({...player,price:MIN_BID});
    recordDraftHistory(room,{player},m.id,MIN_BID,false);cb?.({ok:true});
    if(m.squad.length===11)enterPostDraft(room);else emitState(room);
  });

  socket.on('setPriorityBid', ({playerId,amount},cb)=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);const c=room?.current;
    if(!room||room.phase!=='draft'||room.mode!=='priority'||!m||!c||c.priorityStage!=='bidding')return cb?.({ok:false,error:'Priority bidding is not open.'});
    if(room.paused)return cb?.({ok:false,error:'The draft is paused.'});
    if(c.priorityLockedIds?.has(m.id))return cb?.({ok:false,error:'Unlock your decision before changing bids.'});
    if(c.prioritySkippedIds?.has(m.id))return cb?.({ok:false,error:'Unskip before bidding.'});
    const pid=Number(playerId);if(!c.priorityBoard.some(p=>p.id===pid))return cb?.({ok:false,error:'That player is not on this board.'});
    let bid=Math.floor(Number(amount));if(!Number.isFinite(bid)||bid<MIN_BID)bid=MIN_BID;
    const cap=maxBidFreeform(m);if(bid>cap)return cb?.({ok:false,error:`Your maximum safe bid is £${cap}m.`});
    const sheet=c.priorityBids.get(m.id);if(!sheet)return cb?.({ok:false,error:'Bid sheet unavailable.'});
    if(bid>MIN_BID&&[...sheet.entries()].some(([otherPid,v])=>Number(otherPid)!==pid&&Number(v)===bid))return cb?.({ok:false,error:`£${bid}m is already used.`});
    sheet.set(pid,bid);cb?.({ok:true,amount:bid});
  });

  socket.on('setPrioritySkip', ({skip},cb)=>{
    const room=rooms.get(socket.data.room),m=managerForSocket(room,socket),c=room?.current;
    if(!room||room.mode!=='priority'||room.phase!=='draft'||!m||c?.priorityStage!=='bidding')return cb?.({ok:false,error:'No active Priority Bid board.'});
    if(room.paused)return cb?.({ok:false,error:'Draft paused.'});
    if(c.priorityLockedIds.has(m.id))return cb?.({ok:false,error:'Unlock your decision first.'});
    if(!c.priorityBids.has(m.id))return cb?.({ok:false,error:'Your squad is already complete.'});
    if(skip){
      if((m.prioritySkipsUsed||0)>=3)return cb?.({ok:false,error:'You have used all three skips.'});
      if(11-m.squad.length>14-c.priorityRound)return cb?.({ok:false,error:'You must sign a player now to complete your XI.'});
      c.prioritySkippedIds.add(m.id);
    }else c.prioritySkippedIds.delete(m.id);
    cb?.({ok:true});emitState(room);
  });

  socket.on('setPriorityLock', ({locked},cb)=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);const c=room?.current;
    if(!room||room.phase!=='draft'||room.mode!=='priority'||!m||!c||c.priorityStage==='result')return cb?.({ok:false,error:'No Priority Bid decision is open.'});
    if(room.paused)return cb?.({ok:false,error:'The draft is paused.'});
    const participants=priorityParticipants(room,c);if(!participants.some(x=>x.id===m.id))return cb?.({ok:false,error:'You are not part of this decision.'});
    if(!c.priorityLockedIds)c.priorityLockedIds=new Set();if(locked)c.priorityLockedIds.add(m.id);else c.priorityLockedIds.delete(m.id);
    cb?.({ok:true});emitState(room);
    if(allPriorityLocked(room)){
      if(c.priorityStage==='tiebreak')resolvePriorityTiebreak(room);else beginPriorityResolution(room);
    }
  });

  socket.on('setPriorityTieBid', ({amount},cb)=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);const c=room?.current;
    if(!room||room.phase!=='draft'||room.mode!=='priority'||!m||!c||c.priorityStage!=='tiebreak')return cb?.({ok:false,error:'No Priority Bid tiebreak is open.'});
    if(room.paused)return cb?.({ok:false,error:'The draft is paused.'});
    if(!(c.priorityTieEligibleIds||[]).includes(m.id))return cb?.({ok:false,error:'You are not part of this tiebreak.'});
    if(c.priorityLockedIds?.has(m.id))return cb?.({ok:false,error:'Unlock your decision before changing it.'});
    const min=Number(c.priorityTieMin?.get(m.id)||MIN_BID);let bid=Math.floor(Number(amount));if(!Number.isFinite(bid))bid=min;
    if(bid<min)return cb?.({ok:false,error:`Your tiebreak bid cannot be lower than £${min}m.`});
    const cap=maxBidFreeform(m);if(bid>cap)return cb?.({ok:false,error:`Your maximum safe bid is £${cap}m.`});
    c.priorityTieBids.set(m.id,bid);cb?.({ok:true,amount:bid});
  });

  socket.on('setBlindBid', ({amount},cb)=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);const c=room?.current;
    if(!room||room.phase!=='draft'||room.mode!=='blind'||!m||!c)return;
    if(room.paused)return cb?.({ok:false,error:'The draft is paused.'});
    if(c.blindLockedIds?.has(m.id))return cb?.({ok:false,error:'Unlock your decision before changing it.'});
    const participants=blindParticipants(room,c);if(!participants.some(x=>x.id===m.id))return cb?.({ok:false,error:'You are not part of this bidding round.'});
    let bid=Math.floor(Number(amount));if(!Number.isFinite(bid)||bid<0)bid=0;
    const min=(c.blindStage||1)===2?(c.blindCarryMin?.get(m.id)||0):0;
    if(bid<min)return cb?.({ok:false,error:`Your tiebreak bid cannot be lower than £${min}m.`});
    const cap=maxBidFreeform(m);if(bid>cap)return cb?.({ok:false,error:`Your maximum safe bid is £${cap}m.`});
    c.blindBids.set(m.id,bid);cb?.({ok:true});
  });

  socket.on('setBlindLock', ({locked},cb)=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);const c=room?.current;
    if(!room||room.phase!=='draft'||room.mode!=='blind'||!m||!c)return;
    if(room.paused)return cb?.({ok:false,error:'The draft is paused.'});
    const participants=blindParticipants(room,c);if(!participants.some(x=>x.id===m.id))return cb?.({ok:false,error:'You are not part of this bidding round.'});
    if(!c.blindLockedIds)c.blindLockedIds=new Set();if(locked)c.blindLockedIds.add(m.id);else c.blindLockedIds.delete(m.id);
    cb?.({ok:true});emitState(room);maybeResolveBlind(room);
  });

  socket.on('setFinalFormation', ({formation})=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);
    if(!room||room.phase!=='team_build'||!isFreeformLike(room.mode)||!m||!Object.hasOwn(room.pack===ACTION.PACK?ACTION_FORMATIONS:FREEFORM_FORMATIONS,formation))return;
    m.finalFormation=formation;m.teamReady=false;m.lineup=bestFitLineup(m,formation,room.pack);m.tactics={style:'balanced',creator:null,scorer:null,anchor:null};emitState(room);
  });

  socket.on('setLineupSlot', ({slotIndex,playerId})=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);
    if(!room||room.phase!=='team_build'||!isFreeformLike(room.mode)||!m||!m.finalFormation)return;
    const idx=Number(slotIndex),pid=Number(playerId);if(!Number.isInteger(idx)||idx<0||idx>10||!m.squad.some(p=>p.id===pid))return;
    if(!Array.isArray(m.lineup)||m.lineup.length!==11)m.lineup=m.squad.map(p=>p.id);
    const oldIndex=m.lineup.indexOf(pid),displaced=m.lineup[idx];if(oldIndex>=0&&oldIndex!==idx)m.lineup[oldIndex]=displaced;
    m.lineup[idx]=pid;m.teamReady=false;m.tactics={style:'balanced',creator:null,scorer:null,anchor:null};emitState(room);
  });

  socket.on('setTactics', ({style,creator,scorer,anchor}={},cb)=>{
    const room=rooms.get(socket.data.room),m=managerForSocket(room,socket);
    if(!room||!['match_beta','action_beta'].includes(room.simulationEngine)||room.phase!=='team_build'||!m)return cb?.({ok:false,error:'Tactical choices are not currently open.'});
    if(room.simulationEngine==='action_beta'){
      if(!['balanced','possession','direct','high-press','counter'].includes(style))return cb?.({ok:false,error:'Choose a valid playing style.'});
      m.tactics={style,creator:null,scorer:null,anchor:null};m.teamReady=false;cb?.({ok:true});emitState(room);return;
    }
    const normalized={style,creator:creator||null,scorer:scorer||null,anchor:anchor||null};
    try{
      const entries=isFreeformLike(room.mode)?freeformLineupEntries(m):hardLineupEntries(m);
      MATCH.prepare(assessLineup(entries,room.pack),normalized);
      m.tactics=normalized;m.teamReady=false;cb?.({ok:true});emitState(room);
    }catch(e){cb?.({ok:false,error:e.message});}
  });

  socket.on('setTeamReady', ({ready},cb)=>{
    const room=rooms.get(socket.data.room);const m=managerForSocket(room,socket);
    if(!room||room.phase!=='team_build'||!(isFreeformLike(room.mode)||room.simulationEngine==='match_beta')||!m)return;
    if(ready&&isFreeformLike(room.mode)&&!validLineup(m,room.pack))return cb?.({ok:false,error:'Choose a formation and place all 11 players before setting your team.'});
    if(ready&&room.simulationEngine==='match_beta'){try{const entries=isFreeformLike(room.mode)?freeformLineupEntries(m):hardLineupEntries(m);const assessment=assessLineup(entries,room.pack);MATCH.validateManualSelections(assessment,m.tactics||{});MATCH.prepare(assessment,m.tactics||{});}catch(e){return cb?.({ok:false,error:e.message});}}
    if(ready&&room.pack===ACTION.PACK){try{ACTION.assess(freeformLineupEntries(m,ACTION.PACK),m.finalFormation);}catch(e){return cb?.({ok:false,error:e.message});}}
    m.teamReady=!!ready;
    if(allTeamsReady(room)){try{enterReveal(room);}catch(e){m.teamReady=false;return cb?.({ok:false,error:'Action Sim team assessment failed: '+e.message});}}
    else emitState(room);cb?.({ok:true});
  });

  socket.on('commissionPause', ({paused},cb)=>{
    const room=rooms.get(socket.data.room);if(!room||room.phase!=='draft'||!socketIsHost(room,socket))return;
    room.paused=!!paused;if(!room.paused&&room.nominationFinalPickManagerId)scheduleOfflineNominationFinalPick(room);cb?.({ok:true});emitState(room);
  });

  socket.on('commissionRestartAuction', (_,cb)=>{
    const room=rooms.get(socket.data.room);const c=room?.current;
    if(!room||room.phase!=='draft'||!socketIsHost(room,socket)||!c)return cb?.({ok:false,error:'There is no active auction to restart.'});
    clearInterval(room.timer);room.timer=null;
    if(room.mode==='priority'){
      if(!restartPriorityRound(room))return cb?.({ok:false,error:'This Priority Bid round has already resolved.'});
    }else if(room.mode==='blind'){
      c.timeLeft=START_TIMER;c.blindStage=1;c.blindTieEligibleIds=[];c.blindCarryMin=new Map();c.blindLockedIds=new Set();c.blindSettledNoticeIds=new Set();
      c.blindBids=new Map([...room.managers.values()].filter(m=>m.squad.length<11).map(m=>[m.id,0]));emitState(room);startBlindTimer(room);
    }else{
      c.timeLeft=START_TIMER;c.outIds=new Set();c.bidPosition=null;c.bid=c.openingBid||0;c.bidderId=c.openingBidderId||null;
      c.mandatoryIds=room.mode==='freeform'?computeMandatoryFreeform(room):(room.mode==='hard'?computeMandatoryHard(room,c.player):[]);
      emitState(room);startOpenAuctionTimer(room);
    }
    cb?.({ok:true});
  });

  socket.on('commissionSkipCurrent', (_,cb)=>{
    const room=rooms.get(socket.data.room);const c=room?.current;
    if(!room||room.phase!=='draft'||!socketIsHost(room,socket)||!c)return cb?.({ok:false,error:'There is no active player to skip.'});
    if(room.mode==='priority')return cb?.({ok:false,error:'Priority Bid rounds cannot be skipped because every board player must be allocated.'});
    if((room.mode==='freeform'||room.mode==='blind')&&!skippingCurrentIsSafeFreeform(room))return cb?.({ok:false,error:'This player cannot be skipped because the remaining pool is needed to complete the squads.'});
    if(room.mode==='hard'&&!skippingCurrentIsSafeHard(room))return cb?.({ok:false,error:'This player cannot be skipped because Hard Mode needs them to complete the formations.'});
    clearInterval(room.timer);room.timer=null;recordDraftHistory(room,c,null,0,false);
    if(room.mode==='blind')for(const m of room.managers.values())sendAuctionNotice(room,m.id,`Commissioner skipped ${c.player.name}.`,`closed`);
    room.current=null;emitState(room);cb?.({ok:true});advanceAfterAuction(room);
  });

  socket.on('commissionAbandonDraft', (_,cb)=>{
    const room=rooms.get(socket.data.room);if(!room||!['draft','team_build'].includes(room.phase)||!socketIsHost(room,socket))return;
    clearTimeout(room.offlineFinalPickTimer);room.offlineFinalPickTimer=null;clearInterval(room.timer);room.timer=null;room.phase='lobby';room.pool=[];room.initialPoolSize=0;room.auctionIndex=0;room.shownCount=0;room.current=null;room.paused=false;
    room.teamAssessments=null;room.matchProfiles=null;room.actionFirstTrace=null;room.actionFixtureSeeds=null;room.simulation=null;room.officialSimulation=null;room.simulationRevealCount=0;room.draftHistory=[];room.historySaveStatus=null;room.historySaveMessage=null;room.officialCompetitionId=null;room.simulationStarting=false;
    room.recoveryRequests?.clear();room.nominationAvailableIds=new Set();room.nominationOrder=[];room.nominationNominatorId=null;room.nominationTimeLeft=null;room.nominationFinalPickManagerId=null;
    for(const m of room.managers.values()){resetManagerForDraft(m);m.ready=false;if(room.mode!=='hard')m.formation=null;}
    cleanupOfflineLobbySeats(room);cb?.({ok:true});emitState(room);
  });

  socket.on('startSimulation', async (_,cb)=>{
    const room=rooms.get(socket.data.room);
    if(!room||room.phase!=='reveal'||!socketIsHost(room,socket)||!room.teamAssessments)return;
    if(room.simulationStarting)return cb?.({ok:false,error:'Simulation already running.'});
    room.simulationStarting=true;room.simulationCompletedFixtures=0;room.simulationTotalFixtures=room.pack===ACTION.PACK?room.managers.size*gamesPerTeam(room.managers.size)/2:0;emitState(room);
    try{
      const completed=await runSelectedEngineAsync(room,{official:true});
      room.simulation=completed;room.officialSimulation=completed;room.simulationKind='official';room.exhibitionNumber=0;room.simulationRevealCount=0;
      if(room.pack!==ACTION.PACK)recordSessionCompetition(room,room.simulation);
      room.phase='results';
      if(room.pack===ACTION.PACK){room.historySaveStatus='saving';room.historySaveMessage='Saving to separate Action Sim Beta Records…';}
      else if(room.saveToHistory===false){room.historySaveStatus='practice';room.historySaveMessage='Practice game — this official simulation will not affect permanent leaderboards.';}
      else{room.historySaveStatus='saving';room.historySaveMessage='Saving official season to All-Time Records…';}
      emitState(room);
      const saveResult=room.pack===ACTION.PACK?await saveActionCompetition(room,room.simulation):await saveOfficialCompetition(room,room.simulation);
      room.historySaveStatus=saveResult.status;room.historySaveMessage=saveResult.message;room.simulationStarting=false;
      cb?.({ok:true,historySaveStatus:saveResult.status});emitState(room);
    }catch(e){room.simulationStarting=false;room.actionFirstTrace=null;room.actionFixtureSeeds=null;console.error('Selected simulation failed:',e);cb?.({ok:false,error:'Simulation failed without changing this room: '+e.message});emitState(room);}
  });

  socket.on('resimulateSeason', async (_,cb)=>{
    const room=rooms.get(socket.data.room);if(!room||room.phase!=='results'||!socketIsHost(room,socket)||!room.teamAssessments||!room.officialSimulation)return;
    if(room.simulationStarting)return cb?.({ok:false,error:'Simulation already running.'});
    const total=room.simulation?.gameweeks?.length||room.simulation?.matches?.length||0;if((room.simulationRevealCount||0)<total)return cb?.({ok:false,error:'Finish revealing the current simulation first.'});
    room.simulationStarting=true;room.simulationCompletedFixtures=0;room.simulationTotalFixtures=room.pack===ACTION.PACK?room.managers.size*gamesPerTeam(room.managers.size)/2:0;emitState(room);
    try{const next=await runSelectedEngineAsync(room,{official:false});room.simulation=next;room.simulationKind='exhibition';room.exhibitionNumber=(room.exhibitionNumber||0)+1;room.simulationRevealCount=0;
      room.simulationStarting=false;cb?.({ok:true});emitState(room);}
    catch(e){room.simulationStarting=false;cb?.({ok:false,error:'Re-simulation failed: '+e.message});emitState(room);}
  });

  socket.on('viewOfficialSimulation', (_,cb)=>{
    const room=rooms.get(socket.data.room);if(room?.simulationStarting)return cb?.({ok:false,error:'Simulation already running.'});if(!room||room.phase!=='results'||!socketIsHost(room,socket)||!room.officialSimulation)return;
    room.simulation=room.officialSimulation;room.simulationKind='official';room.simulationRevealCount=room.simulation.gameweeks?.length||room.simulation.matches?.length||0;cb?.({ok:true});emitState(room);
  });

  socket.on('revealNextMatch', (_,cb)=>{
    const room=rooms.get(socket.data.room);if(!room||room.phase!=='results'||!socketIsHost(room,socket)||!room.simulation)return;
    const total=room.simulation.gameweeks?.length||room.simulation.matches?.length||0;room.simulationRevealCount=Math.min(total,(room.simulationRevealCount||0)+1);cb?.({ok:true});emitState(room);
  });

  socket.on('revealAllMatches', (_,cb)=>{
    const room=rooms.get(socket.data.room);if(!room||room.phase!=='results'||!socketIsHost(room,socket)||!room.simulation)return;
    room.simulationRevealCount=room.simulation.gameweeks?.length||room.simulation.matches?.length||0;cb?.({ok:true});emitState(room);
  });

  socket.on('exportMatchBetaAudit', ({code}={},cb)=>{
    const room=rooms.get(socket.data.room),m=managerForSocket(room,socket);
    if(!room||!m||room.phase!=='results'||room.simulationEngine!=='match_beta'||!room.officialSimulation)return cb?.({ok:false,error:'No completed Project MATCH season to export.'});
    if(!ADMIN_CODE)return cb?.({ok:false,error:'Developer audit is unavailable: ADMIN_CODE has not been configured.'});
    // Security is enforced on the server on every request, not via a hidden
    // button, cached browser token, or the Records admin screen's session flag.
    const now=Date.now();
    const attempts=socket.data.matchAuditAuthAttempts||{count:0,resetAt:now+5*60*1000};
    if(now>attempts.resetAt){attempts.count=0;attempts.resetAt=now+5*60*1000;}
    if(attempts.count>=5)return cb?.({ok:false,error:'Too many incorrect admin code attempts. Reconnect later to retry.'});
    if(typeof code!=='string'||code.length>128||!adminCodeMatches(code)){
      attempts.count++;socket.data.matchAuditAuthAttempts=attempts;
      return cb?.({ok:false,error:'Incorrect admin code.'});
    }
    attempts.count=0;socket.data.matchAuditAuthAttempts=attempts;
    const sim=room.officialSimulation;
    const file={engine:'match_beta',engineVersion:sim.betaVersion,betaVersion:sim.betaVersion,pack:room.pack,auctionMode:room.mode,
      players:[...room.managers.values()].map(manager=>({manager:manager.name,formation:manager.finalFormation||manager.formation,
        lineup:manager.lineup.map((id,i)=>({slot:(isFreeformLike(room.mode)?FREEFORM_FORMATIONS[manager.finalFormation]:HARD_FORMATIONS[manager.formation])[i],playerId:id,playerName:manager.squad.find(p=>p.id===id)?.name})),
        tactics:room.matchProfiles.get(manager.id).selection,
        ratings:Object.fromEntries(['overall','attack','midfield','defence','teamBalance','width','positionalFit'].map(k=>[k,room.teamAssessments.get(manager.id)[k]]))})),
      matches:sim.matches.map(x=>({matchNumber:x.matchNumber,gameweek:x.gameweekNumber,home:x.homeName,away:x.awayName,homeGoals:x.homeGoals,awayGoals:x.awayGoals,seed:x.matchSeed,...x.betaAudit})),
      champion:room.managers.get(sim.championId)?.name||null};
    cb?.({ok:true,data:file});
  });

  socket.on('exportActionBetaAudit', ({code}={},cb)=>{
    const room=rooms.get(socket.data.room),manager=managerForSocket(room,socket);
    if(!room||!manager||room.phase!=='results'||room.pack!==ACTION.PACK||!room.officialSimulation||!room.actionFirstTrace)
      return cb?.({ok:false,error:'No completed official Action Sim Beta season is available for export.'});
    if(!ADMIN_CODE)return cb?.({ok:false,error:'Admin exports require the configured ADMIN_CODE.'});
    const now=Date.now();const attempts=socket.data.actionAuditAuthAttempts||{count:0,resetAt:now+5*60*1000};
    if(now>attempts.resetAt){attempts.count=0;attempts.resetAt=now+5*60*1000;}
    if(attempts.count>=5)return cb?.({ok:false,error:'Too many incorrect admin code attempts.'});
    if(typeof code!=='string'||code.length>128||!adminCodeMatches(code)){
      attempts.count++;socket.data.actionAuditAuthAttempts=attempts;
      return cb?.({ok:false,error:'Incorrect admin code.'});
    }
    attempts.count=0;socket.data.actionAuditAuthAttempts=attempts;
    const sim=room.officialSimulation;
    const teams=[...room.managers.values()].map(m=>({managerId:m.id,name:m.name,
      formation:m.finalFormation,style:m.tactics?.style||'balanced',ratings:ACTION.publicAssessment(room.teamAssessments.get(m.id)),
      lineup:freeformLineupEntries(m,ACTION.PACK).map(({player,slot})=>({playerId:player.id,name:player.name,slot}))}));
    return cb?.({ok:true,data:{schemaVersion:'action-beta-export-1',engineVersion:ACTION.VERSION,
      room:{pack:room.pack,mode:room.mode,managerCount:teams.length},teams,
      competition:{matches:sim.matches,gameweeks:sim.gameweeks,progressTables:sim.progressTables,table:sim.table,
        playoffs:sim.playoffs,championId:sim.championId,seasonPlayerStats:sim.playerStats,fixtureSeeds:room.actionFixtureSeeds},
      firstMatchDiagnostic:room.actionFirstTrace}});
  });

  socket.on('playAgain', (_,cb)=>{
    const room=rooms.get(socket.data.room);if(room?.simulationStarting)return cb?.({ok:false,error:'Simulation already running.'});if(!room||!['finished','reveal','results'].includes(room.phase)||!socketIsHost(room,socket))return;
    clearTimeout(room.offlineFinalPickTimer);room.offlineFinalPickTimer=null;clearInterval(room.timer);room.timer=null;room.phase='lobby';room.pool=[];room.initialPoolSize=0;room.auctionIndex=0;room.shownCount=0;room.current=null;room.paused=false;
    room.teamAssessments=null;room.matchProfiles=null;room.actionFirstTrace=null;room.actionFixtureSeeds=null;room.simulation=null;room.officialSimulation=null;room.simulationKind='official';room.exhibitionNumber=0;room.simulationRevealCount=0;room.draftHistory=[];room.historySaveStatus=null;room.historySaveMessage=null;room.officialCompetitionId=null;room.simulationStarting=false;room.saveToHistory=room.pack!==ACTION.PACK;
    room.recoveryRequests?.clear();room.nominationAvailableIds=new Set();room.nominationOrder=[];room.nominationCursor=-1;room.nominationNominatorId=null;room.nominationTimeLeft=null;room.nominationFinalPickManagerId=null;
    for(const m of room.managers.values()){resetManagerForDraft(m);m.ready=false;if(room.mode!=='hard')m.formation=null;}
    cleanupOfflineLobbySeats(room);cb?.({ok:true});emitState(room);
  });

  socket.on('disconnect',()=>{
    const watched=rooms.get(socket.data.spectatorRoom);
    if(watched){watched.spectators?.delete(socket.id);emitState(watched);}
    for(const room of rooms.values()){
      let changed=false;for(const [id,req] of room.recoveryRequests||[]){
        if(req.requesterSocketId===socket.id){room.recoveryRequests.delete(id);changed=true;}
      }
      if(changed)emitState(room);
    }
    const code=socket.data.room, managerId=managerIdForSocket(socket);
    const room=rooms.get(code);if(!room||!managerId)return;
    const m=room.managers.get(managerId);if(!m||m.socketId!==socket.id)return;
    m.connected=false;m.socketId=null;
    // Once the auction starts, managers are permanent participants in this competition.
    // Lobby seats still expire after the normal grace period; draft seats never do.
    scheduleLobbyDisconnect(room,m);
    if(room.nominationFinalPickManagerId===m.id)scheduleOfflineNominationFinalPick(room);
    emitState(room);
  });
});

server.listen(PORT,()=>console.log(`Prem Draft running on http://localhost:${PORT}`));
