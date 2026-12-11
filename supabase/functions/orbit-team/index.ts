import { withSupabase } from "npm:@supabase/server@1";

const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:cors});
const emailOf=(v:unknown)=>String(v||"").trim().toLowerCase();
const adminRole=(r:string)=>r==="owner"||r==="admin";
async function targetMembership(admin:any,workspaceId:string,userId:string){
  const {data,error}=await admin.from("orbit_workspace_members").select("workspace_id,user_id,role").eq("workspace_id",workspaceId).eq("user_id",userId).maybeSingle();
  if(error)throw error;return data;
}

const handler=withSupabase({auth:"user"},async(req:Request,ctx:any)=>{
  if(req.method!=="POST")return json({error:"Method not allowed."},405);
  const admin=ctx.supabaseAdmin;
  const user={id:String(ctx.userClaims?.id||""),email:String(ctx.userClaims?.email||"")};
  if(!user.id||!user.email)return json({error:"Your session is invalid or expired. Sign in again."},401);
  let body:any;try{body=await req.json()}catch{return json({error:"Invalid request body."},400)}
  const action=String(body.action||"list");
  async function membership(workspaceId:string){return await targetMembership(admin,workspaceId,user.id)}
  async function requireAdmin(workspaceId:string){
    const m=await membership(workspaceId);if(!m)throw new Error("You are not a member of this workspace.");
    if(!adminRole(m.role))throw new Error("Only workspace owners and admins can manage the team.");return m;
  }
  async function acceptPending(){
    const email=emailOf(user.email);
    const {data:pending,error}=await admin.from("orbit_workspace_invitations").select("id,workspace_id,role")
      .eq("email",email).is("accepted_at",null).is("canceled_at",null).gt("expires_at",new Date().toISOString()).order("created_at");
    if(error)throw error;let preferred="";
    for(const invite of pending||[]){
      const existing=await membership(invite.workspace_id);
      if(!existing){
        const {error:insertError}=await admin.from("orbit_workspace_members").insert({workspace_id:invite.workspace_id,user_id:user.id,role:invite.role});
        if(insertError&&!/duplicate/i.test(insertError.message))throw insertError;
      }
      const {error:acceptError}=await admin.from("orbit_workspace_invitations").update({accepted_at:new Date().toISOString()}).eq("id",invite.id).is("accepted_at",null);
      if(acceptError)throw acceptError;if(!preferred)preferred=invite.workspace_id;
    }
    const {data:mineRows,error:mineError}=await admin.from("orbit_workspace_members").select("workspace_id,role,created_at").eq("user_id",user.id).order("created_at");
    if(mineError)throw mineError;
    const mine:any[]=mineRows||[];
    if(!mine.length){
      const {data:w,error:wError}=await admin.from("orbit_workspaces").insert({name:"My Orbit workspace",created_by:user.id}).select("id").single();
      if(wError)throw wError;
      const {error:mError}=await admin.from("orbit_workspace_members").insert({workspace_id:w.id,user_id:user.id,role:"owner"});if(mError)throw mError;
      mine.push({workspace_id:w.id,role:"owner",created_at:new Date().toISOString()});preferred=w.id;
    }
    const ids=mine.map((m:any)=>m.workspace_id);
    const {data:workspaces,error:wError}=await admin.from("orbit_workspaces").select("id,name").in("id",ids);
    if(wError)throw wError;
    return {preferredWorkspaceId:preferred,workspaces:mine.map((m:any)=>({id:m.workspace_id,role:m.role,name:workspaces?.find((w:any)=>w.id===m.workspace_id)?.name||"Workspace"}))};
  }
  async function listWorkspace(workspaceId:string){
    const m=await membership(workspaceId);if(!m)throw new Error("You do not have access to that workspace.");
    const [w,ms,ivs]=await Promise.all([
      admin.from("orbit_workspaces").select("id,name,created_at").eq("id",workspaceId).single(),
      admin.from("orbit_workspace_members").select("workspace_id,user_id,role,created_at").eq("workspace_id",workspaceId).order("created_at"),
      adminRole(m.role)?admin.from("orbit_workspace_invitations").select("id,email,role,created_at,expires_at").eq("workspace_id",workspaceId).is("accepted_at",null).is("canceled_at",null).gt("expires_at",new Date().toISOString()).order("created_at",{ascending:false}):Promise.resolve({data:[],error:null})
    ]);
    if(w.error)throw w.error;if(ms.error)throw ms.error;if(ivs.error)throw ivs.error;
    const ids=(ms.data||[]).map((x:any)=>x.user_id);
    const {data:profiles,error:pe}=ids.length?await admin.from("orbit_workspace_profiles").select("user_id,email,full_name").in("user_id",ids):{data:[],error:null};
    if(pe)throw pe;const pm=new Map((profiles||[]).map((x:any)=>[x.user_id,x]));
    return {workspace:w.data,role:m.role,members:(ms.data||[]).map((x:any)=>{const p:any=pm.get(x.user_id)||{};return {...x,email:p.email||"",name:p.full_name||p.email||"Orbit member"}}),invitations:ivs.data||[]};
  }
  try{
    if(action==="bootstrap")return json({ok:true,...await acceptPending()});
    const workspaceId=String(body.workspaceId||"");if(!workspaceId)return json({error:"Choose a workspace first."},400);
    if(action==="list")return json({ok:true,...await listWorkspace(workspaceId)});
    if(action==="invite"){
      const actor=await requireAdmin(workspaceId),email=emailOf(body.email),role=String(body.role||"freelancer");
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return json({error:"Enter a valid email address."},400);
      if(!["admin","client","freelancer"].includes(role))return json({error:"Choose a valid role."},400);
      if(role==="admin"&&actor.role!=="owner")return json({error:"Only the owner can invite another admin."},403);
      if(email===emailOf(user.email))return json({error:"You are already in this workspace."},409);
      const {count,error:rateError}=await admin.from("orbit_workspace_invitations").select("id",{count:"exact",head:true}).eq("workspace_id",workspaceId).eq("invited_by",user.id).gte("created_at",new Date(Date.now()-600000).toISOString());
      if(rateError)throw rateError;if((count||0)>=10)return json({error:"Invite limit reached. Try again shortly."},429);
      const {data:profiles,error:profileError}=await admin.from("orbit_workspace_profiles").select("user_id").ilike("email",email);
      if(profileError)throw profileError;
      if(profiles?.length){const ids=profiles.map((p:any)=>p.user_id);const {data:members,error}=await admin.from("orbit_workspace_members").select("user_id").eq("workspace_id",workspaceId).in("user_id",ids);if(error)throw error;if(members?.length)return json({error:"That person is already in this workspace."},409);}
      await admin.from("orbit_workspace_invitations").update({canceled_at:new Date().toISOString()}).eq("workspace_id",workspaceId).eq("email",email).is("accepted_at",null).is("canceled_at",null).lte("expires_at",new Date().toISOString());
      const {data:pending,error:pendingError}=await admin.from("orbit_workspace_invitations").select("id").eq("workspace_id",workspaceId).eq("email",email).is("accepted_at",null).is("canceled_at",null).maybeSingle();
      if(pendingError)throw pendingError;if(pending)return json({error:"There is already a pending invitation for that email."},409);
      const {data:invite,error:insertError}=await admin.from("orbit_workspace_invitations").insert({workspace_id:workspaceId,email,role,invited_by:user.id}).select("id").single();
      if(insertError)throw insertError;
      const origin=req.headers.get("origin"),redirectTo=origin&&/^https?:\/\//i.test(origin)?origin.replace(/\/$/,"")+"/?orbit_invite=1":undefined;
      const {error:mailError}=await admin.auth.admin.inviteUserByEmail(email,{...(redirectTo?{redirectTo}:{}),data:{orbit_invitation:true}});
      if(mailError){
        if(/already registered|already exists|already been registered|user exists/i.test(mailError.message||""))
          return json({ok:true,delivery:"in_app",message:"This person already has an Orbit account. The invitation is saved and will appear when they refresh or sign in."});
        // Keep the invitation even when the provider is not configured or temporarily unavailable.
        // A new user can sign up with this exact email; bootstrap will accept the pending invite.
        // Existing users can accept it on their next sign-in or by pressing Refresh in Team.
        console.error("Invitation email delivery failed; keeping pending invitation:",mailError.message);
        return json({ok:true,delivery:"manual",message:"The invitation was saved, but the email could not be sent. Ask this person to create an Orbit account or sign in with this email, then refresh Team to accept it."},202);
      }
      return json({ok:true,delivery:"email",message:"Invitation email sent. It expires in 7 days."});
    }
    if(action==="cancel_invite"){
      await requireAdmin(workspaceId);const id=String(body.invitationId||"");
      const {error}=await admin.from("orbit_workspace_invitations").update({canceled_at:new Date().toISOString()}).eq("id",id).eq("workspace_id",workspaceId).is("accepted_at",null).is("canceled_at",null);
      if(error)throw error;return json({ok:true});
    }
    if(action==="change_role"){
      const actor=await requireAdmin(workspaceId),id=String(body.userId||""),role=String(body.role||"");
      if(!["admin","client","freelancer"].includes(role))return json({error:"Invalid role."},400);
      if(role==="admin"&&actor.role!=="owner")return json({error:"Only the owner can promote a teammate to admin."},403);
      const target=await targetMembership(admin,workspaceId,id);if(!target)return json({error:"Teammate not found."},404);
      if(target.role==="owner")return json({error:"The owner role cannot be changed here."},403);
      if(actor.role!=="owner"&&target.role==="admin")return json({error:"Only the owner can change another admin."},403);
      const {error}=await admin.from("orbit_workspace_members").update({role}).eq("workspace_id",workspaceId).eq("user_id",id);if(error)throw error;return json({ok:true});
    }
    if(action==="remove_member"){
      const actor=await requireAdmin(workspaceId),id=String(body.userId||""),target=await targetMembership(admin,workspaceId,id);
      if(!target)return json({error:"Teammate not found."},404);
      if(target.role==="owner")return json({error:"The workspace owner cannot be removed."},403);
      if(actor.role!=="owner"&&target.role==="admin")return json({error:"Only the owner can remove another admin."},403);
      if(id===user.id)return json({error:"Ask another workspace owner to remove your access."},403);
      const {error}=await admin.from("orbit_workspace_members").delete().eq("workspace_id",workspaceId).eq("user_id",id);if(error)throw error;return json({ok:true});
    }
    return json({error:"Unknown team action."},400);
  }catch(error){const message=error instanceof Error?error.message:"Team request failed.";console.error("Orbit team request failed:",message);const status=/not a member|do not have access|only workspace owners|only the owner|only an owner|only the workspace owner/i.test(message)?403:500;return json({error:message},status);}
});
Deno.serve(async(req:Request)=>req.method==="OPTIONS"?new Response("ok",{headers:cors}):handler(req));
