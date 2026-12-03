/* LOX'CORSE MACHINE V2 — interface multi-machines.
   Les écritures passent par l'Edge Function submit-operation-batch :
   aucun enregistrement partiel ne doit être effectué directement depuis le navigateur.
*/
const $ = id => document.getElementById(id);
const CONFIG_KEY = "loxcorse_supabase_config";
const DEVICE_KEY = "loxcorse_v2_device_id";
let db=null, user=null, profile=null, device=null, kind="depart", movementCategory="location", forms=[], activeIndex=0, stream=null, pendingRequestId=null;

const screens=["config","login","home","admin","operation"];
function show(name){screens.forEach(id=>$(id).classList.toggle("hidden",id!==name))}
function notify(message){$("toast").textContent=message;$("toast").classList.remove("hidden");setTimeout(()=>$("toast").classList.add("hidden"),3200)}
function escapeHtml(value){return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function getDeviceId(){let id=localStorage.getItem(DEVICE_KEY);if(!id){id=crypto.randomUUID();localStorage.setItem(DEVICE_KEY,id)}return id}
function config(){try{return JSON.parse(localStorage.getItem(CONFIG_KEY)||"null")}catch{return null}}
function stopCamera(){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}$("video").srcObject=null;$("capture").disabled=true}
async function boot(){
 const cfg=config();
 if(!cfg){show("config");return}
 if(!window.supabase){show("config");notify("La bibliothèque Supabase n'a pas chargé.");return}
 db=window.supabase.createClient(cfg.url,cfg.key);
 const {data:{session}}=await db.auth.getSession();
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
  const {data,error}=await db.auth.signInWithPassword({email,password});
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
 const {data:p,error:pe}=await db.from("profiles").select("user_id,display_name,role").eq("user_id",user.id).maybeSingle();
 if(pe)throw new Error("Lecture du profil impossible : "+pe.message);
 if(!p){show("home");$("operatorName").textContent="Profil V2 non configuré. Le responsable doit créer votre profil avant utilisation.";return}
 profile=p;
 const {data:d,error:de}=await db.from("devices").select("id,active,label").eq("installation_id",getDeviceId()).eq("assigned_user_id",user.id).maybeSingle();
 if(de)throw new Error("Vérification du téléphone impossible : "+de.message);
 if(!d||!d.active){device=null;show("home");$("operatorName").textContent="Connecté : "+profile.display_name+" · Téléphone non attribué. Identifiant : "+getDeviceId();$("adminBtn").classList.toggle("hidden",profile.role!=="admin");$("historyPanel").classList.add("hidden");return}
 device=d;
 $("operatorName").textContent="Connecté : "+profile.display_name; $("adminBtn").classList.toggle("hidden",profile.role!=="admin");
 show("home");$("historyPanel").classList.add("hidden");$("historyToggle").setAttribute("aria-expanded","false");
 db.functions.invoke("process-discord-jobs",{body:{}}).catch(()=>{});
}
$("refresh").addEventListener("click",loadHistory);
$("historyToggle").addEventListener("click",async()=>{const panel=$("historyPanel"),opening=panel.classList.contains("hidden");panel.classList.toggle("hidden",!opening);$("historyToggle").setAttribute("aria-expanded",String(opening));if(opening)await loadHistory();});
function updateHomeActionLabels(){
 const nonLocation=movementCategory!=="location";
 const departLabel=nonLocation?"ARRIVER":"DÉPART";
 const retourLabel=nonLocation?"DÉPART":"RETOUR";
 const departArrow=nonLocation?"↙":"↗";
 const retourArrow=nonLocation?"↗":"↙";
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
 const categoryLabel={location:"Location",inter_agence:"Inter Agence",continent:"Continent"};
  const emailLabel={not_requested:"E-mail non demandé",pending_approval:"E-mail en attente de validation Discord",processing:"E-mail en cours",sent:"E-mail envoyé",failed:"Échec e-mail"};
  $("history").innerHTML=(data||[]).length?(data||[]).map(o=>'<article class="history-item"><strong>'+escapeHtml(o.machines?.name||"Machine")+' · '+(o.type==="depart"?"DÉPART":(o.movement_category==="location"?"RÉCEPTION":"ARRIVÉE"))+'</strong><p>'+escapeHtml(categoryLabel[o.movement_category]||"Location")+' · '+new Date(o.created_at).toLocaleString("fr-FR")+(o.incident?" · INCIDENT":"")+'</p>'+(o.movement_category==="continent"?'<p>'+escapeHtml(emailLabel[o.email_status]||o.email_status)+' · '+escapeHtml(o.email_recipient||"")+(o.email_sent_at?' · '+new Date(o.email_sent_at).toLocaleString("fr-FR"):'')+(o.email_last_error?' · '+escapeHtml(o.email_last_error):'')+'</p>':'')+'</article>').join(""):'<p class="muted">Aucune opération enregistrée.</p>';
}
$("departBtn").addEventListener("click",()=>openGroup(movementCategory==="location"?"depart":"retour"));
$("retourBtn").addEventListener("click",()=>openGroup(movementCategory==="location"?"retour":"depart"));
$("back").addEventListener("click",()=>{stopCamera();show("home")});
$("addMachine").addEventListener("click",()=>{forms.push(newForm());activeIndex=forms.length-1;renderForms();updateCameraTarget()});
function newForm(){return {machine:"",yes:false,comment:"",photos:[]}}
function openGroup(type){if(!device){notify("Ce téléphone doit être attribué par le responsable avant utilisation.");return}pendingRequestId=null;kind=type;forms=[newForm()];activeIndex=0;const categoryLabel={location:"LOCATION",inter_agence:"INTER AGENCE",continent:"CONTINENT"};const isArrival=type==="retour"&&movementCategory!=="location";$("opEyebrow").textContent=(isArrival?"NOUVELLE ARRIVÉE · ":type==="depart"?"NOUVEAU DÉPART · ":"NOUVELLE RÉCEPTION · ")+categoryLabel[movementCategory];$("opTitle").textContent=isArrival?"Arrivée de machines":type==="depart"?"Départ de machines":"Réception de machines";$("addMachine").querySelector("span").textContent=isArrival?"Ajouter une arrivée (autre machine)":type==="depart"?"Ajouter un départ machine":"Ajouter une réception (autre machine)";$("continentEmailFields").classList.toggle("hidden",movementCategory!=="continent");$("emailRecipient").value="";$("sendEmail").checked=false;$("opMessage").textContent="";renderForms();show("operation");stopCamera();startCamera()}
function renderForms(){
 $("machineForms").innerHTML=forms.map((f,i)=>'<article class="machine-card" data-card="'+i+'"><div class="machine-head"><h2>Machine '+(i+1)+'</h2><div>'+ (i===activeIndex?'<span class="pill">Photos pour cette machine</span>':'<button class="link" data-select="'+i+'">Choisir pour les photos</button>')+'</div></div><label>Numéro / nom de machine<input data-machine="'+i+'" value="'+escapeHtml(f.machine)+'" placeholder="Saisir le numéro de machine" autocomplete="off"></label>'+(movementCategory==="location"?'<label>'+(kind==="depart"?"Information supplémentaire ?":"Incident ?")+'</label><div class="yesno"><label><input type="radio" name="yes-'+i+'" data-yes="false" '+(!f.yes?"checked":"")+'><span>NON</span></label><label><input type="radio" name="yes-'+i+'" data-yes="true" '+(f.yes?"checked":"")+'><span>OUI</span></label></div>'+(f.yes?'<label>Commentaire obligatoire<textarea data-comment="'+i+'" placeholder="Décris l’information ou l’incident">'+escapeHtml(f.comment)+'</textarea></label>':''):'<p class="hint">Aucun avis d’incident pour les mouvements '+(movementCategory==="continent"?"Continent":"Inter Agence")+'.</p>')+'<div class="section-head"><strong class="muted">'+f.photos.length+' photo(s)</strong><button class="link" data-select="'+i+'">Photographier cette machine</button></div><div class="photo-row">'+f.photos.map((p,j)=>'<div class="photo"><img src="'+p.url+'" alt="Photo '+(j+1)+'"><button data-remove="'+i+':'+j+'" aria-label="Supprimer la photo">×</button></div>').join("")+'</div>'+(forms.length>1?'<button class="remove" data-delete="'+i+'">Supprimer cette machine</button>':'')+'</article>').join("");
 $("machineForms").querySelectorAll("[data-machine]").forEach(el=>el.addEventListener("input",()=>forms[+el.dataset.machine].machine=el.value));
 $("machineForms").querySelectorAll("[data-yes]").forEach(el=>el.addEventListener("change",()=>{const i=+el.closest("[data-card]").dataset.card;forms[i].yes=el.dataset.yes==="true";renderForms()}));
 $("machineForms").querySelectorAll("[data-comment]").forEach(el=>el.addEventListener("input",()=>forms[+el.dataset.comment].comment=el.value));
 $("machineForms").querySelectorAll("[data-select]").forEach(el=>el.addEventListener("click",()=>{activeIndex=+el.dataset.select;renderForms();updateCameraTarget()}));
 $("machineForms").querySelectorAll("[data-delete]").forEach(el=>el.addEventListener("click",()=>{const i=+el.dataset.delete;forms[i].photos.forEach(p=>URL.revokeObjectURL(p.url));forms.splice(i,1);activeIndex=Math.max(0,Math.min(activeIndex,forms.length-1));renderForms();updateCameraTarget()}));
 $("machineForms").querySelectorAll("[data-remove]").forEach(el=>el.addEventListener("click",()=>{const [i,j]=el.dataset.remove.split(":").map(Number);URL.revokeObjectURL(forms[i].photos[j].url);forms[i].photos.splice(j,1);renderForms()}));
}
function updateCameraTarget(){$("cameraTarget").textContent="Machine "+(activeIndex+1)}
$("cameraStart").addEventListener("click",async()=>{
 try{if(!navigator.mediaDevices?.getUserMedia)throw new Error("Caméra non disponible. Utilise une adresse HTTPS.");stopCamera();stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});$("video").srcObject=stream;await $("video").play();$("capture").disabled=false;$("cameraStart").textContent="Caméra activée"}
 catch(e){notify("Caméra : "+e.message)}
});
$("capture").addEventListener("click",()=>{
 const video=$("video");if(!video.videoWidth){notify("Attends que la caméra soit prête.");return}
 const canvas=document.createElement("canvas"),scale=Math.min(1,1440/video.videoWidth);canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);canvas.getContext("2d").drawImage(video,0,0,canvas.width,canvas.height);
 canvas.toBlob(blob=>{if(!blob)return;forms[activeIndex].photos.push({blob,url:URL.createObjectURL(blob)});renderForms();updateCameraTarget()},"image/jpeg",.62);
});
function validateGroup(){
 if(!forms.length)return "Ajoute au moins une machine.";
 if(movementCategory==="continent"&&$("sendEmail").checked&&!$("emailRecipient").value.trim())return "Renseigne l'adresse e-mail du destinataire.";
 const names=new Set();
 for(let i=0;i<forms.length;i++){
  const f=forms[i],name=f.machine.trim();
  if(!name)return "Renseigne le numéro de la machine "+(i+1)+".";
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
  const payload={request_id:pendingRequestId,type:kind,movement_category:movementCategory,email_requested:emailRequested,email_recipient:emailRequested?$("emailRecipient").value.trim():null,device_id:device?.id,items:await Promise.all(forms.map(async f=>({machine_name:f.machine.trim(),flag:movementCategory==="location"&&f.yes,comment:movementCategory==="location"&&f.yes?f.comment.trim():null,photos:await Promise.all(f.photos.map(p=>blobToBase64(p.blob)))})))};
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


async function openAdmin(){
 if(profile.role!=="admin"){notify("Accès réservé au responsable.");return;}
 show("admin");
 const {data:people,error}=await db.from("profiles").select("user_id,display_name,role").order("display_name");
 if(error){$("adminMessage").textContent=error.message;return;}
 const select=$("deviceUser");select.innerHTML="";
 const empty=document.createElement("option");empty.value="";empty.textContent="Choisir un collaborateur";select.append(empty);
 (people||[]).forEach(p=>{const o=document.createElement("option");o.value=p.user_id;o.textContent=p.display_name+" ("+p.role+")";select.append(o);});
 await refreshDevices();
}
async function refreshDevices(){
 const {data,error}=await db.from("devices").select("id,installation_id,assigned_user_id,label,active").order("created_at",{ascending:false});
 if(error){$("deviceList").textContent=error.message;return;}
 const {data:people}=await db.from("profiles").select("user_id,display_name");const names={};(people||[]).forEach(p=>names[p.user_id]=p.display_name);
 const list=$("deviceList");list.innerHTML="";
 (data||[]).forEach(d=>{const card=document.createElement("article");card.className="history-item";const title=document.createElement("strong");title.textContent=d.label||"Téléphone";card.append(title);const owner=document.createElement("p");owner.textContent=names[d.assigned_user_id]||"Non attribué";card.append(owner);const ident=document.createElement("p");ident.textContent=d.installation_id;card.append(ident);const state=document.createElement("p");state.textContent=d.active?"Actif":"Désactivé";card.append(state);const btn=document.createElement("button");btn.className="secondary";btn.textContent=d.active?"Désactiver":"Réactiver";btn.addEventListener("click",async()=>{const {error}=await db.from("devices").update({active:!d.active,deactivated_at:d.active?new Date().toISOString():null}).eq("id",d.id);if(error){notify(error.message);return;}await refreshDevices();});card.append(btn);list.append(card);});
 if(!data||!data.length)list.textContent="Aucun téléphone enregistré.";
}
$("adminBtn").addEventListener("click",openAdmin);
$("adminBack").addEventListener("click",()=>show("home"));
$("assignDevice").addEventListener("click",async()=>{
 if(profile.role!=="admin")return;
 const installation_id=$("installId").value.trim();const assigned_user_id=$("deviceUser").value;const label=$("deviceLabel").value.trim()||null;
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(installation_id)||!assigned_user_id){$("adminMessage").textContent="Identifiant ou collaborateur invalide.";return;}
 const {error}=await db.from("devices").upsert({installation_id,assigned_user_id,label,active:true,assigned_at:new Date().toISOString(),deactivated_at:null},{onConflict:"installation_id"});
 if(error){$("adminMessage").textContent=error.message;return;}
 $("adminMessage").textContent="Téléphone attribué.";$("installId").value="";$("deviceLabel").value="";await refreshDevices();
});

$("addProfile").addEventListener("click",async()=>{
 if(profile.role!=="admin")return;
 const user_id=$("profileUid").value.trim();const display_name=$("profileName").value.trim();
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(user_id)||!display_name){$("profileMessage").textContent="Identifiant ou nom invalide.";return;}
 const {error}=await db.from("profiles").upsert({user_id,display_name,role:"collaborateur"},{onConflict:"user_id"});
 if(error){$("profileMessage").textContent=error.message;return;}
 $("profileMessage").textContent="Profil collaborateur créé."; $("profileUid").value="";$("profileName").value="";
 await openAdmin();
});
