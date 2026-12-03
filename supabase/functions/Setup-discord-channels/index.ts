// LOX'CORSE MACHINE — création initiale des salons Discord
// Déploiement uniquement sur un projet Supabase de test/V2 après validation.
// Secrets requis : DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DISCORD_SETUP_SECRET.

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

                    if (!expectedSecret || !token || !guildId) {
                        return json({ error: "Configuration serveur incomplète." }, 500);
                          }
                            if (!suppliedSecret || !constantTimeEqual(suppliedSecret, expectedSecret)) {
                                return json({ error: "Accès refusé." }, 401);
                                  }

                                    const headers = {
                                        Authorization: `Bot ${token}`,
                                            "Content-Type": "application/json",
                                                "X-Audit-Log-Reason": "Initialisation LOX'CORSE MACHINE",
                                                  };

                                                    const listResponse = await fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, { headers });
                                                      if (!listResponse.ok) {
                                                          const detail = await listResponse.text();
                                                              return json({ error: "Discord refuse l'accès au serveur. Vérifie le token, l'identifiant du serveur et le droit Gérer les salons.", detail }, 502);
                                                                }

                                                                  const existing = await listResponse.json() as Array<{ id: string; name: string; type: number }>;
                                                                    const required = [
                                                                        { name: "départ", topic: "Départs de machines — LOX'CORSE MACHINE" },
                                                                            { name: "retour", topic: "Retours de machines — LOX'CORSE MACHINE" },
                                                                                { name: "incident", topic: "Suivi individuel des incidents machines — LOX'CORSE MACHINE" },
                                                                                  ];

                                                                                    const results: Array<{ name: string; id: string; status: "existant" | "créé" }> = [];
                                                                                      for (const channel of required) {
                                                                                          const found = existing.find(item => item.type === 0 && item.name === channel.name);
                                                                                              if (found) {
                                                                                                    results.push({ name: channel.name, id: found.id, status: "existant" });
                                                                                                          continue;
                                                                                                              }
                                                                                                                  const createResponse = await fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
                                                                                                                        method: "POST",
                                                                                                                              headers,
                                                                                                                                    body: JSON.stringify({ name: channel.name, type: 0, topic: channel.topic }),
                                                                                                                                        });
                                                                                                                                            if (!createResponse.ok) {
                                                                                                                                                  const detail = await createResponse.text();
                                                                                                                                                        return json({ error: `Impossible de créer #${channel.name}.`, detail, created: results }, 502);
                                                                                                                                                            }
                                                                                                                                                                const created = await createResponse.json();
                                                                                                                                                                    results.push({ name: channel.name, id: created.id, status: "créé" });
                                                                                                                                                                      }

                                                                                                                                                                        return json({ success: true, channels: results });
                                                                                                                                                                        });

                                                                                                                                                                        function constantTimeEqual(a: string, b: string): boolean {
                                                                                                                                                                          const encoder = new TextEncoder();
                                                                                                                                                                            const aa = encoder.encode(a);
                                                                                                                                                                              const bb = encoder.encode(b);
                                                                                                                                                                                let diff = aa.length ^ bb.length;
                                                                                                                                                                                  const length = Math.max(aa.length, bb.length);
                                                                                                                                                                                    for (let i = 0; i < length; i++) diff |= (aa[i] ?? 0) ^ (bb[i] ?? 0);
                                                                                                                                                                                      return diff === 0;
                                                                                                                                                                                      }

                                                                                                                                                                                      function json(body: unknown, status = 200): Response {
                                                                                                                                                                                        return new Response(JSON.stringify(body), {
                                                                                                                                                                                            status,
                                                                                                                                                                                                headers: { ...corsHeaders, "Content-Type": "application/json" },
                                                                                                                                                                                                  });
                                                                                                                                                                                                  }