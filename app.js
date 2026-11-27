/* LOX'CORSE MACHINE - V1
   Frontend only. Supabase anon/publishable key is intended for browser use;
   protect data with the RLS policies in supabase/schema.sql. Never use service_role here.
*/
const $ = (id) => document.getElementById(id);
const CONFIG_KEY = "loxcorse_supabase_config";
let supabaseClient = null, currentUser = null, machines = [], operationType = "depart";
let cameraStream = null, photos = [], selectedMachine = null;

function show(id){ ["configScreen","loginScreen","homeScreen","operationScreen"].forEach(x=>$(x).classList.toggle("hidden",x!==id)); }
function toast(msg){ $("toast").textContent=msg; $("toast").classList.remove("hidden"); setTimeout(()=>$("toast").classList.add("hidden"),3200); }
function getConfig(){ try{return JSON.parse(localStorage.getItem(CONFIG_KEY)||"null")}catch{return null} }
function initClient(){
  const cfg=getConfig();
  if(!cfg){show("configScreen");return false}
  if(!window.supabase){show("configScreen");toast("Connexion technique indisponible.");return false}
  supabaseClient=window.supabase.createClient(cfg.url,cfg.key);
  return true;
}
async function boot(){
  if(!initClient())return;
  const {data:{session},error}=await supabaseClient.auth.getSession();
  if(error||!session){show("loginScreen");return}
  currentUser=session.user; $("logoutBtn").classList.remove("hidden"); await loadHome();
}
$("saveConfig").addEventListener("click",()=>{
  const url=$("supabaseUrl").value.trim(),key=$("supabaseKey").value.trim();
  if(!url.startsWith("https://")||!key){toast("Vérifie l'URL et la clé publique.");return}
  localStorage.setItem(CONFIG_KEY,JSON.stringify({url,key})); location.reload();
});
$("loginBtn").addEventListener("click",async()=>{
  $("loginMessage").textContent="Connexion…";
  const {data,error}=await supabaseClient.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});
  if(error){$("loginMessage").textContent=error.message;return}
  currentUser=data.user;$("logoutBtn").classList.remove("hidden");await loadHome();
});
$("logoutBtn").addEventListener("click",async()=>{await supabaseClient.auth.signOut();currentUser=null;stopCamera();$("logoutBtn").classList.add("hidden");show("loginScreen")});

async function loadHome(){
  show("homeScreen");
  const {data,error}=await supabaseClient.from("machines").select("id,name").order("name");
  if(error){toast("Impossible de charger les machines : "+error.message);return}
  machines=data||[];
  $("machineOptions").innerHTML=machines.map(m=>`<option value="${escapeHtml(m.name)}"></option>`).join("");
  await loadHistory();
}
function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
$("startDepart").addEventListener("click",()=>openOperation("depart"));
$("startRetour").addEventListener("click",()=>openOperation("retour"));
$("backHome").addEventListener("click",()=>{stopCamera();show("homeScreen");});
$("refreshHistory").addEventListener("click",loadHistory);
$("historySearch").addEventListener("input",loadHistory);
$("dateFrom").addEventListener("change",loadHistory);$("dateTo").addEventListener("change",loadHistory);

