
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

function decodeBase64(value: string): Uint8Array {
  const cleaned = value.replace(/^data:image\/jpeg;base64,/, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

function isJpeg(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Méthode non autorisée." }, 405);
  }

  let admin: ReturnType<typeof createClient> | null = null;
  let batchId: string | null = null;
  const uploadedPaths: string[] = [];

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      throw new HttpError(500, "Configuration Supabase manquante.");
    }

    const authorization = req.headers.get("Authorization");

    if (!authorization) {
      throw new HttpError(401, "Authentification nécessaire.");
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      global: {
        headers: { Authorization: authorization },
      },
    });

    admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const {
      data: { user },
      error: authError,
    } = await authClient.auth.getUser();

    if (authError || !user) {
      throw new HttpError(401, "Session invalide.");
    }

    const body = await req.json();

    if (
      !body ||
      typeof body.request_id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.request_id) ||
      !["depart", "retour"].includes(body.type) ||
      !Array.isArray(body.items) ||
      body.items.length === 0 ||
      body.items.length > 20
    ) {
      throw new HttpError(400, "Données de demande invalides.");
    }

    const movementCategory = body.movement_category || "location";
    if (!["location", "inter_agence", "continent", "transport"].includes(movementCategory)) {
      throw new HttpError(400, "Catégorie de mouvement invalide.");
    }
    const emailRequested = movementCategory === "continent" && body.email_requested === true;
    const emailRecipient = emailRequested ? String(body.email_recipient || "").trim() : null;
    if (body.email_requested === true && movementCategory !== "continent") {
      throw new HttpError(400, "L'envoi par e-mail est réservé aux mouvements Continent.");
    }
    if (emailRequested && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRecipient || "") || (emailRecipient || "").length > 254)) {
      throw new HttpError(400, "Adresse e-mail destinataire invalide.");
    }
    if (movementCategory === "transport") {
      for (let i = 0; i < body.items.length; i++) {
        const item = body.items[i];
        const site = typeof item.transport_site === "string" ? item.transport_site.trim() : "";
        const contract = item.transport_contract_number == null ? "" : String(item.transport_contract_number).trim();
        if (!site || site.length > 200) throw new HttpError(400, `Le site / chantier est obligatoire (200 caractères maximum) pour ${item.machine_name || "la machine"}.`);
        if (contract.length > 100) throw new HttpError(400, "Le numéro de contrat ne peut pas dépasser 100 caractères.");
      }
    } else if (body.items.some((item: any) => item.transport_site != null || item.transport_contract_number != null)) {
      throw new HttpError(400, "Les champs Transport ne sont acceptés que pour la catégorie Transport.");
    }

    if (movementCategory !== "location" && body.items.some((item: any) => item.flag === true)) {
      throw new HttpError(400, "Les incidents ne sont pas disponibles pour les mouvements Inter Agence, Continent et Transport.");
    }

    if (
      typeof body.device_id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.device_id)
    ) {
      throw new HttpError(403, "Téléphone non reconnu. Demande une nouvelle attribution.");
    }

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("display_name,email,agency_code")
      .eq("user_id", user.id)
      .single();

    if (profileError || !profile) {
      throw new HttpError(403, "Profil utilisateur introuvable.");
    }
    if (emailRequested && (!profile.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email))) {
      throw new HttpError(400, "Ton adresse e-mail opérateur n'est pas renseignée. Demande au responsable de compléter ton profil.");
    }

    const { data: assignedDevice, error: deviceError } = await admin
      .from("devices")
      .select("id")
      .eq("id", body.device_id)
      .eq("assigned_user_id", user.id)
      .eq("active", true)
      .maybeSingle();

    if (deviceError || !assignedDevice) {
      throw new HttpError(403, "Ce téléphone n'est pas actif ou n'est pas attribué à ce compte.");
    }

    const { data: existingBatch, error: existingBatchError } = await admin
      .from("operation_batches")
      .select("id,created_by,status,created_at")
      .eq("request_id", body.request_id)
      .maybeSingle();

    if (existingBatchError) {
      throw new HttpError(500, "Vérification de la demande précédente impossible.");
    }

    if (existingBatch) {
      if (existingBatch.created_by !== user.id) {
        throw new HttpError(409, "Identifiant de demande déjà utilisé.");
      }

      if (existingBatch.status === "saved") {
        return jsonResponse({
          success: true,
          batch_id: existingBatch.id,
          operator: profile.display_name,
          discord_status: "pending",
          idempotent_replay: true,
        });
      }

      const ageMs = Date.now() - new Date(existingBatch.created_at).getTime();
      if (ageMs < 5 * 60 * 1000) {
        throw new HttpError(409, "Cette demande est encore en cours de traitement. Réessaie dans quelques instants.");
      }

      const { data: staleOperations, error: staleOperationsError } = await admin
        .from("operations")
        .select("id")
        .eq("batch_id", existingBatch.id);

      if (staleOperationsError) {
        throw new HttpError(500, "Nettoyage de la demande interrompue impossible.");
      }

      const staleIds = (staleOperations ?? []).map((operation: any) => operation.id);
      if (staleIds.length) {
        const { data: stalePhotos, error: stalePhotosError } = await admin
          .from("operation_photos")
          .select("storage_path")
          .in("operation_id", staleIds);

        if (stalePhotosError) {
          throw new HttpError(500, "Nettoyage des photos interrompues impossible.");
        }

        const stalePaths = (stalePhotos ?? []).map((photo: any) => photo.storage_path);
        if (stalePaths.length) {
          const { error: removeError } = await admin.storage
            .from("machine-photos")
            .remove(stalePaths);
          if (removeError) {
            throw new HttpError(500, "Nettoyage des anciennes photos impossible.");
          }
        }

        const { error: deleteOperationsError } = await admin
          .from("operations")
          .delete()
          .eq("batch_id", existingBatch.id);

        if (deleteOperationsError) {
          throw new HttpError(500, "Suppression de la demande interrompue impossible.");
        }
      }

      const { error: deleteBatchError } = await admin
        .from("operation_batches")
        .delete()
        .eq("id", existingBatch.id);

      if (deleteBatchError) {
        throw new HttpError(500, "Réinitialisation de la demande impossible.");
      }
    }

    let totalPhotoChars = 0;
    const names = body.items.map((item: any) =>
      typeof item.machine_name === "string"
        ? item.machine_name.trim()
        : ""
    );

    if (names.some((name: string) => !name || name.length > 120)) {
      throw new HttpError(400, "Nom de machine invalide (120 caractères maximum).");
    }
    if (movementCategory === "transport" && names.some((name: string) => name.length > 60)) {
      throw new HttpError(400, "Pour garder le récapitulatif lisible dans Discord, le numéro de machine Transport doit contenir 60 caractères maximum.");
    }

    const normalizedNames = names.map((name: string) =>
      name.toLowerCase()
    );

    if (new Set(normalizedNames).size !== normalizedNames.length) {
      throw new HttpError(400, "Une machine est présente plusieurs fois.");
    }

    // Les noms sont saisis librement : on crée uniquement l'identifiant
    // technique nécessaire aux relations départ/retour. Aucun catalogue à
    // administrer ou à pré-enregistrer côté utilisateur.
    const { error: machineUpsertError } = await admin
      .from("machines")
      .upsert(
        names.map((name: string) => ({ name, created_by: user.id })),
        { onConflict: "name", ignoreDuplicates: true },
      );

    if (machineUpsertError) {
      throw new HttpError(500, "Enregistrement du nom de machine impossible.");
    }

    const { data: machines, error: machinesError } = await admin
      .from("machines")
      .select("id, name")
      .in("name", names);

    if (machinesError || !machines) {
      throw new HttpError(500, "Recherche des machines impossible.");
    }

    const machineByName = new Map(
      machines.map((machine: any) => [
        machine.name.trim().toLowerCase(),
        machine,
      ]),
    );

    for (let i = 0; i < names.length; i++) {
      if (!machineByName.has(normalizedNames[i])) {
        throw new HttpError(500, `Préparation de la machine impossible : ${names[i]}.`);
      }

      const photos = body.items[i].photos;

      if (!Array.isArray(photos) || photos.length === 0 || photos.length > 10) {
        throw new HttpError(400, `Ajoute entre 1 et 10 photos pour ${names[i]}.`);
      }

      if (typeof body.items[i].flag !== "boolean") {
        throw new HttpError(400, `Information invalide pour ${names[i]}.`);
      }

      if (body.items[i].flag && (typeof body.items[i].comment !== "string" || !body.items[i].comment.trim() || body.items[i].comment.length > 2000)) {
        throw new HttpError(400, `Le commentaire est obligatoire (2 000 caractères maximum) pour ${names[i]}.`);
      }

      for (const photo of photos) {
        if (typeof photo !== "string" || photo.length < 20) {
          throw new HttpError(400, `Photo invalide pour ${names[i]}.`);
        }
        totalPhotoChars += photo.length;
        if (totalPhotoChars > 5_000_000) {
          throw new HttpError(413, "Le groupe de photos est trop volumineux. Réduis le nombre ou la taille des photos.");
        }
      }
    }

    const { data: batch, error: batchError } = await admin
      .from("operation_batches")
      .insert({
        request_id: body.request_id,
        type: body.type,
        movement_category: movementCategory,
        created_by: user.id,
        agency_code: profile.agency_code,
        status: "processing",
      })
      .select("id")
      .single();

    if (batchError || !batch) {
      console.error("Création lot:", batchError?.message);

      if (batchError?.code === "23505") {
        const { data: duplicateBatch } = await admin
          .from("operation_batches")
          .select("id,created_by,status")
          .eq("request_id", body.request_id)
          .maybeSingle();

        if (duplicateBatch?.created_by === user.id && duplicateBatch.status === "saved") {
          return jsonResponse({
            success: true,
            batch_id: duplicateBatch.id,
            operator: profile.display_name,
            discord_status: "pending",
            idempotent_replay: true,
          });
        }

        throw new HttpError(409, "Cette demande est déjà en cours de traitement.");
      }

      throw new HttpError(500, "Création du lot impossible.");
    }

    batchId = batch.id;

    for (let i = 0; i < body.items.length; i++) {
      const item = body.items[i];
      const machine: any = machineByName.get(normalizedNames[i]);

      let linkedDepartureId: string | null = null;

      if (body.type === "retour") {
        const { data: departures, error: departureError } = await admin
          .from("operations")
          .select("id")
          .eq("machine_id", machine.id)
          .eq("agency_code", profile.agency_code)
          .eq("movement_category", movementCategory)
          .eq("type", "depart")
          .order("created_at", { ascending: false })
          .limit(50);

        if (departureError) {
          throw new HttpError(500, "Vérification des départs impossible.");
        }

        const { data: returns, error: returnError } = await admin
          .from("operations")
          .select("linked_departure_id")
          .eq("machine_id", machine.id)
          .eq("agency_code", profile.agency_code)
          .eq("movement_category", movementCategory)
          .eq("type", "retour")
          .not("linked_departure_id", "is", null);

        if (returnError) {
          throw new HttpError(500, "Vérification des retours impossible.");
        }

        const closed = new Set(
          (returns ?? []).map((row: any) => row.linked_departure_id),
        );

        linkedDepartureId =
          departures?.find((departure: any) => !closed.has(departure.id))?.id ??
          null;

        // Un retour peut être enregistré même si le départ n'a pas été
        // suivi dans l'application (mise en place ou historique externe).
        // Dans ce cas, linked_departure_id reste null ; aucun faux départ
        // n'est créé et le retour reste consultable dans l'historique machine.
      }

      const isIncident =
        movementCategory === "location" && body.type === "retour" && item.flag === true;

      const { data: operation, error: operationError } = await admin
        .from("operations")
        .insert({
          machine_id: machine.id,
          type: body.type,
          movement_category: movementCategory,
          transport_contract_number: movementCategory === "transport" && item.transport_contract_number != null && String(item.transport_contract_number).trim() ? String(item.transport_contract_number).trim() : null,
          transport_site: movementCategory === "transport" ? String(item.transport_site).trim() : null,
          transport_action: movementCategory === "transport" ? (body.type === "depart" ? "livraison" : "reprise") : null,
          email_requested: emailRequested,
          email_recipient: emailRecipient,
          email_status: emailRequested ? "pending_approval" : "not_requested",
          info_yes: movementCategory === "location" && body.type === "depart" && item.flag === true,
          incident: isIncident,
          comment: item.flag === true
            ? String(item.comment ?? "").trim()
            : null,
          linked_departure_id: linkedDepartureId,
          created_by: user.id,
          agency_code: profile.agency_code,
          batch_id: batchId,
        })
        .select("id")
        .single();

      if (operationError || !operation) {
        console.error("Création opération:", operationError?.message);
        if (operationError?.code === "23505") {
          throw new HttpError(409, "Ce départ a déjà été clôturé par un autre retour.");
        }
        throw new HttpError(500, "Création de l'opération impossible.");
      }

      for (let photoIndex = 0; photoIndex < item.photos.length; photoIndex++) {
        let bytes: Uint8Array;

        try {
          bytes = decodeBase64(item.photos[photoIndex]);
        } catch {
          throw new HttpError(400, `Photo illisible pour ${names[i]}.`);
        }

        if (bytes.byteLength > 5_000_000 || !isJpeg(bytes)) {
          throw new HttpError(400, "Photo invalide ou trop volumineuse.");
        }

        const path = `${operation.id}/${crypto.randomUUID()}.jpg`;

        const { error: uploadError } = await admin.storage
          .from("machine-photos")
          .upload(path, bytes, {
            contentType: "image/jpeg",
            upsert: false,
          });

        if (uploadError) {
          throw new HttpError(500, "Stockage d'une photo impossible.");
        }

        uploadedPaths.push(path);

        const { error: photoError } = await admin
          .from("operation_photos")
          .insert({
            operation_id: operation.id,
            storage_path: path,
            sort_order: photoIndex + 1,
          });

        if (photoError) {
          throw new HttpError(500, "Enregistrement d'une photo impossible.");
        }
      }

      if (isIncident) {
        const { error: ticketError } = await admin
          .from("incident_tickets")
          .insert({ operation_id: operation.id, agency_code: profile.agency_code });

        if (ticketError) {
          throw new HttpError(500, "Création du ticket incident impossible.");
        }
      }

      const { error: jobError } = await admin
        .from("notification_jobs")
        .insert({
          operation_id: operation.id,
          agency_code: profile.agency_code,
          channel: "discord",
          status: "pending",
        });

      if (jobError) {
        throw new HttpError(500, "Création de la notification impossible.");
      }
      // Un seul travail Transport par lot : le worker construit un récapitulatif
      // contenant toutes les machines du même groupe, pas un message par machine.
      if (movementCategory === "transport" && i === 0) {
        const { error: transportJobError } = await admin
          .from("notification_jobs")
          .insert({ operation_id: operation.id, agency_code: profile.agency_code, channel: "transport", status: "pending" });
        if (transportJobError) throw new HttpError(500, "Création du récapitulatif Transport impossible.");
      }
    }

    const { error: finishError } = await admin
      .from("operation_batches")
      .update({ status: "saved" })
      .eq("id", batchId);

    if (finishError) {
      throw new HttpError(500, "Finalisation du lot impossible.");
    }

    return jsonResponse({
      success: true,
      batch_id: batchId,
      operator: profile.display_name,
      discord_status: "pending",
    });
  } catch (error) {
    if (admin && uploadedPaths.length > 0) {
      const { error: storageError } = await admin.storage
        .from("machine-photos")
        .remove(uploadedPaths);

      if (storageError) {
        console.error("Nettoyage Storage:", storageError.message);
      }
    }

    if (admin && batchId) {
      const { error: operationsError } = await admin
        .from("operations")
        .delete()
        .eq("batch_id", batchId);

      if (operationsError) {
        console.error("Nettoyage opérations:", operationsError.message);
      } else {
        const { error: batchCleanupError } = await admin
          .from("operation_batches")
          .delete()
          .eq("id", batchId);

        if (batchCleanupError) {
          console.error("Nettoyage lot:", batchCleanupError.message);
        }
      }
    }

    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status);
    }

    console.error("submit-operation-batch:", error);

    return jsonResponse(
      { error: "Une erreur inattendue est survenue." },
      500,
    );
  }
});
