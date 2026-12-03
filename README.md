# École SaaS — gestion d'écoles primaires (multi-établissements)

SaaS multi-tenant dérivé du cahier des charges mono-école : **une seule base PostgreSQL partagée, chaque ligne rattachée à une école (`school_id`)**, plus un back-office pour le propriétaire de la plateforme.

**Stack** : Node 22 + Express + `pg` (SQL direct), React + Vite (polices Fredoka/Nunito embarquées, thème dans frontend/src/styles.css), PostgreSQL 16, PDFKit, Docker.

## Démarrage rapide (Docker)

```powershell
Copy-Item .env.example .env      # puis éditez JWT_SECRET, SUPER_ADMIN_PASSWORD, DB_PASSWORD
docker compose up --build
```

Ouvrez http://localhost:3000

| Qui | Connexion |
|---|---|
| Propriétaire plateforme | identifiant d'école **vide**, `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` |
| 3 écoles de démonstration (si `SEED_DEMO=true`) | `demo`, `jasmin`, `horizon` — comptes `admin@`, `directeur@`, `prof@`, `compta@`, `parent@`, `eleve@` + `<école>.local` — mot de passe `Rôle@école26` (ex. `Directeur@demo26`). Voir le fichier Word des identifiants. `SEED_FORCE=true` régénère les données de démo. |
| Nouvelle école | onglet « Créer mon école » (30 jours d'essai, plan le moins cher) |

## Développement local (sans Docker pour l'app)

```powershell
# 1) une base PostgreSQL (ex. docker run -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:16-alpine)
cd backend
npm install
Copy-Item .env.example .env
npm run seed          # crée le schéma, les plans, le super admin et l'école demo
npm run dev           # API sur :3000

# autre terminal
cd frontend
npm install
npm run dev           # UI sur :5173 (proxy /api → :3000)
```

Tests de bout en bout (194 vérifications, à lancer sur une base fraîchement seedée) : `cd backend; npm test`

## Comment fonctionne le multi-tenant

- **Isolation** : toutes les requêtes métier passent par `repo(table, schoolId)` (`backend/src/db.js`), qui ajoute `school_id = $1` à chaque lecture/modification/suppression et le force à l'insertion. `schoolId` vient toujours du jeton **validé en base**, jamais du client.
- **Clés étrangères** : `checkForeignKeys` (`crud.js`) refuse une référence vers une ligne d'une autre école.
- **Fichiers** : stockés dans `uploads/<schoolId>/`, servis uniquement à un utilisateur de la même école.
- **Connexion** : `école + email + mot de passe` ; le même email peut exister dans plusieurs écoles. Un sous-domaine (`ecole.votredomaine.com`) pré-remplit l'identifiant.
- **Abonnement** : `schools.status` (`TRIAL` / `ACTIVE` / `SUSPENDED`), plan avec limites d'élèves et d'utilisateurs. Essai expiré ou école suspendue → HTTP 402 sur toute l'API.
- **Audit** : chaque ajout/modification/suppression est journalisé (avant/après), ainsi que les envois et consultations de messages.

## Rôles

`SUPER_ADMIN` (plateforme), `ADMIN`, `TEACHER`, `PARENT`, `STUDENT`, `ACCOUNTANT`. Les parents ne voient que leurs enfants, les élèves que leurs propres données, les enseignants ne gèrent que leurs classes.

## Structure

```
backend/db/schema.sql      schéma (idempotent, rejoué au démarrage)
backend/src/db.js          accès aux données scopé par école
backend/src/crud.js        CRUD générique : RBAC, audit, soft delete, contrôle des références
backend/src/routes/*       auth, plateforme, ressources, emploi du temps, notes, paiements, devoirs, messages, annonces
backend/test/smoke.js      tests de bout en bout
frontend/src               React (pages.jsx = écrans, components.jsx = CRUD générique)
```

## Mise en production

1. `JWT_SECRET` long et aléatoire, `SEED_DEMO=false`, mot de passe super admin fort.
2. Placez l'application derrière HTTPS (Railway/Render/Zeabur le fournissent ; sinon Nginx + Let's Encrypt).
3. Sauvegardes quotidiennes : `pg_dump` + volume `uploads` (rétention ≥ 30 jours).
4. E-mails : renseignez `SENDGRID_API_KEY` et `MAIL_FROM` (sinon ils sont seulement écrits dans les logs).

## Limites connues (volontairement hors de cette première version)

- **Facturation des abonnements** : le propriétaire change statut/plan à la main depuis l'écran Plateforme ; pas de passerelle de paiement (Stripe, Konnect…).
- **Push (FCM)** et service worker PWA : seules les notifications internes + e-mail existent ; le manifest PWA est présent mais pas de mode hors-ligne.
- Import/export CSV, photo de l'élève, export comptable, RGPD (consentement, effacement, portabilité) : non implémentés.
- Fichiers sur disque local (volume Docker), pas S3.
- Pas de SMS (notifications internes + e-mail uniquement). Pas de Row Level Security PostgreSQL : l'isolation repose sur le filtre applicatif unique (`repo()`), testé automatiquement.
- Les parents/élèves peuvent lister les titres des évaluations de leur école (sans notes).
- L'interface n'a été vérifiée que par compilation ; l'API est couverte par les tests ci-dessus. Faites un tour manuel de chaque écran avant de l'ouvrir à des utilisateurs.


