# LOX'CORSE MACHINE — Préparation de la V2

> Document de cadrage. La branche `v2-preparation` est isolée de `main`. Aucun changement n'est apporté à la V1 publiée ni au projet Supabase existant.

## 1. Objectif

Construire une V2 réellement utilisable sur les téléphones Android et iPhone, tout en conservant GitHub Pages et Supabase. L'écran d'accueil reste volontairement simple : **Départ** et **Retour**.

## 2. Fonctionnalités validées

### Application et appareils
- PWA installable sur Android et iPhone, affichée en mode application avec icône et nom.
- Chaque téléphone est attribué à une seule personne.
- Un seul responsable/admin peut attribuer, réattribuer ou désactiver un appareil.
- Un collaborateur ne peut pas modifier son attribution.
- Chaque opération conserve l'identité de la personne qui l'a réalisée.
- La caméra est proposée dès l'ouverture du formulaire lorsque le navigateur et les permissions le permettent. Le navigateur peut néanmoins imposer une autorisation ou une action de l'utilisateur.

### Départs groupés
- Un formulaire indépendant par machine : numéro, photos, information supplémentaire oui/non et commentaire obligatoire si oui.
- Action « Départ machine supplémentaire » pour ajouter une autre machine.
- Une validation finale pour tout le groupe.
- Après validation, publier dans Discord un message distinct par machine dans le salon **#départ**.
- Les photos sont jointes directement au message Discord et visibles dans le salon, sans PDF.

### Retours groupés
- Un formulaire indépendant par machine : numéro, photos, incident oui/non et commentaire obligatoire si oui.
- Action « Ajouter un retour (une autre machine) ».
- Une validation finale pour tout le groupe.
- Après validation, publier dans Discord un message distinct par machine dans le salon **#retour**.
- Les photos sont jointes directement au message Discord et visibles dans le salon, sans PDF.

### Incidents Discord
- Pour chaque retour avec incident, créer en plus un ticket individuel dans le salon **#incident**, même si plusieurs machines sont traitées dans un seul retour groupé.
- Le ticket contient le numéro de machine, l'opérateur, la date/heure, le commentaire et les photos du retour.
- États retenus : **À traiter** puis **Résolu**. Une fois résolu, le ticket est archivé/fermé.
- Le message de retour reste également présent dans **#retour** : le ticket incident est un suivi supplémentaire, pas un remplacement.
- Un bot Discord est nécessaire pour gérer les boutons, les changements d'état et l'archivage. Un simple webhook ne suffit pas.

### Archivage et notifications
- **Pas d'envoi automatique par email.**
- **Pas de génération ni d'envoi de PDF dans le fonctionnement prévu.**
- Discord est l'interface de consultation et de suivi : les photos doivent être visibles directement dans les trois salons.
- Supabase conserve les opérations et les fichiers photo originaux en archive indépendante. Discord ne doit pas être l'unique copie : un message ou une pièce jointe peut être supprimé ou devenir inaccessible.
- Les photos seront redimensionnées/compressées pour respecter les limites de pièces jointes Discord, tout en conservant les originaux dans Supabase Storage.

## 3. Architecture proposée

### Partie téléphone (GitHub Pages)
- Interface web mobile-first, installable comme PWA.
- Écran Départ / Retour conservé.
- Formulaires multi-machines avec validation avant envoi.
- Authentification Supabase existante, complétée par un profil et une attribution d'appareil.
- Téléversement des photos vers Supabase Storage puis transmission sécurisée au serveur pour publication Discord.
- Les opérations finales nécessitent une connexion Internet. Une éventuelle sauvegarde de brouillon hors-ligne pourra être étudiée séparément ; ne pas promettre un enregistrement final hors-ligne.

### Partie données (Supabase)
- Conserver les données historiques existantes.
- Ajouter les notions de profil/rôle, appareil attribué, groupe d'opérations et ticket d'incident.
- Conserver les photos originales dans un bucket privé.
- Renforcer les politiques RLS : un collaborateur ne doit pas pouvoir s'attribuer un appareil, changer son rôle ou modifier les données d'un autre utilisateur.
- Toute action privilégiée (administration, publication Discord, gestion des tickets) passe par une fonction serveur. La clé `service_role` ne doit jamais apparaître dans le code public du site.

### Automatisations serveur
- Fonctions Supabase Edge Functions pour contrôler les demandes, enregistrer les opérations et publier les messages/photos dans Discord.
- Bot Discord nécessaire pour les actions interactives « Résolu » et archivage. Les secrets Discord restent côté serveur, jamais dans JavaScript publié.
- Prévoir une file de tâches/reprises : un échec temporaire de publication Discord ne doit pas faire perdre une opération déjà enregistrée dans Supabase.

## 4. Modèle de données cible (à détailler avant migration)

| Élément | Rôle |
|---|---|
| `profiles` | Identité, nom affiché et rôle collaborateur/admin liés à l'utilisateur Supabase |
| `devices` | Identifiant d'installation, statut actif/désactivé et attribution à un profil |
| `operations` | Une opération par machine, avec opérateur et type départ/retour |
| `operation_batches` | Regroupe les opérations validées ensemble lors d'un départ ou retour multi-machines |
| `operation_photos` | Photos originales liées à chaque opération individuelle |
| `incident_tickets` | Machine concernée, opération retour, statut, identifiant du message Discord et dates de résolution/archivage |
| Storage `machine-photos` | Photos originales des opérations, accès privé |
| `notification_jobs` | Tâches de publication Discord, statut, tentatives et erreurs éventuelles |

