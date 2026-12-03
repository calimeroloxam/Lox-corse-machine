# LOX'CORSE MACHINE — V2

Application web mobile de suivi des départs, retours et incidents de machines.

## Architecture

- Frontend statique : `index.html`, `app.js`, `styles.css`, `sw.js`.
- Authentification et base : Supabase Auth + PostgreSQL avec RLS.
- Écritures métier : Edge Function `submit-operation-batch`.
- Notifications : Edge Function `process-discord-jobs`.
- Boutons de résolution Discord : Edge Function `discord-interactions`.
- Photos : bucket privé Supabase Storage `machine-photos` (JPEG).

Le navigateur utilise uniquement une clé **publishable**. La clé `service_role` / `sb_secret` reste exclusivement côté serveur.

## Configuration Supabase

Projet : `hkudjkzhrhjgkuioasjr`

Les fonctions serveur utilisent les variables d'environnement Supabase intégrées :
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

Secrets Discord requis :
- `DISCORD_BOT_TOKEN`
- `DISCORD_GUILD_ID`
- `DISCORD_PUBLIC_KEY` (clé publique de l'application Discord, pour vérifier les signatures des interactions)

Secret de configuration initiale uniquement :
- `DISCORD_SETUP_SECRET`

Optionnel :
- `DISCORD_RESOLVE_ROLE_IDS` : IDs Discord séparés par des virgules. Si renseigné, seuls ces rôles peuvent clôturer un incident. Sinon, tout membre ayant accès au salon incident peut utiliser le bouton.

Les salons texte attendus dans le serveur Discord sont exactement :
- `départ`
- `retour`
- `incident`

Le bot doit pouvoir voir les salons, envoyer des messages, joindre des fichiers, créer des fils publics et gérer/archiver les fils.

La fonction `Setup-discord-channels` sert à l'initialisation. `hyper-function` est conservée pour compatibilité historique ; ne pas l'utiliser pour les nouveaux réglages.

### URL des interactions Discord

Dans le portail développeur Discord, configurer l'URL d'interactions :
`https://hkudjkzhrhjgkuioasjr.supabase.co/functions/v1/discord-interactions`

Cette fonction a `verify_jwt = false` car Discord ne transmet pas de JWT Supabase ; chaque requête est vérifiée avec la signature Ed25519 Discord, l'horodatage, le serveur et le salon autorisés.

## Base de données

- `schema.sql` décrit le schéma V2 complet de référence pour une nouvelle installation.
- Les évolutions appliquées au projet sont versionnées dans `supabase/migrations/`.
- La fonction de soumission exige un profil existant et un téléphone actif attribué à l'utilisateur.
- Les opérations sont lues par les comptes disposant d'un profil applicatif.
- Les écritures opérationnelles et les fichiers passent par les Edge Functions avec le rôle serveur.
- Les photos ne sont pas accessibles directement aux collaborateurs via Storage.

## Déploiement

Avec Supabase CLI installé et le projet lié :

```bash
supabase link --project-ref hkudjkzhrhjgkuioasjr
supabase db push
supabase functions deploy submit-operation-batch
supabase functions deploy process-discord-jobs
supabase functions deploy discord-interactions --no-verify-jwt
```

Conserver `supabase/config.toml` : il définit les paramètres JWT propres à chaque fonction.

Ne jamais placer de clé secrète Supabase ou de token Discord dans le frontend, le dépôt GitHub ou les journaux.

## Parcours opérateur

1. Un administrateur crée le compte dans Supabase Auth.
2. L'administrateur crée le profil collaborateur dans l'application.
3. Le téléphone ouvre l'application une première fois ; son identifiant d'installation est généré localement.
4. L'administrateur associe cet identifiant au collaborateur.
5. Le collaborateur se connecte et peut déclarer des départs/retours avec photos.
6. La fonction serveur enregistre le lot et met les notifications Discord en file d'attente.
7. Le worker publie les messages ; les incidents peuvent être clôturés depuis le bouton Discord.

L'application doit être servie en HTTPS pour accéder à la caméra.
