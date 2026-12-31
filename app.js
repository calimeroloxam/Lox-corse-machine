/* LOX'CORSE MACHINE V2 — interface multi-machines.
   Les écritures passent par l'Edge Function submit-operation-batch :
   aucun enregistrement partiel ne doit être effectué directement depuis le navigateur.
*/
const $ = id => document.getElementById(id);
const CONFIG_KEY = "loxcorse_supabase_config";
const DEVICE_KEY = "loxcorse_v2_device_id";
const CAMERA_READY_KEY = "loxcorse_camera_ready";
const INCIDENT_SEEN_PREFIX = "loxcorse_incidents_seen_";
let db=null, user=null, profile=null, device=null, kind="depart", movementCategory="location", forms=[], activeIndex=0, stream=null, pendingRequestId=null, selectedIncident=null;

const screens=["config","login","home","admin","operation","incidentAdd","incidentList","incidentDetail","vehicleDeparture","vehicleReturn"];
function show(name){screens.forEach(id=>$(id).classList.toggle("hidden",id!==name))}
function notify(message){$("toast").textContent=message;$("toast").classList.remove("hidden");setTimeout(()=>$("toast").classList.add("hidden"),3200)}
function escapeHtml(value){return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function getDeviceId(){let id=localStorage.getItem(DEVICE_KEY);if(!id){id=crypto.randomUUID();localStorage.setItem(DEVICE_KEY,id)}return id}
function config(){try{return JSON.parse(localStorage.getItem(CONFIG_KEY)||"null")}catch{return null}}
function stopCamera(){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}$("video").srcObject=null;$("capture").disabled=true}
async function boot(){
 let cfg=config();
 if(!cfg){show("config");return}
 if(!window.supabase){show("config");notify("La bibliothèque Supabase n'a pas chargé.");return}
 try{
  const configuredUrl=new URL(cfg.url);
  const cleanUrl=configuredUrl.origin;
  if(cfg.url!==cleanUrl){cfg.url=cleanUrl;localStorage.setItem(CONFIG_KEY,JSON.stringify(cfg));}
 }catch{show("config");notify("URL Supabase invalide. Vérifie la configuration.");return}
 db=window.supabase.createClient(cfg.url,cfg.key,{auth:{storage:window.localStorage,storageKey:"sb-hkudjkzhrhjgkuioasjr-auth-token",persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 const {data:{session},error:sessionError}=await db.auth.getSession();
 if(sessionError)throw new Error("Restauration de la session impossible : "+sessionError.message);
 if(!session){show("login");return}
 user=session.user;
 await enterHome();
}
$("saveConfig").addEventListener("click",async()=>{
 const status=$("configStatus"),url=$("sbUrl").value.trim(),key=$("sbKey").value.trim();
 status.textContent="Enregistrement de la configuration…";
 if(!/^https:\/\/.+\.supabase\.co$/.test(url)||!key){status.textContent="URL ou clé manquante/invalide.";return;}
 try{
  localStorage.setItem(CONFIG_KEY,JSON.stringify({url,key}));
  const saved=JSON.parse(localStorage.getItem(CONFIG_KEY)||"null");
  if(!saved||saved.url!==url||saved.key!==key) throw new Error("Le navigateur n’a pas conservé la configuration.");
  await boot();
  if(db) status.textContent="Connexion initialisée. Tu peux te connecter.";
 }catch(error){status.textContent="Erreur : "+(error&&error.message?error.message:"initialisation impossible");}
});

$("loginBtn").addEventListener("click",async()=>{
 const button=$("loginBtn"),message=$("loginError"),email=$("email").value.trim(),password=$("password").value;
 message.textContent="";
 if(!db){message.textContent="Connexion Supabase non initialisée. Recharge la page.";return;}
 if(!email||!password){message.textContent="Saisis ton adresse e-mail et ton mot de passe.";return;}
 button.disabled=true;button.textContent="Connexion en cours…";
 try{
  const loginIdentifier=email.toLowerCase();
  const loginEmail=loginIdentifier.endsWith("@operateurs.loxcorse.invalid")?loginIdentifier:loginIdentifier+"@operateurs.loxcorse.invalid";
  const {data,error}=await db.auth.signInWithPassword({email:loginEmail,password});
  if(error)throw error;
  user=data.user;await enterHome();
 }catch(error){
  message.textContent="Connexion impossible : "+(error&&error.message?error.message:"erreur inconnue");
 }finally{
  button.disabled=false;button.textContent="Se connecter";
 }
});
$("logout").addEventListener("click",async()=>{stopCamera();await db.auth.signOut();user=null;show("login")});
async function enterHome(){
 const {data:p,error:pe}=await db.from("profiles").select("user_id,display_name,role,email").eq("user_id",user.id).maybeSingle();
 if(pe)throw new Error("Lecture du profil impossible : "+pe.message);
 if(!p){show("home");$("operatorName").textContent="Profil V2 non configuré. Le responsable doit créer votre profil avant utilisation.";return}
 profile=p;
 const {error:claimError}=await db.functions.invoke("manage-operators",{body:{action:"claim_device",installation_id:getDeviceId(),label:/iPhone|iPad/i.test(navigator.userAgent)?"Téléphone Apple":/Android/i.test(navigator.userAgent)?"Téléphone Android":"Téléphone"}});
 if(claimError){device=null;show("home");$("operatorName").textContent="Connecté : "+profile.display_name+" · Attribution du téléphone impossible : "+(claimError.message||"réessaie ou contacte le responsable.");$("adminBtn").classList.toggle("hidden",profile.role!=="admin");$("historyPanel").classList.add("hidden");return;}
 const {data:d,error:de}=await db.from("devices").select("id,active,label").eq("installation_id",getDeviceId()).eq("assigned_user_id",user.id).maybeSingle();
 if(de)throw new Error("Vérification du téléphone impossible : "+de.message);
 if(!d||!d.active){device=null;show("home");$("operatorName").textContent="Connecté : "+profile.display_name+" · Téléphone non attribué. Identifiant : "+getDeviceId();$("adminBtn").classList.toggle("hidden",profile.role!=="admin");$("historyPanel").classList.add("hidden");return}
 device=d;
 const seenKey=INCIDENT_SEEN_PREFIX+user.id;
 if(!localStorage.getItem(seenKey))localStorage.setItem(seenKey,new Date().toISOString());
 updateIncidentBadge();
 $("operatorName").textContent="Connecté : "+profile.display_name; $("adminBtn").classList.toggle("hidden",profile.role!=="admin");
 show("home");$("historyPanel").classList.add("hidden");$("historyToggle").setAttribute("aria-expanded","false");
 db.functions.invoke("process-discord-jobs",{body:{}}).catch(()=>{});
 loadVehicleData().catch(()=>{});
}

let vehiclePending=[],vehicleOpen=[],vehicleRequestSelected=null,vehicleRecordSelected=null,vehiclePhotoStream=null,vehicleDeparturePhotos=[],vehicleReturnPhotoStream=null,vehicleReturnPhotos=[];

const WIDE_CAMERA_LABEL=/ultra.?wide|ultra.?grand|grand.?angle|wide.?angle|0[,.]5\s*x|0[,.]5x/i;
async function openRearCamera(mode="normal"){
 if(mode!=="wide")return await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
 const devices=await navigator.mediaDevices.enumerateDevices();
 const wideDevice=devices.find(d=>d.kind==="videoinput"&&WIDE_CAMERA_LABEL.test(d.label||""));
 if(wideDevice)return await navigator.mediaDevices.getUserMedia({video:{deviceId:{exact:wideDevice.deviceId}},audio:false});
 const fallback=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
 const track=fallback.getVideoTracks()[0],zoom=track.getCapabilities?.().zoom;
 if(zoom&&zoom.min<=0.5&&zoom.max>=0.5){
  try{await track.applyConstraints({advanced:[{zoom:0.5}]});return fallback;}
  catch(e){fallback.getTracks().forEach(t=>t.stop());throw new Error("Le mode 0,5× n’a pas pu être activé sur cet appareil.");}
 }
 fallback.getTracks().forEach(t=>t.stop());
 throw new Error("Le véritable objectif 0,5× n’est pas accessible depuis ce téléphone ou son navigateur.");
}
async function cameraHasWide(stream){
 const zoom=stream?.getVideoTracks?.()[0]?.getCapabilities?.().zoom;
 if(zoom&&zoom.min<=0.5&&zoom.max>=0.5)return true;
 try{return (await navigator.mediaDevices.enumerateDevices()).some(d=>d.kind==="videoinput"&&WIDE_CAMERA_LABEL.test(d.label||""));}
 catch{return false;}
}
function updateLensPicker(id,available,mode="normal"){
 const picker=$(id);if(!picker)return;
 picker.querySelectorAll("[data-lens]").forEach(b=>{b.classList.toggle("selected",b.dataset.lens===mode);b.disabled=b.dataset.lens==="wide"&&!available;});
 const help=picker.querySelector(".lens-help");if(help)help.textContent=available?"Objectif sélectionné pour les prochaines photos.":"Le 0,5× n’est pas proposé par ce téléphone ou son navigateur.";
}

function initSignaturePad(id){const canvas=$(id),ctx=canvas.getContext("2d");ctx.strokeStyle="#172d43";ctx.lineWidth=4;ctx.lineCap="round";ctx.lineJoin="round";let drawing=false;const point=e=>{const r=canvas.getBoundingClientRect();return {x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height}};canvas.addEventListener("pointerdown",e=>{drawing=true;canvas.setPointerCapture(e.pointerId);const p=point(e);ctx.beginPath();ctx.moveTo(p.x,p.y)});canvas.addEventListener("pointermove",e=>{if(!drawing)return;const p=point(e);ctx.lineTo(p.x,p.y);ctx.stroke()});const stop=()=>drawing=false;canvas.addEventListener("pointerup",stop);canvas.addEventListener("pointercancel",stop);return {clear(){ctx.clearRect(0,0,canvas.width,canvas.height)},value(){return canvas.toDataURL("image/png")}};}
const vehicleDeparturePad=initSignaturePad("vehicleDepartureSignature"),vehicleReturnPad=initSignaturePad("vehicleReturnSignature");
function readVehicleChecklist(phase){return Array.from({length:5},(_,i)=>$(phase==="departure"?"vehicleDepartureCheck"+i:"vehicleReturnCheck"+i).checked);}
document.querySelectorAll("[data-clear-signature]").forEach(b=>b.addEventListener("click",()=>({vehicleDepartureSignature:vehicleDeparturePad,vehicleReturnSignature:vehicleReturnPad}[b.dataset.clearSignature]).clear()));
async function vehicleCall(action,payload={}){const {data,error}=await db.functions.invoke("vehicle-workflow",{body:{action,...payload}});if(error)throw error;if(!data?.success)throw new Error(data?.error||"Action véhicule impossible.");return data;}
async function loadVehicleData(){
 if(!db||!user)return;
 try{
  const data=await vehicleCall("list");vehiclePending=data.pending||[];vehicleOpen=data.open||[];
  const badge=$("vehiclePendingBadge");badge.textContent=vehiclePending.length>99?"99+":String(vehiclePending.length);badge.classList.toggle("hidden",vehiclePending.length===0);
  renderVehicleLists();
 }catch(e){console.warn("Chargement véhicules",e);}
}
function renderVehicleLists(){
 const pending=$("vehiclePendingList");
 pending.innerHTML=vehiclePending.length?vehiclePending.map(r=>'<button class="history-item" data-vrequest="'+escapeHtml(r.id)+'"><strong>Camion '+escapeHtml(r.truck_number)+'</strong><p>Contrat '+escapeHtml(r.contract_number)+' · '+escapeHtml(r.customer_name)+'</p></button>').join(""):'<p class="muted">Aucun départ en attente.</p>';
 pending.querySelectorAll("[data-vrequest]").forEach(b=>b.addEventListener("click",()=>selectVehicleRequest(b.dataset.vrequest)));
}
function selectVehicleRequest(id){
 vehicleRequestSelected=vehiclePending.find(r=>r.id===id);if(!vehicleRequestSelected)return;
 $("vehicleStartTitle").textContent="Départ camion "+vehicleRequestSelected.truck_number;
 $("vehicleStartInfo").textContent="Contrat "+vehicleRequestSelected.contract_number+" · "+vehicleRequestSelected.customer_name;
 for(let i=0;i<5;i++)$("vehicleDepartureCheck"+i).checked=false;$("vehicleRegistration").value=vehicleRequestSelected.known_registration||"";$("vehicleDepartureOdo").value="";$("vehicleDepartureFuel").value="1";$("vehicleDepartureFuelLabel").textContent="Plein";$("vehicleDepartureObservation").value="";$("vehicleStartMessage").textContent="";
 $("vehicleStartForm").classList.add("hidden");$("vehicleStartPhotos").classList.remove("hidden");vehicleDeparturePhotos.forEach(p=>URL.revokeObjectURL(p.url));vehicleDeparturePhotos=[];$("vehiclePhotoList").innerHTML="";$("vehiclePhotoCount").textContent="Aucune photo";$("vehiclePhotoMessage").textContent="";startVehiclePhotoCamera(true);
}
function selectVehicleRecord(record){
 vehicleRecordSelected=record;if(!vehicleRecordSelected)return;
 for(let i=0;i<5;i++)$("vehicleReturnCheck"+i).checked=false;$("vehicleReturnInfo").textContent="Camion "+vehicleRecordSelected.truck_number+" · "+vehicleRecordSelected.registration+" · Départ "+new Date(vehicleRecordSelected.departure_at).toLocaleString("fr-FR");
 $("vehicleReturnOdo").value="";$("vehicleReturnFuel").value="1";$("vehicleReturnFuelLabel").textContent="Plein";$("vehicleBillableLiters").value="0";$("vehicleReturnObservation").value="";$("vehicleReturnIncident").checked=false;$("vehicleReturnIncidentDescription").value="";$("vehicleReturnIncidentPhone").value="";$("vehicleReturnIncidentZone").value="";$("vehicleReturnIncidentWrap").classList.add("hidden");$("vehicleReturnMessage").textContent="";
 $("vehicleReturnForm").classList.add("hidden");$("vehicleReturnPhotos").classList.remove("hidden");vehicleReturnPhotos.forEach(p=>URL.revokeObjectURL(p.url));vehicleReturnPhotos=[];$("vehicleReturnPhotoList").innerHTML="";$("vehicleReturnPhotoCount").textContent="Aucune photo";$("vehicleReturnPhotoMessage").textContent="";startVehicleReturnPhotoCamera(true);
}
function stopVehiclePhotoCamera(){if(vehiclePhotoStream){vehiclePhotoStream.getTracks().forEach(t=>t.stop());vehiclePhotoStream=null;}$("vehiclePhotoVideo").srcObject=null;$("vehiclePhotoCapture").disabled=true;$("vehiclePhotoStart").classList.remove("hidden");}
async function startVehiclePhotoCamera(automatic=false,mode="normal"){try{if(!navigator.mediaDevices?.getUserMedia)throw new Error("Caméra indisponible sur cet appareil.");if(vehiclePhotoStream)stopVehiclePhotoCamera();vehiclePhotoStream=await openRearCamera(mode);$("vehiclePhotoVideo").srcObject=vehiclePhotoStream;await $("vehiclePhotoVideo").play();$("vehiclePhotoCapture").disabled=false;$("vehiclePhotoStart").classList.add("hidden");$("vehiclePhotoMessage").textContent="";updateLensPicker("vehicleLensPicker",await cameraHasWide(vehiclePhotoStream),mode);}catch(e){$("vehiclePhotoMessage").textContent="Caméra : "+(e.message||"impossible d’ouvrir la caméra.");if(!automatic)notify("Caméra camion : "+(e.message||"indisponible"));}}
function renderVehiclePhotos(){ $("vehiclePhotoCount").textContent=vehicleDeparturePhotos.length+" photo(s) prise(s).";$("vehiclePhotoList").innerHTML=vehicleDeparturePhotos.map((p,i)=>'<div class="photo"><img src="'+p.url+'" alt="Photo camion '+(i+1)+'"><button type="button" data-vphoto-remove="'+i+'" aria-label="Supprimer la photo">×</button></div>').join("");$("vehiclePhotoList").querySelectorAll("[data-vphoto-remove]").forEach(b=>b.addEventListener("click",()=>{const p=vehicleDeparturePhotos.splice(Number(b.dataset.vphotoRemove),1)[0];URL.revokeObjectURL(p.url);renderVehiclePhotos();}));}
function stopVehicleReturnPhotoCamera(){if(vehicleReturnPhotoStream){vehicleReturnPhotoStream.getTracks().forEach(t=>t.stop());vehicleReturnPhotoStream=null;}$("vehicleReturnPhotoVideo").srcObject=null;$("vehicleReturnPhotoCapture").disabled=true;$("vehicleReturnPhotoStart").classList.remove("hidden");}
async function startVehicleReturnPhotoCamera(automatic=false,mode="normal"){try{if(!navigator.mediaDevices?.getUserMedia)throw new Error("Caméra indisponible sur cet appareil.");if(vehicleReturnPhotoStream)stopVehicleReturnPhotoCamera();vehicleReturnPhotoStream=await openRearCamera(mode);$("vehicleReturnPhotoVideo").srcObject=vehicleReturnPhotoStream;await $("vehicleReturnPhotoVideo").play();$("vehicleReturnPhotoCapture").disabled=false;$("vehicleReturnPhotoStart").classList.add("hidden");$("vehicleReturnPhotoMessage").textContent="";updateLensPicker("vehicleReturnLensPicker",await cameraHasWide(vehicleReturnPhotoStream),mode);}catch(e){$("vehicleReturnPhotoMessage").textContent="Caméra : "+(e.message||"impossible d’ouvrir la caméra.");if(!automatic)notify("Caméra retour camion : "+(e.message||"indisponible"));}}
function renderVehicleReturnPhotos(){$("vehicleReturnPhotoCount").textContent=vehicleReturnPhotos.length+" photo(s) prise(s).";$("vehicleReturnPhotoList").innerHTML=vehicleReturnPhotos.map((p,i)=>'<div class="photo"><img src="'+p.url+'" alt="Photo retour camion '+(i+1)+'"><button type="button" data-vreturn-photo-remove="'+i+'" aria-label="Supprimer la photo">×</button></div>').join("");$("vehicleReturnPhotoList").querySelectorAll("[data-vreturn-photo-remove]").forEach(b=>b.addEventListener("click",()=>{const p=vehicleReturnPhotos.splice(Number(b.dataset.vreturnPhotoRemove),1)[0];URL.revokeObjectURL(p.url);renderVehicleReturnPhotos();}));}
$("vehicleReturnPhotoStart").addEventListener("click",()=>startVehicleReturnPhotoCamera(false));
$("vehicleLensPicker").querySelectorAll("[data-lens]").forEach(b=>b.addEventListener("click",()=>startVehiclePhotoCamera(false,b.dataset.lens)));
$("vehicleReturnLensPicker").querySelectorAll("[data-lens]").forEach(b=>b.addEventListener("click",()=>startVehicleReturnPhotoCamera(false,b.dataset.lens)));
$("vehicleReturnPhotoCapture").addEventListener("click",()=>{const video=$("vehicleReturnPhotoVideo");if(!video.videoWidth)return;const canvas=document.createElement("canvas"),scale=Math.min(1,1440/video.videoWidth);canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);canvas.getContext("2d").drawImage(video,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>{if(!blob)return;vehicleReturnPhotos.push({blob,url:URL.createObjectURL(blob)});renderVehicleReturnPhotos();},"image/jpeg",.62);});
$("vehicleReturnPhotoContinue").addEventListener("click",()=>{if(!vehicleReturnPhotos.length){$("vehicleReturnPhotoMessage").textContent="Prends au moins une photo du camion.";return;}stopVehicleReturnPhotoCamera();$("vehicleReturnPhotos").classList.add("hidden");$("vehicleReturnForm").classList.remove("hidden");});
$("vehiclePhotoStart").addEventListener("click",()=>startVehiclePhotoCamera(false));
$("vehiclePhotoCapture").addEventListener("click",()=>{const video=$("vehiclePhotoVideo");if(!video.videoWidth)return;const canvas=document.createElement("canvas"),scale=Math.min(1,1440/video.videoWidth);canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);canvas.getContext("2d").drawImage(video,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>{if(!blob)return;vehicleDeparturePhotos.push({blob,url:URL.createObjectURL(blob)});renderVehiclePhotos();},"image/jpeg",.62);});
$("vehiclePhotoContinue").addEventListener("click",()=>{if(!vehicleDeparturePhotos.length){$("vehiclePhotoMessage").textContent="Prends au moins une photo du camion.";return;}stopVehiclePhotoCamera();$("vehicleStartPhotos").classList.add("hidden");$("vehicleStartForm").classList.remove("hidden");});
$("vehicleDepartBtn").addEventListener("click",async()=>{show("vehicleDeparture");$("vehicleStartForm").classList.add("hidden");await loadVehicleData();});
$("vehicleReturnBtn").addEventListener("click",async()=>{show("vehicleReturn");$("vehicleReturnForm").classList.add("hidden");$("vehicleReturnTruckNumber").value="";$("vehicleFindReturnMessage").textContent="";vehicleRecordSelected=null;await loadVehicleData();});
$("vehicleFindReturn").addEventListener("click",async()=>{const number=$("vehicleReturnTruckNumber").value.trim(),button=$("vehicleFindReturn"),message=$("vehicleFindReturnMessage");message.textContent="";$("vehicleReturnForm").classList.add("hidden");vehicleRecordSelected=null;if(!number){message.textContent="Saisis le numéro du camion.";return;}button.disabled=true;button.textContent="Recherche…";try{const result=await vehicleCall("find_open",{truck_number:number});selectVehicleRecord(result.record);}catch(e){message.textContent=e.message||"Aucun départ ouvert trouvé pour ce camion.";}finally{button.disabled=false;button.textContent="Rechercher le départ";}});
document.querySelectorAll(".vehicleHomeBack").forEach(b=>b.addEventListener("click",()=>{stopVehiclePhotoCamera();stopVehicleReturnPhotoCamera();show("home")}));
$("vehicleDepartureFuel").addEventListener("input",e=>{$("vehicleDepartureFuelLabel").textContent=Math.round(Number(e.target.value)*100)+" %";});
$("vehicleReturnFuel").addEventListener("input",e=>{$("vehicleReturnFuelLabel").textContent=Math.round(Number(e.target.value)*100)+" %";});
$("vehicleReturnIncident").addEventListener("change",e=>$("vehicleReturnIncidentWrap").classList.toggle("hidden",!e.target.checked));
$("vehicleStartSubmit").addEventListener("click",async()=>{
 const b=$("vehicleStartSubmit"),message=$("vehicleStartMessage");message.textContent="";
 try{if(!vehicleRequestSelected)throw new Error("Choisis une demande.");b.disabled=true;b.textContent="Enregistrement…";
 const photos=await Promise.all(vehicleDeparturePhotos.map(p=>blobToBase64(p.blob)));const result=await vehicleCall("start",{request_id:vehicleRequestSelected.id,photos,registration:$("vehicleRegistration").value,departure_odometer:$("vehicleDepartureOdo").value,departure_fuel:$("vehicleDepartureFuel").value,departure_checklist:readVehicleChecklist("departure"),observation:$("vehicleDepartureObservation").value,signature:vehicleDeparturePad.value()});
 notify((result.photos_status==="sent"?"Photos publiées dans #machine. ":"Photos non envoyées : "+(result.photos_message||"erreur")+". ")+(result.pdf_status==="sent"?"PDF envoyé dans #départ-camion.":(result.pdf_message||"PDF non envoyé.")));$("vehicleStartForm").classList.add("hidden");$("vehicleStartPhotos").classList.add("hidden");vehicleDeparturePhotos.forEach(p=>URL.revokeObjectURL(p.url));vehicleDeparturePhotos=[];await loadVehicleData();
 }catch(e){message.textContent=e.message||"Erreur.";}finally{b.disabled=false;b.textContent="Valider le départ";}
});
$("vehicleReturnSubmit").addEventListener("click",async()=>{
 const b=$("vehicleReturnSubmit"),message=$("vehicleReturnMessage");message.textContent="";
 try{if(!vehicleRecordSelected)throw new Error("Choisis un camion.");b.disabled=true;b.textContent="Enregistrement…";
 const result=await vehicleCall("return",{record_id:vehicleRecordSelected.id,photos:await Promise.all(vehicleReturnPhotos.map(p=>blobToBase64(p.blob))),return_odometer:$("vehicleReturnOdo").value,return_fuel:$("vehicleReturnFuel").value,return_checklist:readVehicleChecklist("return"),return_billable_liters:$("vehicleBillableLiters").value,observation:$("vehicleReturnObservation").value,incident:$("vehicleReturnIncident").checked,incident_description:$("vehicleReturnIncidentDescription").value,incident_phone:$("vehicleReturnIncidentPhone").value,incident_zone:$("vehicleReturnIncidentZone").value,signature:vehicleReturnPad.value()});
 notify((result.photos_status==="sent"?"Photos retour publiées dans #machine. ":"Photos retour non envoyées : "+(result.photos_message||"erreur")+". ")+(result.pdf_status==="sent"?"PDF envoyé dans #retour-camion.":(result.pdf_message||"PDF final non envoyé."))+(result.incident_status==="sent"?" Incident publié dans #incident.":(result.incident_status==="error"?" ⚠️ Retour enregistré, mais incident non publié : "+(result.incident_message||"erreur"):"")));$("vehicleReturnForm").classList.add("hidden");$("vehicleReturnPhotos").classList.add("hidden");vehicleReturnPhotos.forEach(p=>URL.revokeObjectURL(p.url));vehicleReturnPhotos=[];await loadVehicleData();
 }catch(e){message.textContent=e.message||"Erreur.";}finally{b.disabled=false;b.textContent="Valider le retour";}
});

$("refresh").addEventListener("click",loadHistory);
$("historyToggle").addEventListener("click",async()=>{const panel=$("historyPanel"),opening=panel.classList.contains("hidden");panel.classList.toggle("hidden",!opening);$("historyToggle").setAttribute("aria-expanded",String(opening));if(opening)await loadHistory();});

$("incidentToggle").addEventListener("click",()=>{const panel=$("incidentChoices"),opening=panel.classList.contains("hidden");panel.classList.toggle("hidden",!opening);$("incidentToggle").setAttribute("aria-expanded",String(opening));});
$("incidentAddBtn").addEventListener("click",()=>{$("incidentContact").value="";$("incidentMachine").value="";$("incidentZone").value="";$("incidentDescription").value="";$("incidentMessage").textContent="";show("incidentAdd");});
$("incidentConsultBtn").addEventListener("click",async()=>{show("incidentList");const loaded=await loadIncidentReports();if(loaded){localStorage.setItem(INCIDENT_SEEN_PREFIX+user.id,new Date().toISOString());updateIncidentBadge();}});
$("incidentAddBack").addEventListener("click",()=>show("home"));
$("incidentListBack").addEventListener("click",()=>show("home"));
$("incidentDetailBack").addEventListener("click",()=>show("incidentList"));
$("incidentRefresh").addEventListener("click",loadIncidentReports);
$("incidentSave").addEventListener("click",async()=>{
 const contact_phone=$("incidentContact").value.trim(),machine=$("incidentMachine").value.trim(),zone=$("incidentZone").value.trim(),description=$("incidentDescription").value.trim();
 const message=$("incidentMessage"),button=$("incidentSave");message.textContent="";
 if(contact_phone.length<3||contact_phone.length>40){message.textContent="Renseigne un numéro de téléphone valide.";return;}
 if(!machine||machine.length>120){message.textContent="Renseigne la machine (120 caractères maximum).";return;}
 if(!zone||zone.length>160){message.textContent="Renseigne la zone (160 caractères maximum).";return;}
 if(!description||description.length>4000){message.textContent="Décris l'incident (4 000 caractères maximum).";return;}
 button.disabled=true;button.textContent="Enregistrement…";
 try{
  const {error}=await db.from("incident_reports").insert({contact_phone,machine,zone,description,created_by:user.id});
  if(error)throw error;
  notify("Incident enregistré.");show("home");updateIncidentBadge();
 }catch(error){message.textContent="Enregistrement impossible : "+(error.message||"erreur inconnue");}
 finally{button.disabled=false;button.textContent="ENREGISTRER L'INCIDENT";}
});
async function loadIncidentReports(){
 const list=$("incidentReports");list.innerHTML='<p class="muted">Chargement des incidents…</p>';
 const {data,error}=await db.from("incident_reports").select("id,contact_phone,machine,zone,description,created_at,created_by,created_by_discord_name,profiles(display_name)").order("created_at",{ascending:false}).limit(200);
 if(error){list.innerHTML='<p class="error">Historique indisponible : '+escapeHtml(error.message)+'</p>';return false;}
 if(!data||!data.length){list.innerHTML='<p class="muted">Aucun incident enregistré.</p>';return;}
 list.innerHTML=data.map(item=>'<button type="button" class="history-item incident-entry" data-incident-id="'+escapeHtml(item.id)+'"><strong>'+escapeHtml(item.machine)+'</strong><p>'+escapeHtml(item.zone)+' · '+new Date(item.created_at).toLocaleString("fr-FR")+'</p><p>Contact : '+escapeHtml(item.contact_phone)+'</p></button>').join("");
 list.querySelectorAll("[data-incident-id]").forEach(button=>button.addEventListener("click",()=>openIncidentDetail(data.find(item=>item.id===button.dataset.incidentId))));
 return true;
}
async function updateIncidentBadge(){
 if(!db||!user||!$("incidentBadge"))return;
 const seenAt=localStorage.getItem(INCIDENT_SEEN_PREFIX+user.id);
 if(!seenAt)return;
 const {count,error}=await db.from("incident_reports").select("id",{count:"exact",head:true}).gt("created_at",seenAt);
 if(error)return;
 const badge=$("incidentBadge"),n=count||0;
 badge.textContent=n>99?"99+":String(n);
 badge.classList.toggle("hidden",n===0);
}
setInterval(()=>{if(!$("home").classList.contains("hidden"))updateIncidentBadge();},60000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&user&&$("home")&&!$("home").classList.contains("hidden"))updateIncidentBadge();});
function openIncidentDetail(item){
 if(!item)return;
 selectedIncident=item;
 const phoneDisplay=String(item.contact_phone??"");
 const phoneHref=phoneDisplay.replace(/[^\d+]/g,"").replace(/(?!^)\+/g,"");
 const phoneMarkup=/^\+?\d{6,15}$/.test(phoneHref)?'<a class="incident-phone-link" href="tel:'+phoneHref+'">'+escapeHtml(phoneDisplay)+'</a>':escapeHtml(phoneDisplay);
 $("incidentDetailContent").innerHTML='<div class="incident-detail-field"><span>Machine</span><strong>'+escapeHtml(item.machine)+'</strong></div><div class="incident-detail-field"><span>Contact client</span><strong>'+phoneMarkup+'</strong></div><div class="incident-detail-field"><span>Zone</span><strong>'+escapeHtml(item.zone)+'</strong></div><div class="incident-detail-field"><span>Incident</span><p>'+escapeHtml(item.description).replace(/\n/g,"<br>")+'</p></div><div class="incident-detail-field"><span>Signalé par</span><strong>'+escapeHtml(item.created_by_discord_name||item.profiles?.display_name||"Opérateur")+'</strong></div><div class="incident-detail-field"><span>Date et heure</span><strong>'+new Date(item.created_at).toLocaleString("fr-FR")+'</strong></div>';
 show("incidentDetail");
}

