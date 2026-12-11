(() => {
  const cfg=window.ORBIT_SUPABASE_CONFIG||{};
  let client=null,workspaceId=null,activeUser=null,activeRole=null,workspaces=[],syncTimer=null,handlingUser=null,teamData=null;
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const isAdmin=role=>role==='owner'||role==='admin';

  function gateMarkup(){let gate=document.getElementById('orbitAuthGate');if(!gate){gate=document.createElement('div');gate.id='orbitAuthGate';gate.className='auth-gate';document.body.appendChild(gate)}return gate}
  function renderGate(message=''){
    const gate=gateMarkup();
    gate.innerHTML='<div class="auth-card"><div class="auth-brand"><span class="brand-mark">✳</span><b>orbit<span>.</span></b></div><div class="auth-eyebrow">YOUR WORKSPACE, IN SYNC</div><h1>'+(authMode==='signin'?'Welcome back':'Create your Orbit account')+'</h1><p>'+(authMode==='signin'?'Sign in to access your projects, tasks and team.':'Set up your account and your private workspace.')+'</p><form id="orbitAuthForm">'+(authMode==='signup'?'<label>Full name<input name="name" required autocomplete="name" placeholder="Your name"></label>':'')+'<label>Email address<input name="email" type="email" required autocomplete="email" placeholder="you@example.com"></label><label>Password<input name="password" type="password" minlength="8" required autocomplete="'+(authMode==='signin'?'current-password':'new-password')+'" placeholder="At least 8 characters"></label><div class="auth-message" id="orbitAuthMessage">'+esc(message)+'</div><button class="btn btn-primary auth-submit" type="submit">'+(authMode==='signin'?'Sign in securely':'Create account')+'</button></form><div class="auth-switch">'+(authMode==='signin'?'New to Orbit? <button type="button" id="orbitSwitch">Create an account</button>':'Already registered? <button type="button" id="orbitSwitch">Sign in</button>')+'</div><div class="auth-secure">🔒 Workspace access is protected by Supabase authentication and database policies.</div></div>';
    gate.style.display='grid';
    document.getElementById('orbitSwitch').onclick=()=>{authMode=authMode==='signin'?'signup':'signin';renderGate()};
    document.getElementById('orbitAuthForm').onsubmit=submitAuth;
  }
  let authMode='signin';
  async function submitAuth(event){
    event.preventDefault();const form=new FormData(event.currentTarget),email=String(form.get('email')||'').trim(),password=String(form.get('password')||''),button=event.currentTarget.querySelector('button[type="submit"]'),message=document.getElementById('orbitAuthMessage');
    button.disabled=true;button.textContent='Please wait…';message.textContent='';
    const result=authMode==='signup'?await client.auth.signUp({email,password,options:{data:{full_name:String(form.get('name')||'').trim()}}}):await client.auth.signInWithPassword({email,password});
    button.disabled=false;button.textContent=authMode==='signin'?'Sign in securely':'Create account';
    if(result.error){message.textContent=result.error.message;return}
    if(authMode==='signup'&&!result.data.session){message.textContent='Check your email for the confirmation link, then return here to sign in.';return}
    if(result.data.session)await activateSession(result.data.session);
  }

  async function teamCall(action,extra={}){
    if(!client)throw new Error('Orbit is not connected.');
    const {data,error}=await client.functions.invoke('orbit-team',{body:{action,workspaceId,...extra}});
    if(error){let body=null;try{body=await error.context?.json?.()}catch{}throw new Error(body?.error||data?.error||error.message||'Team request failed.')}
    if(data?.error)throw new Error(data.error);
    return data||{};
  }
  function updateWorkspaceChrome(workspace){
    const name=document.querySelector('.workspace b'),avatar=document.querySelector('.workspace-avatar');
    if(name)name.textContent=workspace?.name||'Orbit workspace';
    if(avatar)avatar.textContent=(workspace?.name||'O').trim().charAt(0).toUpperCase();
  }
  function addSessionControl(user){
    const actions=document.querySelector('.top-actions');if(!actions)return;
    let team=document.getElementById('orbitTeamButton');
    if(!team){team=document.createElement('button');team.id='orbitTeamButton';team.className='session-control';team.textContent='Team';team.onclick=openTeamManager;actions.insertBefore(team,actions.firstChild)}
    let control=document.getElementById('orbitSessionControl');
    if(!control){control=document.createElement('button');control.id='orbitSessionControl';control.className='session-control';actions.appendChild(control)}
    control.textContent=user.email||'Account';control.title='Sign out';control.onclick=async()=>{await client.auth.signOut()};
    const profileName=user.user_metadata?.full_name||user.email?.split('@')[0]||'Orbit member';
    const profile=document.querySelector('.profile b');if(profile)profile.textContent=profileName;
    const profileRole=document.querySelector('.profile small');if(profileRole)profileRole.textContent='Workspace '+(activeRole||'member');
  }
  function setAdminNavigation(role){
    const link=document.querySelector('[data-page="admin"]'),label=document.querySelector('.admin-label'),allowed=isAdmin(role);
    if(link)link.style.display=allowed?'':'none';if(label)label.style.display=allowed?'':'none';
    if(!allowed&&window.orbitCurrentPage?.()==='admin')window.navigate?.('overview');
  }

  async function loadWorkspace(id){
    const item=workspaces.find(w=>w.id===id);if(!item)throw new Error('You do not belong to that workspace.');
    workspaceId=id;activeRole=item.role;localStorage.setItem('orbitWorkspaceId',id);
    setAdminNavigation(activeRole);updateWorkspaceChrome(item);
    const {data:rows,error}=await client.from('orbit_workspace_data').select('data_key,payload').eq('workspace_id',id).in('data_key',['app_state','platform_settings']);
    if(error)throw error;
    const appRow=rows?.find(r=>r.data_key==='app_state'),settingsRow=rows?.find(r=>r.data_key==='platform_settings');
    if(appRow?.payload&&typeof window.orbitSetData==='function'){
      const state={...appRow.payload,settings:settingsRow?.payload||window.orbitGetData?.()?.settings||{}};
      delete state.users;window.orbitSetData(state,false);
      if(!settingsRow&&isAdmin(activeRole))await syncNow(state);
    }else if(typeof window.orbitGetData==='function'){
      await syncNow(window.orbitGetData());
    }
    addSessionControl(activeUser);
    document.body.classList.add('orbit-authenticated');
    const gate=document.getElementById('orbitAuthGate');if(gate)gate.style.display='none';
    return item;
  }

  async function activateSession(session){
    if(!session?.user)return;
    const user=session.user;if(handlingUser===user.id&&workspaceId)return;
    handlingUser=user.id;activeUser=user;
    try{
      const bootstrap=await teamCall('bootstrap');
      workspaces=bootstrap.workspaces||[];
      if(!workspaces.length)throw new Error('No workspace is available for this account yet.');
      const preferred=bootstrap.preferredWorkspaceId;
      const saved=localStorage.getItem('orbitWorkspaceId');
      const chosen=workspaces.find(w=>w.id===preferred)||workspaces.find(w=>w.id===saved)||workspaces[0];
      await loadWorkspace(chosen.id);
      window.orbitToast?.(preferred?'Invitation accepted — welcome to the team.':'Connected to your Orbit workspace');
    }catch(error){workspaceId=null;handlingUser=null;renderGate(error.message)}
  }

  async function syncNow(data){
    if(!client||!activeUser||!workspaceId||!data)return;
    const state={...data};delete state.settings;delete state.users;
    const base={workspace_id:workspaceId,data_key:'app_state',payload:state,updated_by:activeUser.id,updated_at:new Date().toISOString()};
    const {error}=await client.from('orbit_workspace_data').upsert(base,{onConflict:'workspace_id,data_key'});
    if(error){window.orbitToast?.('Cloud sync failed: '+error.message);return}
    if(isAdmin(activeRole)){
      const {error:settingsError}=await client.from('orbit_workspace_data').upsert({workspace_id:workspaceId,data_key:'platform_settings',payload:data.settings||{},updated_by:activeUser.id,updated_at:new Date().toISOString()},{onConflict:'workspace_id,data_key'});
      if(settingsError)window.orbitToast?.('Settings sync failed: '+settingsError.message);
    }
  }
  function schedule(data){if(!client||!activeUser||!workspaceId)return;clearTimeout(syncTimer);syncTimer=setTimeout(()=>syncNow(data),650)}

  function ensureTeamOverlay(){
    let overlay=document.getElementById('orbitTeamOverlay');
    if(!overlay){overlay=document.createElement('div');overlay.id='orbitTeamOverlay';overlay.className='orbit-team-overlay';overlay.innerHTML='<section class="orbit-team-modal" role="dialog" aria-modal="true" aria-labelledby="orbitTeamTitle"><header><div><div class="auth-eyebrow">WORKSPACE COLLABORATION</div><h2 id="orbitTeamTitle">Your team</h2><p id="orbitTeamSubtitle">Invite teammates and manage access.</p></div><button class="orbit-team-close" type="button" aria-label="Close">×</button></header><div id="orbitTeamBody"><div class="orbit-team-loading">Loading workspace members…</div></div></section>';document.body.appendChild(overlay);
      overlay.querySelector('.orbit-team-close').onclick=closeTeamManager;
      overlay.addEventListener('click',e=>{if(e.target===overlay)closeTeamManager()});
      overlay.addEventListener('submit',onTeamSubmit);
      overlay.addEventListener('change',onTeamChange);
      overlay.addEventListener('click',onTeamClick);
    }return overlay;
  }
  function openTeamManager(){const overlay=ensureTeamOverlay();overlay.classList.add('open');refreshTeam().catch(e=>showTeamError(e.message))}
  function closeTeamManager(){document.getElementById('orbitTeamOverlay')?.classList.remove('open')}
  function showTeamError(message){const el=document.getElementById('orbitTeamMessage');if(el)el.textContent=message;else window.orbitToast?.(message)}
  async function refreshTeam(){
    const body=document.getElementById('orbitTeamBody');if(body)body.innerHTML='<div class="orbit-team-loading">Refreshing invitations and team…</div>';
    const boot=await teamCall('bootstrap');workspaces=boot.workspaces||[];
    const next=workspaces.find(w=>w.id===boot.preferredWorkspaceId)||workspaces.find(w=>w.id===workspaceId)||workspaces[0];if(next&&next.id!==workspaceId)await loadWorkspace(next.id)
    const result=await teamCall('list');teamData=result;renderTeam(result);
  }
  function renderTeam(data){
    const overlay=ensureTeamOverlay(),body=overlay.querySelector('#orbitTeamBody'),canManage=isAdmin(data.role),isOwner=data.role==='owner';
    overlay.querySelector('#orbitTeamSubtitle').textContent=(data.workspace?.name||'Workspace')+' · '+data.members.length+' '+(data.members.length===1?'member':'members');
    const workspaceOptions=workspaces.map(w=>'<option value="'+esc(w.id)+'" '+(w.id===workspaceId?'selected':'')+'>'+esc(w.name)+' · '+esc(w.role)+'</option>').join('');
    const members=(data.members||[]).map(m=>{
      const roleControl=m.role==='owner'?'<span class="orbit-role-chip owner">Owner</span>':canManage&&(isOwner||m.role!=='admin')?'<select class="orbit-role-select" data-role-user="'+esc(m.user_id)+'">'+(isOwner?'<option value="admin" '+(m.role==='admin'?'selected':'')+'>Admin</option>':'')+'<option value="client" '+(m.role==='client'?'selected':'')+'>Client</option><option value="freelancer" '+(m.role==='freelancer'?'selected':'')+'>Freelancer</option></select>':'<span class="orbit-role-chip">'+esc(m.role)+'</span>';
      const canRemove=canManage&&m.role!=='owner'&&(isOwner||m.role!=='admin')&&m.user_id!==activeUser.id;
      return '<div class="orbit-team-row"><div class="orbit-member-avatar">'+esc((m.name||m.email||'?').charAt(0).toUpperCase())+'</div><div class="orbit-member-copy"><b>'+esc(m.name||m.email)+'</b><small>'+esc(m.email)+'</small></div><div class="orbit-member-actions">'+roleControl+(canRemove?'<button class="orbit-text-danger" data-remove-user="'+esc(m.user_id)+'">Remove</button>':'')+'</div></div>';
    }).join('');
    const invites=(data.invitations||[]).map(i=>'<div class="orbit-team-row invite-row"><div class="orbit-member-avatar invite-avatar">✉</div><div class="orbit-member-copy"><b>'+esc(i.email)+'</b><small>Pending · '+esc(i.role)+' · expires '+new Date(i.expires_at).toLocaleDateString()+'</small></div><div class="orbit-member-actions"><button class="orbit-text-danger" data-cancel-invite="'+esc(i.id)+'">Cancel</button></div></div>').join('');
    body.innerHTML='<div class="orbit-team-workspace"><label for="orbitWorkspaceSelect">Switch workspace</label><select id="orbitWorkspaceSelect">'+workspaceOptions+'</select></div>'+
      (canManage?'<form id="orbitInviteForm" class="orbit-invite-form"><div class="orbit-team-section-title">Invite someone</div><div class="orbit-invite-fields"><input name="email" type="email" required placeholder="name@example.com"><select name="role"><option value="freelancer">Freelancer</option><option value="client">Client</option>'+(isOwner?'<option value="admin">Admin</option>':'')+'</select><button class="btn btn-primary" type="submit">Send invite ↗</button></div><p class="orbit-team-hint">Invitations expire after 7 days. If email delivery is unavailable, the invite remains pending: ask the person to sign up or sign in with this email, then refresh Team.</p></form>':'<div class="orbit-team-readonly">You can collaborate in this workspace. Ask an owner or admin to invite or manage teammates.</div>')+
      '<div class="orbit-team-section-title">Members</div><div class="orbit-team-list">'+(members||'<p class="orbit-team-empty">No members yet.</p>')+'</div>'+
      (canManage?'<div class="orbit-team-section-title orbit-invites-title">Pending invitations</div><div class="orbit-team-list">'+(invites||'<p class="orbit-team-empty">No pending invitations.</p>')+'</div>':'')+
      '<div id="orbitTeamMessage" class="orbit-team-message" role="status"></div><div class="orbit-team-footer"><span>Role changes take effect immediately.</span><button class="btn btn-light" type="button" id="orbitTeamRefresh">Refresh</button></div>';
  }
  async function onTeamSubmit(event){
    if(event.target.id!=='orbitInviteForm')return;event.preventDefault();
    const form=event.target,button=form.querySelector('button[type="submit"]'),message=document.getElementById('orbitTeamMessage'),fd=new FormData(form);
    button.disabled=true;button.textContent='Sending…';message.textContent='';
    try{const result=await teamCall('invite',{email:fd.get('email'),role:fd.get('role')});form.reset();await refreshTeam();window.orbitToast?.(result.message||'Invitation created.')}catch(error){message.textContent=error.message}
    button.disabled=false;button.textContent='Send invite ↗';
  }
  async function onTeamChange(event){
    if(event.target.id==='orbitWorkspaceSelect'){try{await loadWorkspace(event.target.value);await refreshTeam()}catch(e){showTeamError(e.message)}return}
    const id=event.target.dataset.roleUser;if(id){try{await teamCall('change_role',{userId:id,role:event.target.value});await refreshTeam();window.orbitToast?.('Member role updated')}catch(e){showTeamError(e.message);await refreshTeam()}}
  }
  async function onTeamClick(event){
    if(event.target.id==='orbitTeamRefresh'){try{await refreshTeam()}catch(e){showTeamError(e.message)}return}
    const removeId=event.target.dataset.removeUser,cancelId=event.target.dataset.cancelInvite;
    if(removeId){const member=teamData?.members?.find(m=>m.user_id===removeId);if(!confirm('Remove '+(member?.name||'this member')+' from this workspace?'))return;try{await teamCall('remove_member',{userId:removeId});await refreshTeam();window.orbitToast?.('Member removed')}catch(e){showTeamError(e.message)}}
    if(cancelId){if(!confirm('Cancel this invitation?'))return;try{await teamCall('cancel_invite',{invitationId:cancelId});await refreshTeam();window.orbitToast?.('Invitation canceled')}catch(e){showTeamError(e.message)}}
  }

  async function start(){
    if(!cfg.url||!cfg.publishableKey){window.orbitToast?.('Demo mode: add Supabase settings to enable cloud accounts.');return}
    if(!window.supabase?.createClient){window.orbitToast?.('Supabase client did not load. Running in local demo mode.');return}
    client=window.supabase.createClient(cfg.url,cfg.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
    client.auth.onAuthStateChange((_event,session)=>{
      if(session)setTimeout(()=>activateSession(session),0);
      else{activeUser=null;activeRole=null;workspaceId=null;workspaces=[];handlingUser=null;localStorage.removeItem('orbitWorkspaceId');setAdminNavigation(null);document.getElementById('orbitSessionControl')?.remove();document.getElementById('orbitTeamButton')?.remove();closeTeamManager();document.body.classList.remove('orbit-authenticated');renderGate()}
    });
    renderGate();const {data,error}=await client.auth.getSession();if(error){renderGate(error.message);return}if(data.session)await activateSession(data.session);
  }
  window.orbitCloud={start,schedule,syncNow,openTeamManager,refreshTeam,loadWorkspace};
})();