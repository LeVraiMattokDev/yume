# Passerelle distante Yume

Mathys a retenu une passerelle distante. Aucun serveur ni compte fournisseur n’est créé par Yume. La fonction est désactivée sans configuration.

## Décisions avant mise en service

- Choisir un serveur Linux de confiance séparé des agents, sa région, un nom DNS et le budget d’hébergement. Un serveur existant avec systemd, Node 26, Caddy et SSH suffit.
- Désigner l’administrateur et son appareil de confiance. Ne jamais utiliser la machine d’un agent à accès complet pour l’administration, la saisie de la clé ou les accès SSH au serveur.
- Valider le fournisseur OpenAI, la transmission du texte à son API et le plafond par autorisation. Le contrat initial couvre uniquement Chat Completions texte, modèle fixe `gpt-4.1-mini-2025-04-14`, tarif standard USD, hors taxes. Revalider les tarifs avant activation et suspendre le service si les prix ou les conditions changent.

## Installation après validation

Exemple pour un serveur dédié. Le service ne doit jamais être hébergé avec des agents. Ouvrir uniquement HTTPS et l’administration SSH filtrée, ainsi que HTTP si nécessaire au certificat. Utiliser une clé de projet dédiée aux seules opérations utiles. Ne jamais consigner les corps, en-têtes, captures réseau, dumps ou entrées console.

1. Copier le dossier `gateway/` vers `/opt/yume-gateway`, propriété de root, sans droit d’écriture pour le service. Vérifier que `/usr/bin/node` est Node 26. Depuis ce dossier sur le serveur, en administrateur, lancer une seule fois

```sh
node init.mjs
install -m 0644 yume-gateway.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now yume-gateway
```

2. Définir `YUME_GATEWAY_HOST` dans l’environnement de Caddy avec le nom DNS seul. Intégrer le bloc fourni dans sa configuration, valider puis recharger Caddy. Aucune redirection vers un autre fournisseur, aucune publication du port 8788. Les ports 8787 et 8788 doivent rester en boucle locale. Vérifier depuis l’extérieur que `GET /` et `POST /grant` renvoient 404 et que `POST /chat` sans jeton renvoie 403.
3. Sur le poste Yume, configurer uniquement `YUME_GATEWAY_ORIGIN=https://nom-dns` (sans barre finale) dans l’environnement du daemon. Redémarrer le daemon et les sessions MCP. Ne mettre aucune clé dans cet environnement.
4. Sur l’appareil de confiance, accéder au fichier `/etc/yume-gateway/admin` via le canal sécurisé de l’administrateur. Ouvrir un tunnel `ssh -N -L 127.0.0.1:8788:127.0.0.1:8788 operateur@nom-dns` puis visiter `http://127.0.0.1:8788`. Le fichier `master` ne quitte jamais le serveur. Utiliser une session privée sans extensions ni enregistrement des mots de passe.

## Autoriser un appel

Dans un fil existant du desktop local, ouvrir **Settings > Connection > OpenAI > Associer ce fil**. Copier le code vers la console de confiance. Vérifier le fil, renseigner l’accès administrateur, le code, la clé fournisseur et le plafond en centimes USD. Le code contient le fil, l’échéance et l’empreinte du jeton. Il ne contient aucun secret. Un seul accord par code. La clé est demandée pour chaque nouvelle autorisation.

Demander explicitement à l’agent d’utiliser **gateway_chat**. Le texte de cet appel et sa réponse peuvent figurer dans l’historique du fil. Seuls les agents prenant en charge les outils MCP Yume et leurs en-têtes peuvent appeler cet outil. Il ne remplace pas leur propre authentification. Aucun autre outil, fichier, paramètre, URL ou modèle ne peut être transmis à l’API.

La tâche est un fil, tous ses tours inclus pendant 15 minutes à compter de la génération du code. Le budget est commun à ces tours. Le daemon conserve le jeton aléatoire de 256 bits en mémoire. Une preuve liée au fil est requise en plus de l’accès MCP commun. L’agent n’obtient ni la clé OpenAI ni le jeton de la passerelle dans ses arguments. Un agent privilégié qui lit la mémoire locale pourrait utiliser le crédit restant. Le plafond et l’échéance restent imposés à distance.

**Révocation** depuis Yume ou la liste de la console. Après un redémarrage du daemon, utiliser la console. Elle fait foi en cas de panne ou de réponse perdue. La révocation supprime le secret chiffré, interdit les nouveaux appels et bloque le retour des appels en cours, sans annuler les frais déjà engagés. Les lignes expirées sont purgées au plus tard au prochain nettoyage de 30 secondes. Fermer la session privée et le tunnel. En cas de compromission, révoquer aussi la clé chez OpenAI, arrêter le service, renouveler les deux fichiers de secrets et invalider les autorisations existantes avant redémarrage.

## Plafond et chiffrement

SQLite conserve uniquement l’empreinte du jeton, les métadonnées et la clé chiffrée en AES-256-GCM avec nonce aléatoire de 96 bits. L’identifiant, le fil, l’échéance et le plafond sont authentifiés. La clé maître est fournie par systemd séparément de la base. La passerelle déchiffre la clé en mémoire pour l’en-tête sortant. Le serveur et son administrateur font partie du périmètre de confiance.

Chaque accord porte sur 0,43 à 100 USD. Avant chaque appel, la passerelle réserve atomiquement 0,4206688 USD, soit 1 047 576 jetons en entrée à 0,40 USD par million et 1 024 en sortie à 1,60 USD par million. L’entrée est aussi limitée à 8 192 caractères. Le solde inutilisé est recrédité après confirmation de la consommation. Les entrées en cache sont comptées au tarif plein. En cas d’incertitude, la réservation reste déduite. Un faible reliquat peut donc rester inutilisable. Le plafond concerne cette autorisation et ce tarif, pas les autres usages de la clé ni la facture globale. Ne pas restaurer une ancienne base avec des autorisations encore valides.

## Vérification sans dépense

Depuis la racine, `node --test scripts/gateway.test.mjs` utilise une clé factice, deux ports locaux éphémères et un fournisseur simulé. Le test MCP est dans `packages/daemon/test/gateway.test.ts`. Aucun appel fournisseur réel n’est nécessaire.

## Références

[Tarifs, limites et version du modèle](https://developers.openai.com/api/docs/models/gpt-4.1-mini) · [API Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/) · [OWASP, stockage chiffré](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html) · [OWASP, gestion des secrets](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
