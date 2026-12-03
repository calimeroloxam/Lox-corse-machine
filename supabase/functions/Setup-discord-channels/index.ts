// LOX'CORSE MACHINE — initialisation des salons Discord
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-setup-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  const expectedSecret = Deno.env.get("DISCORD_SETUP_SECRET");
  const token = Deno.env.get("DISCORD_BOT_TOKEN");
  const guildId = Deno.env.get("DISCORD_GUILD_ID");
  const suppliedSecret = req.headers.get("x-setup-secret");
  if (!expectedSecret || !token || !guildId) return json({ error: "Configuration serveur incomplète." }, 500);
  if (!suppliedSecret || !constantTimeEqual(suppliedSecret, expectedSecret)) return json({ error: "Accès refusé." }, 401);

  const headers = {
    Authorization: "Bot " + token,
    "Content-Type": "application/json",
    "X-Audit-Log-Reason": "Initialisation LOX'CORSE MACHINE",
  };
  const listResponse = await fetch("https://discord.com/api/v10/guilds/" + guildId + "/channels", { headers });
  if (!listResponse.ok) return json({ error: "Impossible de lire les salons Discord.", detail: (await listResponse.text()).slice(0, 500) }, 502);
  const existing = await listResponse.json() as Array<{ id: string; name: string; type: number; parent_id?: string | null }>;
  const results: Array<{ name: string; id: string; status: "existant" | "créé" }> = [];

  async function createChannel(payload: Record<string, unknown>, name: string, type: number, parentId?: string) {
    const found = existing.find(item => item.type === type && item.name === name && (type !== 0 || (item.parent_id || null) === (parentId || null)));
    if (found) {
      results.push({ name: parentId ? (parentId + "/" + name) : name, id: found.id, status: "existant" });
      return found.id;
    }
    const body = parentId ? { ...payload, parent_id: parentId } : payload;
    const response = await fetch("https://discord.com/api/v10/guilds/" + guildId + "/channels", {
      method: "POST", headers, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error("Impossible de créer " + name + " : " + (await response.text()).slice(0, 400));
    const created = await response.json();
    existing.push({ id: created.id, name: created.name, type: created.type, parent_id: created.parent_id || null });
    results.push({ name: parentId ? (parentId + "/" + name) : name, id: created.id, status: "créé" });
    return created.id as string;
  }

  try {
    await createChannel({ name: "départ", type: 0, topic: "Départs de machines — LOX'CORSE MACHINE" }, "départ", 0);
    await createChannel({ name: "retour", type: 0, topic: "Réceptions de machines — LOX'CORSE MACHINE" }, "retour", 0);
    await createChannel({ name: "incident", type: 0, topic: "Suivi individuel des incidents machines — LOX'CORSE MACHINE" }, "incident", 0);

    const interId = await createChannel({ name: "Inter Agence", type: 4 }, "Inter Agence", 4);
    await createChannel({ name: "départ", type: 0, topic: "Départs Inter Agence" }, "départ", 0, interId);
    await createChannel({ name: "retour", type: 0, topic: "Réceptions Inter Agence" }, "retour", 0, interId);

    const continentId = await createChannel({ name: "Continent", type: 4 }, "Continent", 4);
    await createChannel({ name: "départ", type: 0, topic: "Départs Continent" }, "départ", 0, continentId);
    await createChannel({ name: "retour", type: 0, topic: "Réceptions Continent" }, "retour", 0, continentId);
    return json({ success: true, channels: results });
  } catch (error) {
    return json({ success: false, error: error instanceof Error ? error.message : "Erreur Discord.", channels: results }, 502);
  }
});

function constantTimeEqual(a: string, b: string): boolean {
  const aa = new TextEncoder().encode(a), bb = new TextEncoder().encode(b);
  let diff = aa.length ^ bb.length;
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) diff |= (aa[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
