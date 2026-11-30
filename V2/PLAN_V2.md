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
- Un PDF distinct par machine, archivé et envoyé par email à l'adresse commune.

### Retours groupés
- Un formulaire indépendant par machine : numéro, photos, incident oui/non et commentaire obligatoire si oui.
- Action « Ajouter un retour (une autre machine) ».
- Une validation finale pour tout le groupe.
- Un PDF distinct par machine, archivé et envoyé individuellement à la même adresse commune.

### Incidents Discord
- Pour chaque retour avec incident, créer un ticket/message individuel dans le salon Discord dédié, même si plusieurs machines sont traitées dans un seul retour groupé.
- Le ticket contient le numéro de machine, l'opérateur, la date/heure, le commentaire, les photos et un lien vers le PDF archivé.
- États retenus : **À traiter** puis **Résolu**. Une fois résolu, le ticket est archivé.
- Un simple webhook Discord ne suffit pas pour gérer proprement les boutons, les changements d'état et l'archivage : prévoir un bot Discord ou un service équivalent sécurisé.

## 3. Architecture proposée

### Partie téléphone (GitHub Pages)
- Interface web mobile-first, installable comme PWA.
- Écran Départ / Retour conservé.
- Formulaires multi-machines avec validation avant envoi.
- Authentification Supabase existante, complétée par un profil et une attribution d'appareil.
- Génération des PDF individuels dans le navigateur, puis téléversement sécurisé vers Supabase Storage.
- Les opérations finales nécessitent une connexion Internet. Une éventuelle sauvegarde de brouillon hors-ligne pourra être étudiée séparément ; ne pas promettre un enregistrement final hors-ligne.

### Partie données (Supabase)
- Conserver les données historiques existantes.
- Ajouter les notions de profil/rôle, appareil attribué, groupe d'opérations et ticket d'incident.
- Conserver les photos et PDF dans des buckets privés.
- Renforcer les politiques RLS : un collaborateur ne doit pas pouvoir s'attribuer un appareil, changer son rôle ou modifier les données d'un autre utilisateur.
- Toute action privilégiée (administration, envoi d'emails, publication Discord) passe par une fonction serveur. La clé `service_role` ne doit jamais apparaître dans le code public du site.

### Automatisations serveur
- Fonctions Supabase Edge Functions pour contrôler les demandes, déclencher l'envoi des emails et publier les incidents sur Discord.
- Fournisseur email externe nécessaire (SMTP ou service email). Supabase Edge Functions ne constituent pas à elles seules un service d'envoi d'emails.
- Bot Discord nécessaire pour les actions interactives « Résolu » et archivage. Les secrets email et Discord restent côté serveur, jamais dans JavaScript publié.

## 4. Modèle de données cible (à détailler avant migration)

| Élément | Rôle |
|---|---|
| `profiles` | Identité, nom affiché et rôle collaborateur/admin liés à l'utilisateur Supabase |
| `devices` | Identifiant d'installation, statut actif/désactivé et attribution à un profil |
| `operations` | Une opération par machine, avec opérateur et type départ/retour |
| `operation_batches` | Regroupe les opérations validées ensemble lors d'un départ ou retour multi-machines |
| `operation_photos` | Photos liées à chaque opération individuelle |
| `incident_tickets` | Machine concernée, opération retour, statut, identifiant du message Discord et dates de résolution/archivage |
| Storage `machine-photos` | Photos des opérations, accès privé |
| Storage `operation-pdfs` | PDF individuels archivés, accès privé |

Les noms et colonnes définitifs seront arrêtés dans un script de migration compatible avec les données V1. Ne pas supprimer ni recréer les tables existantes.

## 5. Sécurité et fiabilité à traiter

1. Vérifier le départ ouvert de la machine en filtrant strictement par machine ; ne pas se limiter aux 20 derniers départs.
2. Assurer qu'un retour groupé ne puisse pas associer un départ d'une autre machine.
3. Éviter les enregistrements partiels : prévoir une validation serveur, un identifiant de groupe et une stratégie de reprise en cas d'échec d'upload ou d'envoi.
4. Séparer l'enregistrement de l'opération de l'envoi email/Discord : un échec de notification ne doit pas faire perdre le retour.
5. Conserver un état de livraison et permettre de relancer les notifications échouées sans créer de doublons.
6. Appliquer RLS à toutes les tables et au Storage ; les droits admin sont vérifiés côté serveur.
7. Ne jamais placer de clé secrète Supabase, email ou Discord dans les fichiers servis par GitHub Pages.

## 6. Ordre de réalisation

- [ ] A. Préparer les fichiers V2 dans cette branche sans toucher à `main`.
- [ ] B. Définir précisément les tables et politiques RLS, puis relire la migration avant toute exécution Supabase.
- [ ] C. Construire l'authentification, les profils et l'attribution admin des appareils.
- [ ] D. Construire les départs multi-machines et les retours multi-machines.
- [ ] E. Produire et archiver un PDF par machine.
- [ ] F. Brancher l'envoi email et gérer les échecs/reprises.
- [ ] G. Créer le bot Discord, les tickets individuels et le cycle À traiter → Résolu → archivé.
- [ ] H. Finaliser l'installation PWA, les icônes et les tests Android/iPhone.
- [ ] I. Tester avec des données de démonstration, puis faire valider la V2 avant toute mise en production.

## 7. Points de configuration à obtenir plus tard

Ces éléments ne bloquent pas la préparation du code, mais seront nécessaires avant les essais réels :
- Adresse email commune qui recevra les PDF.
- Fournisseur email/SMTP disponible et autorisation d'utiliser ses identifiants côté serveur.
- Serveur Discord, salon dédié et personne autorisée à installer/configurer le bot.
- Nom et prénom du responsable admin, puis liste des collaborateurs et appareils à attribuer.
- Icône/logo final de l'application.

## 8. Règle de mise en production

La branche `main` et le site V1 restent inchangés pendant tout le développement. Aucun script SQL ne sera exécuté sur Supabase et aucune modification ne sera publiée sur le site V1 sans validation explicite. La mise en production se fera uniquement après tests et accord.
