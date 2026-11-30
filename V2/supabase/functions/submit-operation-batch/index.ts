import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ success: false, message: "Méthode non autorisée." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ success: false, message: "Configuration serveur incomplète." }, 500);

  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!jwt) return json({ success: false, message: "Connexion requise." }, 401);

  const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
  const { data: authData, error: authError } = await authClient.auth.getUser(jwt);
  if (authError || !authData.user) return json({ success: false, message: "Session invalide." }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  let batchId: string | null = null;
  const uploadedPaths: string[] = [];
  try {
    const body = await req.json();
    if (!isUuid(body.request_id) || !isUuid(body.device_id)) throw new HttpError(400, "Identifiant de demande ou de téléphone invalide.");
    if (!["depart", "retour"].includes(body.type)) throw new HttpError(400, "Type d'opération invalide.");
    if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) throw new HttpError(400, "Le groupe doit contenir de 1 à 20 machines.");

    const totalBytes = JSON.stringify(body).length;
    if (totalBytes > 5_000_000) throw new HttpError(413, "Le groupe est trop volumineux. Réduis le nombre de photos.");

    const { data: existing } = await admin.from("operation_batches")
      .select("id,status").eq("request_id", body.request_id).maybeSingle();
    if (existing?.status === "saved") return json({ success: true, batch_id: existing.id, already_saved: true });
    if (existing) throw new HttpError(409, "Cette demande est déjà en cours. Attends quelques secondes puis réessaie.");

    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("display_name,role").eq("user_id", authData.user.id).maybeSingle();
    if (profileError || !profile) throw new HttpError(403, "Profil utilisateur V2 introuvable.");
    const { data: device, error: deviceError } = await admin.from("devices")
      .select("id,active,assigned_user_id").eq("id", body.device_id).maybeSingle();
    if (deviceError || !device || !device.active || device.assigned_user_id !== authData.user.id) {
      throw new HttpError(403, "Ce téléphone n'est pas actif et attribué à votre compte.");
    }

    const names = body.items.map((item: any) => String(item.machine_name || "").trim());
    if (names.some((name: string) => !name) || new Set(names.map((n: string) => n.toLocaleLowerCase("fr"))).size !== names.length) {
      throw new HttpError(400, "Chaque machine doit avoir un nom unique.");
    }
    const { data: machineRows, error: machineError } = await admin.from("machines")
      .select("id,name").in("name", names);
    if (machineError) throw new HttpError(500, "Lecture des machines impossible.");
    const machineByName = new Map((machineRows || []).map((m: any) => [m.name.toLocaleLowerCase("fr"), m]));
    for (let i = 0; i < body.items.length; i++) {
      const item = body.items[i];
      if (!machineByName.has(names[i].toLocaleLowerCase("fr"))) throw new HttpError(400, "Machine inconnue : " + names[i] + ".");
      if (!Array.isArray(item.photos) || item.photos.length < 1 || item.photos.length > 8) throw new HttpError(400, "Chaque machine doit avoir de 1 à 8 photos.");
      if (item.flag && !String(item.comment || "").trim()) throw new HttpError(400, "Le commentaire est obligatoire pour " + names[i] + ".");
      if (body.type === "retour") {
        const machine: any = machineByName.get(names[i].toLocaleLowerCase("fr"));
        const { data: departures, error: depError } = await admin.from("operations")
          .select("id").eq("machine_id", machine.id).eq("type", "depart").order("created_at", { ascending: false }).limit(50);
        if (depError) throw new HttpError(500, "Vérification du départ ouvert impossible.");
        const { data: returns, error: retError } = await admin.from("operations")
          .select("linked_departure_id").eq("machine_id", machine.id).eq("type", "retour").not("linked_departure_id", "is", null);
        if (retError) throw new HttpError(500, "Vérification des retours précédents impossible.");
        const closed = new Set((returns || []).map((r: any) => r.linked_departure_id));
        if (!(departures || []).some((d: any) => !closed.has(d.id))) throw new HttpError(400, "Aucun départ ouvert trouvé pour la machine " + names[i] + ".");
      }
      for (const photo of item.photos) {
        if (typeof photo !== "string" || photo.length < 20) throw new HttpError(400, "Photo invalide pour " + names[i] + ".");
      }
    }

    const { data: batch, error: batchError } = await admin.from("operation_batches").insert({
      request_id: body.request_id, type: body.type, created_by: authData.user.id, status: "processing",
    }).select("id").single();
    if (batchError) {
      if (batchError.code === "23505") throw new HttpError(409, "Cette demande a déjà été reçue. Réessaie dans quelques secondes.");
      throw new HttpError(500, "Création du groupe impossible : " + batchError.message);
    }
    batchId = batch.id;

    for (let i = 0; i < body.items.length; i++) {
      const item = body.items[i];
      const machine: any = machineByName.get(names[i].toLocaleLowerCase("fr"));
      let linkedDepartureId: string | null = null;
      if (body.type === "retour") {
        const { data: departures } = await admin.from("operations")
          .select("id").eq("machine_id", machine.id).eq("type", "depart").order("created_at", { ascending: false }).limit(50);
        const { data: returns } = await admin.from("operations")
          .select("linked_departure_id").eq("machine_id", machine.id).eq("type", "retour").not("linked_departure_id", "is", null);
        const closed = new Set((returns || []).map((r: any) => r.linked_departure_id));
        linkedDepartureId = (departures || []).find((d: any) => !closed.has(d.id))?.id || null;
        if (!linkedDepartureId) throw new HttpError(409, "Le départ de " + names[i] + " vient d'être clôturé. Recharge puis réessaie.");
      }

      const isIncident = body.type === "retour" && item.flag === true;
      const { data: operation, error: opError } = await admin.from("operations").insert({
        machine_id: machine.id, type: body.type, info_yes: body.type === "depart" && item.flag === true,
        incident: isIncident, comment: item.flag ? String(item.comment).trim() : null,
        linked_departure_id: linkedDepartureId, created_by: authData.user.id, batch_id: batchId,
      }).select("id").single();
      if (opError) throw new HttpError(500, "Création de l'opération impossible : " + opError.message);

      for (let j = 0; j < item.photos.length; j++) {
        const bytes = decodeBase64(item.photos[j]);
        if (bytes.byteLength > 5_000_000 || !isJpeg(bytes)) throw new HttpError(400, "Une photo est invalide ou trop volumineuse.");
        const path = operation.id + "/" + crypto.randomUUID() + ".jpg";
        const { error: uploadError } = await admin.storage.from("machine-photos").upload(path, bytes, {
          contentType: "image/jpeg", upsert: false,
        });
        if (uploadError) throw new HttpError(500, "Stockage d'une photo impossible : " + uploadError.message);
        uploadedPaths.push(path);
        const { error: photoError } = await admin.from("operation_photos").insert({
          operation_id: operation.id, storage_path: path, sort_order: j + 1,
        });
        if (photoError) throw new HttpError(500, "Enregistrement d'une photo impossible : " + photoError.message);
      }

      if (isIncident) {
        const { error: ticketError } = await admin.from("incident_tickets").insert({ operation_id: operation.id });
        if (ticketError) throw new HttpError(500, "Création du ticket incident impossible : " + ticketError.message);
      }
      const { error: jobError } = await admin.from("notification_jobs").insert({
        operation_id: operation.id, channel: "discord", status: "pending",
      });
      if (jobError) throw new HttpError(500, "Création de la tâche Discord impossible : " + jobError.message);
    }

    const { error: finishError } = await admin.from("operation_batches").update({ status: "saved" }).eq("id", batchId);
    if (finishError) throw new HttpError(500, "Finalisation du groupe impossible.");
    return json({ success: true, batch_id: batchId, operator: profile.display_name, discord_status: "pending" });
  } catch (error) {
    if (batchId) {
      await admin.from("operations").delete().eq("batch_id", batchId);
      if (uploadedPaths.length) await admin.storage.from("machine-photos").remove(uploadedPaths);
      await admin.from("operation_batches").delete().eq("id", batchId);
    }
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof Error ? error.message : "Erreur serveur inattendue.";
    return json({ success: false, message }, status);
  }
});

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}
function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
