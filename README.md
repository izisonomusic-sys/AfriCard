# AfriCard

Application mobile-first de portefeuille, cartes virtuelles, vérification d'identité, échanges et numéros virtuels pour l'Afrique de l'Ouest.

## Code source
- `index.html` : application web/PWA.
- `assets/`, `icon.svg`, `manifest.webmanifest`, `sw.js` : ressources et configuration PWA.
- `supabase/functions/` : instantanés des Edge Functions actuellement déployées sur Supabase.
- `supabase/migrations/` : fichiers de migration SQL présents dans ce dépôt, dont les migrations liées aux échanges et au KYC multi-fournisseurs.

Les secrets API ne sont pas inclus dans le dépôt. Voir `MONERAILS_SETUP.md` pour les noms des secrets et le paramétrage du webhook.

## Prestataire principal
Monerails gère les dépôts XOF Mobile Money, les paiements Mobile Money, les cardholders, le KYC d'émetteur et l'émission/recharge des cartes. Les nouveaux dépôts SasPay sont désactivés ; son webhook historique reste temporairement disponible pour finaliser les paiements déjà commencés.

## Développement et déploiement
Le site statique est publié sur Render depuis la branche `main`. Les Edge Functions et la base de données sont hébergées sur Supabase. Les modifications du front-end et des fonctions doivent être testées séparément dans un environnement de staging avant toute opération financière réelle.
