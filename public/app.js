const socket=io();
const app=document.querySelector('#app');
const toast=document.querySelector('#toast');
let state=null;
let meId=null;
let watching=null; // Read-only room state, never a manager session.
const SPECTATOR_KEY='premDraftSpectatorRoom';
let tab='draft';
let selectedLineupSlot=null;
let resultsTab='season';
let statsMetric='goals';
let postSimView='results';
let actionTeamStatPeriod='total'; // Action-only team review: total / per game
let reviewManagerId=null;
let nominationSearch='';
let nominationPosition='ALL';
let blindEndgameAnnounced=false;
let viewingRecords=false;
let recordsSection='all';
let recordsDomain='official',actionRecordsData=null,actionRecordOpened=null,actionRecordsTab='managers';
let selectedDraftSizes=new Set(['2','3','4','5+']);
let recordSort={all:{key:'ppg',dir:-1},players:{key:'drafted',dir:-1},owned:{key:'drafts',dir:-1},rivals:{key:'winPercentage',dir:-1},owners:{key:'drafted',dir:-1}};
let footballerData=null,footballerQuery='',footballerPack='all',footballerSelectedKey=null,footballerShowAll=false;
let managerPlayersExpanded=false;
let recordHistorySort='newest',recordSeasonSort='rating',recordShowAllSeasons=false;
let recordsSummaryData=null;
let recordsGroupData=null;
let recordsAllData=null;
let selectedRivalryKey='';
let selectedRecordManagers=new Set();
let requireAllSelectedManagers=false;
let recordsH2HData=null,recordsH2HOne='',recordsH2HTwo='';
let recordsManagerData=null,recordsManagerId='',recordsPlayerPack='all';
let selectedRecordModes=new Set();
let selectedRecordPacks=new Set();
let recordsConnectionStatus=null;
let recordsAdminConfigured=false;
let recordsAdminUnlocked=false;
let recordsAdminMode=false;
let recordsAdminData=null;
let recordsAdminProfilesData=null;
let recordsAdminSection='games';
let historicalCompetition=null;
let historicalView='results';
let historicalResultTab='season';
let historicalStatsMetric='goals';
let historicalTeamId=null;
let historicalReturnSection='rivalry';
let firstSessionRecoveryCode=null;
let openCustomBidDraft={playerId:null,value:null};
const RECORD_FILTERS_KEY='premDraftRecordFiltersV1';
const PROFILE_ONBOARDING_KEY='premDraftProfileOnboardingPendingV1';

const SESSION_KEY='premDraftReconnectSessionV1';

const PROFILE_KEY='premDraftPermanentProfileV1';
function readSavedProfile(){
  try{return JSON.parse(localStorage.getItem(PROFILE_KEY)||'null')}catch{return null}
}
function saveProfile(profile){
  if(!profile)return;
  try{localStorage.setItem(PROFILE_KEY,JSON.stringify(profile))}catch{}
}
function savedProfile(){return readSavedProfile()}
function recoverProfileFlow(after){
  const code=prompt('Enter your Prem Draft profile code (for example ZAK-482):','');
  if(code===null)return;
  socket.emit('profileRecover',{code},r=>{
    if(!r?.ok)return showToast(r?.error||'Profile not found');
    saveProfile(r.profile);showToast(`Profile recovered: ${r.profile.defaultName}`);
    if(after)after(r.profile);else if(!state)home();
  });
}
function editDefaultProfileName(){
  const p=savedProfile();if(!p?.recoveryCode)return;
  const name=prompt('Default manager name:',p.defaultName||'Manager');if(name===null)return;
  socket.emit('profileRename',{code:p.recoveryCode,name},r=>{
    if(!r?.ok)return showToast(r?.error||'Could not update profile');
    saveProfile(r.profile);showToast('Default manager name updated');if(!state)home();
  });
}
function ensurePermanentProfile(name,cb){
  const p=savedProfile();if(p?.recoveryCode)return cb(p);
  socket.emit('profileCreate',{name},r=>{
    if(r?.ok&&r.profile){saveProfile(r.profile);firstSessionRecoveryCode=r.profile.recoveryCode;try{localStorage.setItem(PROFILE_ONBOARDING_KEY,r.profile.recoveryCode)}catch{};return cb(r.profile);}
    // Permanent history must never block the core game if the database is temporarily unavailable.
    showToast('Permanent Records unavailable · continuing as guest');cb(null);
  });
}

function showRecoveryOnboardingIfNeeded(){
  let pending='';try{pending=localStorage.getItem(PROFILE_ONBOARDING_KEY)||''}catch{}
  const profile=savedProfile();
  if(!pending||!profile?.recoveryCode||pending!==profile.recoveryCode||document.querySelector('#profileOnboarding'))return;
  const wrap=document.createElement('div');wrap.id='profileOnboarding';wrap.className='profile-onboarding-backdrop';
  wrap.innerHTML=`<div class="profile-onboarding-card"><div class="muted small">YOUR PERMANENT PREM DRAFT PROFILE</div><h2>Your profile is ready</h2><p class="muted">This recovery code lets you get your profile, records and history back on another device.</p><div class="recovery-code-large">${esc(profile.recoveryCode)}</div><p class="muted small">This browser remembers you automatically, so you do not need to enter the code every time. Keep the code somewhere you will remember.</p><button class="primary big" id="profileOnboardingContinue">Continue</button></div>`;
  document.body.appendChild(wrap);
  document.querySelector('#profileOnboardingContinue').onclick=()=>{try{localStorage.removeItem(PROFILE_ONBOARDING_KEY)}catch{};wrap.remove();};
}
function cleanRoomCodeInput(value){return String(value||'').toUpperCase().replace(/\s+/g,'').replace(/[^A-Z0-9]/g,'').slice(0,6);}
function wireRoomCodeInput(input){
  if(!input)return;
  input.setAttribute('autocapitalize','characters');input.setAttribute('autocomplete','off');input.setAttribute('spellcheck','false');
  input.oninput=()=>{const cleaned=cleanRoomCodeInput(input.value);if(input.value!==cleaned)input.value=cleaned;};
}
function managerDot(m){return `<span class="manager-dot" style="--manager-color:${esc(m?.color||'#64748b')}"></span>`;}
function managerNameHtml(m){return `${managerDot(m)}<span>${esc(m?.displayName||m?.name||'Manager')}</span>`;}

let resumeInFlight=false;
function readSavedSession(){
  try{return JSON.parse(localStorage.getItem(SESSION_KEY)||'null')}catch{return null}
}
function saveSession(room,reconnectToken,managerId){
  try{localStorage.setItem(SESSION_KEY,JSON.stringify({room,reconnectToken,managerId}))}catch{}
}
function clearSavedSession(){try{localStorage.removeItem(SESSION_KEY)}catch{}}
function resumeSavedRoom(manual=false){
  if(!socket.connected||resumeInFlight)return;
  // A person who chose Watch Live should not accidentally take a saved manager seat.
  if(!manual&&readSpectatorRoom()===cleanRoomCodeInput(q('room')))return;
  const saved=readSavedSession();if(!saved?.room||!saved?.reconnectToken)return;
  const requested=q('room');
  // v8: simply opening the homepage must never drag someone back into an old room.
  // Auto-resume only when the URL itself is asking for that same room. A homepage
  // visitor can still choose the explicit Resume button below.
  if(!manual){
    if(!requested)return;
    if(requested.toUpperCase()!==String(saved.room).toUpperCase())return;
  }
  resumeInFlight=true;
  socket.emit('resumeSession',{code:saved.room,token:saved.reconnectToken},r=>{
    resumeInFlight=false;
    if(!r?.ok){
      clearSavedSession();
      if(manual)showToast('That previous room is no longer available.');
      if(!state)home();
      return;
    }
    meId=r.managerId||r.state?.viewerId||saved.managerId;state=r.state;
    history.replaceState({},'',`?room=${state.code}`);render();
  });
}
function attemptResume(){resumeSavedRoom(false)}

let pendingRecoveryCode=null;
function recoverDraftSeatFlow(){
  if(!socket.connected)return showToast('Please reconnect to Prem Draft first.');
  const enteredRoom=prompt('Room code for your already-started draft:',cleanRoomCodeInput(q('room')||readSavedSession()?.room||''));
  if(enteredRoom===null)return;
  const code=cleanRoomCodeInput(enteredRoom);
  if(!code)return showToast('Enter the six-character room code.');
  const profileCode=prompt('Enter the permanent manager recovery code for your existing draft seat:',savedProfile()?.recoveryCode||'');
  if(profileCode===null)return;
  if(!profileCode.trim())return showToast('Enter your permanent manager recovery code.');
  socket.emit('requestDraftSeatRecovery',{code,profileCode:profileCode.trim()},res=>{
    if(!res?.ok)return showToast(res?.error||'Seat recovery request failed.');
    pendingRecoveryCode=profileCode.trim();
    showToast(res.message||'Recovery requested. Ask the host to approve it.');
  });
}
function refreshSeatRecoveryApprovals(){
  const existing=document.querySelector('#seatRecoveryApprovals');if(existing)existing.remove();
  if(viewingRecords||!state||!Array.isArray(state.recoveryRequests)||!state.recoveryRequests.length)return;
  const bar=document.querySelector('.topbar');if(!bar)return;
  const panel=document.createElement('section');panel.id='seatRecoveryApprovals';panel.className='card seat-recovery-approvals';
  panel.innerHTML=`<h2>Draft seat recovery</h2><p class="muted small">Approve only if you recognise the returning manager. Approval gives this device control of their existing squad.</p>${state.recoveryRequests.map(req=>`<div class="seat-recovery-row"><span>${esc(req.managerName)} wants to reconnect</span><div><button type="button" class="primary seat-recovery-approve" data-request="${esc(req.requestId)}">Approve</button><button type="button" class="secondary seat-recovery-deny" data-request="${esc(req.requestId)}">Decline</button></div></div>`).join('')}`;
  bar.insertAdjacentElement('afterend',panel);
  panel.querySelectorAll('[data-request]').forEach(button=>button.onclick=()=>{
    const approved=button.classList.contains('seat-recovery-approve');
    const name=button.closest('.seat-recovery-row')?.querySelector('span')?.textContent||'this manager';
    if(approved&&!confirm(`Approve recovery for ${name}? Only do this if you recognise the person asking.`))return;
    socket.emit('decideDraftSeatRecovery',{requestId:button.dataset.request,approve:approved},result=>{
      if(!result?.ok)showToast(result?.error||'Could not complete draft seat recovery.');
    });
  });
}

const VISUAL_THEME_KEY='premDraftVisualTheme';
let visualTheme='classic';
try{
  visualTheme=localStorage.getItem(VISUAL_THEME_KEY)==='immersive'?'immersive':'classic';
}catch{}
function applyVisualTheme(){
  document.body.dataset.theme=visualTheme;
  document.body.dataset.pack=state?.pack||'home';
}
function themeButtonLabel(){return visualTheme==='immersive'?'✨ Immersive':'◻ Classic'}
function setVisualTheme(next){
  visualTheme=next==='immersive'?'immersive':'classic';
  try{localStorage.setItem(VISUAL_THEME_KEY,visualTheme)}catch{}
  applyVisualTheme();
  // Only Home and Lobby use distinct Immersive markup. Preserve the v16.2
  // in-session state, room identity and Classic views in all other phases.
  if(!viewingRecords && (watching || !state || state.phase==='lobby')){
    render();
    return;
  }
  const button=document.querySelector('#themeToggle');
  if(button){
    button.textContent=themeButtonLabel();
    button.setAttribute('aria-label',`Visual theme: ${visualTheme}. Tap to switch.`);
  }
}
function wireThemeToggle(){
  const button=document.querySelector('#themeToggle');
  if(button)button.onclick=()=>setVisualTheme(visualTheme==='classic'?'immersive':'classic');
}

const HARD_FORMATIONS=['4-4-2','4-3-3','4-2-3-1','3-5-2','3-4-3','5-3-2'];
const HARD_SLOTS={
  '4-4-2':['GK','LB','CB','CB','RB','LM','CM','CM','RM','ST','ST'],
  '4-3-3':['GK','LB','CB','CB','RB','CM','CM','CM','LW','ST','RW'],
  '4-2-3-1':['GK','LB','CB','CB','RB','DM','DM','LW','AM','RW','ST'],
  '3-5-2':['GK','CB','CB','CB','LM','CM','CM','AM','RM','ST','ST'],
  '3-4-3':['GK','CB','CB','CB','LM','CM','CM','RM','LW','ST','RW'],
  '5-3-2':['GK','LB','CB','CB','CB','RB','CM','CM','CM','ST','ST']
};

// Slot arrays use the same order as the server. Rows control how the XI is drawn on screen.
const FF_LAYOUTS={
  '3-1-4-2':{slots:['GK','CB','CB','CB','DM','LM','CM','CM','RM','ST','ST'],rows:[[9,10],[5,6,7,8],[4],[1,2,3],[0]]},
  '3-4-1-2':{slots:['GK','CB','CB','CB','LM','CM','CM','RM','AM','ST','ST'],rows:[[9,10],[8],[4,5,6,7],[1,2,3],[0]]},
  '3-4-2-1':{slots:['GK','CB','CB','CB','LM','CM','CM','RM','AM','AM','ST'],rows:[[10],[8,9],[4,5,6,7],[1,2,3],[0]]},
  '3-4-3':{slots:['GK','CB','CB','CB','LM','CM','CM','RM','LW','ST','RW'],rows:[[8,9,10],[4,5,6,7],[1,2,3],[0]]},
  '3-5-2':{slots:['GK','CB','CB','CB','LM','DM','DM','AM','RM','ST','ST'],rows:[[9,10],[7],[4,8],[5,6],[1,2,3],[0]]},
  '4-1-2-1-2 Narrow':{slots:['GK','LB','CB','CB','RB','DM','CM','CM','AM','ST','ST'],rows:[[9,10],[8],[6,7],[5],[1,2,3,4],[0]]},
  '4-1-2-1-2 Wide':{slots:['GK','LB','CB','CB','RB','DM','LM','RM','AM','ST','ST'],rows:[[9,10],[8],[6,7],[5],[1,2,3,4],[0]]},
  '4-1-3-2':{slots:['GK','LB','CB','CB','RB','DM','LM','CM','RM','ST','ST'],rows:[[9,10],[6,7,8],[5],[1,2,3,4],[0]]},
  '4-1-4-1':{slots:['GK','LB','CB','CB','RB','DM','LM','CM','CM','RM','ST'],rows:[[10],[6,7,8,9],[5],[1,2,3,4],[0]]},
  '4-2-1-3':{slots:['GK','LB','CB','CB','RB','DM','DM','AM','LW','ST','RW'],rows:[[8,9,10],[7],[5,6],[1,2,3,4],[0]]},
  '4-2-2-2':{slots:['GK','LB','CB','CB','RB','DM','DM','AM','AM','ST','ST'],rows:[[9,10],[7,8],[5,6],[1,2,3,4],[0]]},
  '4-2-3-1 Wide':{slots:['GK','LB','CB','CB','RB','DM','DM','LM','AM','RM','ST'],rows:[[10],[7,8,9],[5,6],[1,2,3,4],[0]]},
  '4-2-3-1 Narrow':{slots:['GK','LB','CB','CB','RB','DM','DM','AM','AM','AM','ST'],rows:[[10],[7,8,9],[5,6],[1,2,3,4],[0]]},
  '4-2-4':{slots:['GK','LB','CB','CB','RB','CM','CM','LW','ST','ST','RW'],rows:[[7,8,9,10],[5,6],[1,2,3,4],[0]]},
  '4-3-1-2':{slots:['GK','LB','CB','CB','RB','CM','CM','CM','AM','ST','ST'],rows:[[9,10],[8],[5,6,7],[1,2,3,4],[0]]},
  '4-3-2-1':{slots:['GK','LB','CB','CB','RB','CM','CM','CM','AM','AM','ST'],rows:[[10],[8,9],[5,6,7],[1,2,3,4],[0]]},
  '4-3-3 Defend':{slots:['GK','LB','CB','CB','RB','DM','DM','CM','LW','ST','RW'],rows:[[8,9,10],[7],[5,6],[1,2,3,4],[0]]},
  '4-3-3 Holding':{slots:['GK','LB','CB','CB','RB','DM','CM','CM','LW','ST','RW'],rows:[[8,9,10],[6,7],[5],[1,2,3,4],[0]]},
  '4-3-3 Attack':{slots:['GK','LB','CB','CB','RB','CM','CM','AM','LW','ST','RW'],rows:[[8,9,10],[7],[5,6],[1,2,3,4],[0]]},
  '4-3-3 Balanced':{slots:['GK','LB','CB','CB','RB','CM','CM','CM','LW','ST','RW'],rows:[[8,9,10],[5,6,7],[1,2,3,4],[0]]},
  '4-4-1-1':{slots:['GK','LB','CB','CB','RB','LM','CM','CM','RM','AM','ST'],rows:[[10],[9],[5,6,7,8],[1,2,3,4],[0]]},
  '4-4-2':{slots:['GK','LB','CB','CB','RB','LM','CM','CM','RM','ST','ST'],rows:[[9,10],[5,6,7,8],[1,2,3,4],[0]]},
  '4-4-2 Holding':{slots:['GK','LB','CB','CB','RB','LM','DM','DM','RM','ST','ST'],rows:[[9,10],[5,6,7,8],[1,2,3,4],[0]]},
  '4-5-1':{slots:['GK','LB','CB','CB','RB','LM','CM','CM','CM','RM','ST'],rows:[[10],[5,6,7,8,9],[1,2,3,4],[0]]},
  '4-5-1 Attack':{slots:['GK','LB','CB','CB','RB','LM','AM','AM','CM','RM','ST'],rows:[[10],[6,7],[5,8,9],[1,2,3,4],[0]]},
  '5-2-1-2':{slots:['GK','LB','CB','CB','CB','RB','CM','CM','AM','ST','ST'],rows:[[9,10],[8],[6,7],[1,2,3,4,5],[0]]},
  '5-2-3':{slots:['GK','LB','CB','CB','CB','RB','CM','CM','LW','ST','RW'],rows:[[8,9,10],[6,7],[1,2,3,4,5],[0]]},
  '5-3-2':{slots:['GK','LB','CB','CB','CB','RB','CM','CM','CM','ST','ST'],rows:[[9,10],[6,7,8],[1,2,3,4,5],[0]]},
  '5-4-1':{slots:['GK','LB','CB','CB','CB','RB','LM','CM','CM','RM','ST'],rows:[[10],[6,7,8,9],[1,2,3,4,5],[0]]}
};
// Canonical Action RC1.1 layouts: exact unique slots match the private engine geometry.
// Existing Classic and Project MATCH formation layouts stay completely unchanged.
const ACTION_FF_LAYOUTS={
 '4-3-3 Holding':{slots:['GK','LB','LCB','RCB','RB','DM','LCM','RCM','LW','ST','RW'],rows:[[8,9,10],[6,7],[5],[1,2,3,4],[0]]},
 '4-3-3 Flat':{slots:['GK','LB','LCB','RCB','RB','LCM','CM','RCM','LW','ST','RW'],rows:[[8,9,10],[5,6,7],[1,2,3,4],[0]]},
 '4-3-3 Attack':{slots:['GK','LB','LCB','RCB','RB','LCM','RCM','AM','LW','ST','RW'],rows:[[8,9,10],[7],[5,6],[1,2,3,4],[0]]},
 '4-2-3-1':{slots:['GK','LB','LCB','RCB','RB','LDM','RDM','LW','AM','RW','ST'],rows:[[10],[7,8,9],[5,6],[1,2,3,4],[0]]},
 '4-4-2':{slots:['GK','LB','LCB','RCB','RB','LM','LCM','RCM','RM','LST','RST'],rows:[[9,10],[5,6,7,8],[1,2,3,4],[0]]},
 '4-4-2 Diamond':{slots:['GK','LB','LCB','RCB','RB','DM','LCM','RCM','AM','LST','RST'],rows:[[9,10],[8],[6,7],[5],[1,2,3,4],[0]]},
 '3-4-3':{slots:['GK','LCB','CB','RCB','LWB','LCM','RCM','RWB','LW','ST','RW'],rows:[[8,9,10],[4,5,6,7],[1,2,3],[0]]},
 '3-5-2':{slots:['GK','LCB','CB','RCB','LWB','LCM','RCM','AM','RWB','LST','RST'],rows:[[9,10],[7],[4,5,6,8],[1,2,3],[0]]},
 '3-4-2-1':{slots:['GK','LCB','CB','RCB','LWB','LCM','RCM','RWB','LAM','RAM','ST'],rows:[[10],[8,9],[4,5,6,7],[1,2,3],[0]]},
 '5-2-3':{slots:['GK','LB','LCB','CB','RCB','RB','LCM','RCM','LW','ST','RW'],rows:[[8,9,10],[6,7],[1,2,3,4,5],[0]]}
};
function lineupLayout(formation){return isActionBeta()?ACTION_FF_LAYOUTS[formation]:FF_LAYOUTS[formation];}
// Hidden legacy aliases keep old saved drafts viewable without putting old formations back in the selector.
Object.assign(FF_LAYOUTS,{
  '4-3-3':FF_LAYOUTS['4-3-3 Balanced'],
  '4-3-3 Wide':FF_LAYOUTS['4-3-3 Balanced'],
  '4-2-3-1':FF_LAYOUTS['4-2-3-1 Wide'],
  '4-1-2-1-2':FF_LAYOUTS['4-1-2-1-2 Narrow']
});

function showToast(msg){
  toast.textContent=msg;
  toast.classList.add('show');
  setTimeout(()=>toast.classList.remove('show'),2600);
}
function q(name){return new URLSearchParams(location.search).get(name)}
function esc(s){return String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]))}
function me(){return state?.managers.find(m=>m.id===meId)}
function managerName(id){return state?.managers.find(m=>m.id===id)?.name||'—'}
function packName(){return state?.packLabels?.[state.pack]||'Player Pack'}
function isActionBeta(){return state?.pack==='all_time_prem_action_beta'}
function simEngineLabel(){return isActionBeta()?'Action Sim (Beta)':state?.simulationEngine==='match_beta'?'Project MATCH':'Classic'}
function actionPlayerProfile(p){return isActionBeta()&&p?.playerProfile?`<div class="action-player-profile">Player Profile: ${esc(p.playerProfile)}</div>`:''}
function actionStyleName(id){return ({balanced:'Balanced',possession:'Possession',direct:'Direct','high-press':'High Press',counter:'Counter Attack'})[id]||'Balanced'}
function modeName(){return state?.modeLabels?.[state.mode]||'Game Mode'}
function isFreeformLike(){return ['freeform','nomination','blind','priority'].includes(state?.mode)}
function commissionerMarkup(){
  const host=state?.hostId===meId;
  const show=host&&['draft','team_build'].includes(state?.phase);
  if(!show)return '';
  const priority=state?.mode==='priority';
  const canAuction=state.phase==='draft'&&!!state.current&&state.current?.priorityStage!=='result';
  return `<div class="commission-modal" id="commissionModal" hidden><div class="commission-sheet"><div class="budget"><div><h2>Commissioner controls</h2><p class="muted no-margin">Failsafe controls for the host.</p></div><button class="icon-button" id="closeCommission">×</button></div>${state.phase==='draft'?`<button class="secondary big" id="pauseDraft">${state.paused?'Resume draft':'Pause draft'}</button><div class="spacer9"></div><button class="secondary big" id="restartAuction" ${canAuction?'':'disabled'}>Restart current ${priority?'round':'auction'}</button>${priority?'':`<div class="spacer9"></div><button class="secondary big danger-soft" id="skipCurrent" ${canAuction?'':'disabled'}>Skip current player</button>`}<div class="spacer14"></div>`:''}<button class="danger big" id="abandonDraft">Abandon draft & return to lobby</button></div></div>`;
}
function wireCommissioner(){
  const open=document.querySelector('#commissionerBtn'),modal=document.querySelector('#commissionModal');
  if(!open||!modal)return;
  open.onclick=()=>{modal.hidden=false};
  const close=document.querySelector('#closeCommission');if(close)close.onclick=()=>{modal.hidden=true};
  modal.onclick=e=>{if(e.target===modal)modal.hidden=true};
  const pause=document.querySelector('#pauseDraft');if(pause)pause.onclick=()=>socket.emit('commissionPause',{paused:!state.paused},r=>{if(r&&!r.ok)showToast(r.error)});
  const restart=document.querySelector('#restartAuction');if(restart)restart.onclick=()=>{if(confirm(state?.mode==='priority'?'Restart this Priority Bid round from the beginning?':'Restart this auction from the beginning?'))socket.emit('commissionRestartAuction',{},r=>{if(r&&!r.ok)showToast(r.error)});};
  const skip=document.querySelector('#skipCurrent');if(skip)skip.onclick=()=>{if(confirm('Skip this player? This cannot be undone.'))socket.emit('commissionSkipCurrent',{},r=>{if(r&&!r.ok)showToast(r.error)});};
  const abandon=document.querySelector('#abandonDraft');if(abandon)abandon.onclick=()=>{if(confirm('Abandon this draft and return everyone to the lobby?'))socket.emit('commissionAbandonDraft',{},r=>{if(r&&!r.ok)showToast(r.error)});};
}
function shell(content){
  applyVisualTheme();
  const commissioner=(state?.hostId===meId&&['draft','team_build'].includes(state?.phase))?'<button class="theme-toggle commissioner-button" id="commissionerBtn" aria-label="Commissioner controls">⚙</button>':'';
  const practice=(state&&state.phase!=='lobby'&&!isActionBeta()&&state.saveToHistory===false)?'<span class="practice-badge">PRACTICE</span>':'';
  app.innerHTML=`<div class="wrap"><div class="topbar"><div class="brand">⚽ Prem Draft ${practice}</div><div class="top-actions">${commissioner}<button class="theme-toggle" id="themeToggle" aria-label="Visual theme: ${visualTheme}. Tap to switch.">${themeButtonLabel()}</button></div></div>${content}${commissionerMarkup()}</div>`;
  wireThemeToggle();wireCommissioner();refreshSeatRecoveryApprovals();
}

function assignedSlots(m){
  const slots=(HARD_SLOTS[m.formation]||[]).map((pos,i)=>({pos,i,player:null}));
  for(const p of m.squad){
    const assigned=p.assignedPosition||p.positions?.[0];
    let s=slots.find(x=>!x.player&&x.pos===assigned);
    if(!s)s=slots.find(x=>!x.player&&p.positions.includes(x.pos));
    if(s)s.player=p;
  }
  return slots;
}
function hardSquadHtml(m){
  return assignedSlots(m).map(s=>`<div class="slot"><b>${s.pos}</b><div>${s.player?esc(s.player.name):'—'}</div></div><div class="slot slot-price">${s.player?`£${s.player.price}m`:''}</div>`).join('');
}
function freeformDraftSquadHtml(m){
  return m.squad.length ? m.squad.map((p,i)=>`<div class="simple-player"><div><b>${i+1}. ${esc(p.name)}</b><div class="muted small">${p.positions.join(' / ')}</div>${actionPlayerProfile(p)}</div><b>£${p.price}m</b></div>`).join('') : '<div class="muted">No players yet.</div>';
}

