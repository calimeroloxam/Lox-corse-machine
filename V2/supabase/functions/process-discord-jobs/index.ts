import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ success: false, message: "Méthode non autorisée." }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const token = Deno.env.get("DISCORD_BOT_TOKEN");
  const guildId = Deno.env.get("DISCORD_GUILD_ID");
  if (!url || !anon || !service || !token || !guildId) return json({ success: false, message: "Configuration serveur incomplète." }, 500);

  const auth = req.headers.get("Authorization") || "";
  const jwt = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!jwt) return json({ success: false, message: "Connexion requise." }, 401);
  const authClient = createClient(url, anon, { auth: { persistSession: false } });
  const { data: userData, error: userError } = await authClient.auth.getUser(jwt);
  if (userError || !userData.user) return json({ success: false, message: "Session invalide." }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false } });
  const discordHeaders = { Authorization: "Bot " + token };
  try {
    const channelsResponse = await fetch("https://discord.com/api/v10/guilds/" + guildId + "/channels", { headers: discordHeaders });
    if (!channelsResponse.ok) throw new Error("Impossible de lire les salons Discord (" + channelsResponse.status + ").");
    const channels = await channelsResponse.json();
    const departChannel = channels.find((c: any) => c.type === 0 && c.name === "départ");
    const retourChannel = channels.find((c: any) => c.type === 0 && c.name === "retour");
    const incidentChannel = channels.find((c: any) => c.type === 0 && c.name === "incident");
    if (!departChannel || !retourChannel || !incidentChannel) throw new Error("Un des salons #départ, #retour ou #incident est introuvable.");

    const { data: jobs, error: jobsError } = await admin.from("notification_jobs")
      .select("id,operation_id,status,attempts,discord_message_id,operations!inner(created_by)")
      .eq("operations.created_by", userData.user.id)
      .in("status", ["pending", "failed"]).order("created_at", { ascending: true }).limit(10);
    if (jobsError) throw jobsError;

    const results = [];
    for (const job of jobs || []) {
      try {
      const { data: operation, error: opError } = await admin.from("operations")
        .select("id,type,created_at,comment,info_yes,incident,machine_id,created_by,machines(name)")
        .eq("id", job.operation_id).maybeSingle();
      if (opError || !operation) continue;

      const { data: profile } = await admin.from("profiles").select("display_name").eq("user_id", operation.created_by).maybeSingle();
      const { data: photos, error: photosError } = await admin.from("operation_photos")
        .select("storage_path,sort_order").eq("operation_id", operation.id).order("sort_order");
      if (photosError) {
        await failJob(admin, job.id, job.attempts, photosError.message);
        results.push({ operation_id: operation.id, status: "failed" });
        continue;
      }

      const files: Array<{ name: string; blob: Blob }> = [];
      for (let i = 0; i < (photos || []).length; i++) {
        const { data: blob, error } = await admin.storage.from("machine-photos").download(photos[i].storage_path);
        if (error || !blob) throw new Error("Téléchargement d'une photo impossible : " + (error?.message || "fichier absent"));
        files.push({ name: "photo-" + (i + 1) + ".jpg", blob });
      }

      const machineName = (operation as any).machines?.name || "Machine";
      const operator = profile?.display_name || "Opérateur";
      const date = new Date(operation.created_at).toLocaleString("fr-FR", { timeZone: "Europe/Paris" });
      const isReturn = operation.type === "retour";
      const content = [
        isReturn ? "↩️ **RETOUR MACHINE**" : "🚚 **DÉPART MACHINE**",
        "**Machine :** " + machineName,
        "**Opérateur :** " + operator,
        "**Date :** " + date,
        isReturn && operation.incident ? "**Incident :** OUI" : (!isReturn && operation.info_yes ? "**Information :** OUI" : ""),
        operation.comment ? "**Commentaire :** " + operation.comment : "",
      ].filter(Boolean).join("\n");

      if (!job.discord_message_id) {
        const channelId = isReturn ? retourChannel.id : departChannel.id;
        const posted = await sendDiscordMessage(channelId, content, files, job.id, token);
        await admin.from("notification_jobs").update({ discord_message_id: posted.id }).eq("id", job.id);
      }

      if (isReturn && operation.incident) {
        const { data: ticket, error: ticketError } = await admin.from("incident_tickets")
          .select("id,discord_message_id,discord_thread_id,status").eq("operation_id", operation.id).maybeSingle();
        if (ticketError || !ticket) throw new Error("Ticket incident introuvable pour " + machineName + ".");
        if (!ticket.discord_message_id) {
          const incidentContent = [
            "🚨 **INCIDENT MACHINE — À TRAITER**",
            "**Machine :** " + machineName,
            "**Opérateur :** " + operator,
            "**Date :** " + date,
            "**Description :** " + (operation.comment || "Non renseignée"),
            "Ticket : " + ticket.id,
          ].join("\n");
          const posted = await sendDiscordMessage(incidentChannel.id, incidentContent, files, ticket.id, token, [{
            type: 1, components: [{ type: 2, style: 3, label: "Marquer résolu", custom_id: "incident_resolve:" + ticket.id }]
          }]);
          await admin.from("incident_tickets").update({
            discord_channel_id: incidentChannel.id, discord_message_id: posted.id
          }).eq("id", ticket.id);
          ticket.discord_message_id = posted.id;
        }
        if (!ticket.discord_thread_id) {
          const threadResponse = await fetch("https://discord.com/api/v10/channels/" + incidentChannel.id + "/messages/" + ticket.discord_message_id + "/threads", {
            method: "POST",
            headers: { ...discordHeaders, "Content-Type": "application/json" },
            body: JSON.stringify({ name: ("Incident " + machineName).slice(0, 100), auto_archive_duration: 10080 }),
          });
          if (!threadResponse.ok) throw new Error("Création du fil incident impossible (" + threadResponse.status + ").");
          const thread = await threadResponse.json();
          await admin.from("incident_tickets").update({ discord_thread_id: thread.id }).eq("id", ticket.id);
        }
      }

      await admin.from("notification_jobs").update({ status: "sent", sent_at: new Date().toISOString(), last_error: null }).eq("id", job.id);
      results.push({ operation_id: operation.id, status: "sent" });
      } catch (jobError) {
        await failJob(admin, job.id, job.attempts, jobError instanceof Error ? jobError.message : "Erreur inconnue.");
        results.push({ operation_id: job.operation_id, status: "failed" });
      }
    }
    return json({ success: true, processed: results.length, results });
  } catch (error) {
    return json({ success: false, message: error instanceof Error ? error.message : "Erreur Discord." }, 502);
  }
});

async function sendDiscordMessage(channelId: string, content: string, files: Array<{name:string;blob:Blob}>, nonce: string, token: string, components?: unknown[]) {
  const form = new FormData();
  const attachments = files.map((f, i) => ({ id: i, filename: f.name }));
  form.append("payload_json", JSON.stringify({
    content, allowed_mentions: { parse: [] }, nonce: nonce.replace(/-/g, "").slice(0, 25),
    enforce_nonce: true, attachments, components: components || [],
  }));
  files.forEach((f, i) => form.append("files[" + i + "]", f.blob, f.name));
  const response = await fetch("https://discord.com/api/v10/channels/" + channelId + "/messages", {
    method: "POST", headers: { Authorization: "Bot " + token }, body: form,
  });
  if (!response.ok) throw new Error("Publication Discord impossible (" + response.status + ") : " + (await response.text()).slice(0, 300));
  return await response.json();
}
async function failJob(admin: any, id: string, attempts: number, message: string) {
  await admin.from("notification_jobs").update({ status: "failed", attempts: attempts + 1, last_error: message.slice(0, 1000) }).eq("id", id);
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
