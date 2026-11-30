import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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
  if (!publicKey || !token || !serviceKey || !supabaseUrl) return json({ error: "Configuration serveur incomplète." }, 500);

  const rawBody = await req.text();
  const signature = req.headers.get("x-signature-ed25519") || "";
  const timestamp = req.headers.get("x-signature-timestamp") || "";
  if (!await verifyDiscordRequest(publicKey, signature, timestamp, rawBody)) {
    return json({ error: "Signature Discord invalide." }, 401);
  }

  let interaction: any;
  try { interaction = JSON.parse(rawBody); } catch { return json({ error: "JSON invalide." }, 400); }
  if (interaction.type === 1) return json({ type: 1 });
  if (interaction.type !== 3) return json({ type: 4, data: { content: "Interaction non prise en charge.", flags: 64 } });

  const customId = interaction.data?.custom_id || "";
  const match = /^incident_resolve:([0-9a-f-]{36})$/i.exec(customId);
  if (!match) return json({ type: 4, data: { content: "Bouton inconnu.", flags: 64 } });

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data: ticket, error } = await admin.from("incident_tickets")
    .select("id,status,discord_thread_id").eq("id", match[1]).maybeSingle();
  if (error || !ticket) return json({ type: 4, data: { content: "Ticket introuvable.", flags: 64 } });
  if (ticket.status === "resolu") {
    return json({ type: 4, data: { content: "Ce ticket est déjà résolu.", flags: 64 } });
  }

  const resolvedAt = new Date().toISOString();
  const { error: updateError } = await admin.from("incident_tickets").update({
    status: "resolu", resolved_by_discord_id: String(interaction.member?.user?.id || interaction.user?.id || ""),
    resolved_at: resolvedAt, archived_at: resolvedAt,
  }).eq("id", ticket.id).eq("status", "a_traiter");
  if (updateError) return json({ type: 4, data: { content: "Impossible de mettre à jour le ticket. Réessaie.", flags: 64 } });

  if (ticket.discord_thread_id) {
    await fetch("https://discord.com/api/v10/channels/" + ticket.discord_thread_id, {
      method: "PATCH",
      headers: { Authorization: "Bot " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ archived: true, locked: true }),
    });
  }

  const oldContent = String(interaction.message?.content || "");
  const content = oldContent.replace("À TRAITER", "RÉSOLU") + "\nRésolu par <@" + String(interaction.member?.user?.id || interaction.user?.id || "") + ">.";
  const components = (interaction.message?.components || []).map((row: any) => ({
    ...row,
    components: (row.components || []).map((button: any) => ({ ...button, disabled: true })),
  }));
  return json({ type: 7, data: { content, components } });
});

async function verifyDiscordRequest(publicKey: string, signature: string, timestamp: string, body: string): Promise<boolean> {
  if (!/^[0-9a-f]{128}$/i.test(signature) || !/^[0-9a-f]{64}$/i.test(publicKey) || !/^\d+$/.test(timestamp)) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300) return false;
  try {
    const key = await crypto.subtle.importKey("raw", hexToBytes(publicKey), { name: "Ed25519" }, false, ["verify"]);
    const message = new TextEncoder().encode(timestamp + body);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, hexToBytes(signature), message);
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