Les noms et colonnes définitifs seront arrêtés dans un script de migration compatible avec les données V1. Ne pas supprimer ni recréer les tables existantes.

## 5. Sécurité et fiabilité à traiter

1. Vérifier le départ ouvert de la machine en filtrant strictement par machine ; ne pas se limiter aux 20 derniers départs.
2. Assurer qu'un retour groupé ne puisse pas associer un départ d'une autre machine.
3. Éviter les enregistrements partiels : prévoir une validation serveur, un identifiant de groupe et une stratégie de reprise en cas d'échec d'upload ou de publication.
4. Séparer l'enregistrement de l'opération de la publication Discord : un échec Discord ne doit pas faire perdre le départ ou le retour.
5. Conserver un état de publication et permettre de relancer les messages échoués sans créer de doublons.
6. Appliquer RLS à toutes les tables et au Storage ; les droits admin sont vérifiés côté serveur.
7. Ne jamais placer de clé secrète Supabase ou Discord dans les fichiers servis par GitHub Pages.
8. Respecter les limites Discord de taille des pièces jointes ; conserver les photos originales dans Supabase même si une version compressée est publiée.

## 6. Ordre de réalisation

- [ ] A. Préparer les fichiers V2 dans cette branche sans toucher à `main`.
- [ ] B. Définir précisément les tables et politiques RLS, puis relire la migration avant toute exécution Supabase.
- [ ] C. Construire l'authentification, les profils et l'attribution admin des appareils.
- [ ] D. Construire les départs multi-machines et les retours multi-machines.
- [ ] E. Construire l'enregistrement serveur fiable et le stockage des photos originales.
- [ ] F. Créer le bot Discord, les trois salons, les messages individuels et le cycle des tickets À traiter → Résolu → archivé.
- [ ] G. Finaliser l'installation PWA, les icônes et les tests Android/iPhone.
- [ ] H. Tester avec des données de démonstration, puis faire valider la V2 avant toute mise en production.

## 7. Points de configuration à obtenir plus tard

Ces éléments ne bloquent pas la préparation du code, mais seront nécessaires avant les essais réels :
- Serveur Discord et identifiants des trois salons : `#départ`, `#retour`, `#incident`.
- Autorisation de créer/configurer un bot Discord et de lui donner les permissions nécessaires (publier messages, joindre fichiers, gérer les messages/tickets et archiver/fermer selon le mécanisme retenu).
- Nom et prénom du responsable admin, puis liste des collaborateurs et appareils à attribuer.
- Icône/logo final de l'application.

## 8. Configuration Discord initiale

- Identifiant du serveur Discord fourni : `1577075206747586591`.
- La fonction `setup-discord-channels` a été utilisée depuis Supabase et les trois salons `#départ`, `#retour`, `#incident` sont maintenant créés sur le serveur fourni.
- La fonction d'installation ne sert qu'à créer les salons ; elle ne publie pas encore les opérations.
- Les fonctions serveur V2 préparées dans GitHub sont `submit-operation-batch`, `process-discord-jobs` et `discord-interactions`.
- `submit-operation-batch` vérifie le compte et l'appareil, enregistre un lot idempotent, les opérations et les photos originales dans Supabase, puis place une tâche Discord en attente.
- `process-discord-jobs` publie un message individuel par opération et crée un fil individuel pour chaque incident ; les tâches en échec restent relançables.
- `discord-interactions` vérifie les signatures Discord et traite le bouton « Marquer résolu », puis archive le fil incident.
- Secrets serveur déjà configurés par l'utilisateur : `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_SETUP_SECRET`. Les nouvelles fonctions nécessitent également `SUPABASE_SERVICE_ROLE_KEY` et `DISCORD_PUBLIC_KEY` (clé publique de l'application Discord). Aucun secret ne doit être ajouté au dépôt ou communiqué dans le chat.
- Les fonctions V2 et la migration restent à déployer/exécuter après vérification ; aucune migration SQL V2 n'a été exécutée.

## 9. Règle de mise en production

La branche `main` et le site V1 restent inchangés pendant tout le développement. Aucun script SQL ne sera exécuté sur Supabase et aucune modification ne sera publiée sur le site V1 sans validation explicite. La mise en production se fera uniquement après tests et accord.

## 10. État des documents techniques existants

Les fichiers `MIGRATION_V2_DRAFT.sql` et `EDGE_FUNCTION_CONTRACT.md` ont été actualisés pour supprimer les emails/PDF et préparer la file Discord. La migration reste un brouillon non exécuté : elle doit être relue et approuvée avant toute exécution sur Supabase.


## 11. État de préparation des fonctions Discord

- [x] Création des trois salons Discord sur le serveur.
- [x] Préparer `submit-operation-batch` (authentification, attribution téléphone, sauvegarde des photos et opérations, identifiant de requête idempotent).
- [x] Préparer `process-discord-jobs` (messages avec pièces jointes, fils incidents et reprise des échecs).
- [x] Préparer `discord-interactions` (signature Ed25519 et bouton de résolution).
- [ ] Relire et valider la migration SQL V2 ; aucune exécution sans accord explicite.
- [ ] Ajouter les secrets serveur manquants et déployer les trois Edge Functions.
- [ ] Renseigner l'URL d'interactions dans le portail développeur Discord.
- [ ] Tester départ, retour, incident, résolution et reprise sur des machines de test.
