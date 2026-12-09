'use strict';
/**
 * Prem Draft Action Sim attribute-derived team display assessment (developer/server only).
 * v1.3.1 compatible, without altering the simulation or the approved player database.
 * The original individual Overall is used ONLY to calibrate position scales offline;
 * this file's runtime NEVER reads p.overall.
 * This is a descriptive estimator, not a simulation power multiplier.
 * Outfield-to-GK and GK-to-outfield emergency slots retain effective-25 / locked-70 rule.
 * Never send individual assessments / attributes to ordinary client payloads.
 */
const WEIGHTS=Object.freeze({
  "GK": {
    "gkShotStopping": 0.48,
    "gkCommand": 0.2,
    "gkDistribution": 0.19,
    "gkSweeping": 0.13
  },
  "CB": {
    "defending": 0.45,
    "aerial": 0.2,
    "movement": 0.12,
    "pace": 0.08,
    "passing": 0.08,
    "control": 0.04,
    "vision": 0.03
  },
  "FB": {
    "defending": 0.31,
    "pace": 0.2,
    "movement": 0.15,
    "passing": 0.11,
    "control": 0.1,
    "vision": 0.07,
    "aerial": 0.06
  },
  "DM": {
    "defending": 0.34,
    "passing": 0.22,
    "vision": 0.13,
    "movement": 0.1,
    "control": 0.1,
    "aerial": 0.07,
    "pace": 0.04
  },
  "CM": {
    "passing": 0.29,
    "vision": 0.19,
    "control": 0.15,
    "movement": 0.14,
    "defending": 0.13,
    "pace": 0.07,
    "finishing": 0.03
  },
  "AM": {
    "vision": 0.27,
    "passing": 0.22,
    "control": 0.19,
    "movement": 0.13,
    "finishing": 0.11,
    "pace": 0.05,
    "defending": 0.03
  },
  "WIDE": {
    "control": 0.23,
    "pace": 0.23,
    "movement": 0.17,
    "finishing": 0.16,
    "passing": 0.1,
    "vision": 0.09,
    "defending": 0.02
  },
  "ST": {
    "finishing": 0.31,
    "movement": 0.2,
    "control": 0.17,
    "pace": 0.14,
    "aerial": 0.1,
    "passing": 0.05,
    "vision": 0.03
  }
});
const CALIBRATION=Object.freeze({
  "GK": {
    "slope": 1.0381587449,
    "intercept": -3.0064518955,
    "n": 30
  },
  "CB": {
    "slope": 1.0980673618,
    "intercept": -3.678270335,
    "n": 49
  },
  "FB": {
    "slope": 1.0393809752,
    "intercept": 3.1359713684,
    "n": 40
  },
  "DM": {
    "slope": 1.0354590072,
    "intercept": 2.730017996,
    "n": 20
  },
  "CM": {
    "slope": 1.0286297178,
    "intercept": 3.1293344535,
    "n": 40
  },
  "AM": {
    "slope": 0.85,
    "intercept": 17.746990625,
    "n": 16
  },
  "WIDE": {
    "slope": 0.9368924887,
    "intercept": 11.7922321841,
    "n": 39
  },
  "ST": {
    "slope": 1.0143446753,
    "intercept": 4.236967843,
    "n": 60
  }
});
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const round1=x=>Math.round(x*10)/10;
const roundInt=x=>Math.round(x);
function roleForSlot(slot){const s=String(slot||'').toUpperCase();
 if(s==='GK')return 'GK';
 if(s.includes('CB'))return 'CB';
 if(['LB','RB','LWB','RWB'].includes(s))return 'FB';
 if(s.includes('DM'))return 'DM';
 if(s.includes('CM'))return 'CM';
 if(['AM','CAM','LAM','RAM'].includes(s))return 'AM';
 if(['LW','RW','LM','RM'].includes(s))return 'WIDE';
 if(s.includes('ST')||s==='CF')return 'ST';
 throw Error('Unsupported Action Sim formation slot '+s);
}
function rateAssignedPlayer(p){
 const role=roleForSlot(p.slot);
 if(p.internalSlotAssessment===70){return {role,score:70,emergency:true};}
 // Safety check: a foreign goalkeeper/outfield placement cannot bypass the
 // separate effective-25 and 70 assessment rule by skipping the adapter.
 if(p.originalPosition){
  const originallyGK=p.originalPosition==='GK';
  if(originallyGK!==(role==='GK'))return {role,score:70,emergency:true};
 }
 const weights=WEIGHTS[role],cal=CALIBRATION[role];
 let raw=0;
 for(const [key,w] of Object.entries(weights)){
  const v=p[key];
  if(!Number.isFinite(v)||v<0||v>100)throw Error('Missing/invalid hidden '+key+' in assigned Action Sim lineup');
  raw+=w*v;
 }
 const score=clamp(raw*cal.slope+cal.intercept,25,99.9);
 return {role,score:round1(score),emergency:false};
}
function unitWeights(slot){
 const s=String(slot).toUpperCase();
 if(s==='GK'||s.includes('CB'))return [0,0,1];
 if(['LB','RB'].includes(s))return [0,.15,.85];
 if(['LWB','RWB'].includes(s))return [.18,.12,.70];
 if(s.includes('DM'))return [0,.82,.18];
 if(s.includes('CM'))return [.10,.90,0];
 if(['AM','CAM','LAM','RAM'].includes(s))return [.65,.35,0];
 if(['LM','RM'].includes(s))return [.45,.55,0];
 if(['LW','RW'].includes(s))return [.82,.18,0];
 if(s.includes('ST')||s==='CF')return [1,0,0];
 throw Error('No unit membership for '+s);
}
function rateTeam(team,{internalDiagnostics=false}={}){
 if(!team||!Array.isArray(team.players)||team.players.length!==11)throw Error('Require exactly 11 Action Sim players');
 const seen=new Set(),sums=[0,0,0],weights=[0,0,0],all=[];
 for(const p of team.players){
  if(seen.has(p.id))throw Error('Duplicate Action Sim player');seen.add(p.id);
  const r=rateAssignedPlayer(p),ws=unitWeights(p.slot);all.push(r.score);
  ws.forEach((w,i)=>{sums[i]+=r.score*w;weights[i]+=w;});
 }
 for(let i=0;i<3;i++)if(weights[i]===0)throw Error('Formation missing assessment unit '+i);
 const result={overall:roundInt(all.reduce((a,b)=>a+b,0)/11),
  attack:roundInt(sums[0]/weights[0]),midfield:roundInt(sums[1]/weights[1]),defence:roundInt(sums[2]/weights[2])};
 if(internalDiagnostics)result.individual=team.players.map((p,i)=>({id:p.id,name:p.name,slot:p.slot,score:all[i],role:roleForSlot(p.slot)}));
 return result;
}
module.exports={rateTeam,rateAssignedPlayer,roleForSlot,WEIGHTS,CALIBRATION};
