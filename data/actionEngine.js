'use strict';

/**
 * Prem Draft experimental ACTION engine v0.7.
 * Intentional limitations: provisional action attributes, hand-tuned probabilities, simplified restarts,
 * representative-player positional options. Not integrated with production MATCH.
 * NO preset total goals, team xG, per-player goals or guaranteed winner.
 */
const BASE={
  minutes:90, maxEvents:8500, maxTrace:150,
  pass:{safe:.966,lateral:.924,progressive:.827,through:.532,long:.619,cross:.275,switch:.593},
  passModifiers:{pressure:-0.42,passer:.28,receiver:.08,defender:.20,exposure:.32},
  carryLoss:.072, takeOnSuccess:.51, passClock:[1.91,4.39],
  // Contested possession is more common than a take-on; fouls arise from pressure/challenges.
  foul:{base:.0055,pressure:.025,danger:.004,failedTakeOn:.13},
  // Circulation opens progressive passing lanes, rather than producing endless backward loops.
  recycle:{openingPerSafe:.24,openingPerLateral:.34,openingPerCarry:.10,opportunityDecay:.46},
  carryClock:[1.55,3.55], pauseClock:[15,44],
  shot:{band3:.036,band4:.121,baseBlock:.22},
  shotChoice:{band2:.0026,band3:.0205,band4:.065},
  eventTimeout:10,
  spatial:{pressureWeight:.27,laneWeight:.36,markingWeight:.12,shotBlockWeight:.07},
};
function rng32(seed) {
  let s=(Number(seed)>>>0)||1;
  return ()=>{s=(s+0x6D2B79F5)>>>0; let t=Math.imul(s^(s>>>15),1|s);t^=t+Math.imul(t^(t>>>7),61|t);return ((t^(t>>>14))>>>0)/4294967296;};
}
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const sigmoid=x=>1/(1+Math.exp(-x));
const logit=p=>Math.log(clamp(p,1e-6,1-1e-6)/(1-clamp(p,1e-6,1-1e-6)));
const probAdj=(base, delta)=>sigmoid(logit(base)+delta);
function pickWeighted(items,weight,rng) {
  const ws=items.map((item,i)=>Math.max(.00001,weight(item,i)));
  const sum=ws.reduce((a,b)=>a+b,0);let pick=rng()*sum;
  for(let i=0;i<items.length;i++)if((pick-=ws[i])<=0)return items[i];
  return items[items.length-1];
}
function stats(name){return {name,goals:0, xg:0, shots:0, shotsOnTarget:0,saves:0,
  passes:0,completed:0,byType:{},carries:0,takeons:0,takeonWins:0,
  fouls:0,corners:0,freeKicks:0,throwIns:0,goalKicks:0,
  possessionStarts:0, possessionSeconds:0,highTurnovers:0,
  pressAttempts:0, pressBeaten:0, pressWins:0,events:0,
  highTurnoverReasons:{},highTurnoverOrigins:{},regainReasons:{},foulsWon:0,preparationAtShots:0,exposureAtShots:0,
  goalscorers:{},shotLocations:{},passesByPosition:{},passMatrix:{},passesByBand:[{attempts:0,completed:0},{attempts:0,completed:0},{attempts:0,completed:0},{attempts:0,completed:0},{attempts:0,completed:0}],regainsByBand:[0,0,0,0,0],laneCongestion:0,markedReceptions:0,spatialPasses:0,defenderEngagement:0};}
