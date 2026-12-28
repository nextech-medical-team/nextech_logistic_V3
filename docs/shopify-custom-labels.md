# Custom Labels Shopify

Le menu Shopify · Custom Labels est réservé aux administrateurs et responsables. Il reprend le service ShopifyVariantMetafieldImportService du dépôt api_nextech_logistic (bbc5b72).

Configurer dans l’environnement du serveur V3 les variables SHOPIFY_LABELS_DOMAIN (nom de domaine myshopify.com seul), SHOPIFY_LABELS_CLIENT_ID et SHOPIFY_LABELS_CLIENT_SECRET pour une application autorisée à modifier les produits (write_products). Conserver séparés les accès de collecte en lecture seule. Les définitions de variante mm-google-shopping.custom_label_0 à custom_label_4 doivent exister pour les champs choisis.

Saisir un SKU ou importer un fichier XLSX de 2 Mo maximum avec une colonne SKU ou Référence sur la première feuille. Utiliser du texte pour conserver les zéros initiaux. La limite est de 2 000 SKU distincts. Renseigner les valeurs communes, simuler puis contrôler le tableau avant confirmation. Toute référence absente ou ambiguë bloque le lot. Les champs vides sont ignorés.

Les écritures sont groupées par 25 métachamps. Si une opération est interrompue, les lots précédents peuvent déjà avoir été enregistrés. Relancer une simulation pour contrôler les valeurs et consulter le journal des actions. Aucun envoi d’e-mail.
