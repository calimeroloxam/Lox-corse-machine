import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { PDFDocument, StandardFonts } from "https://esm.sh/pdf-lib@1.17.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-signature-ed25519, x-signature-timestamp",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  const publicKey = Deno.env.get("DISCORD_PUBLIC_KEY");
  const token = Deno.env.get("DISCORD_BOT_TOKEN");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const guildId = Deno.env.get("DISCORD_GUILD_ID");
  const allowedRoleIds = (Deno.env.get("DISCORD_RESOLVE_ROLE_IDS") || "").split(",").map((id) => id.trim()).filter(Boolean);
  if (!publicKey || !token || !serviceKey || !supabaseUrl || !guildId) return json({ error: "Configuration serveur incomplète." }, 500);

  const rawBody = await req.text();
  const signature = req.headers.get("x-signature-ed25519") || "";
  const timestamp = req.headers.get("x-signature-timestamp") || "";
  if (!await verifyDiscordRequest(publicKey, signature, timestamp, rawBody)) return json({ error: "Signature Discord invalide." }, 401);

  let interaction: any;
  try { interaction = JSON.parse(rawBody); } catch { return json({ error: "JSON invalide." }, 400); }
  if (interaction.type === 1) return json({ type: 1 });

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const actorId = String(interaction.member?.user?.id || interaction.user?.id || "");
  const memberRoles = interaction.member?.roles || [];
  const allowed = String(interaction.guild_id || "") === guildId &&
    (!allowedRoleIds.length || allowedRoleIds.some((roleId) => memberRoles.includes(roleId)));
  if (!allowed) return ephemeral("Action non autorisée sur ce serveur ou rôle insuffisant.");

  const customId = String(interaction.data?.custom_id || "");
  const parts = customId.split(":");
  const action = parts[0] || "";
  const id = parts[1] || "";

  if ((interaction.type === 3 && action === "vehicle_request_start") ||
      (interaction.type === 5 && action === "vehicle_request_submit")) {
    const channelResponse = await fetch("https://discord.com/api/v10/channels/" + interaction.channel_id, { headers: { Authorization: "Bot " + token } });
    if (!channelResponse.ok) return ephemeral("Impossible de vérifier le salon des départs camion.");
    const sourceChannel = await channelResponse.json();
    if (String(sourceChannel.guild_id || "") !== guildId || sourceChannel.name !== "départ-camions") return ephemeral("Utilise le salon #départ-camions.");
    if (interaction.type === 3) return json({ type: 9, data: {
      custom_id: "vehicle_request_submit", title: "Demande de départ camion",
      components: [
        { type: 1, components: [{ type: 4, custom_id: "contract_number", label: "Numéro de contrat", style: 1, min_length: 1, max_length: 100, required: true }] },
        { type: 1, components: [{ type: 4, custom_id: "customer_name", label: "Nom du client", style: 1, min_length: 1, max_length: 160, required: true }] },
        { type: 1, components: [{ type: 4, custom_id: "truck_number", label: "Numéro du camion", style: 1, min_length: 1, max_length: 80, required: true }] }
      ]
    }});
    const fields = readFields(interaction.data?.components);
    const contract = String(fields.contract_number || "").trim();
    const customer = String(fields.customer_name || "").trim();
    const truck = String(fields.truck_number || "").trim();
    if (!contract || !customer || !truck) return ephemeral("Les trois champs sont obligatoires.");
    const { data: request, error } = await admin.from("vehicle_departure_requests").insert({
      contract_number: contract, customer_name: customer, truck_number: truck, status: "pending",
      created_by_discord_id: actorId, created_by_discord_name: String(interaction.member?.user?.global_name || interaction.member?.user?.username || interaction.user?.username || "Discord"),
      discord_channel_id: interaction.channel_id
    }).select("*").single();
    if (error || !request) { console.error("vehicle request insert", error); return ephemeral("Impossible d'enregistrer la demande. Préviens le responsable."); }
    const messageResponse = await fetch("https://discord.com/api/v10/channels/" + interaction.channel_id + "/messages", {
      method: "POST", headers: { Authorization: "Bot " + token, "Content-Type": "application/json" },
      body: JSON.stringify({
        content: "🚚 **Demande de départ camion**\n**Camion :** " + truck + "\n**Contrat :** " + contract + "\n**Client :** " + customer + "\n**Statut :** En attente dans l'application.",
        allowed_mentions: { parse: [] },
        components: [{ type: 1, components: [
          { type: 2, style: 4, label: "Annuler le départ", custom_id: "vehicle_request_cancel:" + request.id },
          { type: 2, style: 2, label: "Modifier le camion", custom_id: "vehicle_request_edit:" + request.id }
        ] }]
      })
    });
    if (messageResponse.ok) {
      const msg = await messageResponse.json();
      await admin.from("vehicle_departure_requests").update({ discord_message_id: msg.id }).eq("id", request.id);
    }
    return ephemeral("Demande de départ créée. Elle est visible dans l'application des techniciens.");
  }
  if ((interaction.type === 3 && action === "vehicle_request_edit" && isUuid(id)) ||
      (interaction.type === 5 && action === "vehicle_request_edit_submit" && isUuid(id))) {
    const { data: request, error } = await admin.from("vehicle_departure_requests").select("id,status,truck_number,discord_channel_id,discord_message_id").eq("id", id).maybeSingle();
    if (error || !request || request.status !== "pending") return ephemeral("Cette demande n'est plus modifiable.");
    if (interaction.type === 3) return json({ type: 9, data: { custom_id: "vehicle_request_edit_submit:" + id, title: "Modifier le numéro camion", components: [
      { type: 1, components: [{ type: 4, custom_id: "truck_number", label: "Nouveau numéro de camion", style: 1, min_length: 1, max_length: 80, required: true, value: request.truck_number }] }
    ] } });
    const fields = readFields(interaction.data?.components);
    const truck = String(fields.truck_number || "").trim();
    if (!truck) return ephemeral("Saisis le numéro de camion.");
    const { error: updateError } = await admin.from("vehicle_departure_requests").update({ truck_number: truck, updated_at: new Date().toISOString() }).eq("id", id).eq("status", "pending");
    if (updateError) return ephemeral("Modification impossible.");
    if (request.discord_channel_id && request.discord_message_id) await fetch("https://discord.com/api/v10/channels/" + request.discord_channel_id + "/messages/" + request.discord_message_id, {
      method: "PATCH", headers: { Authorization: "Bot " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ content: "🚚 **Demande de départ camion**\\n**Camion :** " + truck + "\\nNuméro modifié par le comptoir. La demande reste en attente.", allowed_mentions: { parse: [] } })
    });
    return ephemeral("Numéro de camion modifié.");
  }
  if (interaction.type === 3 && action === "vehicle_request_cancel" && isUuid(id)) {
    const { data: cancelled, error } = await admin.from("vehicle_departure_requests").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "pending").select("id").maybeSingle();
    if (error) return ephemeral("Annulation impossible.");
    if (!cancelled) return ephemeral("Cette demande n'est plus en attente.");
    return ephemeral("Demande de départ annulée. La trace est conservée.");
  }
  if ((interaction.type === 3 && action === "incident_register_start") ||
      (interaction.type === 5 && action === "incident_register_submit")) {
    const channelResponse = await fetch("https://discord.com/api/v10/channels/" + interaction.channel_id, {
      headers: { Authorization: "Bot " + token },
    });
    if (!channelResponse.ok) return ephemeral("Impossible de vérifier le salon de dépannage.");
    const sourceChannel = await channelResponse.json();
    if (String(sourceChannel.guild_id || "") !== guildId || sourceChannel.name !== "dépannage") {
      return ephemeral("Ce formulaire doit être utilisé dans le salon #dépannage.");
    }
    if (interaction.type === 3) {
      return json({ type: 9, data: {
        custom_id: "incident_register_submit",
        title: "Créer un dépannage",
        components: [
          { type: 1, components: [{ type: 4, custom_id: "contact_phone", label: "Contact (téléphone)", style: 1, min_length: 3, max_length: 40, required: true, placeholder: "Numéro du contact client" }] },
          { type: 1, components: [{ type: 4, custom_id: "machine", label: "Machine", style: 1, min_length: 1, max_length: 120, required: true, placeholder: "Nom ou numéro de machine" }] },
          { type: 1, components: [{ type: 4, custom_id: "zone", label: "Zone", style: 1, min_length: 1, max_length: 160, required: true, placeholder: "Zone concernée" }] },
          { type: 1, components: [{ type: 4, custom_id: "description", label: "Incident", style: 2, min_length: 1, max_length: 4000, required: true, placeholder: "Décris le dépannage" }] },
        ],
      } });
    }
    const fields = readFields(interaction.data?.components);
    const contact_phone = String(fields.contact_phone || "").trim();
    const machine = String(fields.machine || "").trim();
    const zone = String(fields.zone || "").trim();
    const description = String(fields.description || "").trim();
    if (contact_phone.length < 3 || contact_phone.length > 40 ||
        !machine || machine.length > 120 || !zone || zone.length > 160 ||
        !description || description.length > 4000) {
      return ephemeral("Formulaire incomplet ou trop long. Vérifie les quatre champs et recommence.");
    }
    const discordUser = interaction.member?.user || interaction.user || {};
    const discordName = String(discordUser.global_name || discordUser.username || ("Discord " + actorId)).slice(0, 100);
    const { data: incident, error: incidentError } = await admin.from("incident_reports").insert({
      contact_phone, machine, zone, description,
      created_by_discord_id: actorId,
      created_by_discord_name: discordName,
    }).select("id").single();
    if (incidentError || !incident) {
      console.error("Création dépannage Discord impossible:", incidentError?.message || "aucun enregistrement retourné");
      return ephemeral("Le dépannage n'a pas pu être enregistré. Réessaie ou utilise l'application.");
    }
    return ephemeral("Dépannage enregistré dans le registre Incident de l'application. La pastille rouge le signalera à la prochaine actualisation.");
  }

  if (interaction.type === 3 && action === "transport_contract_start" && isUuid(id)) {
    const { data: operation, error: operationError } = await admin.from("operations")
      .select("id,movement_category,transport_contract_number,transport_site,transport_action,machines(name)")
      .eq("id", id).maybeSingle();
    if (operationError || !operation || operation.movement_category !== "transport") return ephemeral("Mouvement Transport introuvable.");
    const messageId = String(interaction.message?.id || "");
    const { data: job, error: jobError } = await admin.from("notification_jobs")
      .select("id,discord_message_id,status").eq("operation_id", id).eq("channel", "transport").eq("discord_message_id", messageId).maybeSingle();
    if (jobError || !job || job.status !== "sent") return ephemeral("Cette entrée ne correspond pas à l'historique Transport officiel.");
    if (operation.transport_contract_number) {
      const content = [
        "**Machine :** " + (operation as any).machines?.name,
        "**Contrat :** " + operation.transport_contract_number,
        "**Site / chantier :** " + operation.transport_site,
        "**Mouvement :** " + (operation.transport_action === "livraison" ? "LIVRAISON" : "REPRISE"),
      ].join("\n");
      return json({ type: 7, data: { content, components: [] } });
    }
    return json({ type: 9, data: {
      custom_id: "transport_contract_submit:" + id + ":" + messageId,
      title: "Compléter le contrat",
      components: modalFields([["contract", "Numéro de contrat", 100, true, "Saisir le numéro de contrat"]]),
    } });
  }

  if (interaction.type === 5 && action === "transport_contract_submit" && isUuid(id)) {
    const messageId = parts[2] || "";
    if (!/^\d{17,20}$/.test(messageId)) return ephemeral("Référence du message invalide.");
    const fields = readFields(interaction.data?.components);
    const contract = String(fields.contract || "").trim();
    if (!contract || contract.length > 100) return ephemeral("Saisis un numéro de contrat valide (100 caractères maximum).");
    const { data: operation, error: operationError } = await admin.from("operations")
      .select("id,movement_category,transport_contract_number,transport_site,transport_action,machines(name)")
      .eq("id", id).maybeSingle();
    if (operationError || !operation || operation.movement_category !== "transport") return ephemeral("Mouvement Transport introuvable.");
    const { data: job, error: jobError } = await admin.from("notification_jobs")
      .select("id,discord_message_id,status").eq("operation_id", id).eq("channel", "transport").eq("discord_message_id", messageId).maybeSingle();
    if (jobError || !job || job.status !== "sent") return ephemeral("Cette entrée ne correspond pas à l'historique Transport officiel.");
    let savedContract = operation.transport_contract_number;
    if (!savedContract) {
      const { data: updated, error: updateError } = await admin.from("operations")
        .update({ transport_contract_number: contract })
        .eq("id", id).eq("movement_category", "transport").is("transport_contract_number", null)
        .select("id").maybeSingle();
      if (updateError) return ephemeral("Enregistrement du contrat impossible. Réessaie.");
      savedContract = updated ? contract : null;
      if (!savedContract) {
        const { data: current } = await admin.from("operations").select("transport_contract_number").eq("id", id).maybeSingle();
        savedContract = current?.transport_contract_number || "";
      }
    }
    if (!savedContract) return ephemeral("Le contrat n'a pas pu être enregistré. Réessaie.");
    const content = [
      "**Machine :** " + (operation as any).machines?.name,
      "**Contrat :** " + savedContract,
      "**Site / chantier :** " + operation.transport_site,
      "**Mouvement :** " + (operation.transport_action === "livraison" ? "LIVRAISON" : "REPRISE"),
    ].join("\n");
    const patch = await fetch("https://discord.com/api/v10/channels/" + interaction.channel_id + "/messages/" + messageId, {
      method: "PATCH",
      headers: { Authorization: "Bot " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ content, components: [], allowed_mentions: { parse: [] } }),
    });
    if (!patch.ok) return ephemeral("Contrat enregistré dans l'application, mais l'entrée Discord n'a pas pu être actualisée. Préviens le responsable.");
    return ephemeral("Numéro de contrat enregistré et ajouté à l'historique Transport.");
  }

  if (interaction.type === 3 && action === "incident_report_start" && isUuid(id)) {
    const { data: ticket, error } = await admin.from("incident_tickets")
      .select("id,status,discord_channel_id,discord_message_id,discord_thread_id")
      .eq("id", id).maybeSingle();
    if (error || !ticket) return ephemeral("Ticket incident introuvable.");
    if (ticket.status === "resolu") return ephemeral("Ce ticket est déjà résolu.");
    if (String(interaction.channel_id || "") !== String(ticket.discord_channel_id || "") ||
        String(interaction.message?.id || "") !== String(ticket.discord_message_id || "")) {
      return ephemeral("Ce bouton ne correspond pas au message officiel de cet incident.");
    }
    return json({ type: 9, data: { custom_id: "incident_report_step1:" + ticket.id, title: "Avis d'incident — coordonnées", components: modalFields([
      ["company", "Société", 100, true, "Nom de la société cliente"],
      ["phone", "Téléphone", 40, true, "Téléphone du contact"],
      ["attention", "À l'attention de", 100, true, "Nom du destinataire"],
      ["contract", "Numéro de contrat", 80, true, "Référence du contrat"],
      ["worksite", "Chantier", 100, true, "Nom ou adresse du chantier"],
    ]) } });
  }

  if (interaction.type === 5 && action === "incident_report_step1" && isUuid(id)) {
    const { data: ticket, error } = await admin.from("incident_tickets")
      .select("id,status,discord_channel_id,discord_thread_id").eq("id", id).maybeSingle();
    if (error || !ticket || ticket.status === "resolu") return ephemeral("Ticket introuvable ou déjà résolu.");
    if (!isTicketChannel(interaction.channel_id, ticket)) return ephemeral("Ce formulaire ne provient pas du fil incident attendu.");
    const fields = readFields(interaction.data?.components);
    const required = ["company", "phone", "attention", "contract", "worksite"];
    if (required.some((key) => !fields[key])) return ephemeral("Tous les champs de la première étape sont obligatoires.");
    const { data: draft, error: insertError } = await admin.from("incident_report_drafts").insert({
      ticket_id: ticket.id, created_by_discord_id: actorId, fields,
      expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    }).select("id").single();
    if (insertError || !draft) return ephemeral("Impossible d'enregistrer le formulaire. Réessaie.");
    return json({ type: 4, data: { flags: 64, content: "Première étape enregistrée. Complète les deux derniers champs pour générer le PDF.", components: [{
      type: 1, components: [{ type: 2, style: 1, label: "Continuer — OT et période", custom_id: "incident_report_continue:" + draft.id }]
    }] } });
  }

  if (interaction.type === 3 && action === "incident_report_continue" && isUuid(id)) {
    const { data: draft, error } = await admin.from("incident_report_drafts")
      .select("id,ticket_id,created_by_discord_id,expires_at,used_at").eq("id", id).maybeSingle();
    if (error || !draft || draft.used_at || new Date(draft.expires_at).getTime() < Date.now()) return ephemeral("Ce formulaire a expiré. Relance la génération depuis le ticket.");
    if (draft.created_by_discord_id !== actorId) return ephemeral("Seul l'opérateur ayant commencé le formulaire peut le poursuivre.");
    const { data: ticket } = await admin.from("incident_tickets").select("id,status,operation_id,discord_channel_id,discord_thread_id").eq("id", draft.ticket_id).maybeSingle();
    if (!ticket || ticket.status === "resolu" || !isTicketChannel(interaction.channel_id, ticket)) return ephemeral("Ticket indisponible ou déjà résolu.");
    return json({ type: 9, data: { custom_id: "incident_report_step2:" + draft.id, title: "Avis d'incident — références", components: modalFields([
      ["work_order", "Rapport d'OT N°", 80, true, "Numéro du rapport d'OT"],
      ["period", "Période", 100, true, "Dates du contrat et date de retour"],
    ]) } });
  }

  if (interaction.type === 5 && action === "incident_report_step2" && isUuid(id)) {
    const { data: draft, error } = await admin.from("incident_report_drafts")
      .select("id,ticket_id,created_by_discord_id,fields,expires_at,used_at").eq("id", id).maybeSingle();
    if (error || !draft || draft.used_at || new Date(draft.expires_at).getTime() < Date.now()) return ephemeral("Ce formulaire a expiré. Relance la génération depuis le ticket.");
    if (draft.created_by_discord_id !== actorId) return ephemeral("Seul l'opérateur ayant commencé le formulaire peut le valider.");
    const { data: ticket } = await admin.from("incident_tickets").select("id,status,operation_id,discord_channel_id,discord_thread_id").eq("id", draft.ticket_id).maybeSingle();
    if (!ticket || ticket.status === "resolu" || !isTicketChannel(interaction.channel_id, ticket)) return ephemeral("Ticket indisponible ou déjà résolu.");
    const extra = readFields(interaction.data?.components);
    if (!extra.work_order || !extra.period) return ephemeral("Le rapport d'OT et la période sont obligatoires.");
    const task = generateAndSendReport(admin, token, draft, ticket, { ...draft.fields, ...extra }, actorId, interaction);
    if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(task);
    else await task;
    return json({ type: 5, data: { flags: 64 } });
  }

  if (interaction.type === 3 && action === "continent_email_send" && isUuid(id)) {
    const { data: operation, error: operationError } = await admin.from("operations")
      .select("id,type,movement_category,email_requested,email_recipient,email_status,email_attempts,email_approved_at,created_at,created_by,machines(name)")
      .eq("id", id).maybeSingle();
    if (operationError || !operation) return ephemeral("Mouvement introuvable.");
    if (operation.movement_category !== "continent" || operation.email_requested !== true || !operation.email_recipient) {
      return ephemeral("Cet envoi e-mail n'est pas autorisé pour ce mouvement.");
    }
    const { data: notification, error: notificationError } = await admin.from("notification_jobs")
      .select("discord_message_id").eq("operation_id", id).eq("channel", "discord").maybeSingle();
    if (notificationError || !notification || String(notification.discord_message_id || "") !== String(interaction.message?.id || "")) {
      return ephemeral("Ce bouton ne correspond pas au message officiel du mouvement.");
    }
    if (operation.email_status === "sent") return ephemeral("Cet e-mail a déjà été envoyé.");
    const staleProcessing = operation.email_status === "processing" &&
      operation.email_approved_at &&
      Date.now() - new Date(operation.email_approved_at).getTime() > 5 * 60 * 1000;
    if (!["pending_approval", "failed"].includes(operation.email_status) && !staleProcessing) {
      return ephemeral("L'envoi est déjà en cours ou n'est pas disponible.");
    }
    const attempts = Number(operation.email_attempts || 0);
    let claimQuery = admin.from("operations").update({
      email_status: "processing",
      email_attempts: attempts + 1,
      email_approved_by_discord_id: actorId,
      email_approved_at: new Date().toISOString(),
      email_last_error: null,
    }).eq("id", id).in("email_status", staleProcessing ? ["processing"] : ["pending_approval", "failed"]);
    if (staleProcessing) claimQuery = claimQuery.lt("email_approved_at", new Date(Date.now() - 5 * 60 * 1000).toISOString());
    const { data: claimed, error: claimError } = await claimQuery.select("id").maybeSingle();
    if (claimError || !claimed) return ephemeral("Un envoi est déjà en cours. Actualise le message dans quelques instants.");
    const task = sendContinentEmail(admin, token, operation, interaction);
    if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(task);
    else await task;
    return json({ type: 6 });
  }

  if (interaction.type === 3 && action === "incident_resolve" && isUuid(id)) {
    const { data: ticket, error } = await admin.from("incident_tickets")
      .select("id,status,discord_thread_id,discord_channel_id,discord_message_id").eq("id", id).maybeSingle();
    if (error || !ticket) return ephemeral("Ticket introuvable.");
    if (!ticket.discord_channel_id || String(interaction.channel_id || "") !== ticket.discord_channel_id ||
        !ticket.discord_message_id || String(interaction.message?.id || "") !== ticket.discord_message_id) {
      return ephemeral("Ce bouton ne correspond pas au message officiel de cet incident.");
    }
    if (ticket.status === "resolu") return ephemeral("Ce ticket est déjà résolu.");
    const resolvedAt = new Date().toISOString();
    const { data: updatedTicket, error: updateError } = await admin.from("incident_tickets").update({
      status: "resolu", resolved_by_discord_id: actorId, resolved_at: resolvedAt, archived_at: resolvedAt,
    }).eq("id", ticket.id).eq("status", "a_traiter").select("id").maybeSingle();
    if (updateError || !updatedTicket) return ephemeral("Impossible de clôturer le ticket. Réessaie.");
    let archiveWarning = "";
    if (ticket.discord_thread_id) {
      const archiveResponse = await fetch("https://discord.com/api/v10/channels/" + ticket.discord_thread_id, {
        method: "PATCH", headers: { Authorization: "Bot " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ archived: true, locked: true }),
      });
      if (!archiveResponse.ok) archiveWarning = " Le fil Discord n'a pas pu être archivé automatiquement.";
    }
    const content = String(interaction.message?.content || "").replace("À TRAITER", "RÉSOLU") + "\nRésolu par <@" + actorId + ">." + archiveWarning;
    const components = (interaction.message?.components || []).map((row: any) => ({
      ...row, components: (row.components || []).map((button: any) => ({ ...button, disabled: true })),
    }));
    return json({ type: 7, data: { content, components } });
  }

  return ephemeral("Interaction non prise en charge.");
});

