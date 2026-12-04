# FlashSHOP — Gestion de magasin

FlashSHOP est une application de bureau destinée à la gestion quotidienne d’un
magasin de vêtements. Elle réunit les opérations de vente, de stock et de
gestion dans une interface en français, avec une base SQLite locale : aucun
serveur de base de données n’est requis.

Ce projet illustre la conception d’une application complète avec séparation
entre interface et logique métier, persistance locale, contrôle d’accès par
rôle et tests automatisés.

## Fonctionnalités principales

- **Caisse et ventes** : panier, scan de codes-barres, paiements mixtes, ventes à
  crédit, retours et tickets imprimables.
- **Catalogue et stock** : produits et variantes par taille/couleur, recherche
  par nom, SKU ou code-barres, mouvements de stock et inventaires.
- **Achats et contacts** : suivi des achats, des fournisseurs, des clients et
  des soldes associés.
- **Pilotage du magasin** : tableau de bord, statistiques, clôture de caisse,
  dépenses, employés et paie.
- **Données locales** : migrations SQLite versionnées, sauvegardes et
  restauration de la base.
- **Sécurité** : authentification avec mots de passe hachés, rôles
  administrateur, caissier et magasinier, et communication sécurisée entre
  l’interface et Electron.

## Technologies

- Electron, React et TypeScript
- Vite et electron-vite
- Prisma avec SQLite
- Vitest pour les tests
- bcryptjs et Zod pour le hachage des mots de passe et la validation

## Installation et lancement en local

### Prérequis

- Windows 10 ou 11 (64 bits) pour l’application de bureau ;
- Node.js 22.12 ou version ultérieure et npm pour le développement.

### Démarrer l’application

Dans PowerShell, depuis la racine du dépôt :

```powershell
cd apps/desktop
npm install
npm run dev
```

Au premier démarrage, l’application crée sa base SQLite dans le dossier local
de l’utilisateur, applique les migrations et demande de créer le compte
administrateur. Choisissez un nom d’utilisateur et un mot de passe ; aucun
fichier `.env` ni service de base de données n’est requis.

### Vérifier le projet

Depuis `apps/desktop` :

```powershell
npm test
npm run build
```

Pour construire l’installateur Windows :

```powershell
npm run package:win
```

L’installateur produit est placé dans `apps/desktop/release/` et n’est pas
nécessaire pour lancer le projet en mode développement. Un guide utilisateur
est disponible dans [`apps/desktop/docs/Guide FlashSHOP.pdf`](apps/desktop/docs/Guide%20FlashSHOP.pdf).

## Documentation complémentaire

Le [README détaillé de l’application](apps/desktop/README.md) décrit les flux
métier et les commandes de développement. Le guide PDF fournit des indications
destinées aux utilisateurs.
