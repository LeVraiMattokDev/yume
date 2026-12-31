# Coffre local Yume sous Windows

La clé API se saisit dans [une fenêtre Windows dédiée](screenshots/vault.png). Le proxy fonctionne sur le même PC que Yume, sous un compte Windows standard distinct. Aucun hébergement, domaine ou tunnel à prévoir. Le texte envoyé à OpenAI quitte le PC et les appels réels sont facturés.

## Limites de sécurité

**Un agent avec accès complet à la machine peut compromettre cette protection.** Un administrateur local ou un agent capable de contrôler la session du coffre peut observer la saisie, lire un processus, modifier un exécutable ou utiliser le coffre à votre place. DPAPI protège les données au repos dans le contexte du compte du coffre. Il ne protège pas contre du code qui tourne déjà dans ce compte. Un agent ayant accès à la mémoire du daemon peut consommer le crédit d’un fil. Un agent en accès complet sous le même compte que le daemon peut aussi piloter Yume et faire travailler un autre fil autorisé. L’isolation entre fils évite les erreurs, elle n’arrête pas un agent malveillant. Seul le plafond borne alors la dépense. Le plafond n’est plus fiable si l’agent contrôle le proxy ou sa base.

Le proxy refuse une exécution élevée et vérifie que le compte déclaré des agents est différent du sien. Cette vérification repose sur le nom fourni. Il refuse aussi de démarrer hors de `Program Files` ou dans une session Windows ouverte par un autre compte, donc avec `runas`. Sur un même bureau, tout programme peut enregistrer les frappes au clavier, clé comprise. Les agents ne doivent pas avoir de droits administrateur, même sans élévation. Le coffre ne peut pas le vérifier. Ne pas accorder de clé si le PC n’est pas de confiance. Ne jamais la saisir dans un fil, un terminal ou le presse-papiers de la session des agents.

Limites restantes :

- **Port 8787 occupé par un autre programme.** Quand le coffre est fermé, un programme local peut prendre sa place. Il ne reçoit aucun secret réutilisable, mais il peut lire le texte envoyé et inventer une réponse. Le coffre refuse alors de démarrer. Fermer le programme en cause et ne pas se fier aux réponses reçues entre-temps.
- **Code remplacé pendant la copie.** Un agent qui modifie le fichier partagé peut y mettre son propre code. Comparer le code complet à celui affiché par Yume avant d’autoriser.
- **Mémoire.** La clé maître et la clé API passent par des chaînes PowerShell et JavaScript, impossibles à effacer de façon sûre. Seuls les tampons binaires sont remis à zéro. Un vidage mémoire ou le fichier d’échange de Windows peut les contenir. Chiffrer le disque avec BitLocker.
- **Presse-papiers.** Désactiver l’historique et la synchronisation du presse-papiers Windows dans le compte du coffre.

## Mise en route

1. Prévoir un second compte Windows local standard pour le coffre, avec son propre profil et un mot de passe. Dans la session habituelle, relever le résultat de `whoami` pour identifier le compte des agents. Installer Node.js 26 x64 dans `C:\Program Files\nodejs`. Depuis une copie vérifiée de cette version, placer `Vault.ps1`, `main.mjs` et `service.mjs` du dossier `gateway` dans `C:\Program Files\YumeVault`. Seuls les administrateurs doivent pouvoir modifier ces fichiers. Ne pas lancer le coffre depuis un dépôt modifiable par les agents.
2. Dans la session des agents, définir uniquement `YUME_LOCAL_PROXY=1` pour le daemon, puis redémarrer Yume, le daemon et les sessions MCP. La fonctionnalité est désactivée par défaut. L’ancienne adresse distante est ignorée.
3. Ouvrir une session Windows avec le compte du coffre, par exemple avec **Changer d’utilisateur**, puis Windows PowerShell 5.1 sans élévation. Remplacer `PC\Mathys` par le compte des agents relevé à la première étape. Respecter la politique de signature PowerShell du PC.

```powershell
powershell.exe -NoProfile -STA -File "C:\Program Files\YumeVault\Vault.ps1" -AgentAccount "PC\Mathys"
```