## Nouveautés de cette version

- **Menu à gauche**, groupé par thème (Pilotage, Scolarité, Personnel, Pédagogie, Finances, Administration). Sur téléphone il devient une barre défilante.
- **Emploi du temps en grille hebdomadaire** (jours en colonnes, heures en lignes) ; vues par classe / enseignant / salle ; clic sur une case pour ajouter un cours, sur un cours pour le modifier ; impression.
- **Contraintes de saisie partout** (`backend/src/validate.js`) : un enseignant / une classe / une salle ne peut pas avoir deux cours en même temps ; un enseignant doit être affecté à la matière dans la classe ; max. 6 h de cours par jour et par enseignant ; cours dans les horaires de l'école (30 min à 3 h) ; évaluation jamais à une date passée, ni un dimanche, ni un jour de congé, ni dans le mauvais trimestre ; notes impossibles avant la date de l'évaluation ; absences jamais dans le futur ; paiements > solde avec confirmation ; doublons refusés (classes, matières, salles, tarifs, élèves, emails) ; capacité de classe et de salle ; dernier administrateur protégé.
- **Ajout d'un élève = fiche parent obligatoire** (nom, email, téléphone, lien). Le compte parent est créé (mot de passe provisoire affiché une fois) ou réutilisé pour un frère / une sœur.
- **Espace propriétaire de la plateforme** visible : lien « Espace propriétaire » sur la page de connexion (owner@platform.local / ChangeMe123! à changer). Tableau de bord, création / gestion / suppression d'écoles, réinitialisation du mot de passe d'un admin, plans, diffusion aux écoles, journal.
- **Modules d'administration de l'école** : Paramètres (horaires, année, trimestres), Calendrier scolaire (congés bloquants), Rapports de direction, Documents (certificat de scolarité, liste de classe en PDF), exports CSV et import CSV d'élèves.

Non couvert : notifications push, SMS, clôture d'année / passage de classe, Row-Level Security PostgreSQL.

## Paiements : échéances automatiques
À l'inscription d'un élève dans une classe, une échéance « À régler » est générée pour chaque tarif applicable (inscription, scolarité…). La comptabilité la **confirme** à réception de l'argent (total ou partiel : le reste redevient « À régler »), ce qui émet le reçu et prévient le parent. « Dispenser » supprime une échéance et réduit le solde. Les paiements libres restent possibles (« + Ajouter »).

## Mot de passe du propriétaire introuvable ?
Le compte propriétaire utilise `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` de votre fichier `.env` (pas forcément `owner@platform.local`). Ces valeurs sont réappliquées à chaque démarrage : modifiez-les puis relancez (`docker compose up -d --build`, ou `npm run reset-owner` dans `backend/` sans Docker).

## Mise en ligne gratuite (Render + Neon)
1. **Neon** (neon.com) : créez un projet gratuit → copiez la *connection string* (elle finit par `?sslmode=require`).
2. **GitHub** : envoyez ce dossier dans un dépôt (privé ou public) — ne commitez pas `.env`.
3. **Render** (render.com) : *New → Blueprint* → choisissez le dépôt (le fichier `render.yaml` est lu automatiquement). Renseignez `DATABASE_URL` (Neon), `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`, puis `APP_URL` (l'adresse `https://ecole-saas-xxxx.onrender.com` donnée par Render, à mettre après le premier déploiement).
4. Ouvrez l'adresse Render : connexion `demo` / `directeur@demo.local` / `Directeur@demo26`, ou « Espace propriétaire ».

Limites du gratuit : le site s'endort après 15 min sans visite (≈1 min pour se réveiller) ; les **fichiers envoyés** (pièces jointes, devoirs rendus) sont perdus à chaque redémarrage car le disque est éphémère ; Neon : 1 Go. Pour un usage réel, passez Render en plan payant avec un disque persistant.


## Module Business Intelligence & aide à la décision

Menu « Pilotage & décision » (rôles Administrateur et Directeur) : 10 tableaux de bord (vue générale, finances, pédagogie, absences, enseignants, inscriptions, communication, ressources, risques, stratégie), calculés à la volée (`backend/src/routes/bi.js`, interface `frontend/src/bi.jsx`).
Le rôle **Directeur** est en lecture seule (aucune création, modification ni suppression).

### Tests
- `DATABASE_URL=… node test/fixture.js && npm test` : 194 vérifications (isolation, droits, contraintes) sur une base de test vide.
- `DATABASE_URL=… npm run test:bi` : 113 vérifications (3 écoles × 6 rôles, BI, rôle Directeur) sur la base de démo.