async function generateAndSendReport(admin: any, token: string, draft: any, ticket: any, fields: Record<string, string>, actorId: string, interaction: any) {
  try {
    const { data: operation, error } = await admin.from("operations")
      .select("id,type,created_at,comment,incident,machines(name)")
      .eq("id", ticket.operation_id).maybeSingle();
    if (error || !operation || operation.type !== "retour" || !operation.incident) throw new Error("L'opération liée n'est pas un retour avec avis d'incident.");
    const machine = String(operation.machines?.name || "Matériel non renseigné");
    const damage = String(operation.comment || "Aucun commentaire enregistré.");
    const pdf = await buildIncidentPdf(fields, machine, damage);
    const channelId = ticket.discord_thread_id || ticket.discord_channel_id;
    if (!channelId) throw new Error("Aucun fil Discord associé au ticket.");
    const form = new FormData();
    form.append("payload_json", JSON.stringify({
      content: "📄 **Avis d'incident — document V1 de test**\nSociété : " + fields.company + " · Matériel : " + machine,
      allowed_mentions: { parse: [] },
    }));
    form.append("files[0]", new Blob([pdf], { type: "application/pdf" }), "avis-incident-v1-" + ticket.id.slice(0, 8) + ".pdf");
    const response = await fetch("https://discord.com/api/v10/channels/" + channelId + "/messages", {
      method: "POST", headers: { Authorization: "Bot " + token }, body: form,
    });
    if (!response.ok) throw new Error("Discord a refusé le PDF (" + response.status + "): " + (await response.text()).slice(0, 500));
    await admin.from("incident_report_drafts").update({ used_at: new Date().toISOString() }).eq("id", draft.id);
    await fetch("https://discord.com/api/v10/webhooks/" + interaction.application_id + "/" + interaction.token + "/messages/@original", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "PDF V1 généré et publié dans le fil du ticket Discord.", components: [] }),
    });
  } catch (error) {
    await fetch("https://discord.com/api/v10/webhooks/" + interaction.application_id + "/" + interaction.token + "/messages/@original", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "Échec de génération du PDF : " + String(error?.message || error), components: [] }),
    });
  }
}

