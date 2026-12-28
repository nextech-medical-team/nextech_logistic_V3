# Custom Labels Shopify

Le menu Shopify · Custom Labels est réservé aux administrateurs et responsables. Il reprend le service ShopifyVariantMetafieldImportService du dépôt api_nextech_logistic (bbc5b72).

Le module utilise shopify-products.json dans le répertoire de données du serveur (SHOPIFY_STORE_DOMAIN, SHOPIFY_CLIENT_ID et SHOPIFY_CLIENT_SECRET). La boutique doit correspondre à shopify-readonly.json. Les droits write_products et les définitions mm-google-shopping.custom_label_0 à custom_label_4 sont vérifiés avant toute modification. Ne jamais inclure ces fichiers dans le dépôt.

Saisir un SKU ou importer un fichier XLSX de 2 Mo maximum avec une colonne SKU ou Référence sur la première feuille. Utiliser du texte pour conserver les zéros initiaux. La limite est de 2 000 SKU distincts. Renseigner les valeurs communes, simuler puis contrôler le tableau avant confirmation. Toute référence absente ou ambiguë bloque le lot. Les champs vides sont ignorés.

Les écritures sont groupées par 25 métachamps. Si une opération est interrompue, les lots précédents peuvent déjà avoir été enregistrés. Relancer une simulation pour contrôler les valeurs et consulter le journal des actions. Aucun envoi d’e-mail.
