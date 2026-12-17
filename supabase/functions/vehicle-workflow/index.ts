import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { PDFDocument, StandardFonts, rgb } from "https://esm.sh/pdf-lib@1.17.1";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const frDate=(v:string)=>new Intl.DateTimeFormat("fr-FR",{timeZone:"Europe/Paris",dateStyle:"short"}).format(new Date(v));
const frTime=(v:string)=>new Intl.DateTimeFormat("fr-FR",{timeZone:"Europe/Paris",hour:"2-digit",minute:"2-digit"}).format(new Date(v));
function normalizeChannelName(value:string){return String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("fr-FR").replace(/[^a-z0-9]/g,"");}
async function resolveVehicleChannel(token:string,name:string,aliases:string[]=[],createIfMissing=false){
 const guildId=Deno.env.get("DISCORD_GUILD_ID");if(!guildId)throw new Error("Identifiant du serveur Discord absent.");
 const res=await fetch("https://discord.com/api/v10/guilds/"+guildId+"/channels",{headers:{Authorization:"Bot "+token}});
 if(!res.ok)throw new Error("Impossible de lire les salons Discord ("+res.status+").");
 const channels=await res.json(),wanted=new Set([name,...aliases].map(normalizeChannelName));
 const matches=(Array.isArray(channels)?channels:[]).filter((ch:any)=>wanted.has(normalizeChannelName(ch.name))&&ch.type===0);
 if(matches.length>1)throw new Error("Plusieurs salons Discord correspondent à "+[name,...aliases].map(n=>"#"+n).join(" / ")+". Vérifie les noms des salons.");
 if(matches.length===1)return String(matches[0].id);
 if(!createIfMissing)throw new Error("Salon Discord introuvable : "+[name,...aliases].map(n=>"#"+n).join(" / ")+".");
 const created=await fetch("https://discord.com/api/v10/guilds/"+guildId+"/channels",{method:"POST",headers:{Authorization:"Bot "+token,"Content-Type":"application/json"},body:JSON.stringify({name,type:0,topic:"LOX'CORSE MACHINE — "+name})});
 if(!created.ok)throw new Error("Le salon #"+name+" est absent et Discord n'a pas permis sa création ("+created.status+") : "+(await created.text()).slice(0,250));
 const channel=await created.json();return String(channel.id);
}
async function postDiscordFiles(token:string,channelId:string,content:string,files:{name:string;bytes:Uint8Array;type:string}[]){
 const form=new FormData();form.append("payload_json",JSON.stringify({content,allowed_mentions:{parse:[]}}));
 files.forEach((file,i)=>form.append("files["+i+"]",new Blob([file.bytes],{type:file.type}),file.name));
 const res=await fetch("https://discord.com/api/v10/channels/"+channelId+"/messages",{method:"POST",headers:{Authorization:"Bot "+token},body:form});
 if(!res.ok){const detail=await res.text();throw new Error("Envoi Discord impossible ("+res.status+") : "+detail.slice(0,300));}
 return await res.json();
}
function decodePhoto(value:string):Uint8Array{
 const raw=String(value||"");
 if(!raw||raw.length>8_000_000)throw new Error("Photo absente ou trop volumineuse.");
 return Uint8Array.from(atob(raw),ch=>ch.charCodeAt(0));
}
async function buildPdf(db:any,r:any,phase:string){
 const {data:blob,error}=await db.storage.from("vehicle-documents").download("template/fiche-controle.pdf");
 if(error||!blob)throw new Error("Modèle PDF absent : importe la fiche originale depuis l'administration.");
 const pdf=await PDFDocument.load(await blob.arrayBuffer()),page=pdf.getPages()[0],font=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
 const draw=(s:any,x:number,y:number,size=8,b=false,color=rgb(.08,.08,.08),maxWidth=210)=>{if(s!==null&&s!==undefined&&String(s)!=="")page.drawText(String(s).slice(0,160),{x,y,size,font:b?bold:font,color,maxWidth});};
 const fuelMark=(value:number,cx:number)=>{const v=Math.max(0,Math.min(1,Number(value)||0)),angle=Math.PI*(1-v),pivot={x:cx,y:603},tip={x:cx+22*Math.cos(angle),y:603+22*Math.sin(angle)};page.drawLine({start:pivot,end:tip,thickness:2.2,color:rgb(.9,.08,.1)});};
 const checklist=(values:any,cx:number)=>{const arr=Array.isArray(values)?values:[];const ys=[371,357,344,330,316];ys.forEach((y,i)=>{if(arr[i]===true)draw("X",cx-3,y,8,true);});};
 // Coordonnées recalées sur la maquette V2 validée (A4 : 595,2 × 841,68 pt).
 draw(r.contract_number,103,804,8.5,true);
 draw(r.customer_name,103,785,8.5,false);
 page.drawRectangle({x:480,y:729,width:90,height:30,color:rgb(1,1,1)});
 const {data:requestCode}=await db.from("vehicle_departure_requests").select("truck_number").eq("id",r.request_id).maybeSingle();
 const machineCode=String(r.truck_number||requestCode?.truck_number||"").trim();
 if(machineCode){page.drawRectangle({x:472,y:724,width:112,height:42,color:rgb(1,1,1)});draw(machineCode,480,737,17,true,rgb(.9,.08,.1),108);}
 const {data:departureOperator}=await db.from("profiles").select("display_name").eq("user_id",r.departure_by).maybeSingle();
 draw(r.registration,44,654,8.5,true);
 draw(frDate(r.departure_at),174,654,7);
 draw(frTime(r.departure_at),265,654,7);
 draw(r.departure_odometer,44,626,8.5,true);
 fuelMark(Number(r.departure_fuel),260);
 draw("VOIR PHOTOS",132,492,10,true);
 checklist(r.departure_checklist,468);
 if(r.departure_observation)draw(r.departure_observation,44,270,7,false,rgb(.08,.08,.08),500);
 draw(departureOperator?.display_name||"",50,184,8,true);
 if(r.departure_signature_data){try{const b64=String(r.departure_signature_data).split(",").pop();const sig=await pdf.embedPng(Uint8Array.from(atob(b64),c=>c.charCodeAt(0)));page.drawImage(sig,{x:183,y:187,width:53,height:25});}catch(e){console.warn("signature départ non intégrée",e);}}
 if(phase==="return"){
  draw(frDate(r.returned_at),431,654,7);
  draw(frTime(r.returned_at),494,654,7);
  draw(r.return_odometer,369,639,8.5,true);
  fuelMark(Number(r.return_fuel),509);
  checklist(r.return_checklist,522);
  if(r.return_observation)draw(r.return_observation,205,270,7,false,rgb(.08,.08,.08),180);
  const {data:returnOperator}=await db.from("profiles").select("display_name").eq("user_id",r.returned_by).maybeSingle();
  draw(returnOperator?.display_name||"",314,184,8,true);
  if(r.return_signature_data){try{const b64=String(r.return_signature_data).split(",").pop();const sig=await pdf.embedPng(Uint8Array.from(atob(b64),c=>c.charCodeAt(0)));page.drawImage(sig,{x:449,y:187,width:53,height:25});}catch(e){console.warn("signature retour non intégrée",e);}}
 }
 return new Uint8Array(await pdf.save());
}
async function attachPdf(db:any,r:any,phase:string,token:string){
 const bytes=await buildPdf(db,r,phase),path="records/"+r.id+"/"+(phase==="departure"?"depart.pdf":"retour.pdf");
 const {error}=await db.storage.from("vehicle-documents").upload(path,new Blob([bytes],{type:"application/pdf"}),{upsert:true,contentType:"application/pdf"});if(error)throw error;
 const channel=await resolveVehicleChannel(token,phase==="departure"?"départ-camions":"retour-camion",phase==="departure"?["départ-camion","depart-camions","depart-camion"]:["retour-camions"],true);
 await postDiscordFiles(token,channel,phase==="departure"?"📄 **Fiche de contrôle — départ camion** · "+r.truck_number:"📄 **Fiche de contrôle — retour camion** · "+r.truck_number,[{name:phase==="departure"?"fiche-camion-depart.pdf":"fiche-camion-retour.pdf",bytes,type:"application/pdf"}]);
 return path;
}
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});if(req.method!=="POST")return reply({error:"Méthode invalide."},405);
 const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,token=Deno.env.get("DISCORD_BOT_TOKEN")||"";
 const jwt=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");if(!jwt)return reply({error:"Connexion requise."},401);
 const auth=createClient(url,anon,{auth:{persistSession:false}}),{data:{user},error:ae}=await auth.auth.getUser(jwt);if(ae||!user)return reply({error:"Session invalide."},401);
 const db=createClient(url,service,{auth:{persistSession:false}}),{data:profile}=await db.from("profiles").select("user_id,role,agency_code,display_name").eq("user_id",user.id).maybeSingle();if(!profile)return reply({error:"Profil opérateur introuvable."},403);
 try{
  const b=await req.json(),action=String(b.action||"");
  if(action==="list"){
   const [p,o,k]=await Promise.all([db.from("vehicle_departure_requests").select("*").eq("status","pending").order("created_at"),db.from("vehicle_records").select("*").eq("status","open").order("departure_at",{ascending:false}),db.from("vehicle_records").select("truck_number,registration,departure_at").order("departure_at",{ascending:false})]);
   if(p.error)throw p.error;if(o.error)throw o.error;if(k.error)throw k.error;
   const known=new Map();for(const row of k.data||[]){const key=String(row.truck_number||"").trim().toLocaleLowerCase("fr-FR");if(key&&!known.has(key))known.set(key,row.registration);}
   const pending=(p.data||[]).map(row=>({...row,known_registration:known.get(String(row.truck_number||"").trim().toLocaleLowerCase("fr-FR"))||""}));
   return reply({success:true,pending,open:o.data||[]});
  }
  if(action==="find_open"){
   const truck=String(b.truck_number||"").trim();if(!truck)return reply({error:"Saisis le numéro du camion."},400);
   const {data:r,error}=await db.from("vehicle_records").select("*").eq("status","open").eq("truck_number",truck).maybeSingle();if(error)throw error;
   if(!r)return reply({success:false,error:"Aucun départ ouvert trouvé pour le camion "+truck+". Vérifie le numéro ou consulte le comptoir."});
   return reply({success:true,record:r});
  }
  if(action==="start"){
   const id=String(b.request_id||""),plate=String(b.registration||"").trim().toUpperCase(),odo=Number(b.departure_odometer),fuel=Number(b.departure_fuel);
   if(!id||!Number.isSafeInteger(odo)||odo<0||!Number.isFinite(fuel)||fuel<0||fuel>1)return reply({error:"Kilométrage ou carburant invalide."},400);
   const incomingPhotos=Array.isArray(b.photos)?b.photos:[];if(!incomingPhotos.length||incomingPhotos.length>10||incomingPhotos.some((p:any)=>typeof p!=="string")||incomingPhotos.reduce((n:number,p:string)=>n+p.length,0)>5_000_000)return reply({error:"Ajoute entre 1 et 10 photos, en réduisant leur taille si nécessaire."},400);
   const {data:q,error:qe}=await db.from("vehicle_departure_requests").select("*").eq("id",id).eq("status","pending").maybeSingle();if(qe)throw qe;if(!q)return reply({error:"Demande déjà prise ou annulée."},409);
   let reg=plate;if(!reg){const {data:last,error}=await db.from("vehicle_records").select("registration").ilike("truck_number",q.truck_number).order("departure_at",{ascending:false}).limit(1).maybeSingle();if(error)throw error;reg=last?.registration||"";}if(!reg)return reply({error:"L'immatriculation est obligatoire pour la première utilisation."},400);
   const {data:claimed,error:ce}=await db.from("vehicle_departure_requests").update({status:"started",started_at:new Date().toISOString(),started_by:user.id,updated_at:new Date().toISOString()}).eq("id",id).eq("status","pending").select("id").maybeSingle();if(ce)throw ce;if(!claimed)return reply({error:"Demande déjà prise par un autre technicien."},409);
   const {data:r,error:ie}=await db.from("vehicle_records").insert({request_id:id,contract_number:q.contract_number,customer_name:q.customer_name,truck_number:q.truck_number,registration:reg,departure_odometer:odo,departure_fuel:fuel,departure_observation:String(b.observation||"").slice(0,2000),departure_checklist:Array.isArray(b.departure_checklist)&&b.departure_checklist.length===5?b.departure_checklist.map((v:any)=>v===true):[false,false,false,false,false],departure_signature_data:b.signature||null,departure_by:user.id,discord_channel_id:null,discord_message_id:null}).select("*").single();
   if(ie){await db.from("vehicle_departure_requests").update({status:"pending",started_at:null,started_by:null}).eq("id",id);if(ie.code==="23505")return reply({error:"Un départ est déjà ouvert pour ce camion."},409);throw ie;}

   let photosStatus="error",photosMessage="Départ enregistré, mais le ticket photos n'a pas pu être envoyé.";
   try{
    const photos=incomingPhotos;
    
    const channel=await resolveVehicleChannel(token,"machine",["machines","camions"],true);
    const files=photos.map((photo:string,index:number)=>({name:"camion-"+r.truck_number.replace(/[^a-z0-9_-]/gi,"_")+"-"+(index+1)+".jpg",bytes:decodePhoto(photo),type:"image/jpeg"}));
    await postDiscordFiles(token,channel,"**"+r.truck_number+"**",files);photosStatus="sent";photosMessage="";
   }catch(e){console.error("Photos départ camion",e);photosMessage=e?.message||photosMessage;}
   let pdfStatus="error",pdfMessage="Départ enregistré, mais la fiche PDF n'a pas pu être envoyée.";try{const path=await attachPdf(db,r,"departure",token);await db.from("vehicle_records").update({departure_pdf_path:path}).eq("id",r.id);pdfStatus="sent";pdfMessage="";}catch(e){console.error("PDF départ camion",e);}

   return reply({success:true,record:r,pdf_status:pdfStatus,pdf_message:pdfMessage,photos_status:photosStatus,photos_message:photosMessage,incident_status:incidentStatus,incident_message:incidentMessage});
  }
  if(action==="return"){
   const id=String(b.record_id||""),odo=Number(b.return_odometer),fuel=Number(b.return_fuel),litres=Number(b.return_billable_liters||0),incident=!!b.incident,description=String(b.incident_description||"").trim().slice(0,3000),phone=String(b.incident_phone||"").trim(),zone=String(b.incident_zone||"").trim();
   if(!id||!Number.isSafeInteger(odo)||odo<0||!Number.isFinite(fuel)||fuel<0||fuel>1||!Number.isFinite(litres)||litres<0)return reply({error:"Valeurs de retour invalides."},400);
   const incomingPhotos=Array.isArray(b.photos)?b.photos:[];if(!incomingPhotos.length||incomingPhotos.length>10||incomingPhotos.some((p:any)=>typeof p!=="string")||incomingPhotos.reduce((n:number,p:string)=>n+p.length,0)>5_000_000)return reply({error:"Ajoute entre 1 et 10 photos du camion au retour."},400);
   if(incident&&(!description||phone.length<3||phone.length>40||!zone||zone.length>160))return reply({success:false,error:"Pour l'incident, téléphone valide, zone et description sont obligatoires."});
   const {data:current,error:currentError}=await db.from("vehicle_records").select("departure_odometer").eq("id",id).eq("status","open").maybeSingle();if(currentError)throw currentError;if(!current)return reply({error:"Départ ouvert introuvable ou retour déjà enregistré."},409);if(odo<Number(current.departure_odometer))return reply({error:"Le kilométrage de retour ne peut pas être inférieur au kilométrage de départ ("+current.departure_odometer+" km)."},400);
   const {data:r,error}=await db.from("vehicle_records").update({return_odometer:odo,return_fuel:fuel,return_billable_liters:litres,return_observation:String(b.observation||"").slice(0,2000),return_checklist:Array.isArray(b.return_checklist)&&b.return_checklist.length===5?b.return_checklist.map((v:any)=>v===true):[false,false,false,false,false],return_incident:incident,return_incident_description:description||null,return_signature_data:b.signature||null,returned_at:new Date().toISOString(),returned_by:user.id,status:"returned",updated_at:new Date().toISOString()}).eq("id",id).eq("status","open").select("*").maybeSingle();
   if(error)throw error;if(!r)return reply({error:"Départ ouvert introuvable ou retour déjà enregistré."},409);
   let photosStatus="error",photosMessage="Retour enregistré, mais les photos n'ont pas pu être envoyées.";
   try{const channel=await resolveVehicleChannel(token,"machine",["machines","camions"],true);const files=incomingPhotos.map((photo:string,index:number)=>({name:"camion-retour-"+r.truck_number.replace(/[^a-z0-9_-]/gi,"_")+"-"+(index+1)+".jpg",bytes:decodePhoto(photo),type:"image/jpeg"}));await postDiscordFiles(token,channel,"**"+r.truck_number+"**",files);photosStatus="sent";photosMessage="";}catch(e){console.error("Photos retour camion",e);photosMessage=e?.message||photosMessage;}
   let incidentStatus="not_requested",incidentMessage="";
    if(incident){
     try{
      const agencySuffix=profile.agency_code==="BIA"?"-bia":"";
      const channel=await resolveVehicleChannel(token,"incident"+agencySuffix,agencySuffix?[]:["incidents"],true);
      const files=incomingPhotos.map((photo:string,index:number)=>({name:"incident-camion-"+r.truck_number.replace(/[^a-z0-9_-]/gi,"_")+"-"+(index+1)+".jpg",bytes:decodePhoto(photo),type:"image/jpeg"}));
      const date=new Date(r.returned_at||Date.now()).toLocaleString("fr-FR",{timeZone:"Europe/Paris"});
      const content=["🚨 **INCIDENT CAMION — À TRAITER**","**Camion / code :** "+r.truck_number,"**Immatriculation :** "+r.registration,"**Agence :** "+(profile.agency_code||"AJA"),"**Opérateur :** "+(profile.display_name||"Opérateur"),"**Date :** "+date,"**Zone concernée :** "+zone,"**Contact client :** "+phone,"**Description :** "+description,"**Kilométrage au retour :** "+odo+" km","**Retour camion enregistré :** Oui"].join("\n");
      await postDiscordFiles(token,channel,content,files);incidentStatus="sent";
     }catch(e){incidentStatus="error";incidentMessage=e?.message||"Publication de l’incident impossible.";console.error("Incident retour camion Discord",e);}
    }
   let pdfStatus="error",pdfMessage="Retour enregistré, mais la fiche PDF finale n'a pas pu être jointe.";try{const path=await attachPdf(db,r,"return",token);await db.from("vehicle_records").update({final_pdf_path:path}).eq("id",r.id);pdfStatus="sent";pdfMessage="";}catch(e){console.error("PDF retour camion",e);}
   return reply({success:true,record:r,pdf_status:pdfStatus,pdf_message:pdfMessage,photos_status:photosStatus,photos_message:photosMessage});
  }
  return reply({error:"Action inconnue."},400);
 }catch(e){console.error("vehicle-workflow",e);return reply({error:e?.message||"Erreur serveur."},500);}
});