4. Garder le coffre ouvert. Dans un fil existant du desktop local, utiliser **Settings > Connection > OpenAI > Associer ce fil**. Copier le code public dans le coffre, par exemple via un fichier texte partagé entre les deux sessions. Vérifier le fil et le code complet avant validation. Ne transférer que le code. Renseigner la clé OpenAI et le plafond en centimes USD dans le coffre. Le formulaire efface le champ après soumission. Utiliser une clé de projet dédiée. Chaque autorisation demande une nouvelle saisie.
5. Demander à l’agent d’utiliser **gateway_chat**. Seuls les agents prenant en charge les outils MCP Yume et leurs en-têtes peuvent l’utiliser. L’outil ne remplace pas leur authentification. Les textes des appels et les réponses peuvent figurer dans l’historique du fil.

## Accès et révocation

La tâche correspond à un fil, tous ses tours inclus pendant 15 minutes à compter de la création du code. Le code contient le fil, l’échéance et une clé publique Ed25519. Il ne contient aucun secret. Le daemon conserve la clé privée en mémoire et signe chaque requête : action, texte, heure et numéro unique. Le coffre refuse une requête déjà vue ou vieille d’une minute, même après un redémarrage. Le daemon vérifie une preuve MCP propre au fil et contacte exclusivement `127.0.0.1:8787`, sans proxy système ni redirection. Le port accepte uniquement les requêtes POST signées pour le texte et la révocation. Il refuse celles des pages web (en-tête `Origin`) et tout autre nom d’hôte que `127.0.0.1:8787`. L’administration et la clé passent par les tubes privés entre la fenêtre et son processus enfant. Seul celui-ci ajoute la clé à l’en-tête HTTPS vers OpenAI.

**Révoquer** dans Yume ou dans le coffre bloque les appels suivants et la restitution des réponses en cours. Les appels déjà envoyés peuvent rester facturés. Si le coffre est fermé, Yume signale une erreur et oublie seulement sa clé privée, sans laquelle le daemon ne peut plus signer. L’autorisation reste enregistrée dans le coffre jusqu’à son échéance : la révoquer aussi dans sa liste à la réouverture. Après un redémarrage du daemon, utiliser la liste du coffre. Fermer le coffre arrête le proxy mais ne révoque pas les autorisations encore valides à la réouverture. En cas de doute, révoquer aussi la clé chez OpenAI.

## Stockage et dépenses

La base SQLite se trouve dans `%LOCALAPPDATA%\YumeVault` du compte du coffre. Seuls ce compte et le système Windows ont accès au dossier. Les clés sont chiffrées individuellement en AES-256-GCM, nonce aléatoire de 96 bits, avec le fil, la clé publique, l’échéance et le plafond authentifiés. Le solde restant ne l’est pas. Le fichier `master.dpapi` contient la clé maître protégée par Windows DPAPI en mode CurrentUser. La clé fournisseur existe en clair en mémoire pendant la saisie et l’appel. Le proxy purge les autorisations expirées au démarrage et toutes les 30 secondes.

Modèle unique `gpt-4.1-mini-2025-04-14`, Chat Completions texte au tarif standard USD hors taxes. Vérifier les tarifs avant activation et interrompre l’utilisation en cas de changement.

Chaque accord porte sur 0,43 à 100 USD. Avant chaque appel, la passerelle réserve atomiquement 0,4206688 USD, soit 1 047 576 jetons en entrée à 0,40 USD par million et 1 024 en sortie à 1,60 USD par million. L’entrée est aussi limitée à 8 192 caractères. Le solde inutilisé est recrédité après confirmation de la consommation. Les entrées en cache sont comptées au tarif plein. En cas d’incertitude, la réservation reste déduite. Un faible reliquat peut donc rester inutilisable. Le plafond concerne cette autorisation et ce tarif, pas les autres usages de la clé ni la facture globale. Ne pas restaurer une ancienne base avec des autorisations encore valides.

## Vérification sans dépense

Depuis la racine du dépôt, `node --test scripts/gateway.test.mjs` teste le proxy avec un fournisseur simulé. Le test MCP est dans `packages/daemon/test/gateway.test.ts`. Sur Windows avec le port 8787 libre, `powershell.exe -NoProfile -STA -File gateway/Vault.ps1 -SelfTest` utilise un dossier temporaire et une clé factice. Il vérifie DPAPI, les droits du dossier, la session Windows, le processus enfant, la création et la révocation sans appel à OpenAI. Le mode test ne donne jamais accès au coffre de production.

## Références

[Tarifs, limites et version du modèle](https://developers.openai.com/api/docs/models/gpt-4.1-mini) · [API Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/) · [OWASP, stockage chiffré](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html) · [OWASP, gestion des secrets](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)

[Microsoft, portée de DPAPI](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.dataprotectionscope)
