# Contrat serveur V2 — Edge Function submit-operation-batch

Cette fonction est appelée par `V2/app.js`. Elle n'existe pas encore : tant qu'elle n'est pas déployée et testée, le bouton de validation ne peut pas confirmer un enregistrement.

## Entrée attendue

```json
{
  "type": "depart | retour",
  "device_id": "UUID de l'appareil attribué",
  "items": [
    {
      "machine_name": "N° machine",
      "flag": true,
      "comment": "Description si flag=true, sinon null",
      "photos": ["base64 JPEG sans préfixe data URL"]
    }
  ]
}
```

## Contrôles obligatoires côté serveur

1. Vérifier le JWT Supabase et retrouver le profil connecté.
2. Vérifier que le téléphone transmis est actif et attribué à ce même utilisateur.
3. Vérifier type, nombre de machines, taille et type MIME de chaque photo, commentaire si indicateur vrai, et absence de doublons dans le groupe.
4. Créer un identifiant de groupe et une opération par machine.
5. Pour chaque retour, retrouver le départ ouvert de la même machine uniquement ; ne jamais lier une autre machine.
6. Stocker les photos dans le bucket privé `machine-photos` et leurs métadonnées dans `operation_photos`.
7. Générer et archiver un PDF individuel par opération dans `operation-pdfs`.
8. Créer une tâche email par opération. Pour un retour avec incident, créer aussi une tâche Discord individuelle.
9. Utiliser une transaction SQL pour les écritures relationnelles et une stratégie de compensation/nettoyage des objets Storage si un upload échoue.
10. Rendre la fonction idempotente : une nouvelle tentative avec le même identifiant de requête ne doit pas créer de doublons.
11. Ne renvoyer `success:true` qu'après confirmation de l'enregistrement complet. Les notifications peuvent rester en attente dans une file ; leur échec ne doit pas annuler l'opération enregistrée.

## Point de sécurité

La clé `service_role` est uniquement dans les secrets de la fonction serveur. Elle ne doit jamais être envoyée au navigateur ni enregistrée dans le dépôt GitHub. Les tâches email et Discord sont exécutées séparément avec journalisation et reprise.
