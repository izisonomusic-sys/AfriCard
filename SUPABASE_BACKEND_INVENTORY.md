# Supabase backend inventory

Source snapshots in this repository were retrieved from the live AfriCard Supabase project on 2026-12-10. These are application source files; no Supabase API keys, webhook secrets, service-role keys, customer documents, or database records are included.

| Edge Function | Live version | Source folder |
|---|---:|---|
| africard-monerails | 46 | `supabase/functions/africard-monerails/` |
| africard-saspay | 12 | `supabase/functions/africard-saspay/` |
| africard-fx-quote | 8 | `supabase/functions/africard-fx-quote/` |
| africard-virtual-numbers | 16 | `supabase/functions/africard-virtual-numbers/` |
| africard-yellowcard | 6 | `supabase/functions/africard-yellowcard/` |
| africard-quidax | 2 | `supabase/functions/africard-quidax/` |
| africard-didit | 12 | `supabase/functions/africard-didit/` |

The repository also contains a subset of the production migration files tracked by the project team. The hosted Supabase project has a longer migration history; the full remote migration history is not recreated by these source snapshots alone. See Supabase Dashboard → Database → Migrations before attempting a fresh database bootstrap.

SasPay's new-deposit action is disabled (HTTP 410) in version 12. The webhook and historical payment verification actions are intentionally retained to finish older deposits that might still be pending.