function recordsConnectionHtml(){
  const connected=recordsConnectionStatus===true,unavailable=recordsConnectionStatus===false;
  const label=connected?'Records connected':unavailable?'Records unavailable':'Checking records…';
  const cls=connected?'connected':unavailable?'unavailable':'checking';
  return `<div class="records-connection ${cls}" id="recordsConnectionStatus"><span>●</span> ${label}</div>`;
}
function updateRecordsConnectionIndicator(){
  const el=document.querySelector('#recordsConnectionStatus');if(!el)return;
  const connected=recordsConnectionStatus===true,unavailable=recordsConnectionStatus===false;
  el.className=`records-connection ${connected?'connected':unavailable?'unavailable':'checking'}`;
  el.innerHTML=`<span>●</span> ${connected?'Records connected':unavailable?'Records unavailable':'Checking records…'}`;
}
function refreshRecordsStatus(){
  socket.emit('recordsStatus',{},r=>{
    recordsConnectionStatus=!!r?.connected;
    recordsAdminConfigured=!!r?.adminConfigured;
    updateRecordsConnectionIndicator();
  });
}

// v16.3 candidate: Phase 1 and Phase 2 Clean UI, opt-in via each browser's
// existing Immersive preference. The Classic v16.2 views remain unchanged.
// Lobby actions always use the current v16.2 server state and socket events.
function phase12Shell(which){
  applyVisualTheme();
  const template=which==='home'?PHASE12_HOME_TEMPLATE:PHASE12_LOBBY_TEMPLATE;
  const themed=template.replace(`<div class="phased-ui phased-${which}">`,`<div class="phased-ui phased-${which}">${PHASE12_ICONS}`);
  app.innerHTML=`<div class="wrap phased-wrap">${themed}</div>`;
  const themeToggle=document.getElementById('themeToggle');
  if(themeToggle){themeToggle.textContent='◐ Immersive';themeToggle.title='Switch to Classic';themeToggle.setAttribute('aria-label','Switch to Classic');}
  wireThemeToggle();
}
function phase12Launch(kind,name,code){
  ensurePermanentProfile(name||'Manager',profileNow=>{
    const payload={name,profileCode:profileNow?.recoveryCode||null};
    if(kind==='create')socket.emit('createRoom',payload,r=>{
      if(!r?.ok)return showToast(r?.error||'Could not create room');
      meId=r.managerId||r.state?.viewerId;saveSession(r.code,r.reconnectToken,meId);
      history.replaceState({},'',`?room=${r.code}`);state=r.state;render();showRecoveryOnboardingIfNeeded();
    });
    else{
      payload.code=cleanRoomCodeInput(code);
      socket.emit('joinRoom',payload,r=>{
        if(!r?.ok)return showToast(r?.error||'Could not join room');
        meId=r.managerId||r.state?.viewerId;saveSession(r.state.code,r.reconnectToken,meId);
        state=r.state;history.replaceState({},'',`?room=${state.code}`);render();showRecoveryOnboardingIfNeeded();
      });
    }
  });
}
function phase12Home(){
  viewingRecords=false;
  phase12Shell('home');
  const $=id=>document.getElementById(id);
  const profile=savedProfile(),savedRoom=readSavedSession(),invite=cleanRoomCodeInput(q('room')||'');
  const returning=!!profile?.recoveryCode;
  $('topProfileName').textContent=returning?(profile.defaultName||'Manager'):'Manager profile';
  $('managerName').textContent=returning?(profile.defaultName||'Manager'):'No profile yet';
  $('managerTag').textContent=returning?'Permanent manager':'First-time visitor';
  $('managerDescription').textContent=returning?'Saved across games and Records.':'Created automatically when you join your first game.';
  $('managerAvatar').classList.toggle('guest',!returning);
  $('profileActionText').textContent=returning?'Edit default manager name':'Recover existing profile';
  $('profileSecondary').hidden=!returning;
  $('managerCode').hidden=true;
  $('profileFooterText').textContent=returning?'Profile stored on this browser':'Permanent Records supported';
  $('inviteBanner').hidden=!invite;
  if(invite){$('inviteCode').textContent=invite;$('joinTile').style.borderColor='#c2e09a';}
  $('resumeCard').hidden=!savedRoom?.room||!!invite;
  if(savedRoom?.room){const h=$('resumeCard').querySelector('h3');if(h)h.textContent=`Room ${savedRoom.room}`;}
  $('howCard').hidden=false;
  const footer=$('profileFooterText').parentNode;
  footer.insertAdjacentHTML('afterend',recordsConnectionHtml());refreshRecordsStatus();
  $('profileAction').onclick=()=>returning?editDefaultProfileName():recoverProfileFlow();
  $('profileSecondary').onclick=()=>{
    if(!returning)return;
    const shown=!$('managerCode').hidden;
    $('managerCode').hidden=shown;
    $('codeValue').textContent=shown?'':String(profile.recoveryCode);
    $('profileSecondary').textContent=shown?'Show recovery code':'Hide recovery code';
  };
  $('hideCode').onclick=()=>{$('managerCode').hidden=true;$('profileSecondary').textContent='Show recovery code';};
  $('topProfile').onclick=()=>{$('topProfile').setAttribute('aria-expanded','true');document.querySelector('.phased-ui .profile-card')?.scrollIntoView({behavior:'smooth',block:'center'});};
  $('recordsTile').onclick=openRecords;
  $('recordsTile').insertAdjacentHTML('beforebegin','<div class="spectator-home-actions"><button type="button" class="side-button" id="watchLiveRoom">👁 Watch live</button><button type="button" class="side-button draft-recovery-link" id="recoverDraftSeat">Recover active draft seat</button></div>');
  $('recoverDraftSeat').onclick=recoverDraftSeatFlow;
  $('watchLiveRoom').onclick=watchRoomPrompt;
  const resume=$('resumeButton');if(resume)resume.onclick=()=>resumeSavedRoom(true);
  function closeDialog(){ $('phase12Overlay').hidden=true; }
  function openDialog(kind){
    const overlay=$('phase12Overlay'),dialogTitle=$('phase12DialogTitle'),dialogBody=$('phase12DialogBody');
    $('phase12DialogKicker').textContent=kind==='create'?'HOST A ROOM':'ENTER A ROOM';
    dialogTitle.textContent=kind==='create'?'Create game':'Join game';
    dialogBody.innerHTML=`<p>${kind==='create'?'Set your name and create a new auction room.':'Enter your name and the room code from your invitation.'}</p><form id="phase12RoomForm"><label class="phase12-form-label" for="phase12RoomName">Name for this room</label><input class="phase12-form-input" id="phase12RoomName" maxlength="20" autocomplete="off" placeholder="Your name" value="${esc(profile?.defaultName||'')}">${kind==='join'?`<label class="phase12-form-label" for="phase12RoomCode">Room code</label><input class="phase12-form-input" id="phase12RoomCode" maxlength="6" value="${esc(invite)}" placeholder="e.g. K7XP2M" required>`:''}<p class="phase12-inline-note">Your permanent manager profile and history remain separate from this room name.</p><button type="submit" class="phase12-submit">${kind==='create'?'Create game':'Join game'}</button></form>`;
    overlay.hidden=false;
    if(kind==='join')wireRoomCodeInput($('phase12RoomCode'));
    $('phase12RoomForm').onsubmit=e=>{
      e.preventDefault();
      const name=$('phase12RoomName').value.trim();
      if(!name)return showToast('Please enter a manager name.');
      const code=kind==='join'?cleanRoomCodeInput($('phase12RoomCode').value):'';
      if(kind==='join'&&!code)return showToast('Please enter a room code.');
      // Use the same production socket events and profile creation logic as Classic.
      closeDialog();phase12Launch(kind,name,code);
    };
    $('phase12RoomName').focus();
  }
  $('createTile').onclick=()=>openDialog('create');
  $('joinTile').onclick=()=>openDialog('join');
  $('phase12DialogClose').onclick=closeDialog;
  $('phase12Overlay').onclick=e=>{if(e.target===$('phase12Overlay'))closeDialog();};
}
let phase12SetupExpanded=null;
function phase12Lobby(){
  const m=me();if(!m)return;
  const host=state.hostId===meId,managers=state.managers||[];
  const $=id=>document.getElementById(id);
  phase12Shell('lobby');
  $('identityText').textContent=m.displayName||m.name||'Manager';
  $('codeDisplay').textContent=state.code||'—';
  const total=managers.length,readyCount=managers.filter(x=>x.ready).length;
  const allReady=total>=2&&readyCount===total;
  $('managerCount').textContent=`${readyCount} of ${total} ready`;
  $('managerSummary').textContent=total<2?'Invite another manager.':allReady?'Everyone ready.':`${total-readyCount} still to ready up.`;
  document.querySelector('.phased-lobby').dataset.hard=String(state.mode==='hard');
  $('rosterMeter').innerHTML=managers.map(x=>`<span class="meter-bit ${x.ready?'filled':''}"></span>`).join('');
  $('rosterBottom').textContent='Everyone must be ready to start.';
  $('viewRoleCaption').textContent=host?'HOST VIEW':'MANAGER VIEW';
  const modeLabel=state.modeLabels?.[state.mode]||({'hard':'Hard Mode (Legacy)'}[state.mode]||'Auction');
  const packLabel=state.packLabels?.[state.pack]||'Current Premier League';
  const modeDesc={freeform:'Draft any 11 players in an open auction, then build your XI.',nomination:'Managers nominate players for auction before bidding.',blind:'Every player is a sealed bid. Opponent bids stay secret until the auction ends.',priority:'Up to 14 rounds, with 3 optional skips per manager. Bid on each board of players.',hard:'Legacy mode: choose your formation before the auction.'};
  $('managerList').innerHTML=managers.map(x=>{
    const isMe=x.id===meId,connected=x.connected!==false;
    return `<div class="manager-row ${isMe?'is-you':''} ${connected?'':'offline'}"><div class="manager-left"><span class="manager-portrait" style="border-color:${esc(x.color||'#658f65')}"><svg class="icon mini" aria-hidden="true"><use href="#i-user"></use></svg></span><div class="manager-details"><b>${esc(x.displayName||x.name||'Manager')}${x.id===state.hostId?' <span class="host-mark">HOST</span>':''}${isMe?' <span class="host-mark">YOU</span>':''}</b><small>${state.mode==='hard'?esc(x.formation||'No formation'):''}</small></div></div><div class="manager-right"><span class="status-badge ${!connected?'offline':x.ready?'yes':''}"><span class="status-dot"></span>${connected?(x.ready?'READY':'WAITING'):'OFFLINE'}</span>${host&&!isMe?`<button type="button" class="remove-button phase12-remove-manager" data-manager="${esc(x.id)}" aria-label="Remove ${esc(x.displayName||x.name||'manager')}">×</button>`:''}</div></div>`;
  }).join('');
  $('zoneTitle').textContent=m.ready?"You're ready":'Ready to draft?';
  $('zoneSummary').textContent=m.ready?'Ready':'Not ready';
  $('readyButton').classList.toggle('is-ready',!!m.ready);
  $('readyButton').textContent=m.ready?'Undo ready':'Mark as ready';
  $('readyNote').textContent='Game setup changes may reset readiness.';
  if(state.mode==='hard'){
    $('hardFormationSlot').innerHTML=`<label class="phase12-form-label" for="formation">Your formation (legacy mode)</label><select class="control-select" id="formation"><option value="">Choose formation</option>${HARD_FORMATIONS.map(f=>`<option value="${f}" ${m.formation===f?'selected':''}>${f}</option>`).join('')}</select>`;
    $('formation').onchange=e=>socket.emit('setFormation',{formation:e.target.value});
    $('readyButton').disabled=!m.formation;
  }
  $('readyButton').onclick=()=>socket.emit('setReady',{ready:!m.ready},r=>{if(r&&!r.ok)showToast(r.error)});
  $('setupHeading').textContent='Game settings';
  $('setupCaption').textContent=host?'Host controls':'View only';
  const selectedVisibility=state.priorityVisibility||'visible';
  const priorityHtml=state.mode==='priority'?`<div class="setting-line"><span class="field-title">Priority Bid visibility</span>${host?`<div class="visibility-choices"><button class="visibility-btn ${selectedVisibility==='visible'?'selected':''} priority-visibility" data-visibility="visible" type="button">◉ Visible</button><button class="visibility-btn ${selectedVisibility==='hidden'?'selected':''} priority-visibility" data-visibility="hidden" type="button">◉ Hidden</button></div>`:`<div class="summary-value">${selectedVisibility==='visible'?'Visible':'Hidden'}</div>`}<p class="setting-help">${selectedVisibility==='hidden'?"Opponent bids, squads, budgets, winners and prices stay hidden during the draft.":"Opponent squads and budgets are visible during the draft."}</p></div>`:'';
  const officialChecked=!isActionBeta()&&state.saveToHistory!==false;
  if(host){
    const modes=Object.entries(state.modeLabels||{}).filter(([k])=>k!=='hard'&&(!isActionBeta()||['freeform','blind'].includes(k)));
    const modeOptions=(state.mode==='hard'?'<option value="hard" selected disabled>Hard Mode (Legacy)</option>':'')+modes.map(([k,label])=>`<option value="${esc(k)}" ${state.mode===k?'selected':''}>${esc(label)}</option>`).join('');
    const packOptions=Object.entries(state.packLabels||{}).map(([k,label])=>`<option value="${esc(k)}" ${state.pack===k?'selected':''}>${esc(label)} (${state.packCounts?.[k]||0} players)</option>`).join('');
    $('setupContent').innerHTML=`<div class="setting-rows"><div class="setting-line"><label for="mode">Game mode</label><div class="select-holder"><select class="control-select" id="mode">${modeOptions}</select></div><p class="setting-help">${esc(modeDesc[state.mode]||'')}</p></div><div class="setting-line"><label>Simulation engine</label>${isActionBeta()?'<div class="summary-value">Action Sim (Beta) · Experimental</div><p class="setting-help">Only for this pack. Saves separately to Action Sim Beta Records.</p>':`<div class="select-holder"><select class="control-select" id="simulationEngine"><option value="classic" ${state.simulationEngine!=='match_beta'?'selected':''}>Classic</option><option value="match_beta" ${state.simulationEngine==='match_beta'?'selected':''}>Project MATCH</option></select></div><p class="setting-help">${state.simulationEngine==='match_beta'?'Competitive player-driven chances with tactics and roles.':'Original match simulation.'}</p>`}</div><div class="setting-line"><label for="pack">Player pack</label><div class="select-holder"><select class="control-select" id="pack">${packOptions}</select></div></div>${priorityHtml}<div class="setting-divider"></div>${isActionBeta()?'<p class="setting-help">Action Sim Beta results save to separate Action Sim Beta Records, not Official Records.</p>':`<label class="official-row"><input id="saveToHistory" type="checkbox" ${officialChecked?'checked':''}><div><b>Save to All-Time Records</b><span>${officialChecked?'Official game · counts towards permanent records.':'Practice / unranked · no changes to permanent leaderboards.'}</span></div></label>`}</div>`;
    $('mode').onchange=e=>socket.emit('setMode',{mode:e.target.value},r=>{if(r&&!r.ok)showToast(r.error)});
    $('pack').onchange=e=>socket.emit('setPack',{pack:e.target.value},r=>{if(r&&!r.ok)showToast(r.error)});
    if($('simulationEngine'))$('simulationEngine').onchange=e=>socket.emit('setSimulationEngine',{engine:e.target.value},r=>{if(r&&!r.ok)showToast(r.error)});
    if($('saveToHistory'))$('saveToHistory').onchange=e=>socket.emit('setSaveToHistory',{save:e.target.checked},r=>{if(r&&!r.ok)showToast(r.error)});
    document.querySelectorAll('.phased-ui .priority-visibility').forEach(b=>b.onclick=()=>socket.emit('setPriorityVisibility',{visibility:b.dataset.visibility},r=>{if(r&&!r.ok)showToast(r.error)}));
  }else{
    $('setupContent').innerHTML=`<div class="summary-row"><span class="summary-label">Game mode</span><span class="summary-value">${esc(modeLabel)}</span></div><div class="summary-row"><span class="summary-label">Simulation</span><span class="summary-value">${simEngineLabel()}</span></div><div class="summary-row"><span class="summary-label">Player pack</span><span class="summary-value">${esc(packLabel)}</span></div>${state.mode==='priority'?`<div class="summary-row"><span class="summary-label">Visibility</span><span class="summary-value">${selectedVisibility==='hidden'?'Hidden':'Visible'}</span></div>`:''}<div class="summary-row"><span class="summary-label">Records</span><span class="summary-value">${isActionBeta()?'Experimental · no Records':officialChecked?'Official game':'Practice / unranked'}</span></div><p class="setting-help">${esc(modeDesc[state.mode]||'')}</p>`;
  }
  // One glanceable line of setup information; the detailed editor is optional.
  const shortPackLabel=packLabel.replace(/\s*\([^)]*\)/g,'').replace('Current Premier League','Current Prem');
  const gameDetails=`${esc(modeLabel)} · ${esc(shortPackLabel)} · ${simEngineLabel()} · ${isActionBeta()?'Beta':officialChecked?'Official':'Practice'}${state.mode==='priority'?` · ${selectedVisibility==='hidden'?'Hidden':'Visible'}`:''}`;
  $('launchArea').innerHTML=host
    ? `<div class="launch-top"><strong>Auction</strong><span>${readyCount}/${total} ready</span></div><button class="launch-btn" id="start" ${allReady?'':'disabled'}>Start auction</button>${!allReady?`<p class="launch-hint">${total<2?'Invite at least one more manager.':'Waiting for everyone to ready up.'}</p>`:''}`
    : `<div class="launch-top"><strong>${m.ready?'Waiting for host':'Waiting for players'}</strong><span>${readyCount}/${total} ready</span></div>`;
  $('launchArea').insertAdjacentHTML('beforeend',`<div class="lobby-quick-settings" title="${gameDetails}">${gameDetails}</div><button type="button" class="review-settings-link" id="reviewSettings">${host?'Edit':'View'} game settings <span aria-hidden="true">›</span></button>`);
  const setupDisclosure=$('setupDisclosure');
  setupDisclosure.open=phase12SetupExpanded===null?false:phase12SetupExpanded;
  setupDisclosure.addEventListener('toggle',()=>{phase12SetupExpanded=setupDisclosure.open});
  $('reviewSettings').onclick=()=>{setupDisclosure.open=true;phase12SetupExpanded=true;$('setupPanel').scrollIntoView({behavior:'smooth',block:'start'});};
  const start=$('start');if(start)start.onclick=()=>{firstSessionRecoveryCode=null;socket.emit('startDraft',{},r=>{if(r&&!r.ok)showToast(r.error)})};
  const first=firstSessionRecoveryCode&&savedProfile()?.recoveryCode===firstSessionRecoveryCode;
  if(first){const alert=document.createElement('div');alert.className='notice-strip';alert.innerHTML=`<b>NEW MANAGER PROFILE · RECOVERY CODE: ${esc(firstSessionRecoveryCode)}</b><p>Save your code to recover records from another device.</p>`;document.querySelector('.phased-ui .room-banner')?.after(alert);}
  $('copyCode').onclick=async()=>{try{await navigator.clipboard.writeText(String(state.code));showToast('Room code copied')}catch{showToast(`Room code: ${state.code}`)}};
  $('copyLink').onclick=async()=>{try{await navigator.clipboard.writeText(location.href);showToast('Invite link copied')}catch{showToast('Copy the page address from your browser')}};
  $('identityButton').onclick=()=>showToast(`Playing as ${m.displayName||m.name||'Manager'}`);
  $('recordsButton').onclick=openRecords;
  $('leaveButton').onclick=()=>socket.emit('leaveLobby',{},r=>{
    if(!r?.ok)return showToast(r?.error||'Could not leave the lobby');
    clearSavedSession();state=null;meId=null;firstSessionRecoveryCode=null;
    history.replaceState({},'',location.pathname);home();
  });
  document.querySelectorAll('.phase12-remove-manager').forEach(b=>b.onclick=()=>{
    const target=managers.find(x=>x.id===b.dataset.manager);
    if(!confirm(`Remove ${target?.displayName||target?.name||'this manager'} from the lobby? They can rejoin later.`))return;
    socket.emit('removeLobbyManager',{managerId:b.dataset.manager},r=>{if(!r?.ok)showToast(r?.error||'Could not remove manager')});
  });
}


function home(){
  if(visualTheme==='immersive' && !viewingRecords){phase12Home();return;}
  viewingRecords=false;
  const code=q('room')||'';
  const profile=savedProfile();
  const savedRoom=readSavedSession();
  const resumeCard=!code&&savedRoom?.room?`<div class="resume-room-card"><div><b>Previous room ${esc(savedRoom.room)}</b><div class="muted small">Resume it only if you want to return to that still-active room.</div></div><button class="secondary small-button" id="resumePreviousRoom">Resume</button></div><div class="spacer10"></div>`:'';
  const profileCard=profile?.recoveryCode
    ? `<div class="profile-strip"><div><div class="muted small">PERMANENT MANAGER</div><b>${esc(profile.defaultName)}</b><div class="muted small">Recovery code: <strong>${esc(profile.recoveryCode)}</strong></div></div><div class="profile-actions"><button class="secondary small-button" id="editProfile">Edit default</button><button class="secondary small-button" id="recoverProfile">Switch / recover</button></div></div>`
    : `<div class="profile-strip"><div><b>Permanent records</b><div class="muted small">Your first room will create a short recovery code so your all-time stats follow you across rooms and days.</div></div><button class="secondary small-button" id="recoverProfile">I have a code</button></div>`;
  shell(`<div class="card"><h1>Football Auction Draft</h1><p class="muted">Build your XI with a £100m budget.</p>${profileCard}${recordsConnectionHtml()}<div class="spacer14"></div><label>Name for this room</label><input id="name" maxlength="20" value="${esc(profile?.defaultName||'')}" placeholder="Your name"><p class="muted small">Changing this only changes how you appear in this room; it does not create a new all-time identity.</p><div class="spacer10"></div>${code?`<div class="row mobile-stack"><input id="code" value="${esc(code)}"><button class="primary" id="join">Join room</button></div>`:`<button class="primary big" id="create">Create game</button><div class="spacer10"></div><div class="row mobile-stack"><input id="code" placeholder="Room code"><button class="secondary" id="join">Join</button></div>`}<div class="spacer14"></div>${resumeCard}<button class="secondary big" id="watchLiveRoom">👁 Watch a live room</button><div class="spacer10"></div><button class="secondary big" id="recoverDraftSeat">Recover active draft seat</button><div class="spacer10"></div><button class="secondary big" id="records">🏆 All-Time Records</button></div>`);
  refreshRecordsStatus();
  const recover=document.querySelector('#recoverProfile');if(recover)recover.onclick=()=>recoverProfileFlow();
  const edit=document.querySelector('#editProfile');if(edit)edit.onclick=editDefaultProfileName;
  document.querySelector('#records').onclick=openRecords;
  const resumeButton=document.querySelector('#resumePreviousRoom');if(resumeButton)resumeButton.onclick=()=>resumeSavedRoom(true);
  document.querySelector('#recoverDraftSeat').onclick=recoverDraftSeatFlow;
  document.querySelector('#watchLiveRoom').onclick=watchRoomPrompt;
  const launch=(kind)=>{
    const name=document.querySelector('#name').value;
    ensurePermanentProfile(name||'Manager',profileNow=>{
      const payload={name,profileCode:profileNow?.recoveryCode||null};
      if(kind==='create')socket.emit('createRoom',payload,r=>{
        if(!r?.ok)return showToast(r?.error||'Could not create room');
        meId=r.managerId||r.state?.viewerId;saveSession(r.code,r.reconnectToken,meId);history.replaceState({},'',`?room=${r.code}`);state=r.state;render();showRecoveryOnboardingIfNeeded();
      });
      else{
        payload.code=cleanRoomCodeInput(document.querySelector('#code').value);
        socket.emit('joinRoom',payload,r=>{
          if(!r?.ok)return showToast(r?.error||'Could not join room');
          meId=r.managerId||r.state?.viewerId;saveSession(r.state.code,r.reconnectToken,meId);state=r.state;history.replaceState({},'',`?room=${state.code}`);render();showRecoveryOnboardingIfNeeded();
        });
      }
    });
  };
  wireRoomCodeInput(document.querySelector('#code'));
  const create=document.querySelector('#create');if(create)create.onclick=()=>launch('create');
  document.querySelector('#join').onclick=()=>launch('join');
}

