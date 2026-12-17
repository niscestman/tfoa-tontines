# T.FOA — Tontines individuelles & Crochet

Site vitrine et application web installable (PWA) pour **T.FOA**, Grand Marché de Port-Bouët, Abidjan.
Les clientes commandent un lot de tontine, règlent leurs échéances par **Wave** (ou en espèces auprès de la gérante) et chaque paiement confirmé coche automatiquement la bonne case de l’échéancier.

## Ce que fait l’application

- **Site public responsive** (`/`) : présentation de T.FOA, des 5 lots de tontine, du crochet, contact WhatsApp (`+225 03 85 82 59`), bouton d’installation de l’application.
- **PWA installable** : `manifest.webmanifest`, service worker (`sw.js`), icônes 192/512 px, mode plein écran. Sur Android/Chrome, une bannière « Installer l’application » apparaît ; sur iPhone (Safari), « Partager → Sur l’écran d’accueil ».
- **Commande** (`/commander`) : création de compte en 30 secondes (nom, téléphone, mot de passe) puis réservation d’un lot. L’échéancier est calculé automatiquement par le serveur (aucun montant saisi côté client).
- **Espace cliente** (`/espace`) : chaque tontine s’affiche comme la **fiche d’inscription papier** (en-tête cliente, montant de la cotisation, kit Homme/Femme, grille calendrier par mois où chaque jour payé est barré et cliquable pour régler l’échéance), quelle que soit la fréquence (quotidienne, hebdomadaire ou mensuelle).
- **Paiement** (`/paiement`) :
  - `PAYMENT_MODE=demo` : parcours complet sans argent réel (bouton « Simuler le paiement ») pour tester la caisse et le cochage automatique.
  - `PAYMENT_MODE=wave` : création d’une session **Wave Business Checkout**, redirection vers Wave, confirmation par **webhook signé** + vérification de secours via l’API Wave (`GET /v1/checkout/sessions/:id`) au retour sur le site.
- **Administration** (`/admin`) : tableau de bord (CA encaissé du mois, clientes, tontines actives, échéances en retard), liste des commandes, **fiche de cotisation imprimable façon fiche papier** (en-tête cliente, montant de la cotisation, kit Homme/Femme, grille calendrier par mois où chaque jour encaissé est barré ; un clic sur un jour l’encaisse en espèces), gestion des tontines (création / modification / ouverture / fermeture, fréquence **quotidienne** pour les tontines type Saint-Valentin), liste des clientes.

## Démarrage rapide

Pré-requis : **Node.js ≥ 20** (testé avec Node 22).

```powershell
npm install
Copy-Item .env.example .env
# Éditez .env : ADMIN_PASSWORD, SESSION_SECRET, etc.
npm run dev
```

- Site : http://localhost:3000
- Administration : http://localhost:3000/admin
- Identifiant admin : `ADMIN_PHONE` (par défaut `+225 03 85 82 59`)
- Mot de passe admin : valeur de `ADMIN_PASSWORD` dans `.env`

> Le compte admin et les 5 lots de démonstration sont créés **au premier démarrage uniquement** (`initDb`). Tous les lots par défaut sont en **cotisation quotidienne de 500 F/jour** (du 1er décembre 2026 jusqu’au paiement complet), dont la Tontine Spéciale Saint-Valentin. Si vous changez `ADMIN_PASSWORD` ensuite, supprimez `data/tfoa.db` en développement (ou mettez à jour le hash en base) : le seed ne réécrit pas un admin existant.

### Lancer les tests

```powershell
npm test
```

8 tests d’intégration (base SQLite temporaire, mode démo) : catalogue public, validation d’inscription, parcours complet inscription → commande → paiement → cochage automatique, protection CSRF, contrôle d’accès cliente/admin, encaissement espèces + vue d’ensemble admin, tontine quotidienne avec grille calendrier / kit / encaissement, service des pages publiques et de la PWA.

## Configuration (`.env`)

| Variable | Rôle |
| --- | --- |
| `NODE_ENV` | `production` active les contrôles stricts (HTTPS, secrets). |
| `PORT` | Port d’écoute (3000 par défaut). |
| `APP_URL` | URL publique **HTTPS** en production (utilisée pour les URL de retour Wave). Sur Render, `RENDER_EXTERNAL_URL` est utilisée automatiquement si `APP_URL` est vide. À définir explicitement dès qu’un domaine personnalisé est branché. |
| `DATABASE_PATH` | Fichier SQLite (`./data/tfoa.db` par défaut). |
| `ADMIN_NAME`, `ADMIN_PHONE` | Identité du compte gérante (téléphone normalisé en `+225...`). |
| `ADMIN_PASSWORD` | Mot de passe admin, **12 caractères minimum** en production. |
| `SESSION_SECRET` | Chaîne aléatoire, **32 caractères minimum** en production. |
| `PAYMENT_MODE` | `demo` (aucun argent réel) ou `wave` (paiements réels). |
| `WAVE_API_KEY` | Clé API Wave Business (obligatoire si `PAYMENT_MODE=wave`). |
| `WAVE_SIGNING_SECRET` | Secret de signature des requêtes Wave (optionnel, recommandé). |
| `WAVE_WEBHOOK_SECRET` | Secret du webhook Wave (obligatoire pour la confirmation automatique). |
| `TRUST_PROXY` | `1` derrière un reverse proxy de confiance (HTTPS, Render, Railway, Nginx…). |