function updateHomeActionLabels(){
 const departLabel="Départ machine";
 const retourLabel="Retour machine";
 const departArrow="↗";
 const retourArrow="↙";
 const departButton=$("departBtn"),retourButton=$("retourBtn");
 if(departButton){const label=departButton.querySelector("b"),arrow=departButton.querySelector("span");if(label)label.textContent=departLabel;if(arrow)arrow.textContent=departArrow;}
 if(retourButton){const label=retourButton.querySelector("b"),arrow=retourButton.querySelector("span");if(label)label.textContent=retourLabel;if(arrow)arrow.textContent=retourArrow;}
}
function selectMovementCategory(button){
 if(!button)return;
 movementCategory=button.dataset.category||"location";
 document.querySelectorAll("[data-category]").forEach(option=>{
  const selected=option.dataset.category===movementCategory;
  option.classList.toggle("selected",selected);
  option.setAttribute("aria-pressed",String(selected));
 });
 updateHomeActionLabels();
}
document.addEventListener("click",event=>{
 const button=event.target.closest&&event.target.closest("[data-category]");
 if(button)selectMovementCategory(button);
},true);
updateHomeActionLabels();
async function loadHistory(){
 if(!db||!user)return;
 const {data,error}=await db.from("operations").select("id,type,movement_category,email_status,email_recipient,email_sent_at,email_last_error,created_at,comment,incident,machines(name)").order("created_at",{ascending:false}).limit(25);
 if(error){$("history").innerHTML='<p class="muted">Historique indisponible.</p>';return}
 const categoryLabel={location:"Location",inter_agence:"Inter Agence",continent:"Continent",transport:"Transport"};
  const emailLabel={not_requested:"E-mail non demandé",pending_approval:"E-mail en attente de validation Discord",processing:"E-mail en cours",sent:"E-mail envoyé",failed:"Échec e-mail"};
  $("history").innerHTML=(data||[]).length?(data||[]).map(o=>'<article class="history-item"><strong>'+escapeHtml(o.machines?.name||"Machine")+' · '+(o.movement_category==="transport"?(o.type==="depart"?"LIVRAISON":"REPRISE"):(o.type==="depart"?"DÉPART":(o.movement_category==="location"?"RÉCEPTION":"ARRIVÉE")))+'</strong><p>'+escapeHtml(categoryLabel[o.movement_category]||"Location")+' · '+new Date(o.created_at).toLocaleString("fr-FR")+(o.incident?" · INCIDENT":"")+'</p>'+(o.movement_category==="continent"?'<p>'+escapeHtml(emailLabel[o.email_status]||o.email_status)+' · '+escapeHtml(o.email_recipient||"")+(o.email_sent_at?' · '+new Date(o.email_sent_at).toLocaleString("fr-FR"):'')+(o.email_last_error?' · '+escapeHtml(o.email_last_error):'')+'</p>':'')+'</article>').join(""):'<p class="muted">Aucune opération enregistrée.</p>';
}
$("departBtn").addEventListener("click",()=>openGroup("depart"));
$("retourBtn").addEventListener("click",()=>openGroup("retour"));
$("back").addEventListener("click",()=>{stopCamera();show("home")});
$("addMachine").addEventListener("click",()=>{forms.push(newForm());activeIndex=forms.length-1;renderForms();showOperationStage("photos")});
$("photosContinue").addEventListener("click",()=>{
 const form=forms[activeIndex];
 if(!form?.photos?.length){$("opMessage").textContent="Prends au moins une photo avant de continuer.";return}
 $("opMessage").textContent="";renderForms();showOperationStage("info");
});
$("editPhotos").addEventListener("click",()=>showOperationStage("photos"));
function newForm(){return {machine:"",yes:false,comment:"",photos:[],contract:"",site:""}}
function showOperationStage(stage){
 const photos=stage==="photos";
 $("photosStep").classList.toggle("hidden",!photos);
 $("infoStep").classList.toggle("hidden",photos);
 if(photos){
  updateCameraTarget();updatePhotoCount();stopCamera();
  if(localStorage.getItem(CAMERA_READY_KEY)==="1")startCamera(true);
  else{$("cameraStart").classList.remove("hidden");$("capture").disabled=true}
 }else stopCamera();
}
function updatePhotoCount(){
 const count=forms[activeIndex]?.photos?.length||0;
 $("photoCount").textContent=count+" photo(s) prise(s) pour cette machine.";
}
function openGroup(type){if(!device){notify("Ce téléphone doit être attribué par le responsable avant utilisation.");return}pendingRequestId=null;kind=type;forms=[newForm()];activeIndex=0;const isArrival=type==="retour"&&movementCategory!=="location";$("opTitle").textContent=movementCategory==="transport"?(type==="depart"?"Départ transport":"Retour transport"):isArrival?"Arrivée":type==="depart"?"Départ":"Retour";$("continentEmailFields").classList.toggle("hidden",movementCategory!=="continent");$("transportFields").classList.toggle("hidden",movementCategory!=="transport");$("transportSite").value="";$("transportContract").value="";$("emailRecipient").value="";$("sendEmail").checked=false;$("opMessage").textContent="";renderForms();show("operation");showOperationStage("photos")}
function renderForms(){
 $("machineForms").innerHTML=forms.map((f,i)=>'<article class="machine-card" data-card="'+i+'"><div class="machine-head"><h2>Machine '+(i+1)+'</h2><div>'+ (i===activeIndex?'<span class="pill">Photos sélectionnées</span>':'<button class="link" data-select="'+i+'">Sélectionner</button>')+'</div></div><label>Numéro / nom de machine<input data-machine="'+i+'" value="'+escapeHtml(f.machine)+'" placeholder="Saisir le numéro de machine" autocomplete="off"></label>'+ (movementCategory==="location"?'<label>'+(kind==="depart"?"Information supplémentaire ?":"Incident ?")+'</label><div class="yesno"><label><input type="radio" name="yes-'+i+'" data-yes="false" '+(!f.yes?"checked":"")+'><span>NON</span></label><label><input type="radio" name="yes-'+i+'" data-yes="true" '+(f.yes?"checked":"")+'><span>OUI</span></label></div>'+(f.yes?'<label>Commentaire obligatoire<textarea data-comment="'+i+'" placeholder="Décris l’information ou l’incident">'+escapeHtml(f.comment)+'</textarea></label>':''):'')+'<div class="section-head"><strong class="muted">'+f.photos.length+' photo(s)</strong></div><div class="photo-row">'+f.photos.map((p,j)=>'<div class="photo"><img src="'+p.url+'" alt="Photo '+(j+1)+'"><button data-remove="'+i+':'+j+'" aria-label="Supprimer la photo">×</button></div>').join("")+'</div>'+(forms.length>1?'<button class="remove" data-delete="'+i+'">Supprimer cette machine</button>':'')+'</article>').join("");
 $("machineForms").querySelectorAll("[data-machine]").forEach(el=>el.addEventListener("input",()=>forms[+el.dataset.machine].machine=el.value));
 $("machineForms").querySelectorAll("[data-contract]").forEach(el=>el.addEventListener("input",()=>forms[+el.dataset.contract].contract=el.value));
 $("machineForms").querySelectorAll("[data-site]").forEach(el=>el.addEventListener("input",()=>forms[+el.dataset.site].site=el.value));
 $("machineForms").querySelectorAll("[data-yes]").forEach(el=>el.addEventListener("change",()=>{const i=+el.closest("[data-card]").dataset.card;forms[i].yes=el.dataset.yes==="true";renderForms()}));
 $("machineForms").querySelectorAll("[data-comment]").forEach(el=>el.addEventListener("input",()=>forms[+el.dataset.comment].comment=el.value));
 $("machineForms").querySelectorAll("[data-select]").forEach(el=>el.addEventListener("click",()=>{activeIndex=+el.dataset.select;renderForms();updateCameraTarget()}));
 $("machineForms").querySelectorAll("[data-delete]").forEach(el=>el.addEventListener("click",()=>{const i=+el.dataset.delete;forms[i].photos.forEach(p=>URL.revokeObjectURL(p.url));forms.splice(i,1);activeIndex=Math.max(0,Math.min(activeIndex,forms.length-1));renderForms();updateCameraTarget()}));
 $("machineForms").querySelectorAll("[data-remove]").forEach(el=>el.addEventListener("click",()=>{const [i,j]=el.dataset.remove.split(":").map(Number);URL.revokeObjectURL(forms[i].photos[j].url);forms[i].photos.splice(j,1);renderForms()}));
}
function updateCameraTarget(){$("cameraTarget").textContent="Machine "+(activeIndex+1)}
async function startCamera(automatic=false,mode="normal"){
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw new Error("Caméra indisponible sur cet appareil.");
  if(stream)stopCamera();
  stream=await openRearCamera(mode);
  $("video").srcObject=stream;await $("video").play();
  localStorage.setItem(CAMERA_READY_KEY,"1");
  $("cameraStart").classList.add("hidden");$("capture").disabled=false;
  updateLensPicker("machineLensPicker",await cameraHasWide(stream),mode);
 }catch(e){
  localStorage.removeItem(CAMERA_READY_KEY);
  $("cameraStart").classList.remove("hidden");$("capture").disabled=true;
  if(!automatic||e.name!=="NotAllowedError")notify("Caméra : "+e.message);
 }
}
$("cameraStart").addEventListener("click",()=>startCamera(false));
$("machineLensPicker").querySelectorAll("[data-lens]").forEach(b=>b.addEventListener("click",()=>startCamera(false,b.dataset.lens)));
$("capture").addEventListener("click",()=>{
 const video=$("video");if(!video.videoWidth){notify("Attends que la caméra soit prête.");return}
 const canvas=document.createElement("canvas"),scale=Math.min(1,1440/video.videoWidth);canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);canvas.getContext("2d").drawImage(video,0,0,canvas.width,canvas.height);
 canvas.toBlob(blob=>{if(!blob)return;forms[activeIndex].photos.push({blob,url:URL.createObjectURL(blob)});renderForms();updateCameraTarget();updatePhotoCount()},"image/jpeg",.62);
});
function validateGroup(){
 if(!forms.length)return "Ajoute au moins une machine.";
 if(movementCategory==="continent"&&$("sendEmail").checked&&!$("emailRecipient").value.trim())return "Renseigne l'adresse e-mail du destinataire.";
 if(movementCategory==="continent"&&$("sendEmail").checked&&!profile?.email)return "Adresse e-mail opérateur manquante : contacte le responsable.";
 if(movementCategory==="transport"){
  const site=$("transportSite").value.trim(),contract=$("transportContract").value.trim();
  if(!site)return "Renseigne le site / chantier.";
  if(site.length>200)return "Le site / chantier est trop long.";
  if(contract.length>100)return "Le numéro de contrat est trop long.";
 }
 const names=new Set();
 for(let i=0;i<forms.length;i++){
  const f=forms[i],name=f.machine.trim();
  if(!name)return "Renseigne le numéro de la machine "+(i+1)+".";
  if(movementCategory==="transport"&&name.length>60)return "Le numéro de machine Transport doit contenir 60 caractères maximum pour rester lisible dans Discord.";
  const key=name.toLocaleLowerCase("fr");
  if(names.has(key))return "La machine "+name+" est présente deux fois dans le groupe.";
  names.add(key);
  
  
  
  if(!f.photos.length)return "Ajoute au moins une photo pour la machine "+name+".";
  if(f.yes&&!f.comment.trim())return "Le commentaire est obligatoire pour "+name+".";
 }
 return "";
}
$("submitGroup").addEventListener("click",async()=>{
 const issue=validateGroup();if(issue){$("opMessage").textContent=issue;return}
 $("opMessage").textContent="Envoi sécurisé du groupe…";$("submitGroup").disabled=true;
 try{
  // L'Edge Function doit créer le lot, les opérations, les fichiers et les tâches
  // de notification de manière contrôlée et idempotente côté serveur.
  pendingRequestId ||= crypto.randomUUID();
  const emailRequested=movementCategory==="continent"&&$("sendEmail").checked;
  const payload={request_id:pendingRequestId,type:kind,movement_category:movementCategory,email_requested:emailRequested,email_recipient:emailRequested?$("emailRecipient").value.trim():null,device_id:device?.id,items:await Promise.all(forms.map(async f=>({machine_name:f.machine.trim(),flag:movementCategory==="location"&&f.yes,comment:movementCategory==="location"&&f.yes?f.comment.trim():null,transport_contract_number:movementCategory==="transport"?($("transportContract").value.trim()||null):null,transport_site:movementCategory==="transport"?$("transportSite").value.trim():null,photos:await Promise.all(f.photos.map(p=>blobToBase64(p.blob)))})))};
  const encodedSize=JSON.stringify(payload).length;if(encodedSize>5_000_000)throw new Error("Groupe trop volumineux. Réduis le nombre de photos puis réessaie.");
  const {data,error}=await db.functions.invoke("submit-operation-batch",{body:payload});
  if(error)throw error;
  if(!data?.success)throw new Error(data?.error||data?.message||"Le serveur n'a pas confirmé l'enregistrement.");
  let discordPublished=false;
  try{const sent=await db.functions.invoke("process-discord-jobs",{body:{}});const outcomes=sent.data?.results;discordPublished=!sent.error&&sent.data?.success===true&&Array.isArray(outcomes)&&outcomes.length>0&&outcomes.every(result=>result.status==="sent");}catch(_e){}
  forms.forEach(f=>f.photos.forEach(p=>URL.revokeObjectURL(p.url)));pendingRequestId=null;stopCamera();notify(discordPublished?"Groupe enregistré et publié sur Discord.":"Groupe enregistré dans Supabase ; publication Discord en attente.");show("home");$("historyPanel").classList.add("hidden");$("historyToggle").setAttribute("aria-expanded","false");
 }catch(e){$("opMessage").textContent="Enregistrement non confirmé : "+e.message;$("opMessage").textContent+=". Les photos restent dans ce formulaire ; tu peux réessayer."}
 finally{$("submitGroup").disabled=false}
});
function blobToBase64(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]);reader.onerror=reject;reader.readAsDataURL(blob)})}
if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).then(reg=>reg.update()).catch(()=>{}));
boot().catch(e=>{console.error(e);show("login");$("loginError").textContent=e.message});