async function openOperation(type){
  operationType=type;photos=[];selectedMachine=null;
  $("machineSearch").value="";$("comment").value="";$("operationMessage").textContent="";
  document.querySelector('input[name="extraInfo"][value="no"]').checked=true;
  $("commentWrap").classList.add("hidden");$("photoPreview").innerHTML="";updatePhotoCount();
  $("operationTitle").textContent=type==="depart"?"Départ machine":"Retour machine";
  $("operationType").textContent=type==="depart"?"NOUVEAU DÉPART":"RETOUR MACHINE";
  $("departureInfo").classList.add("hidden");
  $("startCamera").textContent="Activer la caméra";$("takePhoto").disabled=true;
  show("operationScreen");
  stopCamera();
}
document.querySelectorAll('input[name="extraInfo"]').forEach(r=>r.addEventListener("change",()=>{
  $("commentWrap").classList.toggle("hidden",document.querySelector('input[name="extraInfo"]:checked').value!=="yes");
}));
$("machineSearch").addEventListener("change",checkMachine);
$("machineSearch").addEventListener("blur",checkMachine);
async function findOrCreateMachine(name){
  const clean=name.trim(); if(!clean)return null;
  let m=machines.find(x=>x.name.toLowerCase()===clean.toLowerCase());
  if(m)return m;
  const {data,error}=await supabaseClient.from("machines").insert({name:clean,created_by:currentUser.id}).select().single();
  if(error)throw error;
  machines.push(data);machines.sort((a,b)=>a.name.localeCompare(b.name));
  $("machineOptions").innerHTML=machines.map(x=>`<option value="${escapeHtml(x.name)}"></option>`).join("");
  return data;
}
async function checkMachine(){
  const name=$("machineSearch").value.trim();if(!name)return;
  try{
    selectedMachine=machines.find(x=>x.name.toLowerCase()===name.toLowerCase())||null;
    if(operationType==="retour"&&selectedMachine){
      const {data:deps,error}=await supabaseClient.from("operations").select("id,created_at").eq("machine_id",selectedMachine.id).eq("type","depart").order("created_at",{ascending:false}).limit(20);
      if(error)throw error;
      const {data:rets,error:re}=await supabaseClient.from("operations").select("linked_departure_id").eq("type","retour").not("linked_departure_id","is",null);
      if(re)throw re;
      const returned=new Set((rets||[]).map(x=>x.linked_departure_id));
      const open=(deps||[]).find(x=>!returned.has(x.id));
      if(open){$("departureInfo").textContent="Départ correspondant retrouvé : "+new Date(open.created_at).toLocaleString("fr-FR");$("departureInfo").classList.remove("hidden");$("departureInfo").dataset.departureId=open.id;}
      else{$("departureInfo").textContent="Aucun départ non clôturé trouvé pour cette machine. Le retour pourra être enregistré sans liaison."; $("departureInfo").classList.remove("hidden");delete $("departureInfo").dataset.departureId;}
    }
  }catch(e){toast(e.message)}
}
$("startCamera").addEventListener("click",startCamera);
async function startCamera(){
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw new Error("Caméra indisponible. Ouvre l'application avec une adresse HTTPS.");
    stopCamera();
    cameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
    $("cameraVideo").srcObject=cameraStream;await $("cameraVideo").play();
    $("takePhoto").disabled=false;$("startCamera").textContent="Caméra activée";
  }catch(e){toast("Accès caméra : "+e.message)}
}
function stopCamera(){if(cameraStream){cameraStream.getTracks().forEach(t=>t.stop());cameraStream=null}$("cameraVideo").srcObject=null}
$("takePhoto").addEventListener("click",()=>{
  const v=$("cameraVideo");if(!v.videoWidth){toast("Attends que la caméra soit prête.");return}
  const c=$("cameraCanvas"),max=1600,scale=Math.min(1,max/v.videoWidth);
  c.width=Math.round(v.videoWidth*scale);c.height=Math.round(v.videoHeight*scale);
  c.getContext("2d").drawImage(v,0,0,c.width,c.height);
  c.toBlob(blob=>{if(!blob)return;photos.push({blob,preview:URL.createObjectURL(blob)});renderPhotos()}, "image/jpeg",.78);
});
function renderPhotos(){
  $("photoPreview").innerHTML=photos.map((p,i)=>`<div class="photo-tile"><img src="${p.preview}" alt="Photo ${i+1}"><button type="button" data-remove="${i}">×</button></div>`).join("");
  $("photoPreview").querySelectorAll("[data-remove]").forEach(b=>b.addEventListener("click",()=>{const i=Number(b.dataset.remove);URL.revokeObjectURL(photos[i].preview);photos.splice(i,1);renderPhotos()}));
  updatePhotoCount();
}
function updatePhotoCount(){$("photoCount").textContent=photos.length+" photo"+(photos.length>1?"s":"");}
$("validateOperation").addEventListener("click",saveOperation);
async function saveOperation(){
  const name=$("machineSearch").value.trim();
  if(!name){toast("Saisis le nom de la machine.");return}
  if(photos.length===0){toast("Prends au moins une photo avant de valider.");return}
  const yes=document.querySelector('input[name="extraInfo"]:checked').value==="yes";
  const comment=yes?$("comment").value.trim():"";
  if(yes&&!comment){toast("Ajoute un commentaire pour préciser l'information.");return}
  const btn=$("validateOperation");btn.disabled=true;btn.textContent="ENREGISTREMENT…";
  try{
    const machine=await findOrCreateMachine(name);
    let linked=null;
    if(operationType==="retour"){await checkMachine();linked=$("departureInfo").dataset.departureId||null;}
    const {data:op,error}=await supabaseClient.from("operations").insert({
      machine_id:machine.id,type:operationType,info_yes:yes,comment:comment||null,
      linked_departure_id:linked,created_by:currentUser.id
    }).select().single();
    if(error)throw error;
    for(let i=0;i<photos.length;i++){
      const path=`${op.id}/${String(i+1).padStart(3,"0")}-${crypto.randomUUID()}.jpg`;
      const {error:upErr}=await supabaseClient.storage.from("machine-photos").upload(path,photos[i].blob,{contentType:"image/jpeg",upsert:false});
      if(upErr)throw upErr;
      const {error:dbErr}=await supabaseClient.from("operation_photos").insert({operation_id:op.id,storage_path:path,sort_order:i+1});
      if(dbErr)throw dbErr;
    }
    stopCamera();toast("Opération enregistrée avec "+photos.length+" photo(s).");await loadHome();
  }catch(e){$("operationMessage").textContent="Erreur : "+e.message;toast("L'enregistrement n'a pas abouti. Vérifie la connexion et réessaie.");}
  finally{btn.disabled=false;btn.textContent="VALIDER ET ENREGISTRER";}
}