## Paiements Wave : comment fonctionne le cochage automatique

**Réponse claire : un simple lien de paiement Wave statique ne permet PAS de savoir quelle échéance a été payée.** Le lien statique ne transmet pas de référence de commande exploitable et Wave n’envoie aucune notification vérifiable pour ce type de lien. Le cochage resterait donc manuel.

**En revanche, l’automatisation complète est possible avec l’API Wave Business Checkout** (compte marchand Wave Business) :

1. À chaque clic « Payer cette échéance », le serveur calcule le montant de l’échéance, génère une référence unique `TFOA-PAY-…` et crée une session Checkout via `POST https://api.wave.com/v1/checkout/sessions` avec `client_reference`, `success_url` et `error_url`.
2. La cliente est redirigée vers `wave_launch_url` et paie dans Wave.
3. Wave appelle le webhook `POST https://<votre-domaine>/api/webhooks/wave` (signature `Wave-Signature` vérifiée en HMAC-SHA256, tolérance de 5 minutes, événements dédupliqués par `id`). Le serveur vérifie que **le montant, la devise et la référence** correspondent avant de marquer le paiement `succeeded`, de cocher l’échéance et de passer la commande en `completed` si tout est réglé.
4. En secours (webhook non reçu ou retardé), la page de retour `/paiement` appelle `POST /api/payments/:reference/sync`, qui interroge l’API Wave et applique la même vérification de montant/référence.

### Activer le mode réel

1. Ouvrir un compte **Wave Business** (marchand) et récupérer la clé API dans le portail Développeurs.
2. Renseigner dans `.env` :
   ```env
   NODE_ENV=production
   APP_URL=https://votre-domaine.com
   PAYMENT_MODE=wave
   WAVE_API_KEY=...
   WAVE_SIGNING_SECRET=...        # si proposé par votre compte
   WAVE_WEBHOOK_SECRET=...
   ```
3. Enregistrer le webhook `https://votre-domaine.com/api/webhooks/wave` et copier le secret fourni dans `WAVE_WEBHOOK_SECRET`.
4. Redémarrer le serveur avec `npm start` derrière HTTPS.

Tant que le compte Wave Business n’est pas prêt, laissez `PAYMENT_MODE=demo` : le site fonctionne intégralement (commande, suivi, encaissement espèces) et le bouton de paiement affiche un parcours de démonstration clairement signalé.

> Si les identifiants Wave ne sont pas encore disponibles, l’encaissement **espèces** par la gérante dans `/admin` reste la solution de repli immédiate : il coche aussi automatiquement l’échéance.

## Sécurité

- Mots de passe hashés avec **scrypt** (sel aléatoire par compte), jamais stockés en clair.
- Sessions serveur : jeton aléatoire stocké **hashé** en base, cookie `HttpOnly`, `SameSite=Lax`, `Secure` en production, expiration et purge.
- **CSRF** : jeton retourné par `/api/auth/me` à envoyer dans l’en-tête `X-CSRF-Token` pour toute écriture ; vérification d’origine en complément.
- **Helmet** (CSP stricte sans scripts inline, `frame-ancestors 'none'`, etc.), en-têtes de sécurité.
- **Rate limiting** global et renforcé sur la connexion/inscription et la création de paiements.
- **Zod** pour valider toutes les entrées ; montants, échéanciers et totaux calculés **côté serveur**.
- Contrôle d’accès : une cliente ne voit que ses commandes et paiements ; les routes `/api/admin/*` exigent le rôle `admin`.
- Webhook Wave : corps brut conservé, **signature HMAC vérifiée** en temps constant, déduplication par identifiant d’événement, contrôle montant/devise/référence.
- Transactions SQLite pour les opérations critiques (commande, paiement, cochage), index unique empêchant deux paiements réussis sur la même échéance.
- **Journal d’audit** (`audit_logs`) : création de commande, paiements Wave/espèces, événements webhook, actions admin.
- Aucune clé Wave ni secret n’est exposé au frontend ; le site et l’API sont servis par le même serveur Express 5.

### À faire avant mise en ligne

- Changer `ADMIN_PASSWORD` (18+ caractères) et `SESSION_SECRET` (48+ caractères aléatoires).
- Servir le site **exclusivement en HTTPS** (reverse proxy avec certificat, `TRUST_PROXY=1`).
- Sauvegarder régulièrement le fichier `data/tfoa.db` (et `-wal`/`-shm` ou via `sqlite3 .backup`).
- Ne jamais committer `.env` ni `data/*.db` (déjà exclus par `.gitignore`).

## Structure du projet

