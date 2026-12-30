# Clés API pour les agents

Étude uniquement. Mathys doit choisir le niveau d’isolation.

| Option | Ce que l’agent peut lire | Limite |
| --- | --- | --- |
| Coffre système puis variable d’environnement du CLI | La vraie clé, via son environnement ou un sous-processus | Simple et compatible, mais ne répond pas au besoin de confidentialité. |
| Coffre puis proxy local isolé | Une URL et un jeton temporaire limité à la tâche | Le CLI doit accepter une URL personnalisée. Le proxy et le coffre doivent être hors des droits de l’agent. |
| Passerelle distante et coffre serveur | Un jeton temporaire, jamais la clé fournisseur | Adapté aux agents ayant tous les droits locaux. Coût d’exploitation et requêtes transitant par le serveur. |

## Recommandation

Choisir le proxy isolé pour les agents confinés. Si l’agent peut lire les processus ou le coffre du même utilisateur, choisir la passerelle distante. Le chiffrement au repos seul ne protège pas contre cette situation. Sous Windows, DPAPI en mode utilisateur déchiffre généralement avec la même identité sur la même machine.

Le client reçoit par variable l’URL du proxy et un jeton révocable de courte durée. Le proxy déchiffre la clé sous une identité séparée et ajoute l’authentification à la sortie. Fixer fournisseur, routes, méthodes, modèles et budget par tâche. Refuser les redirections, supprimer les en-têtes sensibles et exclure les secrets des erreurs, traces et historiques. Tester avec une clé factice et vérifier ce que l’agent peut lire. Même sans voir la clé, il peut dépenser le quota autorisé.

## Références

[OWASP, gestion des secrets](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html), [Microsoft, portée de DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata), [AWS, limites des quotas de passerelle](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html).