async function loadHistory(){
  if(!supabaseClient||!currentUser)return;
  const search=$("historySearch").value.trim().toLowerCase(),from=$("dateFrom").value,to=$("dateTo").value;
  let q=supabaseClient.from("operations").select("id,type,created_at,info_yes,comment,machines(name),operation_photos(id)").order("created_at",{ascending:false}).limit(100);
  if(from)q=q.gte("created_at",new Date(from+"T00:00:00").toISOString());
  if(to)q=q.lte("created_at",new Date(to+"T23:59:59").toISOString());
  const {data,error}=await q;
  if(error){$("historyList").innerHTML=`<p class="muted">Erreur : ${escapeHtml(error.message)}</p>`;return}
  const rows=(data||[]).filter(x=>!search||(x.machines?.name||"").toLowerCase().includes(search));
  $("historyList").innerHTML=rows.length?rows.map(x=>`<article class="history-item">
    <div class="history-top"><strong>${escapeHtml(x.machines?.name||"Machine")}</strong><span class="pill">${x.type==="depart"?"DÉPART":"RETOUR"}</span></div>
    <p>${new Date(x.created_at).toLocaleString("fr-FR")} · ${(x.operation_photos||[]).length} photo(s)${x.info_yes?" · Information signalée":""}</p>
    ${x.comment?`<p>${escapeHtml(x.comment)}</p>`:""}
    <div class="history-buttons"><button class="secondary" data-pdf="${x.id}">Exporter PDF</button></div>
  </article>`).join(""):'<p class="muted">Aucune opération trouvée.</p>';
  $("historyList").querySelectorAll("[data-pdf]").forEach(b=>b.addEventListener("click",()=>exportPdf(b.dataset.pdf)));
}
async function exportPdf(id){
  try{
    toast("Préparation du PDF…");
    const {data:op,error}=await supabaseClient.from("operations").select("id,type,created_at,info_yes,comment,machines(name),operation_photos(storage_path,sort_order)").eq("id",id).single();
    if(error)throw error;
    const {jsPDF}=window.jspdf;const pdf=new jsPDF();let y=18;
    pdf.setFontSize(18);pdf.text("LOX'CORSE MACHINE",14,y);y+=10;
    pdf.setFontSize(14);pdf.text((op.type==="depart"?"DEPART":"RETOUR")+" - "+(op.machines?.name||"Machine"),14,y);y+=9;
    pdf.setFontSize(10);pdf.text("Date : "+new Date(op.created_at).toLocaleString("fr-FR"),14,y);y+=8;
    pdf.text("Information supplémentaire : "+(op.info_yes?"OUI":"NON"),14,y);y+=7;
    if(op.comment){const lines=pdf.splitTextToSize("Commentaire : "+op.comment,180);pdf.text(lines,14,y);y+=lines.length*5+4;}
    for(const p of (op.operation_photos||[]).sort((a,b)=>a.sort_order-b.sort_order)){
      const {data:blob,error:dlErr}=await supabaseClient.storage.from("machine-photos").download(p.storage_path);if(dlErr)throw dlErr;
      const dataUrl=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob)});
      if(y>245){pdf.addPage();y=18;}
      pdf.addImage(dataUrl,"JPEG",14,y,90,65,undefined,"FAST");y+=72;
    }
    pdf.save(`${(op.machines?.name||"machine").replace(/[^a-z0-9-_]/gi,"_")}_${op.type}_${new Date(op.created_at).toISOString().slice(0,10)}.pdf`);
  }catch(e){toast("Impossible de créer le PDF : "+e.message)}
}
if("serviceWorker" in navigator){window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}))}
boot();