```
server/
  index.js          Démarrage HTTP
  app.js            Express 5, sécurité, routes, fallback SPA/404
  config.js         Lecture et validation de la configuration
  db.js             Schéma SQLite, seed admin + 4 lots, audit
  security.js       scrypt, jetons, normalisation téléphone, dates
  auth.js           Inscription, connexion, sessions, CSRF
  services.js       Commandes, échéanciers, paiements, sync Wave
  wave.js           Client API Wave + vérification des webhooks
  http.js           HttpError, wrappers, validation Zod
  routes/           public.js, client.js, admin.js, webhooks.js
public/
  index.html, commander.html, espace.html, paiement.html, admin.html, 404.html
  css/styles.css    Design system (vert forêt, crème, citron vert)
  js/               utils, api, ui, app, commander, espace, paiement, admin
  assets/           Logo et illustrations SVG, icônes PNG, sprite d’icônes
  manifest.webmanifest, sw.js
tests/integration.test.js
scripts/make-icons.ps1   Régénération des icônes PNG (optionnel)
```

## Déploiement

### Pourquoi pas GitHub Pages seul ?

GitHub Pages ne sert que des fichiers **statiques** (HTML/CSS/JS). Or T.FOA a besoin d’un serveur Node.js et d’une base SQLite pour les comptes, les commandes, les paiements Wave, le webhook et l’administration : ces parties ne peuvent donc pas tourner sur GitHub Pages. La solution durable recommandée est **GitHub (code) + Render (application Docker + disque persistant + HTTPS)** : Render redéploie automatiquement à chaque `git push`, et le lien HTTPS reste actif sans votre PC.

### Déploiement permanent sur Render (recommandé)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/niscestman/tfoa-tontines)

Le dépôt contient déjà `Dockerfile` et `render.yaml` (offre gratuite Render par défaut : HTTPS, healthcheck ; pour un usage réel avec persistence, repasser à `plan: starter` + disque `/var/data` comme expliqué plus bas). Le code source est publié sur **https://github.com/niscestman/tfoa-tontines**.

1. **Mises à jour du code** (le dépôt `PROJET TFAO` est son propre dépôt Git, déjà relié à GitHub) :
   ```powershell
   git add .
   git commit -m "Description de la modification"
   git push
   ```
2. **Créer le service sur Render** : compte sur [render.com](https://render.com) → *New +* → *Blueprint* → connecter le dépôt GitHub `tfoa-tontines` → Render lit `render.yaml`.
3. **Renseigner les secrets demandés** dans Render :
   - `ADMIN_PASSWORD` : mot de passe admin long et unique (12 caractères minimum, 18+ recommandé). Il n’est utilisé qu’à la **première création** de la base : définissez-le avant le premier déploiement.
   - `SESSION_SECRET` : généré automatiquement par Render (`generateValue: true`).
4. **Déployer** : Render construit l’image Docker et fournit un lien HTTPS stable du type `https://tfoa-tontines.onrender.com` (l’URL exacte s’affiche dans le tableau de bord). `APP_URL` est déduite automatiquement de `RENDER_EXTERNAL_URL`.
5. **Passer en paiements réels** : dans Render → *Environment*, ajouter `WAVE_API_KEY`, `WAVE_SIGNING_SECRET`, `WAVE_WEBHOOK_SECRET`, mettre `PAYMENT_MODE=wave`, puis déclarer le webhook `https://<votre-domaine>/api/webhooks/wave` dans Wave Business et redéployer.
6. **Domaine personnalisé** (ex. `tfoa.ci`) : l’ajouter dans Render → *Settings → Custom Domains*, puis définir `APP_URL=https://tfoa.ci` et redéployer.

> **Important - offre et persistance** : l'offre gratuite Render (celle activée dans `render.yaml`) ne demande pas de carte et fournit un lien HTTPS permanent, mais elle ne dispose pas de disque persistant et met le service en veille : les commandes et paiements enregistrés seraient perdus au redémarrage. Pour un usage réel avec des clientes, ajoutez une carte dans Render, repassez `render.yaml` en `plan: starter` avec un disque `tfoa-data` monté sur `/var/data` et `DATABASE_PATH=/var/data/tfoa.db`, puis synchronisez le Blueprint. Le service reste alors disponible indépendamment de votre PC.
>
> **Sauvegardes** : le fichier SQLite se trouve sur le disque persistant `/var/data/tfoa.db`. Sauvegardez-le régulièrement (Render → Shell/SSH : `sqlite3 /var/data/tfoa.db ".backup '/var/data/backup.db'"`, puis téléchargez la copie) ou via un job planifié.

### Autre option : VPS ou Docker

L’image fonctionne partout (Railway, Fly.io, VPS) :

```bash
docker build -t tfoa-tontines .
docker run -d --name tfoa -p 3000:3000 \
  -v tfoa-data:/var/data \
  -e ADMIN_PASSWORD="..." \
  -e SESSION_SECRET="..." \
  -e APP_URL="https://votre-domaine.com" \
  -e TRUST_PROXY=1 \
  -e PAYMENT_MODE=demo \
  tfoa-tontines
```

Placer un reverse proxy HTTPS (Caddy/Nginx) devant le conteneur, puis déclarer le webhook Wave une fois le domaine actif.

## Contact

**T.FOA** — Grand Marché de Port-Bouët, Abidjan — WhatsApp : [+225 03 85 82 59](https://wa.me/22503858259)
