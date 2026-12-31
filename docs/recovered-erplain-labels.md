# Étiquettes des BL récupérés depuis Erplain

Un BL associé jusque-là affiché en consultation propose maintenant « Choisir le
transporteur et créer l’étiquette », pour les rôles opérationnels et les BL
publiés encore à expédier. Les BL annulés/expédiés restent exclus.

Pour TEMU, l'action relit le BC et le BL dans Erplain et enregistre une livraison
locale avec les seules quantités de ce BL. Aucun nouveau BL, mouvement de stock
ou achat fournisseur n'est créé par cet enregistrement. Les quantités sont
rapprochées par identifiants de lignes/variantes du BC. La commande passe au
circuit par livraison ; ses anciennes étiquettes sont conservées. La reprise est
idempotente par BL. Les achats déjà engagés ou incertains restent bloquants.

Le parcours TEMU partiel existant présente ensuite les services admissibles et
leurs prix. Le choix du service est conservé lors du contrôle juste avant
achat ; l'utilisateur doit confirmer le prix. Les expéditions déjà présentes
chez TEMU sont rapprochées/récupérées avant toute nouvelle commande. Un résultat
d'achat incertain reste en récupération sans rachat. Le statut Prêt à livrer
utilise les transitions permises du parcours existant. Pour les BL récupérés,
les articles/quantités sont relus avant l'achat ; un changement bloque le devis.

Pour un BL associé hors TEMU, le transporteur choisi est enregistré sur la
demande de ce BL et repris par les deux workers partiels. Le routage de la
commande parente reste inchangé. Les restrictions pays, GLS PHARMA pour les
Appels d'offres, poids, suspension et résultat fournisseur incertain restent
appliquées. Aucune nouvelle création directe GLS/GOFO n'est ouverte pour TEMU.

Une flèche « ← Commandes » ferme l'écran d'achat TEMU et ramène aux commandes,
en conservant les filtres déjà saisis. Le retour et le changement de service ne
déclenchent aucun achat. Les boutons sont bloqués pendant une opération active.

Les tests utilisent des fournisseurs simulés et des bases PGlite jetables :
`recovered-temu-bl`, `existing-bl-label`, `partial-temu-label`, ainsi que les
parcours Playwright `recovered-bl-shipping`, `temu-direct-purchase` et
`partial-temu-chain`. Aucun achat réel n'est nécessaire pour valider ce code.

Publication via PR et workflow Déployer V3 / Section 7. Ne pas installer ces
sources directement par SSH sur l'application en production.