function simulate(teams,opts={}) {
  if(!Array.isArray(teams)||teams.length!==2)throw new Error('Must supply exactly two teams');
  const cfg={...BASE,...opts.cfg,pass:{...BASE.pass,...opts.cfg?.pass},passModifiers:{...BASE.passModifiers,...opts.cfg?.passModifiers},shot:{...BASE.shot,...opts.cfg?.shot},shotChoice:{...BASE.shotChoice,...opts.cfg?.shotChoice},foul:{...BASE.foul,...opts.cfg?.foul},recycle:{...BASE.recycle,...opts.cfg?.recycle},spatial:{...BASE.spatial,...opts.cfg?.spatial}};
  const seed=opts.seed??1, rand=rng32(seed), trace=[], keepTrace=!!opts.trace;
  const s=[stats(teams[0].name),stats(teams[1].name)];
  for(let i=0;i<2;i++){s[i].individual={};for(const p of teams[i].players)s[i].individual[p.id]={name:p.name,position:p.position,passes:0,completed:0,shots:0,goals:0,carries:0,takeons:0,takeonWins:0,regains:0};}
  const keeperIndex=0;
  const midfielderIndex=ti=>{
    const players=teams[ti].players;
    const ids=players.filter(p=>['CM','DM','AM','LM','RM'].includes(p.position));
    const chosen=ids.sort((a,b)=>Math.abs(a.band-2)-Math.abs(b.band-2))[0]||players.find(p=>p.position!=='GK');
    return chosen.id;
  };
  const strikerIndex=ti=>{
    const players=teams[ti].players;
    const strikers=players.filter(p=>p.position==='ST');
    const chosen=strikers[0]||players.filter(p=>p.position!=='GK').sort((a,b)=>b.band-a.band)[0];
    return chosen.id;
  };
  const attackerIndex=ti=>teams[ti].players.filter(p=>p.position!=='GK').sort((a,b)=>b.band-a.band)[0].id;
  const defenderIndex=ti=>teams[ti].players.filter(p=>p.position!=='GK').sort((a,b)=>a.band-b.band)[0].id;
  let traceRecordedCount=0;
  let t=0,active=0,events=0, team=rand()<.5?0:1,carrier=midfielderIndex(team), band=2,lane=1,phase='kickoff';
  const firstKickoffTeam=team;
  let halftimeDone=false;
  let exposed=[0,0],opening=0,recycles=0,preparedAttack=0;
  // Real pitch coordinates in metres, always attacking left-to-right for the possessing side.
  // On a turnover the viewpoint is mirrored; a retained ball keeps its actual location.
  let ballX=52.5,ballY=34;
  const zoneX=(b,offset=.5)=>clamp((b+offset)*21,1,104);
  const zoneY=(l)=>clamp(11.3+22.7*l,2,66);
  const syncZone=()=>{band=clamp(Math.floor(ballX/21),0,4);lane=clamp(Math.floor(ballY/(68/3)),0,2);};
  // Formation coordinates are strategic anchors. Nearby defenders step towards the ball,
  // particularly under a press, but players do not teleport to the ball.
  const location=(p,defTeam,press=.5,exposure=0)=>{
    const defence=defTeam!==team;
    const relBand=defence?4-p.band:p.band;
    const relLane=defence?2-p.lane:p.lane;
    const homeX=zoneX(relBand),homeY=zoneY(relLane);
    const towardBall=defence ? clamp(.12+press*.23-exposure*.11,.06,.38) : .12;
    return {x:homeX+(ballX-homeX)*towardBall,y:homeY+(ballY-homeY)*towardBall};
  };
  const segmentDistance=(p,a,b)=>{
    const dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
    const u=den?clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/den,0,1):0;
    const d=Math.hypot(p.x-a.x-u*dx,p.y-a.y-u*dy);
    return {d,u};
  };
  const geometry=(from,to,foeIndex,receiver)=>{
    const foe=teams[foeIndex];const positions=foe.players.filter(p=>p.position!=='GK').map(p=>({player:p,...location(p,foeIndex,foe.tactics.press??.5,exposed[team])}));
    // Effective obstruction reflects the number and proximity of defenders between passer and receiver.
    let obstruction=0;for(const p of positions){const {d,u}=segmentDistance(p,from,to);if(u>.12&&u<.94)obstruction+=Math.exp(-d*d/70)*Math.sin(Math.PI*u);}
    const nearest=Math.min(...positions.map(p=>Math.hypot(p.x-to.x,p.y-to.y)));
    const marking=clamp((13-nearest)/13,0,1);
    const carrierNearest=Math.min(...positions.map(p=>Math.hypot(p.x-from.x,p.y-from.y)));
    const engagement=clamp((12-carrierNearest)/12,0,1);
    return {obstruction:clamp(obstruction/1.55,0,1.5),marking,engagement};
  };
  const ball=()=>({minute:+(t/60).toFixed(2),team:teams[team].name,carrier:teams[team].players[carrier].name,band,lane,x:+ballX.toFixed(1),y:+ballY.toFixed(1),phase,exposure:+exposed[team].toFixed(2),opening:+opening.toFixed(2)});
  const audit=(type,detail={})=>{if(keepTrace){traceRecordedCount++;if(trace.length<cfg.maxTrace)trace.push({...ball(),type,...detail});}};
  const advance=(a,b,play=true)=>{const d=a+(b-a)*rand();t+=d;if(play){active+=d;s[team].possessionSeconds+=d;}exposed[0]=Math.max(0,exposed[0]-d*.035);exposed[1]=Math.max(0,exposed[1]-d*.035);};
  const bestDefender=(ti,currentBand,currentLane)=>{
    const candidates=teams[ti].players.filter(p=>p.position!=='GK');
    return pickWeighted(candidates,p=>{
      const loc=location(p,ti,teams[ti].tactics.press??.5,exposed[team]);
      const dist=Math.hypot(ballX-loc.x,ballY-loc.y);
      return (.08+Math.exp(-dist/18))*(.65+(p.defending-65)/70);
    },rand);
  };
  const change=(newTeam,newBand=2,newLane=1,newCarrier=null,reason='turnover')=>{
    if(newCarrier===null)newCarrier=midfielderIndex(newTeam);
    const old=team,oldBand=band;
    // A turnover mirrors the same physical location, while restarts choose a new location.
    const turnover=old!==newTeam;
    const known=(reason==='interception'||reason==='interception of loose ball'||reason==='carrier dispossessed'||reason==='tackle won'||reason==='shot blocked / clearance');
    if(turnover&&known){ballX=105-ballX;ballY=68-ballY;}
    else{ballX=zoneX(newBand);ballY=zoneY(newLane);}
    team=newTeam;syncZone();carrier=newCarrier;
    const controlledRegain=old!==team&&['interception','interception of loose ball','carrier dispossessed','tackle won'].includes(reason);
    if(controlledRegain){
      s[team].regainsByBand[band]++;if(s[team].individual[newCarrier])s[team].individual[newCarrier].regains++;
      s[team].regainReasons[reason]=(s[team].regainReasons[reason]||0)+1;
      // High turnover (Opta-style): a new controlled open-play possession begins
      // within 40m of the opponent's goal. Since our pitch uses five broad
      // bands (21m each), draw a within-band position instead of declaring all
      // of band 3 'high'; future versions should track exact ball coordinates.
      // Excludes shots, keeper saves, fouls, set pieces, and clearances.
      const recoveryMetres=ballX; // spatially tracked recovery location
      const advancedRegain=recoveryMetres>=65; // <=40m from opponent's goal
      if(advancedRegain){s[team].highTurnovers++;s[team].highTurnoverReasons[reason]=(s[team].highTurnoverReasons[reason]||0)+1;s[team].highTurnoverOrigins[oldBand]=(s[team].highTurnoverOrigins[oldBand]||0)+1;}
    }
    if(old!==team){s[team].possessionStarts++;phase=band>=3?'transition':'build';opening=0;recycles=0;preparedAttack=0;}
    if(reason==='kick-off'){phase='build';exposed=[0,0];}
    audit(reason);
  };
  // A documented restart is the opening event of each half and after every goal.
  // A guaranteed short backward pass starts ordinary live play; no opponent action
  // can happen first. It counts as an actual completed pass, not a cosmetic trace.
  const kickOff=(who,label='kick-off')=>{
    team=who;carrier=strikerIndex(who);ballX=52.5;ballY=34;syncZone();phase='kickoff';
    exposed=[0,0];opening=0;recycles=0;preparedAttack=0;
    s[who].possessionStarts++;
    audit(label,{detail:'centre-circle restart'});
    const from=teams[who].players[carrier];
    const receiver=teams[who].players[midfielderIndex(who)]; // formation-aware backward pass
    const st=s[who];st.passes++;st.completed++;st.individual[carrier].passes++;st.individual[carrier].completed++;
    const kind='kick-off pass';
    const by=st.byType[kind]??{attempts:0,completed:0};by.attempts++;by.completed++;st.byType[kind]=by;
    const bandEntry=st.passesByBand[band];bandEntry.attempts++;bandEntry.completed++;
    const pos=st.passesByPosition[from.position]??{attempts:0,completed:0};pos.attempts++;pos.completed++;st.passesByPosition[from.position]=pos;
    const key=`${band}-${kind}`;const matrix=st.passMatrix[key]??{attempts:0,completed:0};matrix.attempts++;matrix.completed++;st.passMatrix[key]=matrix;
    advance(1.0,1.7,true);
    carrier=receiver.id;ballX=43;ballY=34;syncZone();phase='build';
    audit(kind,{from:from.name,to:receiver.name,passSuccess:1});
  };
  const restart=(who,b,l,c,reason)=>{advance(cfg.pauseClock[0],cfg.pauseClock[1],false);if(reason==='kick-off')kickOff(who);else change(who,b,l,c,reason);};
  const playRestart=(kind,beneficiary,b,l)=>{
    const st=s[beneficiary];
    if(kind==='throw'){st.throwIns++;restart(beneficiary,clamp(b,0,4),l,defenderIndex(beneficiary),'throw-in');}
    else if(kind==='corner'){
      st.corners++;restart(beneficiary,4,l,attackerIndex(beneficiary),'corner');
      // Corner delivery creates a contested shooting opportunity or clearance.
      if(rand()<clamp(.32-((teams[1-beneficiary].players[0].gkCommand??82)-82)*.006,.19,.43)){const candidates=teams[beneficiary].players.filter(p=>p.position!=='GK'&&p.band>=1);const taker=pickWeighted(candidates,p=>Math.max(1,(p.aerial??80)-50),rand);shot(beneficiary,taker.id,4,l,'header');}
      else if(rand()<.7){change(1-beneficiary,1,1,defenderIndex(1-beneficiary),'corner cleared');}
    }
    else if(kind==='goal-kick'){st.goalKicks++;restart(beneficiary,0,1,0,'goal kick');}
    else if(kind==='free-kick'){
      st.freeKicks++;restart(beneficiary,clamp(b,0,4),l,midfielderIndex(beneficiary),'free kick');
      if(b>=4&&rand()<.19)shot(beneficiary,attackerIndex(beneficiary),4,l,'free kick');
    }
  };
  const goal=(which,shooter,from)=>{
    s[which].goals++;
    const nm=teams[which].players[shooter].name;s[which].individual[shooter].goals++;s[which].goalscorers[nm]=(s[which].goalscorers[nm]||0)+1;
    audit('GOAL',{scorer:nm,from,score:s.map(x=>x.goals)});
    restart(1-which,2,1,midfielderIndex(1-which),'kick-off');
  };
  function shot(which,shooter,b,l,shotKind='open play'){
    const p=teams[which].players[shooter],defenders=teams[1-which].players;
    const keeper=defenders[keeperIndex];
    const finishing=(p.finishing-82)/12;
    const keeperSkill=((keeper.gkShotStopping??keeper.keeping)-82)/12;
    const congestion=(1-which===0?teams[0]:teams[1]).tactics.press*.10;
    const space=exposed[which],region=b>=4?'box':b===3?'edge':'deep';
    let base=(b>=4?cfg.shot.band4:b===3?cfg.shot.band3:.018);
    if(shotKind==='header')base*=.68;
    if(shotKind==='free kick')base*=.58;
    const xg=clamp(base*(.77+rand()*.43)*(1+space*.30+preparedAttack*.23),.007,.60);
    const shotPoint={x:ballX,y:ballY};
    const areaDefenders=defenders.filter(d=>d.position!=='GK').map(d=>location(d,1-which,teams[1-which].tactics.press??.5,exposed[which]));
    const nearby=areaDefenders.filter(d=>Math.hypot(d.x-shotPoint.x,d.y-shotPoint.y)<14).length;
    const block=clamp(cfg.shot.baseBlock+congestion-space*.12-preparedAttack*.055+(b===3?.1:0)+cfg.spatial.shotBlockWeight*(nearby-1.2)/3,.05,.47);
    const aerialBonus=shotKind==='header'?((p.aerial??82)-82)/12*.18-((keeper.gkCommand??keeper.keeping)-82)/12*.08:0;
    const conversion=probAdj(xg/(1-block),finishing*.24+ aerialBonus-keeperSkill*.19);
    const st=s[which];st.shots++;st.individual[shooter].shots++;st.individual[shooter].xg=(st.individual[shooter].xg||0)+xg;st.xg+=xg;st.preparationAtShots+=preparedAttack;st.exposureAtShots+=space;st.shotLocations[region]=(st.shotLocations[region]||0)+1;
    s[which].events++;advance(1.1,2.5,true);
    audit('shot',{player:p.name,kind:shotKind,xg:+xg.toFixed(3),block:+block.toFixed(2),conversion:+conversion.toFixed(3),preparedAttack:+preparedAttack.toFixed(2)});preparedAttack=Math.max(0,preparedAttack-.45);
    if(rand()<block){
      if(rand()<.18)playRestart('corner',which,4,l);
      else if(rand()<.22){/* same-team rebound, no turn */change(which,4,l,shooter,'shot blocked / ball retained');}
      else change(1-which,1,1,defenderIndex(1-which),'shot blocked / clearance');
      return;
    }
    if(rand()<.50){
      audit('shot off target',{player:p.name});
      if(rand()<.12)playRestart('corner',which,4,l);
      else playRestart('goal-kick',1-which,0,1);
      return;
    }
    st.shotsOnTarget++;
    if(rand()<conversion/.50){goal(which,shooter,shotKind);return;}
    s[1-which].saves++;s[1-which].individual[keeperIndex].saves=(s[1-which].individual[keeperIndex].saves||0)+1;
    if(rand()<clamp(.22-((keeper.gkShotStopping??keeper.keeping)-82)*.004,.10,.36)){
      if(rand()<.42)playRestart('corner',which,4,l);
      else change(which,4,l,shooter,'saved / rebound');
    } else change(1-which,0,1,keeperIndex,'keeper save');
  }
  // All styles can progress: possession moves defenders via recycling; direct play
  // uses fewer, riskier long balls. Stale circulation increases pressure to advance.
  const weightedType=(b,lc,pressure,tactics,actor)=>{
    const d=clamp(tactics.directness||0,-1,1), pr=tactics.risk||0;
    const construction=Math.max(0,-d);
    const chance=opening*construction;
    const vision=((actor.vision??actor.passing)-82)/12;
    const needProgress=b<=1?1.30:1;
    const opts=[
      ['safe',(b<=2?.19:.10)*Math.exp(-.25*d+pressure*.43)/(1+.27*recycles)],
      ['lateral',(.26)*Math.exp(-.23*d+pressure*.18)/(1+.31*recycles)],
      ['progressive',(b>=4?.10:.33)*Math.exp(.14*d+pr*.20+chance*.80+vision*.12)*needProgress],
      ['through',(b>=2&&b<=3?.061:.011)*Math.exp(.49*d+.25*pr+chance*.42+vision*.18)],
      ['long',(b<=2?.11:.021)*Math.exp(.75*d-chance*.24)],
      ['cross',(b>=3&&lc!==1?.10:.010)*Math.exp(.18*d+chance*.15)],
      ['switch',(lc!==1?.060:.020)*Math.exp(.20*d+chance*.48+vision*.11)],
    ];
    return pickWeighted(opts,x=>x[1],rand)[0];
  };
  const receive=(which,kind,b,l,excludeId)=>{
    const side=teams[which].players;
    const candidates=side.filter(p=>p.id!==excludeId&&(p.position!=='GK'||(kind==='safe'&&b<=2)));
    const selected=pickWeighted(candidates,p=>{
      const bd=Math.abs(p.band-b), ld=Math.abs(p.lane-l);
      let w=Math.exp(-1.35*bd-1*ld);
      if(kind==='cross')w*=p.band>=3?3:0.02;
      if(kind==='through')w*=p.band>=3?3:.2;
      if(kind==='safe')w*=p.band<=b?2.0:.42;
      return w*(.7+(p.movement-65)/90);
    },rand);
    return selected;
  };
  kickOff(firstKickoffTeam,'first-half kick-off');
  while(t<cfg.minutes*60&&events<cfg.maxEvents){
    if(!halftimeDone&&t>=cfg.minutes*30){
      halftimeDone=true;audit('half-time');kickOff(1-firstKickoffTeam,'second-half kick-off');
    }
    events++;s[team].events++;
    const own=teams[team],foe=teams[1-team],actor=own.players[carrier];
    const defender=bestDefender(1-team,band,lane);
    const pressLevel=clamp((foe.tactics.press??.5),0,1);
    const pressZone=band<=2?1:band===3?.55:.17;
    const defenderLoc=location(defender,1-team,pressLevel,exposed[team]);
    const engagement=clamp((19-Math.hypot(ballX-defenderLoc.x,ballY-defenderLoc.y))/19,0,1);
    const pressure=clamp(.15+.53*pressLevel*pressZone+.06*rand()-(exposed[team]*.23)+cfg.spatial.pressureWeight*(engagement-.36),0,.9);
    s[team].defenderEngagement+=engagement;
    const hasPress=rand()<pressLevel*pressZone*.33;
    if(hasPress){s[1-team].pressAttempts++;audit('press initiated',{pressure:+pressure.toFixed(2),defender:defender.name});}
    // A foul is a consequence of a challenged ball carrier, rather than a
    // magic match-wide foul counter. More pressure, skill mismatch and danger
    // raise contact risk; winning a foul preserves possession via a restart.
    const attackerControl=(actor.control-82)/12;
    const defenderDef=(defender.defending-82)/12;
    // Dedicated goalkeeper possession route: distribute, throw, or clear only.
    // Never choose outfield carry, take-on or shot actions.
    if(actor.position==='GK'){
      const dist=actor.gkDistribution??actor.passing;
      const underPress=clamp(pressure+pressLevel*.12,0,1);
      const kind=rand()<(.75-underPress*.3)?'goalkeeper short pass':(rand()<.45?'goalkeeper throw':'goalkeeper long clearance');
      const options=own.players.filter(p=>p.position!=='GK');
      const rec=pickWeighted(options,p=>{
        const isBack=p.band<=2;
        return (kind==='goalkeeper short pass'?(isBack?2.8:.08):kind==='goalkeeper throw'?(isBack?2:.24):(p.band>=2?2:.5))*(.6+(p.movement-65)/90);
      },rand);
      const targetBand=kind==='goalkeeper short pass'?clamp(rec.band,0,2):kind==='goalkeeper throw'?clamp(rec.band,1,3):clamp(rec.band+1,2,4);
      const base=kind==='goalkeeper short pass'?.945:kind==='goalkeeper throw'?.94:.69;
      const success=probAdj(base,(dist-82)/12*.28-underPress*.31-(defender.defending-82)/12*.11);
      const pst=s[team];pst.passes++;pst.individual[carrier].passes++;
      const by=pst.byType[kind]??{attempts:0,completed:0};by.attempts++;pst.byType[kind]=by;
      const bstats=pst.passesByBand[band];bstats.attempts++;
      const pos=pst.passesByPosition.GK??{attempts:0,completed:0};pos.attempts++;pst.passesByPosition.GK=pos;
      const key=`${band}-${kind}`;const matrix=pst.passMatrix[key]??{attempts:0,completed:0};matrix.attempts++;pst.passMatrix[key]=matrix;
      advance(...cfg.passClock,true);
      if(rand()<success){
        pst.completed++;pst.individual[carrier].completed++;by.completed++;pos.completed++;bstats.completed++;matrix.completed++;
        carrier=rec.id;ballX=zoneX(targetBand);ballY=zoneY(rec.lane);syncZone();phase='build';
        audit(kind,{to:rec.name,successProb:+success.toFixed(3)});
      }else if(rand()<.13){playRestart('throw',1-team,4-targetBand,2-rec.lane);}
      else change(1-team,4-targetBand,2-rec.lane,defender.id,'interception');
      continue;
    }
    const foulProb=clamp(cfg.foul.base+cfg.foul.pressure*pressure+cfg.foul.danger*(band>=3?1:0)
      +.004*Math.max(0,defenderDef-attackerControl),.001,.070);
    if(rand()<foulProb){
      const beneficiary=team,offender=1-team;
      s[offender].fouls++;s[beneficiary].foulsWon++;
      audit('foul committed',{by:defender.name,against:actor.name,foulProb:+foulProb.toFixed(3)});
      playRestart('free-kick',beneficiary,band,lane);
      continue;
    }
    const shouldShoot=band>=2&&rand()<cfg.shotChoice[`band${band}`]*(.85+(actor.finishing-75)/120+(actor.movement-82)/650)*(1+exposed[team]*.2);
    if(shouldShoot){shot(team,carrier,band,lane);continue;}
    const typePass=weightedType(band,lane,pressure,own.tactics,actor);
    const drift=own.tactics.directness||0;
    const chooseCarry=rand()<clamp(.13+(actor.position==='LW'||actor.position==='RW'?.085:0)+(band>=3?.09:0)-drift*.06, .04,.4);
    if(chooseCarry){
      // Carries into space are distinct from taking on an actively engaged defender.
      const cbCarrier=['LCB','RCB','CB'].includes(actor.position);
      const fbCarrier=['LB','RB','LWB','RWB'].includes(actor.position);
      const contestRoleFactor=cbCarrier?.30:fbCarrier?.68:1;
      const contest=clamp((.047+pressure*.205+(band>=3?.076:0))*contestRoleFactor,.005,.25);
      const takeon=rand()<contest;
      s[team].carries++;s[team].individual[carrier].carries++;advance(...cfg.carryClock,true);
      if(takeon){
        s[team].takeons++;s[team].individual[carrier].takeons++;
        const success=probAdj(cfg.takeOnSuccess,(actor.control-82)/12*.26+(actor.movement-82)/12*.15+((actor.pace??82)-82)/12*.10-(defender.defending-82)/12*.31-pressure*.46+exposed[team]*.22);
        if(rand()<success){
          s[team].takeonWins++;s[team].individual[carrier].takeonWins++;ballX=clamp(ballX+(rand()<.65?13:4),1,104);syncZone();exposed[team]=clamp(exposed[team]+.26,0,1);opening=Math.max(0,opening-.20);preparedAttack=Math.max(0,preparedAttack-.14);
          audit('take-on won',{opponent:defender.name,successProb:+success.toFixed(3)});
        }else if(rand()<cfg.foul.failedTakeOn){s[1-team].fouls++;s[team].foulsWon++;playRestart('free-kick',team,band,lane);audit('fouled while dribbling');}
        else if(rand()<.12){audit('take-on loose ball retained');}
        else{audit('take-on lost');change(1-team,4-band,2-lane,defender.id,'tackle won');}
      }else{
        const loss=probAdj(cfg.carryLoss,pressure*.8-(actor.control-82)/12*.22-((actor.pace??82)-82)/12*.045+(defender.defending-82)/12*.15);
        if(rand()<loss){if(rand()<.2)playRestart('throw',1-team,4-band,2-lane);else change(1-team,4-band,2-lane,defender.id,'carrier dispossessed');}
        else{ballX=clamp(ballX+(rand()<(.33+(actor.movement-82)*.005+((actor.pace??82)-82)*.004)?10:3),1,104);syncZone();opening=clamp(opening+cfg.recycle.openingPerCarry,0,1);preparedAttack=Math.max(0,preparedAttack-.08);audit('carry',{newBand:band});}
      }
      continue;
    }
    const toBand=typePass==='safe'?clamp(band-1,0,4):typePass==='lateral'?band:
      typePass==='progressive'?clamp(band+1,0,4):typePass==='long'||typePass==='through'?clamp(band+2,0,4):
      typePass==='cross'?4:band;
    const toLane=typePass==='cross'?1:typePass==='switch'?2-lane:(rand()<.58?lane:Math.floor(rand()*3));
    const receiver=receive(team,typePass,toBand,toLane,carrier);
    // Sweeper-keeper reads through balls behind the line. No outfield dribbles.
    if(typePass==='through'&&toBand===4){
      const keeper=foe.players[keeperIndex],sweep=(keeper.gkSweeping??keeper.keeping);
      const sweepChance=clamp(.018+(sweep-80)*.0025+(foe.tactics.press??.5)*.012,.005,.09);
      if(rand()<sweepChance){audit('keeper swept through ball',{keeper:keeper.name});advance(1.0,2.1,true);change(1-team,0,1,keeperIndex,'keeper sweep');continue;}
    }
    const context=cfg.pass[typePass];
    const passDestination={x:zoneX(toBand),y:zoneY(toLane)};
    const spatial=geometry({x:ballX,y:ballY},passDestination,1-team,receiver);
    s[team].spatialPasses++;s[team].laneCongestion+=spatial.obstruction;s[team].markedReceptions+=spatial.marking;
    // Aerial/through deliveries into the box against an organised defence
    // face an additional contest. Beating a press can remove that resistance.
    const organisedBox=(toBand===4 && exposed[team]<.30);
    const difficulty=(typePass==='progressive'&&band>=3?-.13:0)
      +(typePass==='long'&&band>=3?-.10:0)
      +(organisedBox&&typePass==='long'?-.55:0)
      +(organisedBox&&typePass==='through'?-.45:0);
    const defSkill=(defender.defending-82)/12;
    const visionBonus=(['progressive','through','long','switch','cross'].includes(typePass))?((actor.vision??actor.passing)-82)/12*.065:0;
    const circulationBonus=(typePass==='progressive'||typePass==='through'||typePass==='switch')?
      Math.max(0,-drift)*opening*.24:0;
    const ownThirdSupport=(band<=1&&typePass==='progressive')?.18:0;
    const successProb=probAdj(context,ownThirdSupport+(actor.passing-82)/12*cfg.passModifiers.passer+(receiver.control-82)/12*cfg.passModifiers.receiver-defSkill*cfg.passModifiers.defender-pressure*cfg.passModifiers.pressure+exposed[team]*cfg.passModifiers.exposure+difficulty+circulationBonus+visionBonus-cfg.spatial.laneWeight*(spatial.obstruction-.30)-cfg.spatial.markingWeight*(spatial.marking-.40));
    const pst=s[team];pst.passes++;pst.individual[carrier].passes++;const bandEntry=pst.passesByBand[band];bandEntry.attempts++;const mxKey=`${band}-${typePass}`;const mx=pst.passMatrix[mxKey]??={attempts:0,completed:0};mx.attempts++;pst.passMatrix[mxKey]=mx;const by=pst.byType[typePass]??{attempts:0,completed:0};by.attempts++;pst.byType[typePass]=by;
    const posStats=pst.passesByPosition[actor.position]??{attempts:0,completed:0};posStats.attempts++;pst.passesByPosition[actor.position]=posStats;
    advance(...cfg.passClock,true);
    if(rand()<successProb){
      pst.completed++;pst.individual[carrier].completed++;by.completed++;posStats.completed++;bandEntry.completed++;mx.completed++;
      const pressBypass=hasPress&&(toBand>band);
      if(pressBypass){s[1-team].pressBeaten++;exposed[team]=clamp(exposed[team]+.7,0,1);}
      const target=receiver;
      audit('pass completed',{passType:typePass,to:target.name,passSuccess:+successProb.toFixed(3),beatPress:pressBypass,congestion:+spatial.obstruction.toFixed(2)});
      carrier=target.id;ballX=passDestination.x;ballY=passDestination.y;syncZone();
      // Recycling moves defenders and opens an eventual progressive option;
      // attacking actions cash in that advantage instead of stacking it forever.
      // Passing combinations near the box unsettle organised defenders and
      // generate a better-prepared shot; a long ball skips that preparation.
      if(toBand>=3&&(typePass==='safe'||typePass==='lateral'||typePass==='switch')){
        preparedAttack=clamp(preparedAttack+(typePass==='lateral'?.29:.20),0,1);
      } else if(toBand>=3&&typePass==='progressive'){
        preparedAttack=clamp(preparedAttack+.11,0,1);
      } else if(typePass==='long'||typePass==='through')preparedAttack=Math.max(0,preparedAttack-.40);
      if(typePass==='safe'||typePass==='lateral'||typePass==='switch'){
        recycles=clamp(recycles+1,0,6);
        opening=clamp(opening+(typePass==='safe'?cfg.recycle.openingPerSafe:cfg.recycle.openingPerLateral),0,1);
      }else{
        recycles=Math.max(0,recycles-2);
        opening=Math.max(0,opening-cfg.recycle.opportunityDecay);
      }
      if(band>=3)phase='attack';
      continue;
    }
    // A failed pass is not automatically an opposition-controlled turnover.
    ballX=passDestination.x;ballY=passDestination.y;syncZone();
    audit('pass incomplete',{passType:typePass,to:receiver.name,passSuccess:+successProb.toFixed(3)});opening=Math.max(0,opening-.25);recycles=Math.max(0,recycles-1);preparedAttack=Math.max(0,preparedAttack-.26);
    // Build-up interceptions require an opponent to be positioned to recover
    // the ball. Without a nearby press, many badly directed passes are
    // recovered by the passer's teammates or go out for a restart.
    if(toBand<=1){
      const opponent=1-team;
      const pressing=clamp((foe.tactics.press??.5),0,1);
      const winBall=clamp(.13+.45*pressing+(hasPress?.08:0),.08,.77);
      const outcome=rand();
      if(outcome<winBall){
        change(opponent,4-toBand,2-toLane,defender.id,'interception');
        if(hasPress)s[opponent].pressWins++;
      }else if(outcome<winBall+.22){
        const theirs=rand()<.75;
        playRestart('throw',theirs?opponent:team,theirs?4-toBand:toBand,theirs?2-toLane:toLane);
      }else{
        carrier=receiver.id;ballX=passDestination.x;ballY=passDestination.y;syncZone();
        audit('incomplete pass recovered by same team',{receiver:receiver.name});
      }
      continue;
    }
    if(rand()<.18){ // loose ball
      if(rand()<.31){audit('deflection recovered by attackers');carrier=receiver.id;ballX=passDestination.x;ballY=passDestination.y;syncZone();}
      else {const winner=1-team;change(winner,4-toBand,2-toLane,defender.id,'interception of loose ball');if(hasPress)s[winner].pressWins++;}
    }else if(rand()<.20){
      if(toBand>=4&&rand()<.3)playRestart('corner',team,toBand,toLane);
      else if(rand()<.55)playRestart('throw',1-team,4-toBand,2-toLane);
      else playRestart('throw',team,toBand,toLane);
    }else if(typePass==='through'&&rand()<.22){playRestart('free-kick',1-team,4-toBand,2-toLane,4);audit('offside');}
    else {
      const winner=1-team;change(winner,4-toBand,2-toLane,defender.id,'interception');
      if(hasPress){s[winner].pressWins++;}
    }
  }
  return {seed,teams:teams.map(x=>x.name),score:s.map(x=>x.goals),stats:s,
    traceRecordedCount,traceTruncated:keepTrace&&traceRecordedCount>trace.length,
    clock:+(t/60).toFixed(3),activeSeconds:+active.toFixed(2),eventCount:events,
    trace:keepTrace?trace:undefined,hitSafetyCap:events>=cfg.maxEvents};
}
function aggregate(samples){
  const n=samples.length;if(!n)throw new Error('No games');
  const metrics=['goals','shots','shotsOnTarget','xg','passes','completed','carries','takeons','takeonWins','fouls','corners','freeKicks','throwIns','goalKicks','possessionStarts','possessionSeconds','highTurnovers','pressAttempts','pressBeaten','pressWins','saves','foulsWon','preparationAtShots','exposureAtShots','laneCongestion','markedReceptions','spatialPasses','defenderEngagement'];
  const result={games:n,perMatch:{},teams:[],drawPct:0,homeWinPct:0,awayWinPct:0,meanActiveMinutes:0,meanActions:0,failedSafetyCaps:0};
  for(const m of metrics){result.perMatch[m]=samples.reduce((sum,x)=>sum+x.stats[0][m]+x.stats[1][m],0)/n;}
  result.perMatch.passAccuracy=100*result.perMatch.completed/result.perMatch.passes;
  result.perMatch.goalsPerShot=100*result.perMatch.goals/result.perMatch.shots;
  result.meanActiveMinutes=samples.reduce((a,x)=>a+x.activeSeconds/60,0)/n;
  result.meanActions=samples.reduce((a,x)=>a+x.eventCount,0)/n;
  result.failedSafetyCaps=samples.filter(x=>x.hitSafetyCap).length;
  for(let i=0;i<2;i++){
    let o={name:samples[0].teams[i]};for(const m of metrics)o[m]=samples.reduce((a,x)=>a+x.stats[i][m],0)/n;
    o.wins=samples.filter(x=>x.score[i]>x.score[1-i]).length;
    o.winPct=100*o.wins/n;
    o.pointsPerGame=(o.wins*3+samples.filter(x=>x.score[0]===x.score[1]).length)/n;
    o.goalscorers={};
    for(const x of samples)for(const [player,g] of Object.entries(x.stats[i].goalscorers))o.goalscorers[player]=(o.goalscorers[player]||0)+g;
    o.regainsByBand=Array.from({length:5},(_,b)=>samples.reduce((sum,x)=>sum+x.stats[i].regainsByBand[b],0)/n);
    o.passesByBand=Array.from({length:5},(_,b)=>({attempts:samples.reduce((sum,x)=>sum+x.stats[i].passesByBand[b].attempts,0)/n,completed:samples.reduce((sum,x)=>sum+x.stats[i].passesByBand[b].completed,0)/n}));
    o.highTurnoverReasons={};o.regainReasons={};o.highTurnoverOrigins={};
    for(const x of samples){
      for(const [reason,count] of Object.entries(x.stats[i].highTurnoverReasons))o.highTurnoverReasons[reason]=(o.highTurnoverReasons[reason]||0)+count/n;
      for(const [origin,count] of Object.entries(x.stats[i].highTurnoverOrigins))o.highTurnoverOrigins[origin]=(o.highTurnoverOrigins[origin]||0)+count/n;
      for(const [reason,count] of Object.entries(x.stats[i].regainReasons))o.regainReasons[reason]=(o.regainReasons[reason]||0)+count/n;
    }
    o.passMatrix={};for(const x of samples)for(const [type,v] of Object.entries(x.stats[i].passMatrix)){const entry=o.passMatrix[type]??={attempts:0,completed:0};entry.attempts+=v.attempts/n;entry.completed+=v.completed/n;}
    o.byType={};for(const x of samples)for(const [type,v] of Object.entries(x.stats[i].byType)){
      const entry=o.byType[type]??={attempts:0,completed:0};entry.attempts+=v.attempts;entry.completed+=v.completed;
    }
    result.teams.push(o);
  }
  result.homeWinPct=100*samples.filter(x=>x.score[0]>x.score[1]).length/n;
  result.awayWinPct=100*samples.filter(x=>x.score[1]>x.score[0]).length/n;
  result.drawPct=100*samples.filter(x=>x.score[0]===x.score[1]).length/n;
  return result;
}
module.exports={simulate,aggregate,rng32,BASE,probAdj};