function recordSortableTh(section,key,label){
  const active=recordSort[section]?.key===key;
  return `<th><button class="record-sort" data-record-sort="${section}" data-sort-key="${key}" aria-label="Sort by ${esc(label)}">${esc(label)} ${active?(recordSort[section].dir===-1?'▼':'▲'):''}</button></th>`;
}
function sortRecordRows(rows,section){
  const {key,dir}=recordSort[section]||{};
  return [...(rows||[])].sort((a,b)=>{
    const av=a[key],bv=b[key],an=Number(av),bn=Number(bv);
    if(Number.isFinite(an)&&Number.isFinite(bn))return dir*(an-bn)||String(a.name||'').localeCompare(String(b.name||''));
    return dir*String(av??'').localeCompare(String(bv??''))||String(a.name||'').localeCompare(String(b.name||''));
  });
}
function recordSortWiring(){
  document.querySelectorAll('[data-record-sort]').forEach(b=>b.onclick=()=>{
    const section=b.dataset.recordSort,key=b.dataset.sortKey;
    if(recordSort[section]?.key===key)recordSort[section].dir*=-1;
    else recordSort[section]={key,dir:key==='name'?1:-1};
    recordsScreen();
  });
}
function fmtPct(n){return `${Number(n||0).toFixed(1)}%`;}
function fmtNum(n){return Number(n||0).toFixed(2);}
function historyTableHtml(rows){
  const cols=[['ppg','PPG'],['titlePercentage','Title %'],['highestRatedPercentage','Top rated %'],['topRatedConversionPercentage','Top-rate win %'],
    ['winPercentage','Win %'],['drawPercentage','Draw %'],['lossPercentage','Loss %'],
    ['goalsForPerGame','GF/game'],['goalsAgainstPerGame','GA/game'],['gdPerGame','GD/game']];
  return `<div class="table-wrap record-table-scroll"><table class="history-table record-averages-table"><thead><tr><th>#</th>${recordSortableTh('all','name','Manager')}${cols.map(([k,v])=>recordSortableTh('all',k,v)).join('')}</tr></thead><tbody>${sortRecordRows(rows,'all').map((r,i)=>`<tr><td>${i+1}</td><td class="record-sticky-name"><button type="button" class="record-profile-link" data-open-profile="${esc(r.profileId)}">${esc(r.name)}</button></td>${cols.map(([k])=>`<td>${k==='ppg'||k.includes('PerGame')?fmtNum(r[k]):fmtPct(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function readSavedRecordFilters(modeLabels,packLabels){
  try{
    const raw=JSON.parse(localStorage.getItem(RECORD_FILTERS_KEY)||'null');
    if(!raw)return null;
    const modes=(raw.modes||[]).filter(x=>Object.prototype.hasOwnProperty.call(modeLabels||{},x));
    const packs=(raw.packs||[]).filter(x=>Object.prototype.hasOwnProperty.call(packLabels||{},x));
    if(!modes.length||!packs.length)return null;
    return {modes:new Set(modes),packs:new Set(packs),managers:Array.isArray(raw.managers)?new Set(raw.managers):null,requireAll:!!raw.requireAll,sizes:Array.isArray(raw.sizes)?new Set(raw.sizes):null};
  }catch{return null}
}
function saveRecordFilters(){
  try{localStorage.setItem(RECORD_FILTERS_KEY,JSON.stringify({modes:[...selectedRecordModes],packs:[...selectedRecordPacks],managers:[...selectedRecordManagers],requireAll:requireAllSelectedManagers,sizes:[...selectedDraftSizes]}))}catch{}
}
function recordFilterCount(){
  const allModes=Object.keys(recordsSummaryData?.modeLabels||{}).length,allPacks=Object.keys(recordsSummaryData?.packLabels||{}).length;
  return Math.max(0,allModes-selectedRecordModes.size)+Math.max(0,allPacks-selectedRecordPacks.size)+Math.max(0,(recordsSummaryData?.profiles?.length||0)-selectedRecordManagers.size)+(requireAllSelectedManagers?1:0)+(selectedDraftSizes.size===4?0:1);
}
function recordFilterSummary(){
  const modes=recordsSummaryData?.modeLabels||{},packs=recordsSummaryData?.packLabels||{};
  const active=[];
  if(selectedRecordModes.size!==Object.keys(modes).length)active.push(...[...selectedRecordModes].map(k=>modes[k]).filter(Boolean));
  if(selectedRecordPacks.size!==Object.keys(packs).length)active.push(...[...selectedRecordPacks].map(k=>packs[k]).filter(Boolean));
  if(selectedRecordManagers.size!==(recordsSummaryData?.profiles?.length||0))active.push(`${selectedRecordManagers.size} allowed managers`);
  if(requireAllSelectedManagers)active.push('All selected must play');
  if(selectedDraftSizes.size!==4)active.push(`Draft sizes: ${[...selectedDraftSizes].join(', ')||'none'}`);
  return active.length?`<div class="active-filter-chips">${active.map(x=>`<span>${esc(x)}</span>`).join('')}</div>`:'';
}
function loadAllRecords(){
  recordsAllData=null;recordsScreen();
  socket.emit('recordsAll',{modes:[...selectedRecordModes],packs:[...selectedRecordPacks],managerIds:[...selectedRecordManagers],requireAll:requireAllSelectedManagers,sizes:[...selectedDraftSizes]},r=>{
    if(!r?.ok){showToast(r?.error||'Could not load All-Time Records');return;}
    recordsAllData=r;if(viewingRecords&&!historicalCompetition)recordsScreen();
  });
}

function openRecords(){
  recordsDomain='official';actionRecordsData=null;actionRecordOpened=null;
  viewingRecords=true;recordsSummaryData=null;recordsGroupData=null;recordsAllData=null;recordsAdminMode=false;recordsAdminData=null;recordsAdminProfilesData=null;historicalCompetition=null;
  shell('<div class="card"><h1>All-Time Records</h1><p class="muted">Loading permanent history…</p></div>');
  socket.emit('recordsSummary',{},r=>{
    if(!r?.ok){shell(`<div class="card"><h1>All-Time Records</h1><p class="muted">${esc(r?.error||'Could not load records.')}</p><button class="secondary big" id="recordsBack">Back</button></div>`);document.querySelector('#recordsBack').onclick=closeRecords;return;}
    recordsSummaryData=r;recordsConnectionStatus=r.recordsConnected!==false;recordsAdminConfigured=!!r.adminConfigured;
    const saved=readSavedRecordFilters(r.modeLabels||{},r.packLabels||{});
    selectedRecordModes=saved?.modes||new Set(Object.keys(r.modeLabels||{}));
    selectedRecordPacks=saved?.packs||new Set(Object.keys(r.packLabels||{}));
    const ids=new Set((r.profiles||[]).map(p=>p.profileId));
    selectedRecordManagers=saved?.managers?new Set([...saved.managers].filter(id=>ids.has(id))):ids;
    if(!selectedRecordManagers.size)selectedRecordManagers=ids;
    requireAllSelectedManagers=!!saved?.requireAll;
    selectedDraftSizes=saved?.sizes||new Set(['2','3','4','5+']);
    if(!recordsH2HOne||!ids.has(recordsH2HOne))recordsH2HOne=r.profiles?.[0]?.profileId||'';
    if(!recordsH2HTwo||!ids.has(recordsH2HTwo)||recordsH2HOne===recordsH2HTwo)recordsH2HTwo=(r.profiles||[]).find(p=>p.profileId!==recordsH2HOne)?.profileId||'';
    if(!recordsManagerId||!ids.has(recordsManagerId))recordsManagerId=savedProfile()?.profileId&&ids.has(savedProfile().profileId)?savedProfile().profileId:r.profiles?.[0]?.profileId||'';
    loadCurrentRecordSection();
  });
}
function closeRecords(){
  recordsDomain='official';actionRecordsData=null;actionRecordOpened=null;
  viewingRecords=false;recordsSummaryData=null;recordsGroupData=null;recordsAllData=null;recordsAdminMode=false;recordsAdminData=null;recordsAdminProfilesData=null;historicalCompetition=null;
  if(state||watching)render();else home();
}
function loadRivalryGroup(){
  if(!selectedRivalryKey){recordsGroupData=null;return recordsScreen();}
  recordsGroupData=null;recordsScreen();
  socket.emit('recordsGroup',{key:selectedRivalryKey,modes:[...selectedRecordModes],packs:[...selectedRecordPacks],sizes:[...selectedDraftSizes]},r=>{
    if(!r?.ok){showToast(r?.error||'Could not load rivalry group');return;}
    recordsGroupData=r;if(viewingRecords&&!historicalCompetition)recordsScreen();
  });
}
function recordsFiltersHtml(){
  const modes=recordsSummaryData?.modeLabels||{},packs=recordsSummaryData?.packLabels||{};
  const profiles=recordsSummaryData?.profiles||[];
  return `<div class="records-filter-panel" id="recordsFilterPanel" hidden>
    <div class="filter-columns"><div><b>Draft modes</b>${Object.entries(modes).map(([k,v])=>`<label class="filter-check"><input type="checkbox" data-filter-mode="${esc(k)}" ${selectedRecordModes.has(k)?'checked':''}> ${esc(v)}</label>`).join('')}</div>
    <div><b>Player packs</b>${Object.entries(packs).map(([k,v])=>`<label class="filter-check"><input type="checkbox" data-filter-pack="${esc(k)}" ${selectedRecordPacks.has(k)?'checked':''}> ${esc(v)}</label>`).join('')}</div></div>
    <div class="spacer10"></div><b>Number of managers in each draft</b>
    <div class="record-size-choices">${[['2','2 (H2H)'],['3','3'],['4','4'],['5+','5 or more']].map(([k,l])=>`<label class="filter-check"><input type="checkbox" data-filter-size="${k}" ${selectedDraftSizes.has(k)?'checked':''}> ${l}</label>`).join('')}</div>
    <div class="record-quick-sizes"><button class="secondary small-button" type="button" data-size-preset="3">3 only</button><button class="secondary small-button" type="button" data-size-preset="multi">Exclude H2H</button><button class="secondary small-button" type="button" data-size-preset="all">All sizes</button></div>
    <div class="spacer10"></div><b>Allowed managers — exclude drafts containing anybody unchecked</b>
    <p class="muted small">Uncheck anyone you don't want in these records. By default any subset of checked managers can play.</p>
    <div class="record-manager-choices">${profiles.map(p=>`<label><input type="checkbox" data-filter-manager="${esc(p.profileId)}" ${selectedRecordManagers.has(p.profileId)?'checked':''}> ${esc(p.name)}</label>`).join('')}</div>
    <label class="filter-check"><input type="checkbox" id="requireAllManagers" ${requireAllSelectedManagers?'checked':''}> Require <b>every selected manager</b> to be present (exact-group view)</label>
    <div class="row mobile-stack"><button class="secondary grow" id="recordsAllFilters">Select all</button><button class="secondary grow" id="recordsClearFilters">Clear managers</button><button class="primary grow" id="recordsApplyFilters">Apply</button></div></div>`;
}
function loadCurrentRecordSection(){
  if(recordsSection==='all')return loadAllRecords();
  if(recordsSection==='h2h')return loadRecordsH2H();
  if(recordsSection==='profile')return loadRecordsManagerProfile();
  if(recordsSection==='footballers')return loadFootballerRecords();
  return loadAllRecords();
}
function loadRecordsH2H(){
  if(!recordsH2HOne||!recordsH2HTwo||recordsH2HOne===recordsH2HTwo){recordsH2HData=null;return recordsScreen();}
  recordsH2HData=null;recordsScreen();
  socket.emit('recordsH2H',{one:recordsH2HOne,two:recordsH2HTwo,modes:[...selectedRecordModes],packs:[...selectedRecordPacks],sizes:[...selectedDraftSizes]},r=>{
    if(!r?.ok){showToast(r?.error||'Could not load head to head');return;}
    recordsH2HData=r;if(viewingRecords&&!historicalCompetition&&recordsSection==='h2h')recordsScreen();
  });
}
function loadRecordsManagerProfile(){
  if(!recordsManagerId){recordsManagerData=null;return recordsScreen();}
  recordsManagerData=null;recordsScreen();
  socket.emit('recordsManagerProfile',{profileId:recordsManagerId,modes:[...selectedRecordModes],packs:[...selectedRecordPacks],sizes:[...selectedDraftSizes]},r=>{
    if(!r?.ok){showToast(r?.error||'Could not load manager profile');return;}
    recordsManagerData=r;if(viewingRecords&&!historicalCompetition&&recordsSection==='profile')recordsScreen();
  });
}
function loadFootballerRecords(){
  footballerData=null;recordsScreen();
  socket.emit('recordsFootballers',{modes:[...selectedRecordModes],packs:[...selectedRecordPacks],sizes:[...selectedDraftSizes]},r=>{
    if(!r?.ok){showToast(r?.error||'Could not load footballer records');return;}
    footballerData=r;if(viewingRecords&&!historicalCompetition&&recordsSection==='footballers')recordsScreen();
  });
}
function footballersHtml(){
  if(!footballerData)return '<div class="card muted">Loading footballer records…</div>';
  const all=footballerData.players||[];
  const packs=recordsSummaryData?.packLabels||{};
  const packFilter=footballerPack==='all'?all:all.filter(p=>p.pack===footballerPack);
  const chosen=all.find(p=>p.key===footballerSelectedKey);
  const list=sortRecordRows(packFilter.filter(p=>p.name.toLowerCase().includes(footballerQuery.toLowerCase().trim())),'players');
  const displayed=footballerShowAll?list:list.slice(0,80);
  if(chosen){
    const owners=sortRecordRows(chosen.owners||[],'owners');
    return `<div class="card footballer-detail"><button class="secondary small-button" id="footballerBack">← All footballers</button>
      <h2>${esc(chosen.name)}</h2><p class="muted">${esc(packs[chosen.pack]||chosen.pack)} · ${esc(chosen.position||'Footballer')}</p>
      <div class="record-metric-grid">${[['Times drafted',chosen.drafted],['Appearances',chosen.appearances],['Total goals',chosen.goals],['Total assists',chosen.assists],['Goals/game',fmtNum(chosen.goalsPerGame)],['Assists/game',fmtNum(chosen.assistsPerGame)],['Average match rating',fmtNum(chosen.avgRating)],['Total saves',chosen.saves],['Clean sheets',chosen.cleanSheets],['Average auction price','£'+Number(chosen.avgPrice||0).toFixed(1)+'m'],['Highest auction price','£'+chosen.highestPrice+'m'],['Titles when owned',chosen.titles]].map(([label,value])=>`<div><b>${esc(String(value))}</b><span class="muted small">${esc(label)}</span></div>`).join('')}</div>
      <div class="record-highlight-row"><div><span class="muted small">Most frequent owner</span><b>${esc(chosen.mostFrequentOwner?.name||'—')}</b></div><div><span class="muted small">Biggest single purchase</span><b>${esc(chosen.highestBuyer||'—')} · £${chosen.highestPrice}m</b></div><div><span class="muted small">Highest lifetime spender</span><b>${esc(chosen.highestLifetimeSpender?.name||'—')} · £${chosen.highestLifetimeSpender?.spend||0}m</b></div></div>
      <h3>Owners and performance</h3><div class="table-wrap"><table class="history-table"><thead><tr>${recordSortableTh('owners','name','Manager')}${recordSortableTh('owners','drafted','Times bought')}${recordSortableTh('owners','spend','Spent')}${recordSortableTh('owners','appearances','Apps')}${recordSortableTh('owners','goals','Goals')}${recordSortableTh('owners','assists','Assists')}</tr></thead><tbody>${owners.map(o=>`<tr><td>${esc(o.name)}</td><td>${o.drafted}</td><td>£${o.spend}m</td><td>${o.appearances}</td><td>${o.goals}</td><td>${o.assists}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  return `<div class="card"><h2>Footballer Records</h2><p class="muted">Search individual footballers and explore ownership, auction spending and performance by player pack. Individual hidden quality ratings are never shown.</p>
  <div class="record-search-row"><div><label>Search footballer</label><input id="footballerSearch" value="${esc(footballerQuery)}" placeholder="e.g. Cole Palmer"></div><div><label>Player pack</label><select id="footballerPack"><option value="all">All packs</option>${Object.entries(packs).map(([k,v])=>`<option value="${esc(k)}" ${footballerPack===k?'selected':''}>${esc(v)}</option>`).join('')}</select></div></div>
  <div class="table-wrap record-table-scroll"><table class="history-table"><thead><tr>${recordSortableTh('players','name','Footballer')}${recordSortableTh('players','pack','Pack')}${recordSortableTh('players','drafted','Times drafted')}${recordSortableTh('players','goals','Goals')}${recordSortableTh('players','assists','Assists')}${recordSortableTh('players','appearances','Apps')}${recordSortableTh('players','avgPrice','Avg £m')}${recordSortableTh('players','highestPrice','Max £m')}</tr></thead><tbody>${displayed.map(p=>`<tr><td><button class="record-profile-link" data-footballer-key="${esc(p.key)}">${esc(p.name)}</button></td><td>${esc(packs[p.pack]||p.pack)}</td><td>${p.drafted}</td><td>${p.goals}</td><td>${p.assists}</td><td>${p.appearances}</td><td>${Number(p.avgPrice).toFixed(1)}</td><td>${p.highestPrice}</td></tr>`).join('')}</tbody></table></div>
  ${displayed.length<list.length?`<button class="secondary big" id="footballerShowAll">Show all ${list.length} matching footballers</button>`:''}${!list.length?'<p class="muted">No players match these filters.</p>':''}</div>`;
}
function venueTableHtml(venue){
  if(!venue)return '';
  const stats=[['Win %','winPct',true],['Draw %','drawPct',true],['Loss %','lossPct',true],['Points/game','ppg',false],['Goals for/game','gfPerGame',false],['Goals against/game','gaPerGame',false]];
  return `<div class="table-wrap"><table class="history-table record-venue-table"><thead><tr><th>Statistic</th><th>Home</th><th>Away</th></tr></thead><tbody>${stats.map(([label,key,pct])=>`<tr><td>${label}</td><td>${pct?fmtPct(venue.home[key]):key==='p'?venue.home[key]:fmtNum(venue.home[key])}</td><td>${pct?fmtPct(venue.away[key]):key==='p'?venue.away[key]:fmtNum(venue.away[key])}</td></tr>`).join('')}</tbody></table></div>`;
}
function recordProfileHtml(){
  if(!recordsManagerData)return '<div class="card muted">Loading manager profile…</div>';
  const d=recordsManagerData,c=d.career||{},packs=recordsSummaryData?.packLabels||{};
  const players=sortRecordRows((d.players||[]).filter(p=>recordsPlayerPack==='all'||p.pack===recordsPlayerPack),'owned');
  const seasons=[...(d.bestSeasons||[])].sort(recordSeasonSort==='date'?(a,b)=>new Date(b.completedAt)-new Date(a.completedAt):recordSeasonSort==='points'?(a,b)=>b.points-a.points:recordSeasonSort==='finish'?(a,b)=>(a.rank||99)-(b.rank||99):(a,b)=>b.teamRating-a.teamRating);
  return `<div class="card"><h2>${esc(d.name)} · Career profile</h2><div class="record-metric-grid">
    ${[['Title %',fmtPct(c.titlePercentage)],['Top rated %',fmtPct(c.highestRatedPercentage)],['Top-rated conversion %',fmtPct(c.topRatedConversionPercentage)],['Points/game',fmtNum(c.ppg)],['Win %',fmtPct(c.winPercentage)],['Goals/game',fmtNum(c.goalsForPerGame)],['Conceded/game',fmtNum(c.goalsAgainstPerGame)]].map(([k,v])=>`<div><b>${esc(String(v))}</b><span class="muted small">${esc(k)}</span></div>`).join('')}</div>
    <h3>Home and away performance</h3>${venueTableHtml(d.venue)}</div>
    <div class="card"><div class="budget"><div><h3>Season history</h3><p class="muted small">The team's published overall rating at the time of each draft.</p></div><select id="recordSeasonSort"><option value="rating" ${recordSeasonSort==='rating'?'selected':''}>Highest rated first</option><option value="date" ${recordSeasonSort==='date'?'selected':''}>Most recent first</option><option value="points" ${recordSeasonSort==='points'?'selected':''}>Most points first</option><option value="finish" ${recordSeasonSort==='finish'?'selected':''}>Best finish first</option></select></div>${(recordShowAllSeasons?seasons:seasons.slice(0,5)).map(v=>`<div class="rating-summary"><div><b>${esc(adminDate(v.completedAt))}</b><span>${esc(packs[v.pack]||v.pack)} · Rank ${v.rank||'—'} · ${esc(v.mode)}</span></div><strong>${v.teamRating||'—'}</strong></div>`).join('')||'<p class="muted">No saved seasons yet.</p>'}${seasons.length>5?`<button class="secondary small-button" id="recordShowAllSeasons">${recordShowAllSeasons?'Show top five':`Show all seasons`}</button>`:''}</div>
    <div class="card"><h3>Rivals</h3>${sortRecordRows(d.rivals||[],'rivals').map(r=>`<div class="rating-summary"><div><button class="record-profile-link" data-profile-h2h="${esc(r.two)}">${esc(r.name)} — View H2H</button><span>${fmtPct(r.winPercentage)} win rate</span></div><b>${fmtNum(r.meetings?(r.w*3+r.d)/r.meetings:0)} PPG</b></div>`).join('')||'<p class="muted">No direct fixtures yet.</p>'}</div>
    <div class="card"><details id="managerPlayerDetails" ${managerPlayersExpanded?'open':''}><summary class="record-details-title">Player ownership and transfer spending</summary><p class="muted small">Career totals here describe individual footballers, not manager performance rankings. Choose a player to open their full pack-specific records.</p>
    <label>Player pack</label><select id="profilePlayerPack"><option value="all">All packs</option>${Object.entries(packs).map(([k,v])=>`<option value="${esc(k)}" ${recordsPlayerPack===k?'selected':''}>${esc(v)}</option>`).join('')}</select>
    <div class="table-wrap"><table class="history-table"><thead><tr>${recordSortableTh('owned','name','Player')}${recordSortableTh('owned','pack','Pack')}${recordSortableTh('owned','drafts','Bought')}${recordSortableTh('owned','averageSpend','Avg £m')}${recordSortableTh('owned','highestSpend','Max £m')}${recordSortableTh('owned','goals','Goals')}${recordSortableTh('owned','assists','Assists')}${recordSortableTh('owned','appearances','Apps')}${recordSortableTh('owned','cleanSheets','CS')}</tr></thead><tbody>${players.map(p=>`<tr><td><button class="record-profile-link" data-player-name="${esc(p.name)}" data-player-pack="${esc(p.pack)}">${esc(p.name)}</button></td><td>${esc(packs[p.pack]||p.pack)}</td><td>${p.drafts}</td><td>${Number(p.averageSpend).toFixed(1)}</td><td>${p.highestSpend}</td><td>${p.goals}</td><td>${p.assists}</td><td>${p.appearances}</td><td>${p.cleanSheets}</td></tr>`).join('')}</tbody></table></div>${!players.length?'<p class="muted">No players in this selection.</p>':''}</details></div>`;
}

function adminDate(v){
  try{return new Date(v).toLocaleString()}catch{return String(v||'')}
}
function draftHistoryCardsHtml(drafts){
  if(!drafts?.length)return '<div class="muted">No drafts match the current filters.</div>';
  const sorted=[...drafts].sort(recordHistorySort==='oldest'?(a,b)=>new Date(a.completedAt)-new Date(b.completedAt):recordHistorySort==='size'?(a,b)=>b.participants.length-a.participants.length:recordHistorySort==='winner'?(a,b)=>a.champion.localeCompare(b.champion):(a,b)=>new Date(b.completedAt)-new Date(a.completedAt));
  return `<div class="saved-draft-list">${sorted.map(d=>{
    const places=(d.participants||[]).filter(p=>p.rank).sort((a,b)=>a.rank-b.rank).map(p=>`${p.rank}. ${esc(p.name)}`).join(' · ');
    return `<div class="saved-draft-card"><div class="saved-draft-main"><b>${esc(adminDate(d.completedAt))}</b><div class="muted small">${esc(recordsSummaryData?.modeLabels?.[d.mode]||d.mode)} · ${esc(recordsSummaryData?.packLabels?.[d.pack]||d.pack)}</div><div class="small"><strong>Champion: ${esc(d.champion||'—')}</strong>${places?`<span class="draft-places">${places}</span>`:''}</div></div><button class="secondary saved-draft-open" data-historical-comp="${esc(d.competitionId)}">View draft ›</button></div>`;
  }).join('')}</div>`;
}
function openHistoricalCompetition(competitionId){
  historicalReturnSection=recordsSection;
  historicalCompetition={loading:true,competitionId};historicalView='results';historicalResultTab='season';historicalStatsMetric='goals';historicalTeamId=null;recordsScreen();
  socket.emit('recordsCompetition',{competitionId},r=>{
    if(!r?.ok){historicalCompetition=null;showToast(r?.error||'Could not load saved draft');return recordsScreen();}
    historicalCompetition=r.competition;
    const profile=savedProfile(),participants=r.competition?.data?.participants||[];
    const preferred=participants.find(p=>profile?.profileId&&p.profileId===profile.profileId)||[...participants].sort((a,b)=>(a.rank||999)-(b.rank||999))[0];
    historicalTeamId=preferred?.profileId||preferred?.managerId||null;
    recordsScreen();
  });
}
function priorityBidHistoryHtml(rows,title='Priority Bid history'){
  if(!rows?.length)return '';
  return `<div class="card"><h2>${esc(title)}</h2><p class="muted">Completed boards, all submitted bids and players never reached. An unsigned player is not a purchase.</p><div class="priority-history-list">${rows.map(r=>{
    const board=r.board||[],allocs=r.allocations||[],unshown=r.type==='priorityUnshown';
    const summary=board.map(p=>{
      const a=allocs.find(x=>Number(x.playerId)===Number(p.id));
      return `<span class="pill"><b>${esc(p.name)}</b> → ${a?`${esc(a.managerName||'Manager')} · £${a.price}m`:unshown?'Not auctioned':'Not signed'}</span>`;
    }).join('');
    const matrix=unshown?'':`<div class="table-wrap"><table class="priority-matrix"><thead><tr><th>Manager</th>${board.map(p=>`<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>${(r.bids||[]).map(row=>`<tr><td><b>${esc(row.managerName||'Manager')}</b>${r.skippedManagerIds?.includes(row.managerId)?' (skipped)':''}</td>${board.map(p=>{const b=(row.bids||[]).find(x=>Number(x.playerId)===Number(p.id));return `<td>${b?.amount===0?'SKIP':b?.amount!=null?'£'+b.amount+'m':'—'}</td>`}).join('')}</tr>`).join('')}</tbody></table></div>`;
    const ties=(r.tiebreaks||[]).length?`<div class="priority-tie-history"><b>Tiebreaks</b>${r.tiebreaks.map(t=>{const p=board.find(x=>Number(x.id)===Number(t.playerId));return `<div>${esc(p?.name||'Player')}: ${(t.bids||[]).map(b=>`${esc((r.bids||[]).find(x=>x.managerId===b.managerId)?.managerName||'Manager')} £${b.amount}m`).join(' · ')}${t.randomSecondTie?' · second tie decided randomly':''}</div>`}).join('')}</div>`:'';
    return `<details class="priority-history-round"><summary>Round ${r.round||'—'} <span>${unshown?'Not reached':allocs.length+' signings'}</span></summary><div class="priority-history-summary">${summary}</div>${matrix}${ties}</details>`;
  }).join('')}</div></div>`;
}
function simpleDraftHistoryHtml(rows,title='Draft / auction history'){
  if(!rows?.length)return '';
  return `<div class="card"><h2>${esc(title)}</h2><div class="table-wrap"><table class="draft-history-table"><thead><tr><th>#</th><th>Player</th><th>Manager</th><th>Price</th></tr></thead><tbody>${rows.map((h,i)=>{
    const missing=h.notAuctioned||h.notNominated,description=missing?(h.notNominated?'Not nominated':'Not auctioned'):h.noSale?'No sale':'';
    return `<tr class="${missing?'unauctioned-row':''}"><td>${i+1}</td><td><b>${esc(h.player?.name||'—')}</b>${description?`<div class="muted small">${description}</div>`:''}</td><td>${missing?'—':h.noSale?'No sale':esc(h.winnerName||'—')}${h.forced?' <span class="forced-tag">forced</span>':''}</td><td>${h.noSale?'—':`£${h.price}m`}</td></tr>`;
  }).join('')}</tbody></table></div></div>`;
}
function historicalDraftHistoryHtml(data){
  const rows=data?.draftHistory||[];if(!rows.length)return '';
  return rows.some(r=>r.type==='priorityRound'||r.type==='priorityUnshown')?priorityBidHistoryHtml(rows.filter(r=>r.type==='priorityRound'||r.type==='priorityUnshown'),'Priority Bid history'):simpleDraftHistoryHtml(rows);
}
function historicalCompetitionScreen(){
  if(historicalCompetition?.loading){shell('<div class="card"><h1>Saved Draft</h1><p class="muted">Loading the completed season…</p></div>');return;}
  const c=historicalCompetition,d=c?.data||{},participants=[...(d.participants||[])].sort((a,b)=>(a.rank||999)-(b.rank||999));
  const champion=participants.find(p=>p.profileId===d.championProfileId)||participants.find(p=>p.rank===1);
  const mode=recordsSummaryData?.modeLabels?.[c.mode]||c.mode,pack=recordsSummaryData?.packLabels?.[c.pack]||c.pack;
  const viewToggle=`<div class="post-view-toggle"><button class="result-tab ${historicalView==='results'?'active':''}" data-historical-view="results">Results</button><button class="result-tab ${historicalView==='teams'?'active':''}" data-historical-view="teams">Teams</button></div>`;
  let body='';
  if(historicalView==='teams'){
    body=teamReviewHtml(participants,d.playerStats||[],historicalTeamId,true,d.matches||[])+historicalDraftHistoryHtml(d);
  }else{
    const nav=`<div class="result-tabs"><button class="result-tab ${historicalResultTab==='season'?'active':''}" data-historical-tab="season">Season</button><button class="result-tab ${historicalResultTab==='players'?'active':''}" data-historical-tab="players">Player stats</button><button class="result-tab ${historicalResultTab==='tots'?'active':''}" data-historical-tab="tots">Team of Season</button></div>`;
    if(historicalResultTab==='season'){
      const playoffs=(d.playoffs||[]).length?`<div class="card"><h2>Title tiebreak</h2>${d.playoffs.map(m=>matchHtml(m,'Tiebreak playoff')).join('')}</div>`:'';
      body=`${nav}<div class="card"><h2>Final table</h2>${standingsHtml(d.finalTable||[])}</div>${playoffs}<div class="card"><h2>${(d.matches||[]).some(m=>m.gameweekNumber)?'Gameweek results':'Match results'}</h2><div class="matches">${gameweekResultsHtml(d.matches||[])}</div></div>${historicalDraftHistoryHtml(d)}`;
    }else if(historicalResultTab==='players'){
      body=`${nav}<div class="card"><h2>League player stats</h2><p class="muted">Top 10 performers from this saved season.</p>${historicalLeaderboardHtml(d.playerStats||[],historicalStatsMetric)}</div>`;
    }else{
      body=`${nav}<div class="card"><div class="budget"><div><h2>Team of the Season</h2><p class="muted no-margin">The Team of the Season generated when this draft was played.</p></div><b>${esc(d.teamOfSeason?.formation||'XI')}</b></div><div class="spacer14"></div>${totsPitchHtml(d.teamOfSeason)}</div>`;
    }
  }
  shell(`<div class="card records-header"><div><div class="muted small">SAVED OFFICIAL DRAFT · ${esc(adminDate(c.completedAt))}</div><h1>🏆 ${esc(champion?.displayName||'Completed draft')}</h1><p class="muted no-margin">${esc(pack)} · ${esc(mode)} · ${d.simulationEngine==='match_beta'?'Project MATCH':'Classic'}</p></div><button class="secondary" id="historicalBack">Back to Records</button></div>${viewToggle}${body}`);
  document.querySelector('#historicalBack').onclick=()=>{historicalCompetition=null;recordsScreen();};
  document.querySelectorAll('[data-historical-view]').forEach(b=>b.onclick=()=>{historicalView=b.dataset.historicalView;recordsScreen();});
  document.querySelectorAll('[data-historical-tab]').forEach(b=>b.onclick=()=>{historicalResultTab=b.dataset.historicalTab;recordsScreen();});
  document.querySelectorAll('[data-historical-stat]').forEach(b=>b.onclick=()=>{historicalStatsMetric=b.dataset.historicalStat;recordsScreen();});
  document.querySelectorAll('[data-team-review]').forEach(b=>b.onclick=()=>{historicalTeamId=b.dataset.teamReview;recordsScreen();});
}
function adminGamesHtml(){
  if(!recordsAdminData)return '<div class="card"><h2>Saved games</h2><p class="muted">Loading saved games…</p></div>';
  const rows=recordsAdminData.competitions||[];
  return `<div class="card"><h2>Saved games</h2><p class="muted">Excluded games stay in the database but do not count toward any leaderboard or Rivalry Group.</p>${rows.length?`<div class="admin-record-list">${rows.map(c=>`<div class="admin-record ${c.excluded?'excluded':''}"><div class="admin-record-main"><b>${esc((c.managers||[]).join(' / ')||'Unknown managers')}</b><div class="muted small">${esc(adminDate(c.completedAt))} · ${esc(recordsAdminData.modeLabels?.[c.mode]||c.mode)} · ${esc(recordsAdminData.packLabels?.[c.pack]||c.pack)} · ${c.simulationEngine==='match_beta'?'Project MATCH':'Classic'}</div><div class="muted small">Champion: ${esc(c.champion||'—')} · ${c.excluded?'EXCLUDED':'Counting in records'}</div></div><button class="${c.excluded?'secondary':'danger-soft'} admin-record-toggle" data-comp="${esc(c.competitionId)}" data-excluded="${c.excluded?'1':'0'}">${c.excluded?'Restore':'Exclude'}</button></div>`).join('')}</div>`:'<p class="muted">No saved official games yet.</p>'}</div>`;
}
function adminProfilesHtml(){
  if(!recordsAdminProfilesData)return '<div class="card"><h2>Manage Profiles</h2><p class="muted">Loading permanent manager profiles…</p></div>';
  const profiles=recordsAdminProfilesData.profiles||[];
  const options=profiles.map(p=>`<option value="${esc(p.profileId)}">${esc(p.defaultName)} · ${esc(p.recoveryCode)}</option>`).join('');
  return `<div class="card"><h2>Manage Profiles</h2><p class="muted">Recovery codes are private admin information. Renaming keeps the same identity and all history.</p>${profiles.length?`<div class="admin-profile-list">${profiles.map(p=>`<div class="admin-profile"><div><b>${esc(p.defaultName)}</b><div class="profile-code">${esc(p.recoveryCode)}</div><div class="muted small">${p.drafts} saved draft${p.drafts===1?'':'s'}${p.aliases?.length?` · old code${p.aliases.length===1?'':'s'}: ${esc(p.aliases.join(', '))}`:''}</div></div><button class="secondary small-button admin-profile-rename" data-profile="${esc(p.profileId)}" data-name="${esc(p.defaultName)}">Rename</button></div>`).join('')}</div><div class="profile-merge-box"><h3>Merge duplicate profiles</h3><p class="muted small">Choose the real profile to keep, then the accidental duplicate. The duplicate's old recovery code will continue to recover the surviving profile.</p><label>Keep this profile</label><select id="mergeSurvivor"><option value="">Choose profile</option>${options}</select><label>Merge this duplicate into it</label><select id="mergeDuplicate"><option value="">Choose duplicate</option>${options}</select><button class="danger-soft big" id="mergeProfiles">Merge duplicate profiles</button><p class="muted small">Safety rule: if both profiles appeared in the same completed official draft, Prem Draft will refuse the merge so standings cannot be corrupted.</p></div>`:'<p class="muted">No permanent profiles yet.</p>'}</div>`;
}
function adminRecordsHtml(){
  const nav=`<div class="record-tabs"><button class="result-tab ${recordsAdminSection==='games'?'active':''}" data-admin-section="games">Saved Games</button><button class="result-tab ${recordsAdminSection==='profiles'?'active':''}" data-admin-section="profiles">Manage Profiles</button></div>`;
  return `<div class="card"><div class="budget"><div><h2>Records Admin</h2><p class="muted no-margin">Private controls for correcting permanent history.</p></div><button class="secondary" id="adminBack">Back to records</button></div></div>${nav}${recordsAdminSection==='profiles'?adminProfilesHtml():adminGamesHtml()}`;
}
function loadAdminSection(section='games'){
  recordsAdminMode=true;recordsAdminSection=section;recordsScreen();
  if(section==='profiles'){
    recordsAdminProfilesData=null;recordsScreen();
    socket.emit('recordsAdminProfiles',{},r=>{if(!r?.ok){if(String(r?.error||'').includes('Admin access'))recordsAdminUnlocked=false;showToast(r?.error||'Could not load profiles');return;}recordsAdminProfilesData=r;if(viewingRecords)recordsScreen();});
  }else{
    recordsAdminData=null;recordsScreen();
    socket.emit('recordsAdminList',{},r=>{if(!r?.ok){if(String(r?.error||'').includes('Admin access'))recordsAdminUnlocked=false;showToast(r?.error||'Could not load admin records');return;}recordsAdminData=r;if(viewingRecords)recordsScreen();});
  }
}
function openAdminRecords(){
  if(recordsAdminUnlocked)return loadAdminSection(recordsAdminSection||'games');
  const code=prompt('Enter admin code:','');if(code===null)return;
  socket.emit('recordsAdminLogin',{code},r=>{
    if(!r?.ok)return showToast(r?.error||'Admin access denied');
    recordsAdminUnlocked=true;loadAdminSection('games');
  });
}
function wireAdminControls(){
  const back=document.querySelector('#adminBack');if(back)back.onclick=()=>openRecords();
  document.querySelectorAll('[data-admin-section]').forEach(b=>b.onclick=()=>loadAdminSection(b.dataset.adminSection));
  document.querySelectorAll('.admin-record-toggle').forEach(b=>b.onclick=()=>{
    const excluded=b.dataset.excluded==='1',competitionId=b.dataset.comp;
    if(!excluded&&!confirm('Exclude this completed game from all permanent leaderboards? You can restore it later.'))return;
    socket.emit('recordsAdminSetExcluded',{competitionId,excluded:!excluded},r=>{if(!r?.ok)return showToast(r?.error||'Could not update saved game');showToast(excluded?'Game restored':'Game excluded');loadAdminSection('games');});
  });
  document.querySelectorAll('.admin-profile-rename').forEach(b=>b.onclick=()=>{
    const name=prompt('Permanent manager name:',b.dataset.name||'Manager');if(name===null)return;
    socket.emit('recordsAdminRenameProfile',{profileId:b.dataset.profile,name},r=>{if(!r?.ok)return showToast(r?.error||'Could not rename profile');showToast('Permanent manager renamed');loadAdminSection('profiles');});
  });
  const merge=document.querySelector('#mergeProfiles');if(merge)merge.onclick=()=>{
    const survivorId=document.querySelector('#mergeSurvivor')?.value,duplicateId=document.querySelector('#mergeDuplicate')?.value;
    if(!survivorId||!duplicateId)return showToast('Choose both profiles first.');
    if(survivorId===duplicateId)return showToast('Choose two different profiles.');
    const profiles=recordsAdminProfilesData?.profiles||[],keep=profiles.find(p=>p.profileId===survivorId),dup=profiles.find(p=>p.profileId===duplicateId);
    if(!confirm(`Merge ${dup?.defaultName||'duplicate'} (${dup?.recoveryCode||''}) into ${keep?.defaultName||'surviving profile'} (${keep?.recoveryCode||''})?\n\nThis moves the duplicate's historical drafts to the surviving identity. The old recovery code will become an alias.`))return;
    socket.emit('recordsAdminMergeProfiles',{survivorId,duplicateId},r=>{
      if(!r?.ok){
        if(r?.conflict){const dates=(r.conflicts||[]).map(x=>adminDate(x.completedAt)).join('\n');alert(`${r.error}\n\nConflicting saved draft${(r.conflicts||[]).length===1?'':'s'}:\n${dates}`);return;}
        return showToast(r?.error||'Could not merge profiles');
      }
      showToast(`Profiles merged · ${r.affectedDrafts||0} draft${r.affectedDrafts===1?'':'s'} moved`);loadAdminSection('profiles');
    });
  };
}
function recordsDomainToggle(){return `<div class="record-tabs records-domain-tabs"><button type="button" class="result-tab ${recordsDomain==='official'?'active':''}" data-record-domain="official">Official Records</button><button type="button" class="result-tab ${recordsDomain==='action'?'active':''}" data-record-domain="action">Action Sim Beta</button></div>`;}
function wireRecordsDomainToggle(){document.querySelectorAll('[data-record-domain]').forEach(b=>b.onclick=()=>{
 const dest=b.dataset.recordDomain;if(dest===recordsDomain)return;
 recordsDomain=dest;if(dest==='action'){actionRecordOpened=null;loadActionRecords();}else recordsScreen();
});}
function loadActionRecords(){actionRecordsData=null;actionRecordOpened=null;recordsScreen();
 socket.emit('actionRecordsOverview',{},r=>{if(!viewingRecords||recordsDomain!=='action')return;
  if(!r?.ok){actionRecordsData={error:r?.error||'Action Beta Records unavailable.'};}else actionRecordsData=r;
  recordsScreen();});}
function openActionHistory(id){actionRecordOpened={loading:true};actionRecordsScreen();
 socket.emit('actionRecordsCompetition',{competitionId:id},r=>{
  if(!viewingRecords||recordsDomain!=='action')return;
  actionRecordOpened=r?.ok?r.competition:{error:r?.error||'Could not open saved Action season.'};actionRecordsScreen();});}
function actionRecordsScreen(){
 if(!viewingRecords)return;
 const data=actionRecordsData||{},open=actionRecordOpened;
 let body='';
 if(open){
  if(open.loading)body='<div class="card"><h2>Loading saved Action season…</h2></div>';
  else if(open.error)body=`<div class="card">${esc(open.error)}</div>`;
  else{
   const d=open.data||{},participants=d.participants||[],champion=participants.find(p=>p.profileId===d.championProfileId),
    playoff=(d.playoffs||[]).length?`<div class="card"><h2>Title tiebreak</h2>${d.playoffs.map(m=>matchHtml(m,'Tiebreak')).join('')}</div>`:'';
   const teams=`<div class="card"><h2>Teams and playing styles</h2>${participants.map(p=>`<div class="action-history-team"><b>${esc(p.displayName)}</b> · ${esc(p.formation||'XI')} · ${esc(actionStyleName(p.style))}<div>${['overall','attack','midfield','defence'].map(k=>`${esc(k)} ${p.teamRating?.[k]??'—'}`).join(' · ')}</div></div>`).join('')}</div>`;
   const players=[...(d.playerStats||[])].sort((a,b)=>b.goals-a.goals||b.assists-a.assists).slice(0,30);
   body=`<div class="card"><h2>🏆 ${esc(champion?.displayName||'Action Sim season')}</h2><p class="muted">${esc(adminDate(open.completedAt))} · ${esc(open.mode)} · ${esc(open.engineVersion||'')}</p><p class="muted small">Separate Action Sim Beta history · ${d.matches?.length||0} league fixtures</p></div><div class="card"><h2>Final standings</h2>${standingsHtml(d.finalTable||[],{action:true})}</div>${teams}${playoff}<div class="card"><h2>Full match history</h2>${gameweekResultsHtml(d.matches||[])}</div><div class="card"><h2>Player statistics</h2><div class="table-wrap"><table class="player-stats-table"><thead><tr><th>Player</th><th>Goals</th><th>Assists</th><th>Saves (GK)</th><th>Avg rating</th></tr></thead><tbody>${players.map(p=>`<tr><td>${esc(p.player)}</td><td>${p.goals||0}</td><td>${p.assists||0}</td><td>${p.deployedSlot==='GK'?p.saves||0:'—'}</td><td>${Number(p.avgRating||0).toFixed(2)}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  body=`<button class="secondary" id="backActionHistory">← Back to Action Records</button>${body}`;
 }else if(!actionRecordsData)body='<div class="card">Loading Action Beta Records…</div>';
 else if(data.error)body=`<div class="card"><p>${esc(data.error)}</p></div>`;
 else{
  const tabs=[['managers','Managers'],['footballers','Footballers'],['h2h','Head to Head'],['history','Competitions']];
  let inner='';
  if(actionRecordsTab==='managers')inner=`<h2>Action Beta manager leaderboard</h2><p class="muted small">Based only on Action Sim Beta matches; points/game and title rate.</p><div class="table-wrap"><table class="player-stats-table"><thead><tr><th>Manager</th><th>PPG</th><th>Win %</th><th>Titles %</th><th>Matches</th></tr></thead><tbody>${(data.table||[]).map(p=>`<tr><td><b>${esc(p.name)}</b></td><td>${Number(p.ppg).toFixed(2)}</td><td>${Number(p.winPercentage).toFixed(1)}%</td><td>${Number(p.titlePercentage).toFixed(1)}%</td><td>${p.p}</td></tr>`).join('')}</tbody></table></div>`;
  if(actionRecordsTab==='footballers')inner=`<h2>Action Beta footballers</h2><div class="table-wrap"><table class="player-stats-table"><thead><tr><th>Player</th><th>Apps</th><th>Goals</th><th>Assists</th><th>xG</th><th>Pass %</th></tr></thead><tbody>${(data.footballers||[]).map(p=>`<tr><td>${esc(p.name)}</td><td>${p.apps}</td><td>${p.goals}</td><td>${p.assists}</td><td>${Number(p.xg).toFixed(1)}</td><td>${Number(p.passAccuracy).toFixed(1)}%</td></tr>`).join('')}</tbody></table></div>`;
  if(actionRecordsTab==='h2h')inner=`<h2>Action Beta head-to-head</h2>${(data.h2h||[]).map(h=>`<div class="action-history-team"><b>${esc(h.oneName)}</b> ${h.oneWins}–${h.draws}–${h.twoWins} <b>${esc(h.twoName)}</b><div class="muted small">${h.meetings} meetings · Goals ${h.oneGoals}–${h.twoGoals}</div></div>`).join('')||'<p class="muted">No completed head-to-head matches yet.</p>'}`;
  if(actionRecordsTab==='history')inner=`<h2>Action Beta competitions</h2>${(data.drafts||[]).map(d=>`<div class="action-history-team"><b>${esc(adminDate(d.completedAt))} · ${esc(d.champion)}</b><div class="muted small">${d.managerCount} managers · ${d.matchCount} fixtures · ${esc(d.mode)}</div><button class="secondary small-button action-history-open" data-action-history="${esc(d.competitionId)}">Open full season and Match Details</button></div>`).join('')||'<p class="muted">No saved Action Beta competitions yet.</p>'}`;
  body=`<div class="record-tabs">${tabs.map(([id,label])=>`<button class="result-tab ${actionRecordsTab===id?'active':''}" data-action-record-tab="${id}">${label}</button>`).join('')}</div><div class="card">${inner}</div>`;
 }
 shell(`${recordsDomainToggle()}<div class="card records-header"><div><div class="muted small">SEPARATE EXPERIMENTAL HISTORY</div><h1>⚽ Action Sim Beta Records</h1><p class="muted small">Never included in Official Records.</p></div><button class="secondary" id="recordsBack">Back</button></div>${body}`);
 wireRecordsDomainToggle();const back=document.querySelector('#recordsBack');if(back)back.onclick=closeRecords;
 const hist=document.querySelector('#backActionHistory');if(hist)hist.onclick=()=>{actionRecordOpened=null;actionRecordsScreen();};
 document.querySelectorAll('[data-action-record-tab]').forEach(b=>b.onclick=()=>{actionRecordsTab=b.dataset.actionRecordTab;actionRecordsScreen();});
 document.querySelectorAll('[data-action-history]').forEach(b=>b.onclick=()=>openActionHistory(b.dataset.actionHistory));
}
function recordsScreen(){
  if(!viewingRecords)return;
  if(recordsDomain==='action')return actionRecordsScreen();
  if(historicalCompetition)return historicalCompetitionScreen();
  if(!recordsSummaryData)return;
  if(recordsAdminMode){
    shell(`${recordsDomainToggle()}<div class="card records-header"><div><div class="muted small">PERMANENT HISTORY</div><h1>🏆 All-Time Records</h1></div><button class="secondary" id="recordsBack">Close</button></div>${adminRecordsHtml()}`);wireRecordsDomainToggle();
    document.querySelector('#recordsBack').onclick=closeRecords;wireAdminControls();return;
  }
  const profiles=recordsSummaryData.profiles||[],picker=(id,selected)=>`<select id="${id}">${profiles.map(p=>`<option value="${esc(p.profileId)}" ${p.profileId===selected?'selected':''}>${esc(p.name)}</option>`).join('')}</select>`;
  const nav=`<div class="record-tabs">${[['all','Leaderboards'],['h2h','Head to Head'],['profile','Managers'],['footballers','Footballers']].map(([key,label])=>`<button class="result-tab ${recordsSection===key?'active':''}" data-record-section="${key}">${label}</button>`).join('')}</div>`;
  const filterCount=recordFilterCount(),filterButton=`<button class="secondary" id="recordsFilterButton">Filters${filterCount?` (${filterCount})`:''} ⚙</button>${recordsFiltersHtml()}${recordFilterSummary()}`;
  let body='';
  if(recordsSection==='all'){
    const meta=recordsAllData?'Showing per-match averages and per-draft percentages':'Loading filtered records…';
    body=`<div class="card"><h2>Manager leaderboards</h2><p class="muted">Comparable averages and percentages; total drafts played are intentionally not displayed. Filter by draft size for fairer comparisons.</p>${filterButton}<p class="muted small records-match-count">${esc(meta)}</p>${recordsAllData?historyTableHtml(recordsAllData.table||[]):'<div class="muted">Loading…</div>'}</div>${recordsAllData?`<div class="card"><div class="record-history-heading"><h2>Draft History</h2><div><label for="recordHistorySort">Sort by</label><select id="recordHistorySort"><option value="newest" ${recordHistorySort==='newest'?'selected':''}>Newest</option><option value="oldest" ${recordHistorySort==='oldest'?'selected':''}>Oldest</option><option value="winner" ${recordHistorySort==='winner'?'selected':''}>Winning manager</option><option value="size" ${recordHistorySort==='size'?'selected':''}>Draft size</option></select></div></div>${draftHistoryCardsHtml(recordsAllData.drafts||[])}</div>`:''}`;
  }else if(recordsSection==='h2h'){
    const d=recordsH2HData;
    body=`<div class="card"><h2>Direct head-to-head across drafts</h2><p class="muted">Only matches where these two managers played each other. Other managers in shared drafts have no effect.</p>${filterButton}<div class="filter-columns"><div><label>Manager 1</label>${picker('recordsH2HOne',recordsH2HOne)}</div><div><label>Manager 2</label>${picker('recordsH2HTwo',recordsH2HTwo)}</div></div>
      ${!d?'<p class="muted">Select two different managers.</p>':`<div class="record-metric-grid">${[['Win %',fmtPct(d.winPercentage)],['Draw %',fmtPct(d.meetings?100*d.d/d.meetings:0)],['Loss %',fmtPct(d.meetings?100*d.l/d.meetings:0)],['Points/game',fmtNum(d.ppg)],['Goals/game',fmtNum(d.goalsForPerGame)],['Conceded/game',fmtNum(d.goalsAgainstPerGame)]].map(([k,v])=>`<div><b>${esc(String(v))}</b><span class="muted small">${esc(k)}</span></div>`).join('')}</div><h3>${esc(d.oneName)} · Home vs away against ${esc(d.twoName)}</h3>${venueTableHtml(d)}</div>`}</div>`;
  }else if(recordsSection==='footballers'){
    body=`<div class="card">${filterButton}</div>${footballersHtml()}`;
  }else{
    body=`<div class="card"><h2>Manager profile</h2>${filterButton}<label>Select manager</label>${picker('recordsProfileSelect',recordsManagerId)}</div>${recordProfileHtml()}`;
  }
  shell(`${recordsDomainToggle()}<div class="card records-header"><div><div class="muted small">PERMANENT HISTORY</div><h1>🏆 All-Time Records</h1>${recordsConnectionHtml()}</div><div class="profile-actions">${recordsAdminConfigured?'<button class="secondary small-button" id="recordsAdmin">Admin</button>':''}<button class="secondary" id="recordsBack">Back</button></div></div>${nav}${body}`);
  document.querySelector('#recordsBack').onclick=closeRecords;wireRecordsDomainToggle();
  const adminButton=document.querySelector('#recordsAdmin');if(adminButton)adminButton.onclick=openAdminRecords;
  document.querySelectorAll('[data-record-section]').forEach(b=>b.onclick=()=>{recordsSection=b.dataset.recordSection;loadCurrentRecordSection();});
  recordSortWiring();
  const historySort=document.querySelector('#recordHistorySort');if(historySort)historySort.onchange=e=>{recordHistorySort=e.target.value;recordsScreen();};
  const seasonSort=document.querySelector('#recordSeasonSort');if(seasonSort)seasonSort.onchange=e=>{recordSeasonSort=e.target.value;recordsScreen();};
  const seasonAll=document.querySelector('#recordShowAllSeasons');if(seasonAll)seasonAll.onclick=()=>{recordShowAllSeasons=!recordShowAllSeasons;recordsScreen();};
  const fSearch=document.querySelector('#footballerSearch');if(fSearch)fSearch.oninput=e=>{footballerQuery=e.target.value;const caret=e.target.selectionStart;recordsScreen();const n=document.querySelector('#footballerSearch');n?.focus();n?.setSelectionRange(caret,caret);};
  const fPack=document.querySelector('#footballerPack');if(fPack)fPack.onchange=e=>{footballerPack=e.target.value;footballerShowAll=false;recordsScreen();};
  const fBack=document.querySelector('#footballerBack');if(fBack)fBack.onclick=()=>{footballerSelectedKey=null;recordsScreen();};
  const showAll=document.querySelector('#footballerShowAll');if(showAll)showAll.onclick=()=>{footballerShowAll=true;recordsScreen();};
  document.querySelectorAll('[data-footballer-key]').forEach(b=>b.onclick=()=>{footballerSelectedKey=b.dataset.footballerKey;recordsScreen();});
  document.querySelectorAll('[data-player-name]').forEach(b=>b.onclick=()=>{footballerQuery=b.dataset.playerName;footballerPack=b.dataset.playerPack;footballerSelectedKey=null;recordsSection='footballers';loadFootballerRecords();});
  document.querySelectorAll('[data-historical-comp]').forEach(b=>b.onclick=()=>openHistoricalCompetition(b.dataset.historicalComp));
  document.querySelectorAll('[data-open-profile]').forEach(b=>b.onclick=()=>{recordsManagerId=b.dataset.openProfile;managerPlayersExpanded=false;recordsSection='profile';loadRecordsManagerProfile();});
  document.querySelectorAll('[data-profile-h2h]').forEach(b=>b.onclick=()=>{recordsH2HOne=recordsManagerId;recordsH2HTwo=b.dataset.profileH2h;recordsSection='h2h';loadRecordsH2H();});
  const one=document.querySelector('#recordsH2HOne'),two=document.querySelector('#recordsH2HTwo');
  if(one)one.onchange=e=>{recordsH2HOne=e.target.value;loadRecordsH2H();};
  if(two)two.onchange=e=>{recordsH2HTwo=e.target.value;loadRecordsH2H();};
  const profilePicker=document.querySelector('#recordsProfileSelect');if(profilePicker)profilePicker.onchange=e=>{recordsManagerId=e.target.value;loadRecordsManagerProfile();};
  const playerDetails=document.querySelector('#managerPlayerDetails');if(playerDetails)playerDetails.ontoggle=()=>{managerPlayersExpanded=playerDetails.open;};
  const playerPack=document.querySelector('#profilePlayerPack');if(playerPack)playerPack.onchange=e=>{recordsPlayerPack=e.target.value;recordsScreen();};
  const filterBtn=document.querySelector('#recordsFilterButton'),panel=document.querySelector('#recordsFilterPanel');if(filterBtn&&panel)filterBtn.onclick=()=>{panel.hidden=!panel.hidden};
  document.querySelectorAll('[data-size-preset]').forEach(b=>b.onclick=()=>{const preset=b.dataset.sizePreset,selected=preset==='3'?['3']:preset==='multi'?['3','4','5+']:['2','3','4','5+'];document.querySelectorAll('[data-filter-size]').forEach(x=>x.checked=selected.includes(x.dataset.filterSize));});
  const all=document.querySelector('#recordsAllFilters');if(all)all.onclick=()=>{document.querySelectorAll('[data-filter-mode],[data-filter-pack],[data-filter-manager]').forEach(x=>x.checked=true);document.querySelectorAll('[data-filter-size]').forEach(x=>x.checked=true);const req=document.querySelector('#requireAllManagers');if(req)req.checked=false;};
  const reset=document.querySelector('#recordsClearFilters');if(reset)reset.onclick=()=>{document.querySelectorAll('[data-filter-manager]').forEach(x=>x.checked=false);const req=document.querySelector('#requireAllManagers');if(req)req.checked=false;};
  const apply=document.querySelector('#recordsApplyFilters');if(apply)apply.onclick=()=>{
    const modes=[...document.querySelectorAll('[data-filter-mode]:checked')].map(x=>x.dataset.filterMode),packs=[...document.querySelectorAll('[data-filter-pack]:checked')].map(x=>x.dataset.filterPack),managers=[...document.querySelectorAll('[data-filter-manager]:checked')].map(x=>x.dataset.filterManager),sizes=[...document.querySelectorAll('[data-filter-size]:checked')].map(x=>x.dataset.filterSize);
    if(!modes.length||!packs.length||!managers.length||!sizes.length)return showToast('Choose at least one mode, pack, manager and draft size.');
    selectedRecordModes=new Set(modes);selectedRecordPacks=new Set(packs);selectedRecordManagers=new Set(managers);selectedDraftSizes=new Set(sizes);requireAllSelectedManagers=!!document.querySelector('#requireAllManagers')?.checked;saveRecordFilters();loadCurrentRecordSection();
  };
}

function lobby(){
  if(visualTheme==='immersive'){phase12Lobby();return;}
  const m=me(),host=state.hostId===meId;
  const packOptions=Object.entries(state.packLabels||{}).map(([key,label])=>`<option value="${key}" ${state.pack===key?'selected':''}>${esc(label)} (${state.packCounts?.[key]||0} players)</option>`).join('');
  const mainModeEntries=Object.entries(state.modeLabels||{}).filter(([key])=>key!=='hard'&&(!isActionBeta()||['freeform','blind'].includes(key)));
  const modeOptions=`${state.mode==='hard'?'<option value="hard" selected disabled>Hard Mode (Legacy)</option>':''}${mainModeEntries.map(([key,label])=>`<option value="${key}" ${state.mode===key?'selected':''}>${esc(label)}</option>`).join('')}`;
  const descriptions={
    freeform:'Draft any 11 players in the normal open auction. Choose and arrange your formation after the draft.',
    nomination:'Managers take turns choosing who enters the auction. The pool is larger (18 per manager), and every nomination starts with a real £1m+ opening bid.',
    blind:'Every player is a sealed bid. Opponent bids and squads stay secret during the auction; complete bid history is revealed once the draft ends.',
    priority:'Up to 14 boards of players, 3 optional skip rounds each. Bid on every player or skip; everyone builds an XI of 11. Bids resolve highest first.',
    hard:'Legacy mode. Choose your formation now; every signing must fit an open position and stays in its assigned slot.'
  };
  const legacyControl='';
  const prioritySettings=state.mode==='priority'?`<div class="card"><h2>Priority Bid visibility</h2><p class="muted small">The rules are identical; this only changes what managers can see during the draft.</p><div class="priority-visibility-row"><button class="${state.priorityVisibility==='visible'?'primary':'secondary'} grow priority-visibility" data-visibility="visible" ${host?'':'disabled'}>Visible</button><button class="${state.priorityVisibility==='hidden'?'primary':'secondary'} grow priority-visibility" data-visibility="hidden" ${host?'':'disabled'}>Hidden</button></div><p class="muted small">${state.priorityVisibility==='hidden'?'Hidden: opponent squads, budgets, winners and prices stay secret during bidding. Full auction history is revealed after the auction ends.':'Visible: opponent squads/budgets stay visible; each round reveals only winning allocations and prices, plus remaining positional supply.'}</p></div>`:'';
  const formationCard=state.mode==='hard'
    ? `<div class="card"><h2>Your formation</h2><select id="formation"><option value="">Choose formation</option>${HARD_FORMATIONS.map(f=>`<option ${m.formation===f?'selected':''}>${f}</option>`).join('')}</select><div class="spacer10"></div><button class="${m.ready?'secondary':'primary'} big" id="ready" ${!m.formation?'disabled':''}>${m.ready?'Not ready':'Ready'}</button></div>`
    : `<div class="card"><h2>Your draft</h2><p class="muted">No formation yet. Draft any 11 players; you will build your XI afterwards.</p><button class="${m.ready?'secondary':'primary'} big" id="ready">${m.ready?'Not ready':'Ready'}</button></div>`;
  const firstProfileReminder=firstSessionRecoveryCode&&savedProfile()?.recoveryCode===firstSessionRecoveryCode?`<div class="card first-profile-reminder"><div class="muted small">NEW PERMANENT PROFILE</div><b>Recovery code: ${esc(firstSessionRecoveryCode)}</b><div class="muted small">Keep this code if you want to recover your records on another device.</div></div>`:'';
  const managersHtml=state.managers.map(x=>`<div class="manager manager-colour-row" style="--manager-color:${esc(x.color||'#64748b')}"><div class="manager-main"><b class="manager-name-with-dot">${managerNameHtml(x)}</b><div class="muted">${state.mode==='hard'?(x.formation||'No formation'):'Formation after draft'}${x.connected===false?' · disconnected':''}</div></div><div class="manager-actions"><div class="${x.ready?'ready':'notready'}">${x.ready?'READY':'WAITING'}</div>${host&&x.id!==meId?`<button class="secondary small-button remove-manager" data-manager="${esc(x.id)}">Remove</button>`:''}</div></div>`).join('');
  shell(`<div class="card"><div class="budget"><div><div class="muted">ROOM CODE</div><div class="code">${state.code}</div></div><div class="lobby-top-actions"><button class="secondary small-button" id="copy">Copy link</button><button class="secondary small-button" id="lobbyRecords">Records</button><button class="secondary small-button" id="leaveLobby">Back to Home</button></div></div></div>
  ${firstProfileReminder}
  <div class="card"><h2>Game mode</h2>${host?`<select id="mode">${modeOptions}</select>`:`<div class="pack-display"><b>${esc(modeName())}</b></div>`}<p class="muted small">${esc(descriptions[state.mode]||'')}</p>${legacyControl}</div>
  ${prioritySettings}
  <div class="card"><h2>Simulation engine</h2>${isActionBeta()?'<div class="pack-display"><b>Action Sim (Beta) · Experimental</b></div>':host?`<select id="simulationEngine"><option value="classic" ${state.simulationEngine!=='match_beta'?'selected':''}>Classic · current simulation</option><option value="match_beta" ${state.simulationEngine==='match_beta'?'selected':''}>Project MATCH · Competitive</option></select>`:`<div class="pack-display"><b>${state.simulationEngine==='match_beta'?'Project MATCH':'Classic Simulation'}</b></div>`}<p class="muted small">${isActionBeta()?'Separate action-by-action simulator · Freeform and Blind Bid only · saved to separate Action Sim Beta Records.':state.simulationEngine==='match_beta'?'Player-driven chances with four playing styles and three player responsibilities. Games can count towards permanent Records, just like Classic.':'The existing match engine, unchanged.'}</p></div>
  <div class="card"><h2>Player pack</h2>${host?`<select id="pack">${packOptions}</select><p class="muted small">Changing the pack makes everyone ready up again.</p>`:`<div class="pack-display"><b>${esc(packName())}</b><span class="muted">${state.packCounts?.[state.pack]||0} players</span></div>`}</div>
  ${isActionBeta()?'<div class="card record-save-card"><b>Action Sim Beta · Separate Records</b><p class="muted small">Every completed season saves to separate Action Sim Beta Records; Official Records stay unchanged.</p></div>':`<div class="card record-save-card"><label class="record-save-toggle"><input id="saveToHistory" type="checkbox" ${state.saveToHistory!==false?'checked':''} ${host?'':'disabled'}><span><b>Save this game to All-Time Records</b><small>${state.saveToHistory!==false?'Official game · completed simulation will count permanently.':'Practice / unranked · permanent leaderboards will not change.'}</small></span></label>${host?'':'<div class="muted small">Only the host can change this before the draft starts.</div>'}</div>`}
  ${formationCard}
  <div class="card"><h2>Managers</h2>${managersHtml}</div>
  ${host?`<button class="primary big" id="start">Start draft</button>`:''}`);
  document.querySelector('#copy').onclick=async()=>{try{await navigator.clipboard.writeText(location.href);showToast('Invite link copied')}catch{showToast('Copy the page address from your browser')}};
  document.querySelector('#lobbyRecords').onclick=openRecords;
  document.querySelector('#leaveLobby').onclick=()=>{
    socket.emit('leaveLobby',{},r=>{
      if(!r?.ok)return showToast(r?.error||'Could not leave the lobby');
      clearSavedSession();state=null;meId=null;firstSessionRecoveryCode=null;history.replaceState({},'',location.pathname);home();
    });
  };
  document.querySelectorAll('.remove-manager').forEach(b=>b.onclick=()=>{
    const target=state.managers.find(x=>x.id===b.dataset.manager);
    if(!confirm(`Remove ${target?.name||'this manager'} from the lobby? They can rejoin later with the room code.`))return;
    socket.emit('removeLobbyManager',{managerId:b.dataset.manager},r=>{if(!r?.ok)showToast(r?.error||'Could not remove manager')});
  });
  if(host){
    document.querySelector('#mode').onchange=e=>socket.emit('setMode',{mode:e.target.value},r=>{if(r&&!r.ok)showToast(r.error)});
    const engineSelect=document.querySelector('#simulationEngine');if(engineSelect)engineSelect.onchange=e=>socket.emit('setSimulationEngine',{engine:e.target.value},r=>{if(r&&!r.ok)showToast(r.error)});
    document.querySelector('#pack').onchange=e=>socket.emit('setPack',{pack:e.target.value});
    const save=document.querySelector('#saveToHistory');if(save)save.onchange=e=>socket.emit('setSaveToHistory',{save:e.target.checked},r=>{if(r&&!r.ok)showToast(r.error)});
    document.querySelectorAll('.priority-visibility').forEach(b=>b.onclick=()=>socket.emit('setPriorityVisibility',{visibility:b.dataset.visibility},r=>{if(r&&!r.ok)showToast(r.error)}));
  }
  if(state.mode==='hard')document.querySelector('#formation').onchange=e=>socket.emit('setFormation',{formation:e.target.value});
  document.querySelector('#ready').onclick=()=>socket.emit('setReady',{ready:!m.ready});
  if(host)document.querySelector('#start').onclick=()=>{firstSessionRecoveryCode=null;socket.emit('startDraft',{},r=>{if(r&&!r.ok)showToast(r.error)})};
}

function scarcityHtml(c){
  const warnings=c?.scarcityWarnings||[];
  return warnings.map(w=>{
    const managerText=w.managersLacking===1?'1 manager still has no natural':'Managers still without a natural';
    const lackingText=w.managersLacking===1?`${managerText} ${w.position}.`:`${w.managersLacking} managers still have no natural ${w.position}.`;
    const afterText=w.remainingAfter===1?`If this player is skipped, only 1 eligible ${w.position} will remain.`:`If this player is skipped, only ${w.remainingAfter} eligible ${w.position}s will remain.`;
    return `<div class="scarcity"><b>${w.position} scarcity warning</b><div>${esc(lackingText)} ${esc(afterText)}</div></div>`;
  }).join('');
}

const NOMINATION_POSITION_ORDER=['GK','LB','CB','RB','DM','CM','AM','LM','RM','LW','RW','ST'];
function nominationPlayersHtml(selectMode=null){
  const players=state.nomination?.availablePlayers||[];
  const term=nominationSearch.trim().toLowerCase();
  const searched=players.filter(p=>!term||p.name.toLowerCase().includes(term));
  const row=p=>`<div class="nomination-player"><div><b>${esc(p.name)}</b><div class="muted small">${esc(p.positions.join(' / '))}</div></div>${selectMode?`<button class="${selectMode==='final'?'primary':'secondary'} nominate-player" data-player="${p.id}" data-action="${selectMode}">${selectMode==='final'?'Pick £1m':'Nominate'}</button>`:''}</div>`;
  if(nominationPosition!=='ALL'){
    const matching=searched.filter(p=>p.positions?.includes(nominationPosition));
    if(!matching.length)return '<div class="muted">No available players match that search.</div>';
    const primary=matching.filter(p=>p.positions?.[0]===nominationPosition).sort((a,b)=>a.name.localeCompare(b.name));
    const alternate=matching.filter(p=>p.positions?.[0]!==nominationPosition).sort((a,b)=>a.name.localeCompare(b.name));
    return `${primary.length?`<div class="nomination-group"><div class="nomination-heading">${nominationPosition} · PRIMARY</div>${primary.map(row).join('')}</div>`:''}${alternate.length?`<div class="nomination-group"><div class="nomination-heading">${nominationPosition} · ALTERNATE</div>${alternate.map(row).join('')}</div>`:''}`;
  }
  if(!searched.length)return '<div class="muted">No available players match that search.</div>';
  return NOMINATION_POSITION_ORDER.map(pos=>{
    const group=searched.filter(p=>p.positions?.[0]===pos);if(!group.length)return '';
    return `<div class="nomination-group"><div class="nomination-heading">${pos}</div>${group.map(row).join('')}</div>`;
  }).join('');
}
function nominationPoolCard(selectMode=null){
  return `<div class="card"><div class="budget"><div><h2>${selectMode==='final'?'Final picks':'Nomination pool'}</h2><p class="muted no-margin">Main list: primary position then alphabetical. Position filters also include alternate positions, with primary matches first. No quality or rating order is used.</p></div><b>${state.nomination?.availablePlayers?.length||0} available</b></div><div class="nomination-filters"><input id="nomSearch" value="${esc(nominationSearch)}" placeholder="Search players"><select id="nomPos"><option value="ALL">All positions</option>${NOMINATION_POSITION_ORDER.map(pos=>`<option value="${pos}" ${nominationPosition===pos?'selected':''}>${pos}</option>`).join('')}</select></div><div id="nominationList">${nominationPlayersHtml(selectMode)}</div></div>`;
}
function wireNominationPool(selectMode=null){
  const search=document.querySelector('#nomSearch'),pos=document.querySelector('#nomPos'),list=document.querySelector('#nominationList');
  const redraw=()=>{if(list){list.innerHTML=nominationPlayersHtml(selectMode);wireNominationButtons(selectMode)}};
  if(search)search.oninput=e=>{nominationSearch=e.target.value;redraw()};
  if(pos)pos.onchange=e=>{nominationPosition=e.target.value;redraw()};
  wireNominationButtons(selectMode);
}
function wireNominationButtons(selectMode){
  if(!selectMode)return;
  document.querySelectorAll('.nominate-player').forEach(b=>b.onclick=()=>{
    const playerId=Number(b.dataset.player);
    if(selectMode==='final')socket.emit('nominationFinalPick',{playerId},r=>{if(r&&!r.ok)showToast(r.error)});
    else{
      const v=prompt('Opening bid in £m (minimum £1m)','1');if(v===null)return;
      socket.emit('nominatePlayer',{playerId,openingBid:Number(v)},r=>{if(r&&!r.ok)showToast(r.error)});
    }
  });
}
function managerTabHtml(){
  if(state.managers.some(x=>x.hidden))return state.managers.map(x=>x.id===meId
    ? `<div class="card manager-accent-card" style="--manager-color:${esc(x.color||'#64748b')}"><div class="budget"><h3 class="manager-name-with-dot">${managerNameHtml(x)} (you)</h3><b>£${x.budget}m · ${x.squad.length}/11</b></div><div>${x.squad.map(p=>`<span class="pill">${esc(p.name)} · ${esc(p.positions.join('/'))} · £${p.price}m</span>`).join('')||'<span class="muted">No players yet</span>'}</div></div>`
    : `<div class="card blind-hidden manager-accent-card" style="--manager-color:${esc(x.color||'#64748b')}"><h3 class="manager-name-with-dot">${managerNameHtml(x)}</h3><p class="muted">Squad and budget hidden until the team reveal.</p></div>`).join('');
  return state.managers.map(x=>`<div class="card manager-accent-card" style="--manager-color:${esc(x.color||'#64748b')}"><div class="budget"><h3 class="manager-name-with-dot">${managerNameHtml(x)}</h3><b>£${x.budget}m · ${x.squad.length}/11</b></div><div>${x.squad.map(p=>`<span class="pill">${esc(p.name)} · ${state.mode==='hard'?esc(p.assignedPosition||'—'):esc(p.positions.join('/'))} · £${p.price}m</span>`).join('')||'<span class="muted">No players yet</span>'}</div></div>`).join('');
}

function priorityPositionCounterHtml(counts){
  if(!counts)return '';
  const labels={GK:'GK',CB:'CB',FB:'FB',MID:'MID',WING:'WING',ST:'ST'};
  return `<div class="priority-position-counter"><div class="muted small">ELIGIBLE PLAYERS REMAINING AFTER THIS ROUND</div><div class="priority-position-grid">${Object.entries(labels).map(([k,label])=>`<div><span>${label}</span><b>${counts[k]??0}</b></div>`).join('')}</div><div class="muted tiny">Players can count in more than one category through alternate positions.</div></div>`;
}
function priorityDraftPanel(m,c){
  if(!c)return '<div class="card">Loading next Priority Bid board…</div>';
  if(c.priorityStage==='result'){
    const rows=c.priorityAllocations||[];
    const hidden=c.priorityVisibility==='hidden';
    return `<div class="card priority-resolution"><div class="player-counter">ROUND ${c.priorityRound} OF 14</div><h2>${hidden?'Your result':'Round resolved'}</h2>${rows.length?rows.map(a=>`<div class="priority-result-row ${a.managerId===c.viewerId?'priority-my-signing':''}" style="${a.managerId===c.viewerId?`--manager-color:${esc(m.color||'#166534')}`:''}"><div>${a.managerId===c.viewerId?'<span class="priority-owned-label">YOUR SIGNING</span>':''}<b>${esc(a.player?.name||'Player')}</b><div class="muted small">${esc(a.player?.positions?.join(' / ')||'')}</div></div><div class="right"><b>${hidden?'You':esc(a.managerName||'Manager')}</b><div>£${a.price}m</div></div></div>`).join(''):'<p class="muted">Other allocations remain hidden until the final team reveal.</p>'}<p class="muted small">Next board loading…</p></div>`;
  }
  if(c.priorityStage==='tiebreak'){
    const eligible=!!c.priorityTiebreakEligible,locked=!!c.myPriorityLocked,min=Number(c.priorityTieMin||1),max=Number(c.priorityMaxBid||min),bid=Number(c.myPriorityTieBid||min);
    if(!eligible)return `<div class="card"><div class="player-counter">ROUND ${c.priorityRound} OF 14 · TIEBREAK</div><div id="timer" class="timer ${Number(c.timeLeft)<=5?'warn':''}">${c.timeLeft}</div><h2>Tiebreak in progress</h2><p class="muted">The round will continue as soon as the tied managers settle it.</p>${state.paused?'<div class="required">Draft paused by commissioner.</div>':''}</div>`;
    return `<div class="card priority-tiebreak"><div class="player-counter">ROUND ${c.priorityRound} OF 14 · TIEBREAK</div><div id="timer" class="timer ${Number(c.timeLeft)<=5?'warn':''}">${c.timeLeft}</div><h2>${esc(c.priorityTiePlayer?.name||'Tied player')}</h2><p class="muted">Your original £${min}m bid carries forward. Keep it or increase it; you cannot lower it.</p><div class="priority-tie-control"><button class="secondary priority-tie-step" data-step="-1" ${locked||state.paused?'disabled':''}>−</button><input id="priorityTieInput" inputmode="numeric" type="number" min="${min}" max="${max}" value="${bid}" ${locked||state.paused?'disabled':''}><span>m</span><button class="secondary priority-tie-step" data-step="1" ${locked||state.paused?'disabled':''}>+</button></div><button class="${locked?'secondary':'primary'} big" id="priorityLock" ${state.paused?'disabled':''}>${locked?'Unlock Decision':'Lock Decision'}</button>${state.paused?'<div class="required">Draft paused by commissioner.</div>':''}</div>`;
  }
  const locked=!!c.myPriorityLocked,bids=c.myPriorityBids||{},max=Number(c.priorityMaxBid||1);
  const skipping=!!c.myPrioritySkip,complete=Number(c.prioritySquadCount||0)>=11;
  const rows=(c.priorityBoard||[]).map(p=>{
    const bid=Number(bids[p.id]||1);
    return `<div class="priority-bid-row" data-priority-player="${p.id}"><div class="priority-player-info"><b>${esc(p.name)}</b><span>${esc(p.positions.join(' / '))}</span></div><div class="priority-bid-control"><button class="secondary priority-step" data-player="${p.id}" data-step="-1" ${locked||skipping||complete||state.paused?'disabled':''}>−</button><div class="priority-bid-input-wrap"><span>£</span><input class="priority-bid-input" data-player="${p.id}" inputmode="numeric" type="number" min="1" max="${max}" value="${bid}" ${locked||skipping||complete||state.paused?'disabled':''}><span>m</span></div><button class="secondary priority-step" data-player="${p.id}" data-step="1" ${locked||skipping||complete||state.paused?'disabled':''}>+</button></div></div>`;
  }).join('');
  return `<div class="card priority-board"><div class="priority-board-head"><div><div class="player-counter">ROUND ${c.priorityRound} OF 14</div><h2>Bid on every player</h2><p class="muted no-margin">Bids above £1m must be unique. £1m can be repeated.</p></div><div id="timer" class="timer ${Number(c.timeLeft)<=5?'warn':''}">${c.timeLeft}</div></div>${priorityPositionCounterHtml(c.priorityRemainingPositions)}${complete?'<p class="required">Squad complete — you are automatically sitting out this round.</p>':`<div class="priority-skip-box"><b>${3-Number(c.prioritySkipsUsed||0)} skip(s) left</b><p class="muted small">Skipping means £0 on every player and no random £1 allocation.</p><button type="button" class="${skipping?'primary':'secondary'}" id="prioritySkip" ${locked||state.paused||(!skipping&&!c.priorityCanSkip)?'disabled':''}>${skipping?'✓ Skipping — undo':'Skip this round'}</button></div>`}<div class="priority-bid-list">${rows}</div><div class="priority-sticky"><div><span class="muted small">BUDGET</span><b>£${m.budget}m</b><span class="muted small">MAX SAFE BID £${max}m</span></div><button class="${locked?'secondary':'primary'}" id="priorityLock" ${complete||state.paused?'disabled':''}>${locked?'Unlock Decision':'Lock Decision'}</button></div>${state.paused?'<div class="required">Draft paused by commissioner.</div>':''}</div>`;
}
function priorityUsedAmounts(c,exceptPlayerId){
  const used=new Set();for(const [pid,v] of Object.entries(c.myPriorityBids||{})){if(Number(pid)!==Number(exceptPlayerId)&&Number(v)>1)used.add(Number(v));}return used;
}
function nextPriorityAmount(c,playerId,current,step){
  const used=priorityUsedAmounts(c,playerId),max=Number(c.priorityMaxBid||1);let next=Math.max(1,Math.min(max,Number(current)+Number(step)));
  if(step>0){while(next<=max&&next>1&&used.has(next))next++;if(next>max)return Number(current);}
  else{while(next>1&&used.has(next))next--;}
  return Math.max(1,Math.min(max,next));
}
function wirePriorityControls(){
  const c=state.current;if(!c||state.mode!=='priority')return;
  const lock=document.querySelector('#priorityLock');if(lock)lock.onclick=()=>socket.emit('setPriorityLock',{locked:!c.myPriorityLocked},r=>{if(r&&!r.ok)showToast(r.error)});
  if(c.priorityStage==='tiebreak'){
    const input=document.querySelector('#priorityTieInput');
    const submit=v=>socket.emit('setPriorityTieBid',{amount:Number(v)},r=>{if(!r?.ok){showToast(r?.error||'Could not set tiebreak bid');if(input)input.value=String(c.myPriorityTieBid||c.priorityTieMin||1);return;}c.myPriorityTieBid=Number(r.amount);if(input)input.value=String(r.amount)});
    document.querySelectorAll('.priority-tie-step').forEach(b=>b.onclick=()=>{const min=Number(c.priorityTieMin||1),max=Number(c.priorityMaxBid||min),cur=Number(input?.value||min);submit(Math.max(min,Math.min(max,cur+Number(b.dataset.step))))});
    if(input)input.oninput=()=>{const v=Math.floor(Number(input.value));if(Number.isFinite(v))submit(v)};
    return;
  }
  if(c.priorityStage!=='bidding')return;
  const skipBtn=document.querySelector('#prioritySkip');if(skipBtn)skipBtn.onclick=()=>socket.emit('setPrioritySkip',{skip:!c.myPrioritySkip},r=>{if(!r?.ok)showToast(r?.error||'Could not change skip')});
  const submit=(playerId,amount,input)=>socket.emit('setPriorityBid',{playerId:Number(playerId),amount:Number(amount)},r=>{
    if(!r?.ok){showToast(r?.error||'Could not set bid');if(input)input.value=String(c.myPriorityBids?.[playerId]||1);return;}
    c.myPriorityBids[playerId]=Number(r.amount);if(input)input.value=String(r.amount);
  });
  document.querySelectorAll('.priority-step').forEach(b=>b.onclick=()=>{
    const playerId=b.dataset.player,input=document.querySelector(`.priority-bid-input[data-player="${playerId}"]`),cur=Number(c.myPriorityBids?.[playerId]||1);
    const next=nextPriorityAmount(c,playerId,cur,Number(b.dataset.step));if(next!==cur)submit(playerId,next,input);
  });
  document.querySelectorAll('.priority-bid-input').forEach(input=>input.oninput=()=>{
    const playerId=input.dataset.player,amount=Math.floor(Number(input.value));
    if(amount>1&&priorityUsedAmounts(c,playerId).has(amount)){showToast(`£${amount}m is already used`);input.value=String(c.myPriorityBids?.[playerId]||1);return;}
    submit(playerId,amount,input);
  });
}

function blindDraftPanel(m,c){
  if(!c)return '<div class="card">Loading next player…</div>';
  const complete=m.squad.length>=11;
  const tieStage=c.blindStage===2;
  const eligible=!tieStage||c.blindTiebreakEligible;
  const locked=!!c.myBlindLocked;
  const min=Number(c.blindMinBid||0);
  const max=Math.max(0,m.budget-Math.max(0,11-m.squad.length-1));
  const bid=Number(c.myBlindBid||0);
  let controls='';
  if(complete)controls='<button class="secondary big" disabled>Squad complete · no decision needed</button>';
  else if(tieStage&&!eligible)controls='<div class="blind-wait"><b>Tiebreak in progress</b><div class="muted small">You are no longer involved in this auction.</div></div>';
  else{
    controls=`<div class="blind-controls"><label>${tieStage?'Tiebreak bid':'Your sealed bid'}</label><div class="blind-bid-row"><span>£</span><input id="blindBidInput" type="number" min="${min}" max="${max}" step="1" value="${bid}" ${locked||state.paused?'disabled':''}><span>m</span></div><div class="row"><button class="secondary grow blind-add" data-add="1" ${locked||state.paused?'disabled':''}>+£1m</button><button class="secondary grow blind-add" data-add="2" ${locked||state.paused?'disabled':''}>+£2m</button><button class="secondary grow blind-add" data-add="5" ${locked||state.paused?'disabled':''}>+£5m</button></div>${!tieStage?`<div class="spacer9"></div><button class="secondary big" id="blindNoBid" ${locked||state.paused?'disabled':''}>No bid (£0)</button>`:''}<div class="blind-decision">${bid>0?`Current decision: <b>£${bid}m bid</b>`:'Current decision: <b>No bid</b>'}${locked?' · LOCKED':''}</div><button class="${locked?'secondary':'primary'} big" id="blindLock" ${state.paused?'disabled':''}>${locked?'Unlock Decision':'Lock Decision'}</button></div>`;
  }
  const counter=tieStage?'TIEBREAK · 10 SECOND ROUND':`PLAYER ${state.shownCount||1} OF ${state.poolSize||'—'}`;
  return `<div class="card budget"><div><div class="muted">YOUR BUDGET</div><strong>£${m.budget}m</strong></div><div class="right"><div class="muted">YOUR SQUAD</div><strong>${m.squad.length}/11</strong></div></div><div class="card auction blind-auction"><div class="player-counter">${counter}</div><div id="timer" class="timer ${c.timeLeft<=5?'warn':''}">${c.timeLeft}</div><div class="player">${esc(c.player.name)}</div><div class="positions">${esc(c.player.positions.join(' / '))}</div>${actionPlayerProfile(c.player)}${c.blindEndgame?'<div class="required blind-endgame"><b>ENDGAME</b><div>Remaining players are compulsory. If nobody bids, this player will be assigned for £1m to an eligible manager with the most open squad slots; exact ties are completely random.</div></div>':''}${tieStage?'<div class="required">Only managers tied for the highest first-round bid can bid in this round. The original tied bid is your minimum.</div>':'<div class="blind-note">Nobody can see your bid, lock status, squad or remaining budget.</div>'}${state.paused?'<div class="required">Draft paused by commissioner.</div>':''}<div class="spacer14"></div>${controls}</div>`;
}
function wireBlindControls(){
  const c=state.current;if(!c||state.mode!=='blind')return;
  const input=document.querySelector('#blindBidInput');
  const submit=value=>{let v=Math.floor(Number(value));if(!Number.isFinite(v))v=0;socket.emit('setBlindBid',{amount:v},r=>{if(r&&!r.ok)showToast(r.error);else if(state.current)state.current.myBlindBid=v})};
  if(input)input.oninput=e=>submit(e.target.value);
  document.querySelectorAll('.blind-add').forEach(b=>b.onclick=()=>{const base=Number(document.querySelector('#blindBidInput')?.value||0);const next=base+Number(b.dataset.add);if(input)input.value=next;submit(next)});
  const zero=document.querySelector('#blindNoBid');if(zero)zero.onclick=()=>{if(input)input.value=0;submit(0)};
  const lock=document.querySelector('#blindLock');if(lock)lock.onclick=()=>socket.emit('setBlindLock',{locked:!c.myBlindLocked},r=>{if(r&&!r.ok)showToast(r.error)});
}
function openAuctionPanel(m,c){
  const currentBid=c?.bid||0,next=currentBid+1,mandatory=c?.mandatoryIds?.includes(meId),complete=m.squad.length>=11;
  const isOut=!!c?.outIds?.includes(meId),leading=c?.bidderId===meId,eligible=!!c?.eligibleIds?.includes(meId);
  if(c?.player?.id!==openCustomBidDraft.playerId)openCustomBidDraft={playerId:c?.player?.id||null,value:next};
  const safeMax=Math.max(1,Number(m.budget||0)-Math.max(0,(11-(m.squad?.length||0))-1));
  const customValue=Math.max(1,Number(openCustomBidDraft.value||next));
  let controls='';
  if(complete)controls='<button class="secondary big" disabled>Squad complete · automatically out</button>';
  else if(c){
    const bidControls=(eligible||leading)?`<button class="primary big" id="bid">BID £${next}m</button><div class="spacer9"></div><div class="row"><button class="secondary grow jump" data-jump="2">+£2m</button><button class="secondary grow jump" data-jump="5">+£5m</button></div><div class="custom-bid-row"><div class="custom-bid-input"><span>£</span><input id="customBidInput" inputmode="numeric" type="number" min="${next}" max="${safeMax}" value="${customValue}"><span>m</span></div><button class="secondary" id="customBidSubmit">Submit custom</button></div><div id="customBidHint" class="muted tiny"></div>`:'<button class="secondary big" disabled>Automatically out for this player</button>';
    const outControl=leading?'<button class="secondary out-button" disabled>You are currently leading</button>':eligible?`<button class="${isOut?'out-button active':'out-button'}" id="auctionOut">${isOut?'I’m Out ✓ · tap to re-enter':'I’m Out'}</button>`:'';
    controls=`${bidControls}${outControl?`<div class="spacer9"></div>${outControl}`:''}`;
  }
  const counter=state.mode==='nomination'?`AUCTION ${state.shownCount||1} · ${state.nomination?.availablePlayers?.length||0} STILL AVAILABLE`:`PLAYER ${state.shownCount||1} OF ${state.poolSize||'—'}`;
  const compulsory=mandatory?`<div class="required">${state.mode==='freeform'?'The draft has reached its compulsory endgame. If nobody bids, this player will go for £1m to an eligible manager with the most open squad slots; exact ties are completely random.':'This player cannot safely be skipped. If nobody bids, they will be randomly assigned for £1m to one eligible manager.'}</div>`:'';
  return `<div class="card budget"><div><div class="muted">YOUR BUDGET</div><strong>£${m.budget}m</strong></div><div class="right"><div class="muted">SQUAD</div><strong>${m.squad.length}/11</strong></div></div>${c?`<div class="card auction"><div class="player-counter">${counter}</div><div id="timer" class="timer ${c.timeLeft<=5?'warn':''}">${c.timeLeft}</div><div class="player">${esc(c.player.name)}</div><div class="positions">${c.player.positions.join(' / ')}</div>${actionPlayerProfile(c.player)}${state.mode==='freeform'?scarcityHtml(c):''}${compulsory}<div class="bidvalue" id="currentBidValue">£${currentBid}m</div><div class="leader" id="currentBidLeader">${c.bidderId?esc(managerName(c.bidderId))+' leads':'No bids yet'}</div>${isOut?'<div class="out-status">You are out of the bidding for this player. Place a bid or tap again to re-enter.</div>':''}${state.paused?'<div class="required">Draft paused by commissioner.</div>':''}<div class="spacer14"></div>${controls}</div>`:'<div class="card">Loading next player…</div>'}`;
}
function updateCustomBidValidity(){
  const input=document.querySelector('#customBidInput'),hint=document.querySelector('#customBidHint'),submit=document.querySelector('#customBidSubmit');
  if(!input||!state?.current)return;
  const min=Number(state.current.bid||0)+1,value=Math.floor(Number(input.value));
  input.min=String(min);openCustomBidDraft={playerId:state.current.player?.id||null,value:input.value};
  const valid=Number.isFinite(value)&&value>=min&&value<=Math.max(1,Number(me()?.budget||0)-Math.max(0,(11-(me()?.squad?.length||0))-1));
  if(hint)hint.textContent=valid?'':value<min?`Current minimum is £${min}m.`:`Maximum safe bid is £${Math.max(1,Number(me()?.budget||0)-Math.max(0,(11-(me()?.squad?.length||0))-1))}m.`;
  if(submit)submit.disabled=!valid;
}
function wireOpenAuction(c){
  const m=me();if(!c||m.squad.length>=11)return;
  const currentBid=c.bid||0,next=currentBid+1,eligible=!!c.eligibleIds?.includes(meId)||c.bidderId===meId;
  if(eligible){
    const send=amt=>socket.emit('bid',{amount:amt},r=>{if(r&&!r.ok)showToast(r.error)});
    const bidBtn=document.querySelector('#bid');if(bidBtn)bidBtn.onclick=()=>send(next);
    document.querySelectorAll('.jump').forEach(b=>b.onclick=()=>send(currentBid+Number(b.dataset.jump)));
    const custom=document.querySelector('#customBidInput'),submit=document.querySelector('#customBidSubmit');
    if(custom){custom.oninput=()=>{openCustomBidDraft={playerId:c.player?.id||null,value:custom.value};updateCustomBidValidity();};updateCustomBidValidity();}
    if(submit)submit.onclick=()=>{const v=Math.floor(Number(custom?.value));if(Number.isFinite(v))send(v);};
  }
  const outBtn=document.querySelector('#auctionOut');if(outBtn)outBtn.onclick=()=>socket.emit('setAuctionOut',{out:!c.outIds?.includes(meId)},r=>{if(r&&!r.ok)showToast(r.error)});
}
function nominationTurnPanel(){
  const nom=state.nomination||{},mine=nom.nominatorId===meId,finalMine=nom.finalPickManagerId===meId;
  if(nom.finalPickManagerId){
    const who=managerName(nom.finalPickManagerId);
    return `${finalMine?`<div class="card nomination-turn"><div class="muted">FINAL PICKS</div><h1>Your remaining players</h1><p class="muted">Everyone else is complete. Choose your remaining players from the pool for £1m each.</p></div>${nominationPoolCard('final')}`:`<div class="card nomination-turn"><div class="muted">FINAL PICKS</div><h2>${esc(who)} is completing their squad</h2><p class="muted">Remaining selections cost £1m each.</p></div>${nominationPoolCard(null)}`}`;
  }
  const who=managerName(nom.nominatorId);
  return `<div class="card nomination-turn"><div class="player-counter">NOMINATION TURN</div><div id="nominationTimer" class="timer ${Number(nom.timeLeft)<=5?'warn':''}">${nom.timeLeft??20}</div><h2>${mine?'Your turn to nominate':`${esc(who)} is choosing a player`}</h2><p class="muted">${mine?'Choose anyone from the available pool and set a real opening bid of at least £1m.':'You can browse the pool while you wait.'}</p>${state.paused?'<div class="required">Draft paused by commissioner.</div>':''}</div>${nominationPoolCard(mine?'nominate':null)}`;
}
function draft(){
  const m=me(),c=state.current;
  const tabs=[['draft','Draft'],...(state.mode==='nomination'?[['pool','Pool']]:[]),['team','My Team'],['managers','Managers']];
  shell(`<div class="mode-strip">${esc(modeName())} · ${esc(packName())}</div><div class="tabs">${tabs.map(([key,label])=>`<button class="tab ${tab===key?'active':''}" data-tab="${key}">${label}</button>`).join('')}</div><div id="panel"></div>`);
  document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;draft()});
  const panel=document.querySelector('#panel');
  if(tab==='draft'){
    if(state.mode==='priority')panel.innerHTML=priorityDraftPanel(m,c);
    else if(state.mode==='blind')panel.innerHTML=blindDraftPanel(m,c);
    else if(state.mode==='nomination'&&!c)panel.innerHTML=nominationTurnPanel();
    else panel.innerHTML=openAuctionPanel(m,c);
  }else if(tab==='pool'&&state.mode==='nomination')panel.innerHTML=nominationPoolCard(null);
  else if(tab==='team')panel.innerHTML=state.mode==='hard'?`<div class="card"><h2>${m.formation} · £${m.budget}m left</h2><div class="squad">${hardSquadHtml(m)}</div></div>`:`<div class="card"><div class="budget"><h2>Your 11</h2><b>£${m.budget}m left</b></div>${freeformDraftSquadHtml(m)}</div>`;
  else if(tab==='managers')panel.innerHTML=managerTabHtml();
  if(state.mode==='priority'&&tab==='draft')wirePriorityControls();
  if(state.mode==='blind'&&tab==='draft')wireBlindControls();
  if(!['blind','priority'].includes(state.mode)&&tab==='draft'&&c)wireOpenAuction(c);
  if(state.mode==='nomination'&&((tab==='draft'&&!c)||tab==='pool'))wireNominationPool(tab==='draft'&&!c?(state.nomination?.finalPickManagerId===meId?'final':state.nomination?.nominatorId===meId?'nominate':null):null);
}

function playerForLineup(m,slotIndex){
  const id=m.lineup?.[slotIndex];
  return m.squad.find(p=>p.id===id)||null;
}
function pitchHtml(m,editable=false){
  const layout=lineupLayout(m.finalFormation);
  if(!layout) return '<div class="muted">Choose a formation to start arranging your XI.</div>';
  return `<div class="pitch">${layout.rows.map(row=>`<div class="pitch-row cols-${row.length}">${row.map(idx=>{
    const p=playerForLineup(m,idx);
    const cls=editable&&selectedLineupSlot===idx?'pitch-slot selected':'pitch-slot';
    return `<button type="button" class="${cls}" ${editable?`data-slot="${idx}"`: 'disabled'}><span class="slot-label">${layout.slots[idx]}</span><span class="slot-name">${p?esc(p.name):'Empty'}</span>${editable&&isActionBeta()&&p?(()=>{const d=(state.actionSelectionDropoffs||[]).find(x=>x.slotIndex===idx&&x.playerId===p.id)?.dropOff;return d>=1?`<span class="action-position-drop" aria-label="Positional drop-off: ${d} points">-${d}</span>`:'';})():''}</button>`;
  }).join('')}</div>`).join('')}</div>`;
}


function formationOptionsHtml(selected){
  const available=state.freeformFormations||Object.keys(FF_LAYOUTS).filter(k=>!['4-3-3','4-2-3-1','4-1-2-1-2'].includes(k));
  const groups=[
    ['3 at the back',available.filter(f=>f.startsWith('3-'))],
    ['4 at the back',available.filter(f=>f.startsWith('4-'))],
    ['5 at the back',available.filter(f=>f.startsWith('5-'))]
  ];
  return groups.filter(([,items])=>items.length).map(([label,items])=>`<optgroup label="${label}">${items.map(f=>`<option value="${esc(f)}" ${selected===f?'selected':''}>${esc(f)}</option>`).join('')}</optgroup>`).join('');
}

function tacticsCardHtml(m){
  if(isActionBeta()){
    const labels={balanced:'Balanced',possession:'Possession',direct:'Direct', 'high-press':'High Press',counter:'Counter Attack'},selected=m.tactics?.style||'balanced';
    const details={balanced:'Neutral action choices and team positioning.',possession:'More patient possession and short-passing choices.',direct:'Prefer quicker forward progression and earlier chances.', 'high-press':'Apply more pressure to recover the ball higher up.',counter:'Prioritise quick breaks when possession is won.'};
    return `<div class="card action-tactics-card"><h2>Playing style</h2><select id="actionStyle">${Object.entries(labels).map(([id,label])=>`<option value="${id}" ${selected===id?'selected':''}>${label}</option>`).join('')}</select><p class="muted small" id="actionStyleExplanation">${esc(details[selected]||details.balanced)}</p><p class="muted small">Style changes action choices, not player skill or execution bonuses.</p></div>`;
  }
  if(state.simulationEngine!=='match_beta')return '';
  const pr=state.tacticPreview,raw=m.tactics||{},style=raw.style||'balanced';
  const styleLabels=state.matchStyles||{balanced:'Balanced',possession:'Possession & Control',direct:'Direct & Counterattack',press:'High Press'};
  const explanations={balanced:'Neutral: no style bonus and no style penalty. A reliable option for versatile squads without a strong speciality.',possession:'More sustained chances, lower average shot quality, better control when your midfield and build-up are suited.',direct:'Fewer chances but more dangerous opportunities. Rewards direct forwards and supply.',press:'More opportunities through pressure, with defensive exposure if the press is broken.'};
  const styleOptions=Object.entries(styleLabels).map(([k,label])=>`<option value="${esc(k)}" ${style===k?'selected':''}>${esc(label)}${k==='balanced'?' · neutral':''}</option>`).join('');
  const roles=[['creator','Primary Creator','Creates chances through creativity, progression and the chosen style.'],['scorer','Primary Scorer','Receives extra opportunities; quality, goal threat and style influence finishing.'],['anchor','Defensive Anchor','Organises protection; quality, protection and positional suitability limit exposure.']];
  const roleBoxes=roles.map(([key,label,hint])=>{
    const list=pr?.options?.[key]||[],selected=raw[key]??'';
    const options=list.map(x=>`<option value="${esc(x.id)}" ${String(selected)===String(x.id)?'selected':''}>${esc(x.name)} (${esc(x.slot)})</option>`).join('');
    return `<div class="match-role"><label>${label}</label><p class="muted small">${hint}</p><select data-match-role="${key}"><option value="" ${selected===''?'selected':''}>Choose a player</option>${options}</select></div>`;
  }).join('');
  return `<div class="card match-tactics-card"><div class="budget"><h2>Project MATCH · Team Identity</h2><span class="match-beta-label">MATCH</span></div><p class="muted small">Choose a playing style and explicitly assign three different outfield players to Creator, Scorer and Anchor before setting your team. Your base overall remains unchanged.</p>
    <label>Playing style</label><select id="matchStyle">${styleOptions}</select><p class="muted small" id="matchStyleExplanation">${esc(explanations[style])}</p>
    ${pr?roleBoxes:'<p class="muted small">Finish choosing your formation and placing all 11 players to select tactical roles.</p>'}
    ${pr?`<div class="match-tactics-summary"><div class="match-choice-indicators"><div><span>Playing Style</span><strong>${esc(pr.indicators?.style||'—')}</strong></div><div><span>Primary Creator</span><strong>${esc(pr.indicators?.creator||'Choose a player')}</strong></div><div><span>Primary Scorer</span><strong>${esc(pr.indicators?.scorer||'Choose a player')}</strong></div><div><span>Defensive Anchor</span><strong>${esc(pr.indicators?.anchor||'Choose a player')}</strong></div></div><span class="muted small">Ratings describe how well your current choices suit this XI and playing style. They do not reveal the strongest possible combination. Balanced is neutral.</span></div>`:''}
  </div>`;
}
function wireTactics(){
  if(isActionBeta()){const control=document.querySelector('#actionStyle');if(control)control.onchange=()=>{
   const info=document.querySelector('#actionStyleExplanation'),descriptions={balanced:'Neutral action choices and team positioning.',possession:'More patient possession and short-passing choices.',direct:'Prefer quicker forward progression and earlier chances.','high-press':'Apply more pressure to recover the ball higher up.',counter:'Prioritise quick breaks when possession is won.'};
   if(info)info.textContent=descriptions[control.value]||'';
   socket.emit('setTactics',{style:control.value},r=>{if(!r?.ok)showToast(r?.error||'Could not save playing style')});
  };return;}
  if(state.simulationEngine!=='match_beta')return;
  const style=document.querySelector('#matchStyle');if(!style)return;
  const send=()=>{
    const data={style:style.value};
    document.querySelectorAll('[data-match-role]').forEach(el=>data[el.dataset.matchRole]=el.value||null);
    socket.emit('setTactics',data,r=>{if(r&&!r.ok)showToast(r.error)});
  };
  style.onchange=send;
  document.querySelectorAll('[data-match-role]').forEach(el=>el.onchange=send);
}
function hardBetaTeamBuild(){
  const m=me(),readyCount=state.managers.filter(x=>x.teamReady).length;
  shell(`<div class="mode-strip">Hard Mode · Project MATCH team builder</div><div class="card"><div class="budget"><h1>Set your team identity</h1><b>${readyCount}/${state.managers.length} set</b></div><p class="muted small">Hard Mode's players and positions are locked. Select tactics before running Project MATCH.</p></div><div class="card">${pitchHtml(m,false)}</div>${tacticsCardHtml(m)}<button class="${m.teamReady?'secondary':'primary'} big" id="teamReady">${m.teamReady?'Unset team':'Set team'}</button>`);
  wireTactics();document.querySelector('#teamReady').onclick=()=>socket.emit('setTeamReady',{ready:!m.teamReady},r=>{if(r&&!r.ok)showToast(r.error)});
}
function teamBuild(){
  if(state.mode==='hard'&&state.simulationEngine==='match_beta')return hardBetaTeamBuild();
  const m=me();
  const formationOptions=formationOptionsHtml(m.finalFormation);
  const readyCount=state.managers.filter(x=>x.teamReady).length;
  shell(`<div class="mode-strip">${esc(modeName())} team builder · ${esc(packName())}</div>
    <div class="card"><div class="budget"><div><h1>Build your XI</h1><p class="muted no-margin">Positions are completely unrestricted.</p></div><b id="teamReadyCount">${readyCount}/${state.managers.length} set</b></div></div>
    <div class="card"><label>Formation</label><select id="finalFormation"><option value="">Choose formation</option>${formationOptions}</select></div>
    <div class="card"><div class="builder-hint">${m.finalFormation?'The game has suggested the best positional fit for this formation. Tap a position, then a player, to change it. Players swap automatically.':'Choose a formation first.'}</div>${pitchHtml(m,true)}</div>
    <div class="card"><h2>Your players</h2><div class="player-picker">${m.squad.map(p=>{
      const idx=m.lineup?.indexOf(p.id);
      const slotLabel=m.finalFormation&&idx>=0?lineupLayout(m.finalFormation)?.slots[idx]:'';
      return `<button type="button" class="picker-player" data-player="${p.id}" ${selectedLineupSlot===null?'disabled':''}><span><b>${esc(p.name)}</b><small>${esc(p.positions.join(' / '))}</small>${actionPlayerProfile(p)}</span><span class="picker-position">${slotLabel||'—'}</span></button>`;
    }).join('')}</div></div>
    ${tacticsCardHtml(m)}
    <div class="card"><h2>Managers</h2>${state.managers.map(x=>`<div class="manager manager-colour-row" style="--manager-color:${esc(x.color||'#64748b')}"><b class="manager-name-with-dot">${managerNameHtml(x)}</b><div data-team-status="${esc(x.id)}" class="${x.teamReady?'ready':'notready'}">${x.teamReady?'TEAM SET':'ARRANGING'}</div></div>`).join('')}</div>
    <button class="${m.teamReady?'secondary':'primary'} big" id="teamReady" ${!m.finalFormation?'disabled':''}>${m.teamReady?'Unset team':'Set team'}</button>${draftHistoryHtml()}`);

  document.querySelector('#finalFormation').onchange=e=>{
    selectedLineupSlot=null;
    socket.emit('setFinalFormation',{formation:e.target.value});
  };
  document.querySelectorAll('[data-slot]').forEach(b=>b.onclick=()=>{
    selectedLineupSlot=Number(b.dataset.slot);
    teamBuild();
  });
  document.querySelectorAll('[data-player]').forEach(b=>b.onclick=()=>{
    if(selectedLineupSlot===null)return;
    socket.emit('setLineupSlot',{slotIndex:selectedLineupSlot,playerId:Number(b.dataset.player)});
    selectedLineupSlot=null;
  });
  wireTactics();
  document.querySelector('#teamReady').onclick=()=>socket.emit('setTeamReady',{ready:!m.teamReady},r=>{if(r&&!r.ok)showToast(r.error)});
}


function ratingPanelHtml(r){
  if((isActionBeta()||r?.positionalFit===undefined)&&r)return `<div class="ratings"><div class="overall-rating"><span>OVERALL</span><strong>${r.overall}</strong></div><div class="rating-grid">${['attack','midfield','defence'].map(k=>`<div><span>${k[0].toUpperCase()+k.slice(1)}</span><b>${r[k]}</b></div>`).join('')}</div></div>`;
  if(!r)return '<div class="muted small">Pre-simulation team ratings unavailable for this saved team.</div>';
  return `<div class="ratings"><div class="overall-rating"><span>OVERALL</span><strong>${r.overall}</strong></div><div class="rating-grid"><div><span>Attack</span><b>${r.attack}</b></div><div><span>Midfield</span><b>${r.midfield}</b></div><div><span>Defence</span><b>${r.defence}</b></div><div><span>Positional Fit</span><b>${r.positionalFit}</b></div><div><span>Team Balance</span><b>${r.teamBalance}</b></div>${r.attackBalance!==undefined?`<div><span>Attack Balance</span><b>${r.attackBalance}</b></div><div><span>Midfield Balance</span><b>${r.midfieldBalance}</b></div><div><span>Defence Balance</span><b>${r.defenceBalance}</b></div><div><span>Wide Partnerships</span><b>${r.width}</b></div>`:`<div><span>Formation Fit (legacy)</span><b>${r.formationSuitability??'—'}</b></div>`}</div></div>`;
}
function ratingsHtml(m){return ratingPanelHtml(state.teamRatings?.[m.id]);}
function reviewManagerKey(m){return String(m.profileId||m.id||m.managerId||'')}
function reviewManagerName(m){return m.displayName||m.name||'Manager'}
function reviewFormation(m){return m.finalFormation||m.formation||'XI'}
function reviewTeamStats(m,playerStats){
  return (playerStats||[]).filter(p=>{
    if(m.profileId&&p.profileId)return p.profileId===m.profileId;
    const id=m.id||m.managerId;return id&&p.managerId===id;
  });
}
function reviewSlotPlayers(m){
  const formation=reviewFormation(m),layout=lineupLayout(formation);if(!layout)return [];
  if(Array.isArray(m.lineup)&&m.lineup.length===11)return layout.slots.map((slot,i)=>({slot,player:(m.squad||[]).find(p=>p.id===m.lineup[i])||null}));
  const remaining=[...(m.squad||[])];
  return layout.slots.map(slot=>{
    let idx=remaining.findIndex(p=>(p.assignedPosition||p.positions?.[0])===slot);
    if(idx<0)idx=remaining.findIndex(p=>p.positions?.includes(slot));
    const player=idx>=0?remaining.splice(idx,1)[0]:null;return {slot,player};
  });
}
function playerPotmCount(playerId,matches){return (matches||[]).filter(m=>m.playerOfMatch?.playerId===playerId).length}
function performancePitchHtml(m,playerStats){
  const formation=reviewFormation(m),layout=lineupLayout(formation);if(!layout)return '<div class="muted">No pitch layout is available for this formation.</div>';
  const byId=new Map(reviewTeamStats(m,playerStats).map(x=>[x.playerId,x]));
  const slotPlayers=reviewSlotPlayers(m);
  return `<div class="pitch performance-pitch">${layout.rows.map(row=>`<div class="pitch-row cols-${row.length}">${row.map(idx=>{
    const entry=slotPlayers[idx],p=entry?.player,st=p?byId.get(p.id):null;
    const output=entry?.slot==='GK'?`${st?.saves||0} saves · ${st?.cleanSheets||0} CS`:`${st?.goals||0}G · ${st?.assists||0}A`;
    return `<div class="pitch-slot performance-slot"><span class="slot-label">${esc(entry?.slot||layout.slots[idx])}</span><span class="slot-name">${p?esc(p.name):'—'}</span>${p&&st?`<span class="performance-output">${output}</span><span class="performance-rating">${Number(st.avgRating||0).toFixed(2)} avg</span>`:''}</div>`;
  }).join('')}</div>`).join('')}</div>`;
}
function teamPerformanceTableHtml(m,playerStats,matches){
  const rows=reviewTeamStats(m,playerStats);if(!rows.length)return '<p class="muted small">No individual player stats are available.</p>';
  const ordered=reviewSlotPlayers(m).map(x=>rows.find(r=>r.playerId===x.player?.id)).filter(Boolean);
  const rest=rows.filter(r=>!ordered.includes(r));
  return `<div class="table-wrap"><table class="player-stats-table full-team-stats"><thead><tr><th>Player</th><th>Pos</th><th>Apps</th><th>G</th><th>A</th><th>Saves</th><th>CS</th><th>POTM</th><th>Avg</th></tr></thead><tbody>${[...ordered,...rest].map(p=>`<tr><td><b>${esc(p.player)}</b></td><td>${esc(p.deployedSlot||'—')}</td><td>${p.apps??0}</td><td>${p.goals??0}</td><td>${p.assists??0}</td><td>${p.saves??0}</td><td>${p.cleanSheets??0}</td><td>${playerPotmCount(p.playerId,matches)}</td><td><b>${Number(p.avgRating||0).toFixed(2)}</b></td></tr>`).join('')}</tbody></table></div>`;
}
function teamReviewHtml(managers,playerStats,selectedId,historical=false,matches=[]){
  if(isActionBeta()&&!historical){
    if(!managers?.length)return '<div class="card muted">No teams available.</div>';
    const chosen=managers.find(m=>String(m.id)===String(selectedId))||managers[0];
    const rows=(playerStats||[]).filter(p=>String(p.managerId)===String(chosen.id));
    const perGame=actionTeamStatPeriod==='perGame';
    const count=(p,key,decimals=0)=>{
      const value=Number(p[key])||0;
      return perGame?(p.apps?+(value/p.apps).toFixed(decimals||2):0).toFixed(decimals||2):decimals?value.toFixed(decimals):String(value);
    };
    const fraction=(p,success,attempts)=>`${count(p,success)}/${count(p,attempts)}`;
    const cell=(label,value,cls='')=>`<td data-label="${label}" class="${cls}">${value}</td>`;
    return `<div class="card action-team-review"><h2>Team performance</h2><div class="team-review-switch">${managers.map(m=>`<button class="result-tab ${m.id===chosen.id?'active':''}" data-team-review="${esc(m.id)}">${esc(m.name)}</button>`).join('')}</div>
      <div class="action-team-header"><div><h3>${esc(chosen.name)}</h3><div class="muted small">${rows[0]?.apps||0} league matches · ${esc(chosen.finalFormation||chosen.formation||'XI')}</div></div>
      <div class="action-period-toggle" role="group" aria-label="Team statistics period"><button type="button" class="result-tab ${!perGame?'active':''}" data-action-period="total">Season totals</button><button type="button" class="result-tab ${perGame?'active':''}" data-action-period="perGame">Per game</button></div></div>
      ${ratingPanelHtml(state.teamRatings?.[chosen.id])}
      <div class="table-wrap action-team-table-wrap"><table class="player-stats-table action-team-table"><thead><tr><th>Player</th><th>Pos</th><th>Apps</th><th>G</th><th>A</th><th>Shots</th><th>xG</th><th>Passes</th><th>Take-ons</th><th>Recoveries</th><th>Saves</th><th>Avg rating</th></tr></thead><tbody>${rows.map(p=>`<tr>${cell('Player',`<b>${esc(p.player)}</b>`,'action-player-name')}${cell('Pos',esc(p.deployedSlot||'—'))}${cell('Apps',p.apps||0)}${cell('Goals',count(p,'goals'))}${cell('Assists',count(p,'assists'))}${cell('Shots',count(p,'shots'))}${cell('xG',count(p,'xg',2))}${cell('Passes',fraction(p,'completed','passes'))}${cell('Take-ons',fraction(p,'takeonWins','takeons'))}${cell('Recoveries',count(p,'recoveries'))}${cell('Saves',p.deployedSlot==='GK'?count(p,'saves'):'—')}${cell('Avg rating',Number(p.avgRating||0).toFixed(2),'action-rating')}</tr>`).join('')}</tbody></table></div><p class="muted small action-stats-note">Passes = completed/attempted · Take-ons = won/attempted. Per-game values are averages per appearance; match rating is always a season average.</p></div>`;
  }
  if(!managers?.length)return '<div class="card muted">No saved teams available.</div>';
  const chosen=managers.find(m=>reviewManagerKey(m)===String(selectedId||''))||managers[0];
  const idx=managers.indexOf(chosen),prev=managers[(idx-1+managers.length)%managers.length],next=managers[(idx+1)%managers.length];
  const rating=historical?chosen.teamRating:state.teamRatings?.[chosen.id];
  return `<div class="team-review-sticky"><button class="secondary small-button" data-team-review="${esc(reviewManagerKey(prev))}">← ${esc(reviewManagerName(prev))}</button><div class="team-review-current">${managerDot(chosen)}<b>${esc(reviewManagerName(chosen))}</b></div><button class="secondary small-button" data-team-review="${esc(reviewManagerKey(next))}">${esc(reviewManagerName(next))} →</button></div><div class="team-review-switch">${managers.map(m=>`<button class="result-tab ${reviewManagerKey(m)===reviewManagerKey(chosen)?'active':''}" data-team-review="${esc(reviewManagerKey(m))}" style="--manager-color:${esc(m.color||'#64748b')}">${managerDot(m)}${esc(reviewManagerName(m))}</button>`).join('')}</div><div class="card team-performance-card" style="--manager-color:${esc(chosen.color||'#64748b')}"><div class="budget"><div><h2 class="manager-name-with-dot">${managerNameHtml(chosen)}</h2><div class="muted">${esc(reviewFormation(chosen))}</div></div><b>£${chosen.budget??'—'}m left</b></div>${ratingPanelHtml(rating)}${!historical?tacticalRevealHtml(chosen):''}<div class="spacer14"></div>${performancePitchHtml(chosen,playerStats)}<div class="spacer14"></div><h3>Full XI performance</h3>${teamPerformanceTableHtml(chosen,playerStats,matches)}</div>`;
}
function historicalLeaderboardHtml(stats,metric){
  const labels={goals:'Goals',assists:'Assists',saves:'Saves',rating:'Avg rating'};
  let rows=[...(stats||[])];
  if(metric==='goals')rows.sort((a,b)=>b.goals-a.goals||b.assists-a.assists||b.avgRating-a.avgRating||a.player.localeCompare(b.player));
  else if(metric==='assists')rows.sort((a,b)=>b.assists-a.assists||b.goals-a.goals||b.avgRating-a.avgRating||a.player.localeCompare(b.player));
  else if(metric==='saves')rows=rows.filter(p=>p.deployedSlot==='GK').sort((a,b)=>b.saves-a.saves||b.avgRating-a.avgRating||a.player.localeCompare(b.player));
  else rows.sort((a,b)=>b.avgRating-a.avgRating||(b.goals+b.assists)-(a.goals+a.assists)||a.player.localeCompare(b.player));
  rows=rows.slice(0,10);const value=p=>metric==='rating'?Number(p.avgRating||0).toFixed(2):(p[metric]??0);
  return `<div class="stat-switch">${Object.entries(labels).map(([key,label])=>`<button class="stat-chip ${historicalStatsMetric===key?'active':''}" data-historical-stat="${key}">${label}</button>`).join('')}</div><div class="table-wrap"><table class="player-stats-table"><thead><tr><th>#</th><th>Player</th><th>Manager</th><th>Pos</th><th>${labels[metric]}</th></tr></thead><tbody>${rows.map((p,i)=>`<tr><td>${i+1}</td><td><b>${esc(p.player)}</b></td><td>${esc(p.managerName||'—')}</td><td>${esc(p.deployedSlot||'—')}</td><td><b>${value(p)}</b></td></tr>`).join('')}</tbody></table></div>`;
}
function tacticalRevealHtml(m){
  const r=state.tacticalReveals?.[m.id];if(!r)return '';
  const roles=[['creator','Primary Creator'],['scorer','Primary Scorer'],['anchor','Defensive Anchor']];
  return `<div class="match-tactics-reveal"><div class="budget"><h3>Playing style</h3><strong>${esc(r.styleLabel||'—')}</strong></div><div class="match-choice-indicators match-reveal-indicators"><div><span>Playing Style</span><strong>${esc(r.ratings?.style||'—')}</strong></div>${roles.map(([key,label])=>`<div><span>${label}</span><strong>${esc(r.ratings?.[key]||'—')}</strong></div>`).join('')}</div><div class="match-reveal-roles">${roles.map(([key,label])=>`<div><span>${label}</span><b>${esc(r.roles?.[key]?.name||'—')}</b></div>`).join('')}</div><div class="muted small">Qualitative tactical suitability · base overall is unchanged.</div></div>`;
}
function revealedTeamHtml(m){
  const rank=state.teamRanking?.find(x=>x.id===m.id);
  const top=!!rank?.topRated;
  const rankLabel=`<div class="team-reveal-rank">${rank?`<span class="rank-number">#${rank.rank} overall</span>`:''}${top?'<span class="top-rated-badge">★ TOP RATED</span>':''}</div>`;
  if(isFreeformLike()){
    return `<div class="card team-reveal manager-accent-card ${top?'top-rated-team':''}" style="--manager-color:${esc(m.color||'#64748b')}">${rankLabel}<div class="budget"><div><h2 class="manager-name-with-dot">${managerNameHtml(m)}</h2><div class="muted">${esc(m.finalFormation||'XI')}</div></div><b>£${m.budget}m left</b></div>${ratingsHtml(m)}${isActionBeta()?`<div class="muted small">Playing style: <strong>${esc(actionStyleName(m.tactics?.style))}</strong> · Team ratings estimate attribute strength; match outcomes are action-driven.</div>`:tacticalRevealHtml(m)}${pitchHtml(m,false)}</div>`;
  }
  return `<div class="card team-reveal manager-accent-card ${top?'top-rated-team':''}" style="--manager-color:${esc(m.color||'#64748b')}">${rankLabel}<div class="budget"><div><h2 class="manager-name-with-dot">${managerNameHtml(m)}</h2><div class="muted">${esc(m.formation||'XI')}</div></div><b>£${m.budget}m left</b></div>${ratingsHtml(m)}${tacticalRevealHtml(m)}<div class="squad">${hardSquadHtml(m)}</div></div>`;
}

function draftHistoryHtml(){
  if(!state.draftHistory?.length)return '';
  if(state.mode==='priority')return priorityBidHistoryHtml(state.draftHistory.filter(r=>r.type==='priorityRound'||r.type==='priorityUnshown'),'Priority Bid reveal');
  return simpleDraftHistoryHtml(state.draftHistory,`${modeName()} — complete player pool`);
}
function reveal(){
  const host=state.hostId===meId;
  const running=!!state.simulationStarting;
  shell(`<div class="card"><h1>Teams revealed</h1><p class="muted">${esc(packName())} · ${esc(modeName())}</p><p class="muted small">Individual player ratings remain hidden. These team scores judge the XI as deployed.</p></div>${(state.teamRanking?.length?[...state.managers].sort((a,b)=>state.teamRanking.findIndex(x=>x.id===a.id)-state.teamRanking.findIndex(x=>x.id===b.id)):state.managers).map(revealedTeamHtml).join('')}${draftHistoryHtml()}<div class="card"><h2>Season simulation</h2><p class="muted">Every opponent pairing is perfectly balanced home and away. Seasons are longer and revealed by Gameweek, with every fixture in that Gameweek shown together.</p></div>${running?'<div class="card" role="status" aria-live="polite"><strong>Simulating season…</strong>'+(state.simulationTotalFixtures?'<p class="muted">'+Math.min(state.simulationCompletedFixtures||0,state.simulationTotalFixtures)+'/'+state.simulationTotalFixtures+' league fixtures calculated</p>':'')+'<p class="muted">The Action engine is calculating fixtures. You can remain on this screen while other managers stay connected.</p></div>':host?'<button class="primary big" id="simulate">Simulate season</button>':'<div class="card muted">Waiting for the host to start the simulation.</div>'}`);
  if(host&&!running)document.querySelector('#simulate').onclick=()=>{
    const button=document.querySelector('#simulate');if(button){button.disabled=true;button.textContent='Starting simulation…';}
    socket.emit('startSimulation',{},r=>{if(r&&!r.ok)showToast(r.error)});
  };
}
function scorerList(goals){
  return (goals||[]).length ? goals.map(g=>`${esc(g.player)}${g.minute?` ${g.minute}'`:''}${g.assist?` <span class="assist">(assist: ${esc(g.assist)})</span>`:''}`).join(' · ') : '—';
}

function managerColourById(id){
  return state?.managers?.find(x=>x.id===id)?.color||null;
}
function gameweeksFromMatches(matches){
  const rows=[...(matches||[])];
  if(!rows.length)return [];
  if(!rows.some(m=>m.gameweekNumber))return rows.map((m,i)=>({number:i+1,matches:[m],byeIds:[]}));
  const map=new Map();
  for(const m of rows){
    const n=Number(m.gameweekNumber)||1;
    if(!map.has(n))map.set(n,{number:n,matches:[],byeIds:[]});
    map.get(n).matches.push(m);
  }
  return [...map.values()].sort((a,b)=>a.number-b.number);
}
function gameweekCardHtml(gw,{showByes=true}={}){
  const byeNames=(gw.byeIds||[]).map(id=>state?.managers?.find(m=>m.id===id)?.name).filter(Boolean);
  return `<div class="gameweek-card"><div class="gameweek-heading"><b>Gameweek ${gw.number}</b>${showByes&&byeNames.length?`<span class="muted small">BYE: ${esc(byeNames.join(', '))}</span>`:''}</div><div class="gameweek-fixtures">${(gw.matches||[]).map(m=>matchHtml(m,'')).join('')}</div></div>`;
}
function gameweekResultsHtml(matches,gameweeks=null){
  const rows=gameweeks?.length?gameweeks:gameweeksFromMatches(matches);
  return rows.map(g=>gameweekCardHtml(g,{showByes:!!gameweeks?.length})).join('');
}

function actionMatchDetailsHtml(m){
 const d=m?.matchDetails;if(!d)return '';
 const home=d.teams?.[0]||{},away=d.teams?.[1]||{};
 const safe=n=>Number(n)||0;
 const num=(team,key)=>safe(team[key]).toLocaleString('en-GB');
 const pairs=[
   ['Shots','shots'],['On target','onTarget'],['xG','xg'],['Possession','possession'],
   ['Passes','completed','passes'],['Take-ons','takeonWins','takeons'],
   ['Interceptions','interceptions'],['Ball recoveries','recoveries'],['Corners','corners'],
   ['Fouls','fouls'],['Offsides','offsides'],['Penalties','penalties'],['Yellow cards','yellows'],['Saves','saves']
 ];
 const val=(team,[label,key,attempted])=>attempted?`${num(team,key)}/${num(team,attempted)}`:key==='xg'?safe(team[key]).toFixed(2):key==='possession'?`${safe(team[key]).toFixed(1)}%`:num(team,key);
 const groups=[{name:m.homeName,id:d.homeId},{name:m.awayName,id:d.awayId}];
 const playerTable=team=>{
   const rows=(d.players||[]).filter(p=>String(p.managerId)===String(team.id))
     .sort((a,b)=>(a.deployedSlot==='GK'?-1:b.deployedSlot==='GK'?1:0)||String(a.deployedSlot).localeCompare(String(b.deployedSlot)));
   if(!rows.length)return '<p class="muted small">Player statistics unavailable for this team.</p>';
   return `<div class="table-wrap"><table class="player-stats-table action-match-player-table"><thead><tr><th>Player</th><th>Pos</th><th>G</th><th>A</th><th>Passes</th><th>Shots</th><th>Saves</th><th>Rating</th></tr></thead><tbody>${rows.map(p=>`<tr><td><b>${esc(p.player)}</b></td><td>${esc(p.deployedSlot||'—')}</td><td>${safe(p.goals)}</td><td>${safe(p.assists)}</td><td>${safe(p.completed)}/${safe(p.passes)}</td><td>${safe(p.shots)}</td><td>${p.deployedSlot==='GK'?safe(p.saves):'—'}</td><td><b>${Number(p.matchRating||0).toFixed(1)}</b></td></tr>`).join('')}</tbody></table></div>`;
 };
 return `<details class="action-match-details"><summary>Match Details · full statistics</summary>
 <div class="action-goal-events"><b>Goals and assists</b>${(d.goals||[]).length?(d.goals||[]).map(g=>`<div>${esc(String(g.minute))}' · ${esc(g.side===0?m.homeName:m.awayName)} · <b>${esc(g.scorer)}</b>${g.assist?` (assist: ${esc(g.assist)})`:''}</div>`).join(''):'<div class="muted">No goals</div>'}</div>
 <div class="table-wrap"><table class="action-detail-table"><thead><tr><th>${esc(m.homeName)}</th><th>Match statistic</th><th>${esc(m.awayName)}</th></tr></thead><tbody>${pairs.map(row=>`<tr><td>${val(home,row)}</td><td>${row[2]?`${row[0]} <small class="action-stat-label">${row[0]==='Passes'?'completed':'won'} / attempted</small>`:row[0]}</td><td>${val(away,row)}</td></tr>`).join('')}</tbody></table></div>
 <details class="action-player-detail"><summary>Individual match statistics</summary><div class="action-individual-teams">${groups.map(team=>`<section class="action-individual-team"><h4>${esc(team.name)}</h4>${playerTable(team)}</section>`).join('')}</div></details>
 </details>`;
}
function matchHtml(m,label='League match'){
  const pen=m.penalties?` <span class="pens">(${m.penalties.home}–${m.penalties.away} pens)</span>`:'';
  const et=m.wentExtraTime?' · AET':'';
  const pom=m.playerOfMatch?`<div class="potm">⭐ Player of the Match: <b>${esc(m.playerOfMatch.player)}</b> · ${Number(m.playerOfMatch.rating).toFixed(1)}</div>`:'';
  const shotLine=(Number.isFinite(m.homeShotsOnTarget)&&Number.isFinite(m.awayShotsOnTarget))?`<div class="match-meta"><span>Shots on target ${m.homeShotsOnTarget}–${m.awayShotsOnTarget}</span><span>GK saves ${m.homeSaves??0}–${m.awaySaves??0}</span></div>`:'';
  const homeColour=managerColourById(m.homeId),awayColour=managerColourById(m.awayId);
  return `<div class="match-card">${label?`<div class="match-label">${esc(label)}${et}</div>`:''}<div class="scoreline"><div>${homeColour?`<span class="manager-dot" style="--manager-color:${esc(homeColour)}"></span>`:''}<b>${esc(m.homeName)}</b><span>HOME</span></div><strong>${m.homeGoals}–${m.awayGoals}${pen}</strong><div class="right-team">${awayColour?`<span class="manager-dot" style="--manager-color:${esc(awayColour)}"></span>`:''}<b>${esc(m.awayName)}</b><span>AWAY</span></div></div><div class="scorers"><div><b>${esc(m.homeName)}:</b> ${scorerList(m.homeScorers)}</div><div><b>${esc(m.awayName)}:</b> ${scorerList(m.awayScorers)}</div></div>${Number.isFinite(m.homeXg)&&Number.isFinite(m.awayXg)?`<div class="action-match-stats"><span>Shots ${m.homeShots}–${m.awayShots}</span><span>xG ${Number(m.homeXg).toFixed(2)}–${Number(m.awayXg).toFixed(2)}</span><span>Possession ${m.homePossession}%–${m.awayPossession}%</span></div>`:shotLine}${pom}${actionMatchDetailsHtml(m)}</div>`;
}
function standingsHtml(rows,{action=false}={}){
  return `<div class="table-wrap"><table class="standings"><thead><tr><th>#</th><th>Manager</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th>${action?'<th>xG</th><th>xGA</th>':''}<th>Pts</th></tr></thead><tbody>${(rows||[]).map((r,i)=>{const c=managerColourById(r.id);return `<tr><td>${i+1}</td><td><b>${c?`<span class="manager-dot" style="--manager-color:${esc(c)}"></span>`:''}${esc(r.name)}</b></td><td>${r.p}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td>${r.gf}</td><td>${r.ga}</td><td>${r.gd>0?'+':''}${r.gd}</td>${action?`<td>${r.xg==null?'—':Number(r.xg).toFixed(1)}</td><td>${r.xga==null?'—':Number(r.xga).toFixed(1)}</td>`:''}<td><b>${r.pts}</b></td></tr>`}).join('')}</tbody></table></div>`;
}
function resultNav(){
  const tabs=isActionBeta()?[['season','Season'],['players','Player stats']]:[['season','Season'],['players','Player stats'],['tots','Team of Season'],['session','Session']];
  return `<div class="result-tabs">${tabs.map(([key,label])=>`<button class="result-tab ${resultsTab===key?'active':''}" data-result-tab="${key}">${label}</button>`).join('')}</div>`;
}
function wireResultTabs(){
  document.querySelectorAll('[data-result-tab]').forEach(b=>b.onclick=()=>{resultsTab=b.dataset.resultTab;results()});
}
function leaderboardHtml(metric){
  if(isActionBeta()){
    const labels={goals:'Goals',assists:'Assists',saves:'Saves',rating:'Avg match rating'};
    if(!labels[metric])metric='goals';
    let rows=[...(state.simulation?.playerStats||[])];
    if(metric==='saves')rows=rows.filter(p=>p.deployedSlot==='GK');
    const sortKey=metric==='rating'?'avgRating':metric;
    rows.sort((a,b)=>(Number(b[sortKey])||0)-(Number(a[sortKey])||0)|| (Number(b.avgRating)||0)-(Number(a.avgRating)||0)||String(a.player).localeCompare(String(b.player)));
    rows=rows.slice(0,10);
    return `<div class="stat-switch">${Object.entries(labels).map(([k,v])=>`<button class="stat-chip ${metric===k?'active':''}" data-stat="${k}">${v}</button>`).join('')}</div><div class="table-wrap"><table class="player-stats-table"><thead><tr><th>#</th><th>Player</th><th>Manager</th><th>Pos</th><th>${labels[metric]}</th></tr></thead><tbody>${rows.map((p,i)=>`<tr><td>${i+1}</td><td><b>${esc(p.player)}</b></td><td>${esc(p.managerName)}</td><td>${esc(p.deployedSlot)}</td><td><b>${metric==='rating'?Number(p.avgRating||0).toFixed(2):Number(p[metric])||0}</b></td></tr>`).join('')}</tbody></table></div>`;
  }
  const rows=state.simulation?.leaderboards?.[metric]||[];
  const labels={goals:'Goals',assists:'Assists',saves:'Saves',rating:'Avg rating'};
  const value=p=>metric==='rating'?Number(p.avgRating||0).toFixed(2):(p[metric]??0);
  return `<div class="stat-switch">${Object.entries(labels).map(([key,label])=>`<button class="stat-chip ${statsMetric===key?'active':''}" data-stat="${key}">${label}</button>`).join('')}</div><div class="table-wrap"><table class="player-stats-table"><thead><tr><th>#</th><th>Player</th><th>Manager</th><th>Pos</th><th>${labels[metric]}</th></tr></thead><tbody>${rows.map((p,i)=>`<tr><td>${i+1}</td><td><b>${esc(p.player)}</b></td><td>${esc(p.managerName)}</td><td>${esc(p.deployedSlot)}</td><td><b>${value(p)}</b></td></tr>`).join('')}</tbody></table></div>`;
}
function wireStatSwitch(){
  document.querySelectorAll('[data-stat]').forEach(b=>b.onclick=()=>{statsMetric=b.dataset.stat;results()});
}
function totsPitchHtml(tots){
  const layout=FF_LAYOUTS[tots?.formation];
  if(!layout||!tots?.players?.length)return '<div class="muted">No valid Team of the Season could be built.</div>';
  return `<div class="pitch tots-pitch">${layout.rows.map(row=>`<div class="pitch-row cols-${row.length}">${row.map(idx=>{
    const p=tots.players[idx];
    return `<div class="pitch-slot tots-slot"><span class="slot-label">${esc(layout.slots[idx])}</span><span class="slot-name">${p?esc(p.player):'—'}</span>${p?`<span class="tots-manager">${esc(p.managerName)} · ${Number(p.avgRating).toFixed(2)}</span>`:''}</div>`;
  }).join('')}</div>`).join('')}</div>`;
}
function sessionHtml(){
  const ss=state.sessionStats||{drafts:0,table:[],headToHead:[]};
  const colour=id=>state.managers.find(m=>m.id===id)?.color||null;
  const table=`<div class="table-wrap"><table class="session-table"><thead><tr><th>#</th><th>Manager</th><th>Titles</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th>Pts</th></tr></thead><tbody>${(ss.table||[]).map((r,i)=>`<tr><td>${i+1}</td><td><b>${colour(r.id)?`<span class="manager-dot" style="--manager-color:${esc(colour(r.id))}"></span>`:''}${esc(r.name)}</b></td><td><b>${r.titles}</b></td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td>${r.gf}</td><td>${r.ga}</td><td>${r.gd>0?'+':''}${r.gd}</td><td>${r.pts}</td></tr>`).join('')}</tbody></table></div>`;
  const h2h=(ss.headToHead||[]).filter(x=>x.aWins+x.bWins+x.draws>0).map(x=>`<div class="h2h-card"><div><b>${colour(x.managerAId)?`<span class="manager-dot" style="--manager-color:${esc(colour(x.managerAId))}"></span>`:''}${esc(x.managerAName)}</b><strong>${x.aWins}</strong></div><span>${x.draws} draws<br><small>${x.aGoals}–${x.bGoals} goals</small></span><div class="right"><b>${colour(x.managerBId)?`<span class="manager-dot" style="--manager-color:${esc(colour(x.managerBId))}"></span>`:''}${esc(x.managerBName)}</b><strong>${x.bWins}</strong></div></div>`).join('');
  return `<div class="card"><h2>Session rivalry</h2><p class="muted">${ss.drafts||0} completed draft${ss.drafts===1?'':'s'} in this room. League matches accumulate until the room ends.</p>${table}</div>${h2h?`<div class="card"><h2>Head-to-head</h2><div class="h2h-list">${h2h}</div></div>`:''}`;
}
function permanentHistoryStatusHtml(){
  if(!state?.historySaveStatus)return '';
  const cls=state.historySaveStatus==='saved'?'history-saved':(state.historySaveStatus==='saving'?'history-saving':'history-warning');
  const title=state.historySaveStatus==='saved'?(isActionBeta()?'✓ Saved to Action Sim Beta Records':'✓ Saved to All-Time Records'):state.historySaveStatus==='saving'?(isActionBeta()?'Saving to Action Sim Beta Records…':'Saving to All-Time Records…'):state.historySaveStatus==='practice'?'Practice game · not saved':'Permanent history notice';
  return `<div class="card ${cls}"><b>${title}</b><div class="muted small">${esc(state.historySaveMessage||'')}</div></div>`;
}
function fullResults(){
  const draftHistoryPanel=isActionBeta()?`<details class="action-draft-archive"><summary>Draft history</summary>${draftHistoryHtml()}</details>`:draftHistoryHtml();
  const host=state.hostId===meId,sim=state.simulation;
  const champion=state.managers.find(m=>m.id===sim.championId);
  const exhibition=state.simulationKind==='exhibition';
  if(!reviewManagerId||!state.managers.some(m=>m.id===reviewManagerId))reviewManagerId=state.managers.some(m=>m.id===meId)?meId:state.managers[0]?.id;
  const viewToggle=`<div class="post-view-toggle"><button class="result-tab ${postSimView==='results'?'active':''}" data-post-view="results">Results</button><button class="result-tab ${postSimView==='teams'?'active':''}" data-post-view="teams">Teams</button></div>`;
  const playoffs=(sim.playoffs||[]).length?`<div class="card"><h2>Title tiebreak</h2><p class="muted small">The league tiebreakers could not separate the leaders, so the title was decided on the pitch.</p>${sim.playoffs.map(m=>matchHtml(m,'Tiebreak playoff')).join('')}</div>`:'';
  let body='';
  if(postSimView==='teams'){
    body=teamReviewHtml(state.managers,sim.playerStats||[],reviewManagerId,false,sim.matches||[])+draftHistoryPanel;
  }else{
    if(resultsTab==='season') body=`<div class="card"><h2>Final table</h2>${standingsHtml(sim.table,{action:isActionBeta()})}</div>${playoffs}<div class="card"><h2>Gameweek results</h2><div class="matches">${gameweekResultsHtml(sim.matches||[],sim.gameweeks||null)}</div></div><div class="card"><h2>Team ratings</h2><p class="muted small">${isActionBeta()?'Attribute-derived team ratings describe the XI, but do not directly control Action match outcomes.':'The team ratings that drove the simulation. Individual hidden player ratings remain secret.'}</p>${(state.teamRanking?.length?[...state.managers].sort((a,b)=>state.teamRanking.findIndex(x=>x.id===a.id)-state.teamRanking.findIndex(x=>x.id===b.id)):state.managers).map(m=>`<div class="rating-summary"><div><b>${esc(m.name)}</b><span>${isFreeformLike()?esc(m.finalFormation||'XI'):esc(m.formation||'XI')}</span></div><strong>${state.teamRatings?.[m.id]?.overall??'—'}${state.teamRanking?.find(x=>x.id===m.id)?.topRated?' ★':''}</strong></div>`).join('')}</div>${draftHistoryPanel}`;
    else if(resultsTab==='players') body=`<div class="card"><h2>League player stats</h2><p class="muted">Top 10 performers across every manager's XI.</p>${leaderboardHtml(statsMetric)}</div>`;
    else if(resultsTab==='tots') body=`<div class="card"><div class="budget"><div><h2>Team of the Season</h2><p class="muted no-margin">Best-performing valid XI by average match rating, using the positions players were actually deployed in with sensible neighbouring roles.</p></div><b>${esc(sim.teamOfSeason?.formation||'XI')}</b></div><div class="spacer14"></div>${totsPitchHtml(sim.teamOfSeason)}</div>`;
    else body=sessionHtml();
    body=`${resultNav()}${body}`;
  }
  const betaNote=isActionBeta()?'<div class="card match-beta-banner"><b>Action Sim Beta · experimental</b><p class="muted small">Connected football actions decide matches. Completed seasons save to separate Action Sim Beta Records, never Official Records.</p></div>':state.simulationEngine==='match_beta'?'<div class="card match-beta-banner"><b>Project MATCH · competitive</b><p class="muted small">Chance-based simulation. Official seasons count towards permanent Records when saving is enabled.</p></div>':'';
  const simNote=exhibition?`<div class="card exhibition-banner"><b>Exhibition re-simulation #${state.exhibitionNumber||1}</b><div>This result is just for fun and does not change titles, head-to-heads or session history.</div></div>`:'';
  const controls=state.simulationStarting?`<div class="card" role="status" aria-live="polite"><strong>Simulating another season…</strong><p class="muted">${Math.min(state.simulationCompletedFixtures||0,state.simulationTotalFixtures||0)} / ${state.simulationTotalFixtures||0} league fixtures calculated</p></div>`:host?`<div class="post-sim-controls"><button class="secondary big" id="resimulate">${exhibition?'Re-simulate again':'Re-simulate season'}</button>${exhibition?'<button class="secondary big" id="officialResult">View official result</button>':''}<button class="primary big" id="again">Play again</button></div>`:'<div class="card muted">Waiting for the host to choose what happens next.</div>';
  shell(`${betaNote}${simNote}<div class="card champion"><div class="muted">${exhibition?'EXHIBITION WINNER':'SEASON CHAMPION'}</div><h1>🏆 ${esc(champion?.name||'Winner')}</h1><p class="muted">${esc(packName())} · ${esc(modeName())}</p></div>${!exhibition?permanentHistoryStatusHtml():''}${controls}${viewToggle}${body}${state.simulationEngine==='match_beta'?'<button class="secondary big" id="exportMatchBeta">🔒 Developer audit (admin code required)</button>':isActionBeta()?'<button class="secondary big" id="exportActionBeta">🔒 Download full first-fixture ACTION trace (admin only)</button>':''}<button class="secondary big" id="viewRecords">View All-Time Records</button><div class="spacer10"></div>`);
  if(postSimView==='results'){wireResultTabs();wireStatSwitch();}
  document.querySelectorAll('[data-post-view]').forEach(b=>b.onclick=()=>{postSimView=b.dataset.postView;fullResults();});
  document.querySelectorAll('[data-team-review]').forEach(b=>b.onclick=()=>{reviewManagerId=b.dataset.teamReview;fullResults();});
  document.querySelectorAll('[data-action-period]').forEach(b=>b.onclick=()=>{actionTeamStatPeriod=b.dataset.actionPeriod==='perGame'?'perGame':'total';fullResults();});
  const audit=document.querySelector('#exportMatchBeta');if(audit)audit.onclick=()=>{
    const code=prompt('Enter the existing Prem Draft admin code to download the private Project MATCH audit:','');
    if(code===null)return;
    socket.emit('exportMatchBetaAudit',{code},r=>{
      if(!r?.ok)return showToast(r?.error||'Developer audit unavailable');
      const blob=new Blob([JSON.stringify(r.data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download='prem-draft-match-audit.json';document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
    });
  };
  const actionAudit=document.querySelector('#exportActionBeta');if(actionAudit)actionAudit.onclick=()=>{
    const code=prompt('Enter the existing Prem Draft admin code to download the complete first-fixture Action Sim trace:','');
    if(code===null)return;
    socket.emit('exportActionBetaAudit',{code},r=>{
      if(!r?.ok)return showToast(r?.error||'ACTION developer audit unavailable');
      const blob=new Blob([JSON.stringify(r.data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download='prem-draft-action-sim-first-fixture-audit.json';document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
    });
  };
  const recordsButton=document.querySelector('#viewRecords');if(recordsButton)recordsButton.onclick=()=>{openRecords();if(isActionBeta()){recordsDomain='action';loadActionRecords();}};
  if(host&&!state.simulationStarting){
    document.querySelector('#again').onclick=()=>socket.emit('playAgain',{});
    document.querySelector('#resimulate').onclick=()=>socket.emit('resimulateSeason',{},r=>{if(r&&!r.ok)showToast(r.error)});
    const official=document.querySelector('#officialResult');if(official)official.onclick=()=>socket.emit('viewOfficialSimulation',{},r=>{if(r&&!r.ok)showToast(r.error)});
  }
}

function results(){
  const host=state.hostId===meId,sim=state.simulation;if(!sim)return reveal();
  const gameweeks=sim.gameweeks?.length?sim.gameweeks:gameweeksFromMatches(sim.matches||[]);
  const total=gameweeks.length,shown=Math.min(state.simulationRevealCount||0,total),exhibition=state.simulationKind==='exhibition';
  if(shown>=total)return fullResults();
  const latest=shown>0?gameweeks[shown-1]:null,liveTable=shown>0?sim.progressTables?.[shown-1]:null;
  const controls=host?`<div class="reveal-controls"><button class="primary big" id="revealNext">${shown===0?'Reveal first Gameweek':`Reveal Gameweek ${shown+1}`}</button><button class="secondary" id="revealAll">Reveal all results</button></div>`:'<div class="card muted">Waiting for the host to reveal the next Gameweek.</div>';
  shell(`${exhibition?`<div class="card exhibition-banner"><b>Exhibition re-simulation #${state.exhibitionNumber||1}</b><div>Does not affect official session history.</div></div>`:''}<div class="card reveal-header"><div class="muted">${exhibition?'EXHIBITION GAMEWEEK REVEAL':'GAMEWEEK REVEAL'}</div><h1>${shown} / ${total}</h1><p class="muted">Every fixture in a Gameweek is revealed together and the live table updates once afterwards.</p></div>${latest?gameweekCardHtml(latest):'<div class="card"><h2>Season ready</h2><p class="muted">No Gameweeks have been shown yet.</p></div>'}${liveTable?`<div class="card"><h2>Live table</h2>${standingsHtml(liveTable)}</div>`:''}${controls}`);
  if(host){document.querySelector('#revealNext').onclick=()=>socket.emit('revealNextMatch',{});document.querySelector('#revealAll').onclick=()=>socket.emit('revealAllMatches',{});}
}

function finished(){
  const host=state.hostId===meId;
  if(isFreeformLike()){
    shell(`<div class="card"><h1>Teams revealed</h1><p class="muted">${esc(packName())} · ${esc(modeName())}</p></div>${state.managers.map(m=>`<div class="card"><div class="budget"><h2>${esc(m.name)}</h2><b>${esc(m.finalFormation||'XI')} · £${m.budget}m left</b></div>${pitchHtml(m,false)}</div>`).join('')}${host?'<button class="primary big" id="again">Play again</button>':'<div class="card muted">Waiting for the host to start another game.</div>'}`);
  } else {
    shell(`<div class="card"><h1>Draft complete</h1><p class="muted">${esc(packName())} · Hard Mode</p></div>${state.managers.map(m=>`<div class="card"><div class="budget"><h2>${esc(m.name)}</h2><b>${m.formation} · £${m.budget}m left</b></div><div class="squad">${hardSquadHtml(m)}</div></div>`).join('')}${host?'<button class="primary big" id="again">Play again</button>':'<div class="card muted">Waiting for the host to start another game.</div>'}`);
  }
  if(host)document.querySelector('#again').onclick=()=>socket.emit('playAgain',{});
}


function ownTeamBuildSignature(s){
  const id=s?.viewerId||meId,m=s?.managers?.find(x=>x.id===id);
  if(!m)return '';
  return JSON.stringify({formation:m.finalFormation,lineup:m.lineup,ready:m.teamReady,tactics:m.tactics,squad:(m.squad||[]).map(p=>p.id),budget:m.budget});
}
function patchTeamBuildShared(){
  const count=document.querySelector('#teamReadyCount');if(count)count.textContent=`${state.managers.filter(x=>x.teamReady).length}/${state.managers.length} set`;
  for(const m of state.managers){
    const el=document.querySelector(`[data-team-status="${CSS.escape(String(m.id))}"]`);if(!el)continue;
    el.className=m.teamReady?'ready':'notready';el.textContent=m.teamReady?'TEAM SET':'ARRANGING';
  }
}
function samePriorityInteraction(a,b){
  const ac=a?.current,bc=b?.current;if(!ac||!bc)return false;
  if(ac.priorityRound!==bc.priorityRound||ac.priorityStage!==bc.priorityStage)return false;
  if(!['bidding','tiebreak'].includes(bc.priorityStage))return false;
  if(bc.priorityStage==='bidding'){
    const aa=(ac.priorityBoard||[]).map(p=>p.id).join(','),bb=(bc.priorityBoard||[]).map(p=>p.id).join(',');
    return aa===bb;
  }
  return ac.priorityTiePlayer?.id===bc.priorityTiePlayer?.id;
}
function patchPriorityInteraction(){
  const c=state?.current;if(!c)return;
  const locked=!!c.myPriorityLocked,disabled=locked||!!c.myPrioritySkip||Number(c.prioritySquadCount||0)>=11||!!state.paused;
  const lock=document.querySelector('#priorityLock');
  if(lock){lock.textContent=locked?'Unlock Decision':'Lock Decision';lock.classList.toggle('primary',!locked);lock.classList.toggle('secondary',locked);lock.disabled=!!state.paused;}
  if(c.priorityStage==='bidding'){
    const skipBtn=document.querySelector('#prioritySkip');if(skipBtn){skipBtn.textContent=c.myPrioritySkip?'✓ Skipping — undo':'Skip this round';skipBtn.disabled=locked||!!state.paused||(!c.myPrioritySkip&&!c.priorityCanSkip);}
    document.querySelectorAll('.priority-bid-input').forEach(input=>{
      const pid=input.dataset.player;
      if(document.activeElement!==input)input.value=String(c.myPriorityBids?.[pid]??1);
      input.disabled=disabled;
    });
    document.querySelectorAll('.priority-step').forEach(b=>b.disabled=disabled);
  }else if(c.priorityStage==='tiebreak'&&c.priorityTiebreakEligible){
    const input=document.querySelector('#priorityTieInput');
    if(input){if(document.activeElement!==input)input.value=String(c.myPriorityTieBid??c.priorityTieMin??1);input.disabled=disabled;}
    document.querySelectorAll('.priority-tie-step').forEach(b=>b.disabled=disabled);
  }
}
function patchOpenAuctionLive(){
  const c=state?.current;if(!c)return;
  const bid=document.querySelector('#currentBidValue'),leader=document.querySelector('#currentBidLeader');
  if(bid)bid.textContent=`£${c.bid||0}m`;
  if(leader)leader.textContent=c.bidderId?`${managerName(c.bidderId)} leads`:'No bids yet';
  updateCustomBidValidity();
}


// ---- Read-only Spectator Mode: completely separate from manager sockets ----
function readSpectatorRoom(){
  try{return cleanRoomCodeInput(localStorage.getItem(SPECTATOR_KEY)||'')}catch{return ''}
}
function saveSpectatorRoom(code){try{localStorage.setItem(SPECTATOR_KEY,code)}catch{}}
function clearSpectatorRoom(){try{localStorage.removeItem(SPECTATOR_KEY)}catch{}}
function watchRoomPrompt(){
  const code=prompt('Room code to watch:',cleanRoomCodeInput(q('room')||''));
  if(code===null)return;
  watchRoomCode(code);
}
function watchRoomCode(code,quiet=false){
  code=cleanRoomCodeInput(code);
  if(code.length!==6){if(!quiet)showToast('Please enter a six-character room code.');return;}
  if(!socket.connected){if(!quiet)showToast('Not connected. Please try again.');return;}
  socket.emit('watchRoom',{code},r=>{
    if(!r?.ok){if(!quiet)showToast(r?.error||'Unable to watch that room.');return;}
    saveSpectatorRoom(code);
    watching=r.state;state=null;meId=null;viewingRecords=false;
    history.replaceState({},'',`?room=${code}`);render();
  });
}
function attemptWatchResume(){
  const code=readSpectatorRoom();
  if(!code||cleanRoomCodeInput(q('room'))!==code)return;
  watchRoomCode(code,true);
}
function stopWatching(){
  socket.emit('stopWatching',{},()=>{});
  watching=null;clearSpectatorRoom();state=null;meId=null;viewingRecords=false;
  history.replaceState({},'',location.pathname);home();
}
function joinNextDraft(){
  const code=watching?.code;
  if(!code||watching.phase!=='lobby')return;
  const profile=savedProfile();
  const name=profile?.defaultName||prompt('Manager name for the next draft:','');
  if(!name)return;
  ensurePermanentProfile(name,profileNow=>{
    socket.emit('joinRoom',{code,name,profileCode:profileNow?.recoveryCode||null},r=>{
      if(!r?.ok)return showToast(r?.error||'Could not join the next draft.');
      clearSpectatorRoom();watching=null;meId=r.managerId||r.state?.viewerId;
      saveSession(code,r.reconnectToken,meId);state=r.state;render();showRecoveryOnboardingIfNeeded();
    });
  });
}
function spectatorScreen(){
  const s=watching;if(!s)return home();
  const phaseTitles={lobby:'Waiting for the next draft',draft:'Auction in progress',team_build:'Managers are building their XIs',reveal:'Teams revealed',results:'Season simulation',finished:'Draft finished'};
  const participants=(s.participants||[]).map(m=>`<div class="spectator-person"><div class="spectator-person-name">${managerNameHtml(m)}</div><span class="muted small">${m.connected===false?'Offline':s.phase==='team_build'?(m.teamReady?'Team set':'Building'):s.phase==='lobby'?(m.ready?'Ready':'Not ready'):''}</span></div>`).join('');
  let detail='';
  if(s.phase==='draft'){
    const c=s.current;
    const names=c?.players?.length?c.players.map(p=>`<span class="spectator-player-pill">${esc(p.name)}</span>`).join(''):'';
    detail=`<div class="card spectator-auction"><div class="muted small">PUBLIC AUCTION FEED</div>${c?.player?`<div class="player">${esc(c.player.name)}</div><div class="positions">${esc((c.player.positions||[]).join(' · '))}</div>`:names?`<div class="spectator-board">${names}</div>`:'<h2>Waiting for the next player…</h2>'}${s.paused?'<p class="muted">Auction paused by host</p>':''}<div class="spectator-progress">${Number(s.shownCount)||0} shown${s.poolSize?` · ${s.poolSize} in pool`:''}</div><p class="muted small">Bids and managers’ actions are private in spectator view.</p></div>`;
  }else if(s.phase==='team_build'){
    detail=`<div class="card"><h2>Team building</h2><p class="muted">Waiting for managers to finish their formations and tactics. Private choices are hidden.</p><p>${s.participants.filter(m=>m.teamReady).length} of ${s.participants.length} teams set</p></div>`;
  }else if(['reveal','finished'].includes(s.phase)){
    detail=`<div class="card"><h2>Teams</h2>${(s.participants||[]).map(m=>`<div class="spectator-team"><b>${esc(m.name)}</b><span class="muted">${esc(m.formation||'XI')}</span><p class="muted small">${(m.squad||[]).map(p=>esc(p.name)).join(' · ')}</p></div>`).join('')}</div>`;
  }else if(s.phase==='results'){
    const season=s.season||{shown:0,total:0,matches:[]};
    const rows=(season.matches||[]).slice(-24).map(m=>`<div class="spectator-score"><span>${esc(m.homeName||'Home')}</span><b>${m.homeGoals}–${m.awayGoals}</b><span>${esc(m.awayName||'Away')}</span></div>`).join('');
    const winner=season.finished?(s.participants||[]).find(m=>m.id===season.championId):null;
    const table=season.finished?`<div class="card"><h2>Final standings</h2><div class="table-wrap"><table class="standings"><thead><tr><th>Manager</th><th>P</th><th>Pts</th><th>GD</th></tr></thead><tbody>${(season.table||[]).map(m=>`<tr><td>${esc(m.name)}</td><td>${m.p??0}</td><td>${m.pts??0}</td><td>${m.gd??0}</td></tr>`).join('')}</tbody></table></div></div>`:'';
    detail=`${winner?`<div class="card champion"><div class="muted">${season.kind==='exhibition'?'EXHIBITION WINNER':'SEASON CHAMPION'}</div><h1>🏆 ${esc(winner.name)}</h1></div>`:''}<div class="card"><h2>Revealed results</h2><p class="muted">${season.shown||0} of ${season.total||0} gameweeks revealed${season.kind==='exhibition'?' · Exhibition (not saved to Records)':''}</p>${rows||'<p class="muted">Waiting for host to reveal gameweeks…</p>'}</div>${table}`;
  }else detail='<div class="card"><p class="muted">You can watch this room while the managers prepare their next draft.</p></div>';
  if(s.simulationStarting){
    detail=`<div class="card" role="status" aria-live="polite"><strong>Simulating season…</strong><p class="muted">${Math.min(s.simulationCompletedFixtures||0,s.simulationTotalFixtures||0)} / ${s.simulationTotalFixtures||0} league fixtures calculated</p></div>`+detail;
  }
  shell(`<div class="card spectator-head"><div class="budget"><div><div class="muted small">SPECTATOR · ROOM ${esc(s.code)}</div><h1>${esc(phaseTitles[s.phase]||'Watching live')}</h1></div><button class="secondary small-button" id="spectatorLeave">Leave</button></div><p class="muted small">${esc(s.modeLabel)} · ${esc(s.packLabel)} · ${s.simulationEngine==='action_beta'?'Action Sim (Beta)':s.simulationEngine==='match_beta'?'Project MATCH':'Classic'} · ${s.participants.length} managers · ${s.watching||0} watching</p>${s.phase==='lobby'?'<button class="primary big" id="joinNextDraft">Join next draft</button><p class="muted small">You will become a manager only after joining and marking ready.</p>':'<p class="muted small">Read-only access. Your presence never affects the draft or Records.</p>'}</div>${detail}<div class="card"><h2>Managers</h2>${participants}</div><button class="secondary big" id="spectatorRecords">All-Time Records</button>`);
  document.querySelector('#spectatorLeave').onclick=stopWatching;
  const next=document.querySelector('#joinNextDraft');if(next)next.onclick=joinNextDraft;
  document.querySelector('#spectatorRecords').onclick=openRecords;
}

function render(){
  if(viewingRecords)return recordsScreen();
  if(watching)return spectatorScreen();
  if(!state)return home();
  if(state.phase==='lobby')lobby();
  else if(state.phase==='draft')draft();
  else if(state.phase==='team_build')teamBuild();
  else if(state.phase==='reveal')reveal();
  else if(state.phase==='results')results();
  else finished();
}

socket.on('state',s=>{
  if(watching)return;
  const previous=state;
  const phaseChanged=previous?.phase!==s.phase;
  const endgameJustBegan=s.mode==='blind'&&s.phase==='draft'&&!!s.current?.blindEndgame&&!blindEndgameAnnounced;
  const active=document.activeElement;
  state=s;
  if(s.viewerId)meId=s.viewerId;
  if(s.mode!=='blind'||s.phase!=='draft')blindEndgameAnnounced=false;
  if(phaseChanged){
    selectedLineupSlot=null;
    if(s.phase==='draft'){tab='draft';nominationSearch='';nominationPosition='ALL';firstSessionRecoveryCode=null;}
    if(s.phase==='results'){resultsTab='season';statsMetric='goals';postSimView='results';reviewManagerId=meId||null;actionTeamStatPeriod='total';}
  }
  let handled=false;
  if(viewingRecords){
    // Room activity can continue behind the Records overlay without rebuilding the
    // records UI or closing an in-progress filter/history interaction.
    handled=true;
  }else if(!phaseChanged&&previous&&s.phase==='team_build'&&ownTeamBuildSignature(previous)===ownTeamBuildSignature(s)){
    patchTeamBuildShared();handled=true;
  }else if(!phaseChanged&&previous&&s.phase==='draft'&&s.mode==='priority'&&samePriorityInteraction(previous,s)){
    // Keep simultaneous Priority Bid edits stable. Server state remains authoritative,
    // but bid inputs are patched in place instead of destroying/recreating the form.
    patchPriorityInteraction();handled=true;
  }else if(!phaseChanged&&previous&&s.phase==='draft'&&!['blind','priority'].includes(s.mode)&&active?.id==='customBidInput'&&previous.current?.player?.id===s.current?.player?.id){
    patchOpenAuctionLive();handled=true;
  }
  if(!handled)render();
  refreshSeatRecoveryApprovals();
  if(endgameJustBegan){blindEndgameAnnounced=true;showToast('Endgame has begun · remaining players are compulsory');}
});
socket.on('tick',({timeLeft})=>{
  if(state?.current){
    state.current.timeLeft=timeLeft;
    const t=document.querySelector('#timer');
    if(t){t.textContent=timeLeft;t.classList.toggle('warn',timeLeft<=5)}
  }
});
socket.on('nominationTick',({timeLeft})=>{
  if(state?.nomination){state.nomination.timeLeft=timeLeft;const t=document.querySelector('#nominationTimer');if(t){t.textContent=timeLeft;t.classList.toggle('warn',timeLeft<=5)}}
});
socket.on('draftSeatRecovered',({managerId,reconnectToken,state:restored})=>{
  if(!restored?.code||!reconnectToken)return;
  watching=null;clearSpectatorRoom();meId=managerId;state=restored;saveSession(restored.code,reconnectToken,managerId);
  history.replaceState({},'',`?room=${restored.code}`);viewingRecords=false;render();
  if(pendingRecoveryCode){
    socket.emit('profileRecover',{code:pendingRecoveryCode},result=>{if(result?.ok)saveProfile(result.profile)});
    pendingRecoveryCode=null;
  }
  showToast('Draft seat recovered — your existing squad and budget are intact.');
});
socket.on('draftSeatRecoveryDenied',({message})=>{pendingRecoveryCode=null;showToast(message||'Draft seat recovery was not approved.')});
socket.on('sessionReplaced',({message})=>{
  // If another device has recovered this seat, this socket must not keep a stale local session.
  clearSavedSession();state=null;meId=null;viewingRecords=false;
  history.replaceState({},'',location.pathname);home();showToast(message||'Your draft seat was opened on another device.');
});
socket.on('auctionNotice',({message})=>{if(message)showToast(message)});
socket.on('removedFromLobby',({message})=>{
  clearSavedSession();state=null;meId=null;firstSessionRecoveryCode=null;history.replaceState({},'',location.pathname);home();showToast(message||'You were removed from the lobby.');
});
socket.on('spectatorState',s=>{
  if(!s?.spectator)return;
  watching=s;state=null;meId=null;
  if(!viewingRecords)render();
});
socket.on('spectatorRoomClosed',()=>{
  watching=null;clearSpectatorRoom();state=null;meId=null;
  history.replaceState({},'',location.pathname);home();showToast('That room has closed.');
});
socket.on('connect',()=>{attemptResume();attemptWatchResume();refreshRecordsStatus();});
applyVisualTheme();
home();
