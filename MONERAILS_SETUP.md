# AfriCard — intégration Monerails

## Prestataire principal
Monerails est le prestataire principal des flux Mobile Money, de l'émission des cartes et du KYC des titulaires de carte. Les appels passent par la fonction Supabase `africard-monerails` ; aucune clé privée Monerails ne doit être placée dans le navigateur.

## Dépôts du portefeuille
Le formulaire de dépôt appelle désormais exclusivement les actions Monerails :
- `list_operators` : charge la liste officielle des opérateurs XOF du pays choisi ;
- `create_collection` : crée une demande d'encaissement côté serveur ;
- `check_collection` : vérifie l'état de la collecte ;
- `authorize_collection` et `resend_collection_otp` : gèrent les opérateurs qui demandent un code OTP.

Le parcours reste sur AfriCard. Le client confirme le paiement sur son téléphone ; si un code est requis, il peut le saisir dans la page AfriCard. Le portefeuille est crédité uniquement après un statut final `succeeded` et par la fonction SQL atomique `monerails_credit_collection`. Le crédit est net des frais facturés par Monerails ; ceux-ci ne sont pas des frais AfriCard.

Pour les devises XOF partagées, toujours transmettre le pays exact. Le Togo utilise `country: "TG"` et XOF. Au Togo, les opérateurs documentés sont Mixx by Yas (code API généralement `TMONEY`) et Moov Money (code `MOOV`). La liste `GET /v1/operators?currency=XOF&country=TG` reste la source de vérité à chaque chargement.

## Webhook Monerails
Endpoint :

`https://hytgdeihbaqmgynojmrk.supabase.co/functions/v1/africard-monerails?action=webhook`

Dans Monerails → Developers → Webhooks, configurer les événements :
- `collection.*`
- `card.*`
- `cardholder.*`

La fonction vérifie le HMAC-SHA256 du corps brut à partir de `Monerail-Signature`, rejette les horodatages trop anciens et déduplique les événements par ID. Le webhook est nécessaire pour réconcilier automatiquement le statut même lorsque le client ferme l'application. Le bouton « Vérifier le paiement » appelle aussi l'API de récupération Monerails.

## Secrets Supabase requis
À configurer dans Supabase → Project Settings → Edge Functions → Secrets :
- `MONERAILS_API_KEY` : clé Live du compte entreprise Monerails, avec les droits Owner ou Finance requis par les opérations utilisées.
- `MONERAILS_WEBHOOK_SECRET` : secret `whsec_…` retourné à la création du webhook.

Ne jamais envoyer ces secrets par chat, ne pas les inscrire dans GitHub et ne pas les mettre dans le front-end. Le mode test doit être exécuté sur un projet Supabase de staging distinct ; la fonction de production bloque les clés `mr_test_` et ignore les événements webhook non-Live.

## Cartes et KYC
- `create_cardholder` transmet les informations et les images de pièce directement à Monerails.
- `cardholder.kyc_updated` met à jour le statut Monerails du titulaire.
- `create_card` émet la carte après validation du titulaire par Monerails et contrôle du solde émetteur.
- `create_card_mobile_money` encaisse le paiement Mobile Money par Monerails avant l'émission.
- `fund_card` recharge une carte via Monerails après débit serveur du portefeuille AfriCard.
- `card_details` récupère les données sensibles de carte à la demande ; le PAN et le CVV ne sont pas stockés dans AfriCard.

Le KYC global AfriCard demeure distinct des autorisations individuelles de chaque fournisseur. Ne jamais transformer un statut en « vérifié » sans confirmation du fournisseur correspondant.

## Désactivation de SasPay pour les nouveaux dépôts
Le formulaire AfriCard n'appelle plus SasPay. L'action `create_deposit` de l'Edge Function historique `africard-saspay` retourne désormais HTTP 410. Les fonctions de vérification et le webhook SasPay restent temporairement actifs afin de réconcilier les anciens dépôts déjà ouverts ; ne pas les supprimer tant que ces dossiers ne sont pas tous terminaux.

