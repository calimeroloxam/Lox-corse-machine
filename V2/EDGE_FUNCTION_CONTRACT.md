# Contrat serveur V2 — enregistrement groupé et publication Discord

## État
Le frontend appelle `submit-operation-batch`. La fonction est en cours de préparation dans cette branche. Aucune migration SQL n'a été exécutée et aucune Edge Function V2 n'est déployée par ce dépôt.

## Entrée
```json
{
  "request_id": "UUID stable conservé lors des nouvelles tentatives",
  "type": "depart | retour",
  "device_id": "UUID de l'appareil attribué",
  "items": [
    {
      "machine_name": "nom exact existant dans public.machines",
      "flag": true,
      "comment": "texte obligatoire si flag=true, sinon null",
      "photos": ["base64 JPEG sans préfixe data URL"]
    }
  ]
}
```

## Enregistrement
- Vérifier le JWT avec Supabase Auth.
- Vérifier le profil et l'appareil actif attribué à l'utilisateur.
- Résoudre chaque machine par son nom exact dans la table V1 `machines`.
- Pour un retour, lier uniquement le dernier départ encore ouvert de cette même machine via `linked_departure_id`.
- Créer un lot idempotent, une opération par machine, les photos originales dans le bucket privé `machine-photos`, les lignes `operation_photos`, les tickets d'incident et une tâche Discord par opération.
- Une erreur de traitement déclenche une compensation des lignes et fichiers déjà créés. Une clé `request_id` stable évite de créer un second lot lors d'une nouvelle tentative.
- La réponse `success:true` confirme l'enregistrement Supabase, pas la publication Discord.

## Publication Discord
Les tâches Discord sont séparées de l'enregistrement. Elles peuvent rester en attente ou échouer temporairement sans perdre les opérations. Le traitement doit être relançable et idempotent ; les identifiants de messages Discord sont enregistrés pour éviter les doublons.

## Discord
- `#départ` : un message par machine et par départ, avec opérateur, date/heure et photos.
- `#retour` : un message par machine et par retour.
- `#incident` : un message et un fil public individuel par machine incidente, avec bouton « Marquer résolu » ; le fil est archivé après résolution.
- Les photos envoyées à Discord sont des copies JPEG compressées ; les originaux Supabase restent conservés.

## Secrets serveur
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`. Le traitement des interactions nécessitera également la clé publique Discord `DISCORD_PUBLIC_KEY`. Aucun secret ne doit être placé dans le frontend ou le dépôt.
