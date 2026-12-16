import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "Méthode non autorisée." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ success: false, error: "Configuration serveur incomplète." }, 500);

  const authorization = req.headers.get("Authorization") || "";
  const jwt = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!jwt) return json({ success: false, error: "Connexion requise." }, 401);

  const publicClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await publicClient.auth.getUser(jwt);
  if (authError || !authData.user) return json({ success: false, error: "Session invalide." }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const callerId = authData.user.id;
  const { data: callerProfile, error: callerError } = await admin
    .from("profiles").select("role,agency_code").eq("user_id", callerId).maybeSingle();
  if (callerError) return json({ success: false, error: "Vérification du responsable impossible." }, 500);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ success: false, error: "Requête invalide." }, 400); }

  if (body.action === "create_user") {
    if (callerProfile?.role !== "admin") return json({ success: false, error: "Accès réservé au responsable." }, 403);
    const username = String(body.username || "").trim().toLowerCase();
    const displayName = String(body.display_name || "").trim();
    const operatorEmail = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const agencyCode = String(body.agency_code || "AJA").toUpperCase();
    if (!["AJA","BIA"].includes(agencyCode)) return json({ success: false, error: "Agence invalide." }, 400);
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) return json({ success: false, error: "Identifiant invalide." }, 400);
    if (!displayName || displayName.length > 80) return json({ success: false, error: "Nom affiché invalide." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(operatorEmail) || operatorEmail.length > 254) return json({ success: false, error: "Adresse e-mail professionnelle invalide." }, 400);
    if (password.length < 10 || password.length > 128) return json({ success: false, error: "Le mot de passe doit contenir entre 10 et 128 caractères." }, 400);

    const email = username + "@operateurs.loxcorse.invalid";
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { username, display_name: displayName },
    });
    if (createError || !created.user) {
      const message = createError?.message || "Création du compte impossible.";
      const duplicate = /already|exists|registered/i.test(message);
      return json({ success: false, error: duplicate ? "Cet identifiant existe déjà." : message }, duplicate ? 409 : 400);
    }

    const { error: profileError } = await admin.from("profiles").insert({
      user_id: created.user.id,
      display_name: displayName,
      email: operatorEmail,
      role: "collaborateur",
      agency_code: agencyCode,
    });
    if (profileError) {
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ success: false, error: "Le compte a été annulé car son profil n'a pas pu être créé." }, 500);
    }
    return json({ success: true, username, display_name: displayName, agency_code: agencyCode });
  }

  if (body.action === "set_email") {
    if (callerProfile?.role !== "admin") return json({ success: false, error: "Accès réservé au responsable." }, 403);
    const targetId = String(body.user_id || "");
    const email = String(body.email || "").trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId)) return json({ success: false, error: "Profil opérateur invalide." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json({ success: false, error: "Adresse e-mail professionnelle invalide." }, 400);
    const { data: updated, error: updateError } = await admin.from("profiles").update({ email }).eq("user_id", targetId).select("user_id").maybeSingle();
    if (updateError || !updated) return json({ success: false, error: "Enregistrement de l’adresse e-mail impossible." }, 500);
    return json({ success: true });
  }

  if (body.action === "set_agency") {
    if (callerProfile?.role !== "admin") return json({ success: false, error: "Accès réservé au responsable général." }, 403);
    const targetId = String(body.user_id || "");
    const agencyCode = String(body.agency_code || "").toUpperCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId) || !["AJA","BIA"].includes(agencyCode)) return json({ success: false, error: "Profil ou agence invalide." }, 400);
    const { data: updated, error: updateError } = await admin.from("profiles").update({ agency_code: agencyCode }).eq("user_id", targetId).eq("role","collaborateur").select("user_id").maybeSingle();
    if (updateError || !updated) return json({ success: false, error: "Changement d'agence impossible." }, 500);
    return json({ success: true, agency_code: agencyCode });
  }

  if (body.action === "claim_device") {
    if (!callerProfile) return json({ success: false, error: "Aucun profil opérateur n'est associé à ce compte." }, 403);
    const installationId = String(body.installation_id || "");
    const label = String(body.label || "Téléphone").slice(0, 80);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(installationId)) {
      return json({ success: false, error: "Identifiant du téléphone invalide." }, 400);
    }

    const findDevice = () => admin.from("devices")
      .select("id,assigned_user_id,active").eq("installation_id", installationId).maybeSingle();
    let { data: device, error: lookupError } = await findDevice();
    if (lookupError) return json({ success: false, error: "Lecture de l'attribution du téléphone impossible." }, 500);

    if (!device) {
      const { error: insertError } = await admin.from("devices").insert({
        installation_id: installationId,
        assigned_user_id: callerId,
        label,
        active: true,
        assigned_at: new Date().toISOString(),
      });
      if (insertError) {
        // A simultaneous first login may have inserted this installation first.
        const reread = await findDevice();
        if (reread.error || !reread.data) return json({ success: false, error: "Attribution du téléphone impossible." }, 500);
        device = reread.data;
      } else {
        return json({ success: true, claimed: true });
      }
    }

    if (!device.active) return json({ success: false, error: "Ce téléphone a été désactivé. Contacte le responsable." }, 403);
    if (device.assigned_user_id && device.assigned_user_id !== callerId) {
      return json({ success: false, error: "Ce téléphone est déjà attribué à un autre utilisateur. Contacte le responsable." }, 409);
    }
    if (!device.assigned_user_id) {
      const { error: updateError } = await admin.from("devices").update({
        assigned_user_id: callerId,
        label,
        assigned_at: new Date().toISOString(),
        deactivated_at: null,
      }).eq("id", device.id).is("assigned_user_id", null);
      if (updateError) return json({ success: false, error: "Attribution du téléphone impossible." }, 500);
      const verify = await findDevice();
      if (verify.error || !verify.data || verify.data.assigned_user_id !== callerId) {
        return json({ success: false, error: "Ce téléphone vient d'être attribué à un autre utilisateur." }, 409);
      }
    }
    return json({ success: true, claimed: false });
  }

  return json({ success: false, error: "Action inconnue." }, 400);
});