## Règles financières
- Aucun frais de dépôt AfriCard n'est ajouté.
- Les frais de collecte Monerails sont affichés séparément et le portefeuille reçoit le montant net.
- Les achats par carte restent soumis à la politique de frais AfriCard existante.
- Ne jamais créditer le portefeuille à la simple création d'une demande ou sur un retour navigateur ; seule une confirmation Monerails signée ou une lecture authentifiée de la collecte avec statut `succeeded` peut déclencher le crédit.


## KYC unique AfriCard (Monerails + Yellow Card)

Le client remplit un seul formulaire KYC dans AfriCard. Après consentement explicite :
- le dossier d'identité est envoyé à Monerails avec les images recto/verso pour l'examen du titulaire ;
- les métadonnées d'identité nécessaires à Yellow Card sont enregistrées une seule fois dans le coffre Supabase Vault, chiffrées AES-256-GCM ; elles seront automatiquement jointes aux transactions Yellow Card quand le parcours Production sera activé.

Les décisions restent indépendantes dans `user_provider_kyc` : `monerails` et `crypto`. Le profil global n'est marqué vérifié que lorsque les deux sont vérifiés. L'accès utilisateur à cette table est en lecture sur ses propres lignes uniquement ; toutes les écritures sont effectuées par les fonctions Edge.

Yellow Card exige les métadonnées KYC du client dans chaque requête receive/send et ne propose pas de validation KYC isolée dans ce parcours API. Sa validation ne peut donc intervenir qu'à l'occasion du premier ordre réel ; l'enregistrement anticipé ne signifie pas que Yellow Card a déjà approuvé le client. Les opérations restent verrouillées tant que KYB et Production ne sont pas prêts.


## Pays de résidence et contrôle KYC — règle Monerails vérifiée le 19 décembre 2026

La documentation officielle Monerails « Cardholders » indique que le champ `country` représente le **pays de résidence** au format ISO 3166-1 alpha-2. Pour la création d'un titulaire de carte, tous les pays sont acceptés sauf les pays soumis aux sanctions internationales globales : Cuba (`CU`), Iran (`IR`), Corée du Nord (`KP`), Syrie (`SY`), Russie (`RU`) et Biélorussie (`BY`). La liste de résidence AfriCard doit suivre cette règle et ne doit pas être confondue avec la couverture Mobile Money.

Règles de vérification publiées par Monerails :
- prénom et nom identiques à la pièce officielle ;
- téléphone au format international E.164 et longueur nationale cohérente avec le pays ;
- date de naissance réelle, titulaire âgé d'au moins 18 ans ;
- types de pièces annoncés : `national_id`, `passport`, `driver_license`, `voters_card` ; le type réellement accepté peut dépendre du pays et l'API peut répondre `id_document_unsupported` ;
- image JPEG/PNG, 4 Mo maximum, au moins 600 × 400 pixels ; recto et verso sauf passeport ;
- adresse avec rue, ville et région/État, cette dernière étant obligatoire lors de l'envoi de la vérification.

Le champ « pays émetteur / nationalité du document » est conservé séparément dans les métadonnées AfriCard. Le contrat `POST /v1/cardholders` documente `country` comme pays de résidence et ne documente pas de champ `document_country` dans son corps : AfriCard ne doit donc pas prétendre que ce champ séparé est un paramètre transmis ou validé par Monerails.

La couverture des encaissements et paiements Mobile Money reste distincte : Monerails publie 22 marchés africains et recommande de récupérer les opérateurs actifs via `GET /v1/operators`. Ne jamais activer un dépôt ou un paiement dans un pays uniquement parce qu'il apparaît dans la liste KYC.

Références officielles :
- https://docs.monerails.com/fr/api-reference/cardholders/
- https://docs.monerails.com/fr/coverage/
- https://docs.monerails.com/fr/guides/cards/