$("uploadVehiclePdfTemplate").addEventListener("click",async()=>{
 const file=$("vehiclePdfTemplateFile").files?.[0],status=$("vehiclePdfTemplateStatus"),button=$("uploadVehiclePdfTemplate");status.textContent="";if(profile?.role!=="admin"){status.textContent="Accès réservé au responsable.";return;}if(!file||file.type!=="application/pdf"){status.textContent="Choisis la fiche originale au format PDF.";return;}if(file.size>15*1024*1024){status.textContent="Le PDF dépasse 15 Mo.";return;}button.disabled=true;button.textContent="Envoi…";try{const {error}=await db.storage.from("vehicle-documents").upload("template/fiche-controle.pdf",file,{upsert:true,contentType:"application/pdf"});if(error)throw error;status.textContent="Modèle PDF enregistré.";}catch(e){status.textContent="Enregistrement impossible : "+e.message;}finally{button.disabled=false;button.textContent="Enregistrer la fiche PDF originale";}
});
async function openAdmin(){
 if(profile.role!=="admin"){notify("Accès réservé au responsable.");return;}
 show("admin");
 $("operatorMessage").textContent="";
 await refreshOperators();
}
async function refreshOperators(){
 const {data,error}=await db.from("profiles").select("user_id,display_name,role,email,created_at").order("display_name");
 const list=$("operatorList");list.innerHTML="";
 if(error){list.textContent="Impossible de charger les utilisateurs : "+error.message;return;}
 (data||[]).forEach(p=>{
  const card=document.createElement("article");card.className="history-item";
  const title=document.createElement("strong");title.textContent=p.display_name;card.append(title);
  const role=document.createElement("p");role.textContent=p.role==="admin"?"Responsable":"Opérateur";card.append(role);
  const label=document.createElement("label");label.textContent="Adresse e-mail de copie";
  const input=document.createElement("input");input.type="email";input.value=p.email||"";input.placeholder="operateur@entreprise.fr";input.autocomplete="email";input.maxLength=254;
  label.append(input);card.append(label);
  const save=document.createElement("button");save.type="button";save.className="secondary";save.textContent="Enregistrer l’e-mail";
  save.addEventListener("click",async()=>{
   const email=input.value.trim();
   if(email&&(email.length>254||!email.includes("@"))){$("operatorMessage").textContent="Adresse e-mail invalide.";return;}
   save.disabled=true;save.textContent="Enregistrement…";
   try{
    const {data:result,error:invokeError}=await db.functions.invoke("manage-operators",{body:{action:"set_email",user_id:p.user_id,email}});
    if(invokeError)throw invokeError;
    if(!result?.success)throw new Error(result?.error||"Modification impossible.");
    $("operatorMessage").textContent="Adresse e-mail enregistrée pour "+p.display_name+".";
    if(p.user_id===user.id)profile.email=email;
    p.email=email;
   }catch(e){$("operatorMessage").textContent="Erreur : "+(e.message||"modification impossible");}
   finally{save.disabled=false;save.textContent="Enregistrer l’e-mail";}
  });
  card.append(save);
  const passwordLabel=document.createElement("label");passwordLabel.textContent="Nouveau mot de passe";
  const passwordInput=document.createElement("input");passwordInput.type="password";passwordInput.autocomplete="new-password";passwordInput.placeholder="10 caractères minimum";passwordInput.minLength=10;passwordInput.maxLength=128;
  passwordLabel.append(passwordInput);card.append(passwordLabel);
  const reset=document.createElement("button");reset.type="button";reset.className="secondary";reset.textContent="Réinitialiser le mot de passe";
  reset.addEventListener("click",async()=>{
   const password=passwordInput.value;
   if(password.length<10||password.length>128){$("operatorMessage").textContent="Le mot de passe doit contenir entre 10 et 128 caractères.";return;}
   if(!window.confirm("Confirmer le changement du mot de passe de "+p.display_name+" ?"))return;
   reset.disabled=true;reset.textContent="Modification…";
   try{
    const {data:result,error:invokeError}=await db.functions.invoke("manage-operators",{body:{action:"set_password",user_id:p.user_id,password}});
    if(invokeError)throw invokeError;
    if(!result?.success)throw new Error(result?.error||"Modification impossible.");
    passwordInput.value="";
    $("operatorMessage").textContent="Mot de passe modifié pour "+p.display_name+". Communique-lui ce nouveau mot de passe de façon sécurisée.";
   }catch(e){$("operatorMessage").textContent="Erreur : "+(e.message||"modification impossible");}
   finally{reset.disabled=false;reset.textContent="Réinitialiser le mot de passe";}
  });
  card.append(reset);list.append(card);
 });
 if(!data||!data.length)list.textContent="Aucun utilisateur.";
}
$("adminBtn").addEventListener("click",openAdmin);
$("adminBack").addEventListener("click",()=>show("home"));
$("createOperator").addEventListener("click",async()=>{
 if(profile.role!=="admin")return;
 const username=$("operatorUsername").value.trim().toLowerCase();
 const display_name=$("operatorDisplayName").value.trim();
 const password=$("operatorPassword").value;
 const email=$("operatorEmail").value.trim();
 const message=$("operatorMessage");message.textContent="";
 if(!/^[a-z0-9._-]{3,30}$/.test(username)){message.textContent="Identifiant invalide : 3 à 30 caractères (lettres, chiffres, point, tiret).";return;}
 if(!display_name){message.textContent="Saisis le nom de l’opérateur.";return;}
 if(email&&(email.length>254||!email.includes("@"))){message.textContent="Adresse e-mail invalide.";return;}
 if(password.length<10){message.textContent="Choisis un mot de passe d’au moins 10 caractères.";return;}
 const button=$("createOperator");button.disabled=true;button.textContent="Création…";
 try{
  const {data,error}=await db.functions.invoke("manage-operators",{body:{action:"create_user",username,display_name,password,email:email||null}});
  if(error)throw error;
  if(!data||!data.success)throw new Error(data?.error||"Création impossible.");
  message.textContent="Utilisateur créé : "+username+". Il pourra se connecter avec cet identifiant et ce mot de passe.";
  $("operatorUsername").value="";$("operatorDisplayName").value="";$("operatorPassword").value="";$("operatorEmail").value="";
  await refreshOperators();
 }catch(error){message.textContent="Erreur : "+(error.message||"création impossible");}
 finally{button.disabled=false;button.textContent="Créer utilisateur";}
});