async function sendContinentEmail(admin: any, discordToken: string, operation: any, interaction: any) {
  const updateDiscord = async (content: string, disableButton: boolean) => {
    const components = (interaction.message?.components || []).map((row: any) => ({
      ...row,
      components: (row.components || []).map((button: any) => ({ ...button, disabled: disableButton })),
    }));
    await fetch("https://discord.com/api/v10/webhooks/" + interaction.application_id + "/" + interaction.token + "/messages/@original", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, components }),
    });
  };
  try {
    const apiKey = Deno.env.get("RESEND_API_KEY");
    const senderAddress = Deno.env.get("RESEND_FROM_EMAIL") || "onboarding@resend.dev";
    if (!apiKey) throw new Error("Secret RESEND_API_KEY absent dans Supabase.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderAddress)) throw new Error("Adresse expéditeur RESEND_FROM_EMAIL invalide.");

    const { data: photos, error: photosError } = await admin.from("operation_photos")
      .select("storage_path,sort_order").eq("operation_id", operation.id).order("sort_order");
    if (photosError || !photos?.length) throw new Error("Aucune photo disponible pour ce mouvement.");
    const attachments = [];
    let totalBytes = 0;
    for (let i = 0; i < photos.length; i++) {
      const { data: blob, error } = await admin.storage.from("machine-photos").download(photos[i].storage_path);
      if (error || !blob) throw new Error("Téléchargement d'une photo impossible.");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      totalBytes += bytes.byteLength;
      if (totalBytes > 20 * 1024 * 1024) throw new Error("Les photos dépassent la limite de 20 Mo pour un e-mail.");
      attachments.push({
        filename: "photo-" + (i + 1) + ".jpg",
        content: bytesToBase64(bytes),
      });
    }
    const machine = String(operation.machines?.name || "Machine");
    const isReturn = operation.type === "retour";
    const subject = (isReturn ? "Réception" : "Départ") + " de la machine " + machine + " — Loxam Agence Ajaccio";
    const message = isReturn
      ? "Bonjour,\n\nNous vous confirmons avoir bien réceptionné la machine. Vous trouverez ci-joint les photos prises à son arrivée.\n\nCordialement.\n\nMerci de ne pas répondre à ce message : cette adresse est utilisée uniquement pour l'envoi de notifications automatiques."
      : "Bonjour,\n\nNous vous confirmons avoir bien procédé au départ de la machine. Vous trouverez ci-joint les photos prises lors de son départ.\n\nCordialement.\n\nMerci de ne pas répondre à ce message : cette adresse est utilisée uniquement pour l'envoi de notifications automatiques.";
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json", "Idempotency-Key": "continent-movement-" + operation.id },
      body: JSON.stringify({
        from: "Loxam – Agence Ajaccio <" + senderAddress + ">",
        to: [operation.email_recipient],
        subject,
        text: message,
        attachments,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error("Resend (" + response.status + ") : " + String(result.message || result.name || "envoi refusé").slice(0, 300));
    const { error: saveError } = await admin.from("operations").update({
      email_status: "sent", email_sent_at: new Date().toISOString(), email_last_error: null,
    }).eq("id", operation.id).eq("email_status", "processing");
    if (saveError) throw new Error("E-mail transmis par Resend, mais statut non actualisé dans Supabase.");
    const original = String(interaction.message?.content || "");
    await updateDiscord(original + "\n\n📧 **Mail envoyé** à " + operation.email_recipient + " · " + new Date().toLocaleString("fr-FR", { timeZone: "Europe/Paris" }), true);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 800);
    await admin.from("operations").update({ email_status: "failed", email_last_error: message }).eq("id", operation.id).eq("email_status", "processing");
    const original = String(interaction.message?.content || "");
    await updateDiscord(original + "\n\n⚠️ **Échec de l'e-mail** : " + message + "\nLe bouton reste disponible pour réessayer.", false);
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

async function buildIncidentPdf(fields: Record<string, string>, machine: string, damage: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pageSize: [number, number] = [595.28, 841.89];
  const margin = 52, maxWidth = pageSize[0] - margin * 2;
  let page = pdf.addPage(pageSize), y = pageSize[1] - 58;
  const clean = (value: string) => value.replace(/œ/g, "oe").replace(/Œ/g, "OE").replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/•/g, "-");
  const addPage = () => { page = pdf.addPage(pageSize); y = pageSize[1] - 58; };
  const write = (value: string, font = regular, size = 10.5, gap = 5) => {
    const words = clean(value).split(/\s+/), lines: string[] = [];
    let line = "";
    for (const word of words) {
      const candidate = line ? line + " " + word : word;
      if (font.widthOfTextAtSize(candidate, size) > maxWidth && line) { lines.push(line); line = word; }
      else line = candidate;
    }
    if (line) lines.push(line);
    for (const text of lines) {
      if (y < 62) addPage();
      page.drawText(text, { x: margin, y, size, font });
      y -= size + gap;
    }
  };
  const field = (label: string, value: string) => write(label + " : " + value, regular, 10, 4);
  write("AVIS D'INCIDENT — V1 DE TEST", bold, 16, 10);
  field("Société", fields.company);
  field("Téléphone", fields.phone);
  field("À l'attention de", fields.attention);
  field("N° de contrat", fields.contract);
  field("Chantier", fields.worksite);
  field("Rapport d'OT N°", fields.work_order);
  field("Période", fields.period);
  y -= 14;
  write("Madame, Monsieur,", regular, 10.5, 6);
  write("Au retour dans notre atelier du matériel ci-dessous, nous constatons que celui-ci a été endommagé.", regular, 10.5, 6);
  write("N° de contrat : " + fields.contract + "    Période du : " + fields.period, regular, 10.5, 6);
  write("Chantier : " + fields.worksite + "    Matériel : " + machine, regular, 10.5, 6);
  y -= 6;
  write("Les dégâts constatés sont :", bold, 10.5, 4);
  write(damage, regular, 10.5, 6);
  y -= 4;
  write("Le matériel est tenu à votre disposition dans notre atelier de l'agence d'Ajaccio pour constatation des dommages.", regular, 10.5, 6);
  write("Nous vous invitons à venir constater les faits dans un délai de cinq (5) jours ouvrés à compter de la date d'envoi du présent avis d'incident.", regular, 10.5, 6);
  write("Passé ce délai, et sans retour de votre part, les dommages constatés seront réputés acceptés, et nous procéderons aux réparations nécessaires, qui vous seront facturées conformément à nos conditions générales et particulières de location.", regular, 10.5, 6);
  write("Nous restons à votre disposition pour tous renseignements complémentaires, et vous prions d'agréer, Madame, Monsieur, nos sincères salutations.", regular, 10.5, 6);
  return await pdf.save();
}

function modalFields(fields: Array<[string, string, number, boolean, string]>) {
  return fields.map(([id, label, maxLength, required, placeholder]) => ({
    type: 1, components: [{ type: 4, custom_id: id, label, style: 1, min_length: 1, max_length: maxLength, required, placeholder }],
  }));
}
function readFields(rows: any[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const row of rows || []) for (const component of row.components || []) values[String(component.custom_id)] = String(component.value || "").trim();
  return values;
}
function isTicketChannel(channelId: string, ticket: any): boolean {
  const channel = String(channelId || "");
  return channel === String(ticket.discord_thread_id || "") || channel === String(ticket.discord_channel_id || "");
}
function isUuid(value: string): boolean { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function ephemeral(content: string): Response { return json({ type: 4, data: { content, flags: 64 } }); }
async function verifyDiscordRequest(publicKey: string, signature: string, timestamp: string, body: string): Promise<boolean> {
  if (!/^[0-9a-f]{128}$/i.test(signature) || !/^[0-9a-f]{64}$/i.test(publicKey) || !/^\d+$/.test(timestamp)) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300) return false;
  try {
    const key = await crypto.subtle.importKey("raw", hexToBytes(publicKey), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, hexToBytes(signature), new TextEncoder().encode(timestamp + body));
  } catch { return false; }
}
function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
