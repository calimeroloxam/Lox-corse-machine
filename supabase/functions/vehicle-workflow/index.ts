import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={ "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods":"POST, OPTIONS" };
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({error:"Méthode invalide."},405);
 const url=Deno.env.get("SUPABASE_URL")!, anon=Deno.env.get("SUPABASE_ANON_KEY")!, service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const jwt=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
 if(!jwt)return reply({error:"Connexion requise."},401);
 const auth=createClient(url,anon,{auth:{persistSession:false}});
 const {data:{user},error:authError}=await auth.auth.getUser(jwt);
 if(authError||!user)return reply({error:"Session invalide."},401);
 const db=createClient(url,service,{auth:{persistSession:false}});
 const {data:profile}=await db.from("profiles").select("user_id,display_name,role").eq("user_id",user.id).maybeSingle();
 if(!profile)return reply({error:"Profil opérateur introuvable."},403);
 try{
  const body=await req.json(); const action=String(body.action||"");
  if(action==="list"){
   const [pending,open]=await Promise.all([
    db.from("vehicle_departure_requests").select("*").eq("status","pending").order("created_at"),
    db.from("vehicle_records").select("*").eq("status","open").order("departure_at",{ascending:false})
   ]);
   if(pending.error)throw pending.error;if(open.error)throw open.error;
   return reply({success:true,pending:pending.data||[],open:open.data||[]});
  }
  if(action==="start"){
   const id=String(body.request_id||"");const registration=String(body.registration||"").trim().toUpperCase();
   const odometer=Number(body.departure_odometer);const fuel=Number(body.departure_fuel);
   if(!id||!Number.isSafeInteger(odometer)||odometer<0||!Number.isFinite(fuel)||fuel<0||fuel>1)return reply({error:"Kilométrage ou carburant invalide."},400);
   const {data:reqRow,error:reqErr}=await db.from("vehicle_departure_requests").select("*").eq("id",id).eq("status","pending").maybeSingle();
   if(reqErr)throw reqErr;if(!reqRow)return reply({error:"Cette demande n'est plus en attente."},409);
   let plate=registration;
   if(!plate){const {data:last,error}=await db.from("vehicle_records").select("registration").ilike("truck_number",reqRow.truck_number).order("departure_at",{ascending:false}).limit(1).maybeSingle();if(error)throw error;plate=last?.registration||"";}
   if(!plate)return reply({error:"Première utilisation de ce camion : l'immatriculation est obligatoire."},400);
   const {data:claimed,error:claimError}=await db.from("vehicle_departure_requests").update({status:"started",started_at:new Date().toISOString(),started_by:user.id,updated_at:new Date().toISOString()}).eq("id",id).eq("status","pending").select("*").maybeSingle();
   if(claimError)throw claimError;if(!claimed)return reply({error:"Cette demande vient d'être prise par un autre technicien."},409);
   const {data:record,error:insertError}=await db.from("vehicle_records").insert({request_id:id,contract_number:reqRow.contract_number,customer_name:reqRow.customer_name,truck_number:reqRow.truck_number,registration:plate,departure_odometer:odometer,departure_fuel:fuel,departure_observation:String(body.observation||"").slice(0,2000),departure_signature_data:body.signature||null,departure_by:user.id}).select("*").single();
   if(insertError){await db.from("vehicle_departure_requests").update({status:"pending",started_at:null,started_by:null}).eq("id",id);if(insertError.code==="23505")return reply({error:"Un départ est déjà ouvert pour ce numéro de camion."},409);throw insertError;}
   return reply({success:true,record});
  }
  if(action==="return"){
   const id=String(body.record_id||"");const odo=Number(body.return_odometer),fuel=Number(body.return_fuel),litres=Number(body.return_billable_liters||0);
   if(!id||!Number.isSafeInteger(odo)||odo<0||!Number.isFinite(fuel)||fuel<0||fuel>1||!Number.isFinite(litres)||litres<0)return reply({error:"Valeurs de retour invalides."},400);
   const patch={return_odometer:odo,return_fuel:fuel,return_billable_liters:litres,return_observation:String(body.observation||"").slice(0,2000),return_incident:!!body.incident,return_incident_description:String(body.incident_description||"").slice(0,3000),return_signature_data:body.signature||null,returned_at:new Date().toISOString(),returned_by:user.id,status:"returned",updated_at:new Date().toISOString()};
   const {data:record,error}=await db.from("vehicle_records").update(patch).eq("id",id).eq("status","open").select("*").maybeSingle();
   if(error)throw error;if(!record)return reply({error:"Aucun départ ouvert trouvé pour ce camion, ou retour déjà enregistré."},409);
   if(record.return_incident&&record.return_incident_description){
    const phone=String(body.incident_phone||"").trim(),zone=String(body.incident_zone||"").trim();
    if(!phone||!zone)return reply({error:"Pour enregistrer l'incident, le téléphone du contact et la zone sont obligatoires."},400);
    const {error:incidentError}=await db.from("incident_reports").insert({contact_phone:phone,machine:record.truck_number,zone,description:record.return_incident_description,created_by:user.id});
    if(incidentError)throw incidentError;
   }
   return reply({success:true,record});
  }
  return reply({error:"Action inconnue."},400);
 }catch(e){console.error("vehicle-workflow",e);return reply({error:e?.message||"Erreur serveur."},500);}
});