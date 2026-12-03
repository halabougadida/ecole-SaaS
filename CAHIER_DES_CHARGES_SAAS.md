# Addendum SaaS au cahier des charges « Gestion d'école primaire »

*Ce document modifie le cahier des charges mono-école du 20 octobre 2026. Tout ce qui n'est pas mentionné ici reste inchangé.*

## 1. Changements de périmètre

| Cahier mono-école | Version SaaS |
|---|---|
| « Un seul établissement : pas d'isolation multi-tenant » | **Plusieurs écoles sur une même instance**, isolées entre elles |
| « Un seul domaine » | Une URL unique pour la plateforme ; l'école se choisit par identifiant (ou sous-domaine) |
| Rôle « Super Admin (SaaS) » supprimé | **Rétabli** : propriétaire de la plateforme |
| Multi-tenancy, back-office SaaS, facturation : exclus (V2+) | **Inclus** (voir §2 et §3) ; la facturation en ligne reste en V2 |
| `annee_scolaire` sur les tables métier | Conservé ; l'année courante est un paramètre **par école** |

## 2. Exigences multi-tenant

1. **Modèle** : base PostgreSQL partagée, colonne `school_id` obligatoire sur toute table métier.
2. **Isolation** : aucune requête métier ne peut lire ou écrire hors de l'école de l'utilisateur connecté ; l'école est déduite du jeton validé côté serveur, jamais d'un paramètre client. Les clés étrangères doivent pointer vers la même école.
3. **Fichiers** : stockés par école ; accès refusé aux utilisateurs d'une autre école.
4. **Identité** : un e-mail est unique *par école* ; la connexion se fait avec école + e-mail + mot de passe.
5. **Journalisation** : les actions sont attribuées à l'école et à l'utilisateur ; chaque administrateur ne consulte que son propre journal.

## 3. Back-office plateforme (SUPER_ADMIN)

- Tableau de bord : nombre d'écoles (actives / essai / suspendues), nombre d'élèves, revenu mensuel récurrent.
- Gestion des écoles : consultation, changement de plan, suspension / réactivation.
- Gestion des **plans** : nom, prix mensuel, nombre maximal d'élèves et d'utilisateurs.
- Inscription en libre-service d'une école : création de l'école + de son administrateur, **essai de 30 jours** sur le plan le moins cher.
- Application des limites du plan (refus à la création au-delà du quota) et du statut (essai expiré ou suspendu → accès bloqué, HTTP 402).

## 4. Critères d'acceptation supplémentaires

8. Un administrateur de l'école B ne peut ni lire, ni modifier, ni supprimer, ni référencer une donnée de l'école A (tests automatisés).
9. Un utilisateur peut créer une école en moins de 2 minutes et se connecter immédiatement.
10. Suspendre une école bloque tous ses utilisateurs sans toucher aux autres.
11. Atteindre le quota d'élèves du plan empêche d'en ajouter, avec un message explicite.

## 5. Priorisation MoSCoW mise à jour

| Priorité | Fonctionnalités |
|---|---|
| **Must** | Tout le Must du cahier initial + isolation multi-tenant, inscription d'école, plans et limites, back-office plateforme |
| **Should** | Should du cahier initial + sous-domaine par école, relances automatiques d'impayés |
| **Could** | Facturation en ligne des abonnements (Stripe / Konnect), domaine personnalisé par école, tableau de bord d'usage par école |
| **Won't (V2)** | Application native, intégrations gouvernementales, import/export CSV, RGPD outillé (effacement/portabilité) |

## 6. Points à décider

- **Tarification** : prix et quotas des plans (valeurs actuelles de démonstration : Starter 0 / 60 élèves, Pro 49 / 300, Premium 99 / 1000).
- **Passerelle de paiement** des abonnements (Stripe n'est pas disponible dans tous les pays ; en Tunisie, voir Konnect/Paymee).
- **Hébergement des données** : région, sauvegardes et durée de rétention par école, RGPD / loi organique tunisienne sur les données personnelles.
