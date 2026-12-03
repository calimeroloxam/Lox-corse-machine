# LOX'CORSE MACHINE — V2

Application web mobile de suivi des départs, retours et incidents de machines.

## Architecture

- Frontend statique : `index.html`, `app.js`, `styles.css`, `sw.js`.
- Authentification et base : Supabase Auth + PostgreSQL avec RLS.
- Écritures métier : Edge Function `submit-operation-batch`.
- Notifications : Edge Function `process-discord-jobs`.
- Boutons d'avis d'incident et de résolution Discord, génération du PDF V1 et envoi e-mail Continent après validation : Edge Function `discord-interactions`.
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
- `RESEND_API_KEY` (clé API Resend, uniquement dans les secrets Edge Functions)

Secret de configuration initiale uniquement :
- `DISCORD_SETUP_SECRET`

Optionnel :
- `DISCORD_RESOLVE_ROLE_IDS` : IDs Discord séparés par des virgules. Si renseigné, seuls ces rôles peuvent générer un avis PDF, clôturer un incident et valider un envoi e-mail. Sinon, tout membre ayant accès aux salons de mouvements peut utiliser les boutons.
- `RESEND_FROM_EMAIL` : adresse expéditeur facultative ; par défaut `onboarding@resend.dev` pour les essais Resend.

Les salons Discord attendus sont `#départ`, `#retour`, `#incident`, ainsi que les catégories `Inter Agence` et `Continent`, chacune avec ses salons `#départ` et `#retour`. Le worker crée automatiquement les deux catégories et leurs salons au premier traitement, si le bot possède la permission **Gérer les salons**.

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
5. Le collaborateur se connecte et peut déclarer des départs/retours avec photos. Un retour reste autorisé même si le départ n'a pas été enregistré dans l'application ; lorsqu'un départ ouvert existe, le retour y est automatiquement rattaché.
6. La fonction serveur enregistre le lot et met les notifications Discord en file d'attente.
7. Le worker publie les messages dans la catégorie Discord correspondant au mouvement ; les incidents classiques peuvent être clôturés depuis Discord. Le bouton « Générer l'avis d'incident » ouvre un formulaire en deux étapes (limite de cinq champs par modal Discord), puis publie un PDF V1 dans le fil du ticket.
8. Pour un mouvement **Continent**, l'opérateur peut saisir un destinataire et cocher l'envoi des photos. L'e-mail ne part qu'après validation du bouton dans Discord. Le statut (en attente, envoyé ou échec) et le destinataire sont visibles dans l'historique. Un échec permet de réessayer depuis le bouton Discord.\n\n### Avis d'incident PDF — V1 de test\n\n- Automatique depuis l'opération de retour : nom du matériel et commentaire des dégâts.\n- Saisie Discord : société, téléphone, à l'attention de, numéro de contrat, chantier, rapport d'OT et période (y compris les dates du contrat et la date de retour).\n- Le formulaire intermédiaire expire après 24 heures et ne peut être poursuivi que par l'opérateur qui l'a commencé.\n- Le document est volontairement une première version de démonstration ; sa rédaction et sa mise en page restent à valider et pourront évoluer.

L'application doit être servie en HTTPS pour accéder à la caméra.

**Essais Resend :** `onboarding@resend.dev` ne permet l'envoi qu'aux destinataires autorisés par Resend pour le compte de test. Pour envoyer aux clients, il faudra vérifier un domaine d'expédition professionnel. Ne jamais placer la clé Resend dans le dépôt ou le frontend.
