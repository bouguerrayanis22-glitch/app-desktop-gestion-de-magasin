# FlashSHOP

Application de bureau Windows pour un magasin de vêtements. La base SQLite est
intégrée à l’application : aucun serveur MySQL, compte distant ou fichier `.env`
n’est nécessaire.

## Tester en développement

Prérequis : Node.js 22.12+ et npm pour les développeurs. L’utilisateur final
n’installe que l’application Windows.

Depuis `apps/desktop` :

```powershell
npm install
npm run dev
```

Au premier lancement, l’application crée automatiquement sa base SQLite dans
`%APPDATA%\GestionMagasin\gestion-magasin.db`, applique les migrations, puis
affiche l’écran de création du compte gérant. Choisissez un nom d’utilisateur
et un mot de passe d’au moins 12 caractères. Le compte est créé avec le rôle
administrateur et la session est ouverte.

Aux lancements suivants, connectez-vous avec ces identifiants. Le mot de passe
est haché avec bcrypt et n’est jamais écrit en clair.

## Utilisation sans Node.js

Un installateur Windows autonome se construit avec :

```powershell
npm run package:win
```

Le fichier `.exe` se trouve dans `release`. L’utilisateur final n’a besoin ni
de Node.js, ni de MySQL, ni d’un autre serveur. La base reste locale à ce PC.

## Commandes de développement

- `npm run dev` : ouvre la fenêtre Electron
- `npm run build` : compile Electron et l’interface
- `npm test` : tests unitaires et tests SQLite
- `npm run db:generate` : regénère le client Prisma
- `npx electron . --smoke-test` : vérifie que l’écran de première utilisation
  charge, puis ferme l’application sans créer de compte ; le mode smoke utilise
  un dossier temporaire isolé et ne modifie pas les données du magasin
- `npm run package:win` : construit l’installateur Windows

Les migrations versionnées sont appliquées automatiquement au démarrage.

## Catalogue des produits

Après connexion, le catalogue permet au gérant et au magasinier d’ajouter un
produit avec plusieurs variantes de taille et de couleur. Chaque variante reçoit
un SKU interne `LCL-000001` généré automatiquement ; son code-barres reste
optionnel, mais doit être unique s’il est renseigné. La recherche fonctionne
par nom, catégorie, marque, SKU et code-barres, sans distinguer accents et
majuscules. Les produits peuvent être désactivés sans supprimer leurs données.

Les prix d’achat ne sont pas transmis aux comptes caissier. Les gestionnaires
peuvent saisir le stock initial et le seuil d’alerte, mais les mouvements de
stock initial sont enregistrés dans le journal. Le gérant et le magasinier
peuvent imprimer une étiquette 50 × 30 mm par variante; le code-barres Code 128
utilise le code-barres saisi ou, s’il est absent, le SKU interne. L’édition des
fiches produits existantes reste à réaliser.

## Achats et réceptions

Le gérant ou le magasinier ouvre l’onglet **Achats**, recherche une variante
par nom, SKU ou code-barres (un lecteur USB fonctionne comme un clavier), puis
saisit le fournisseur, les quantités, le coût d’achat et le montant payé. La
réception met à jour le stock et le coût moyen pondéré dans une seule transaction :

`nouveau coût moyen = (ancien stock × ancien coût moyen + quantité reçue × nouveau coût) ÷ stock après réception`

La remise du bon est répartie proportionnellement entre les lignes avant le
recalcul du coût moyen ; les centimes restants sont attribués dans l’ordre des
lignes. Le résultat est arrondi à deux décimales. Les paiements (y compris celui
fait à la réception) et la dette restante sont conservés avec leur mode et leur
historique. Les versements partiels sont limités au solde du bon. Le gérant peut
annuler un bon uniquement s’il est entièrement impayé, qu’aucun mouvement de
sortie n’a consommé ses articles et que le stock couvre la quantité reçue. Le
motif, la correction du stock et l’annulation de dette sont journalisés dans une
transaction ; un bon payé exige un avoir fournisseur, qui sera ajouté plus tard.

## Caisse et ventes

L’écran **Caisse** permet de rechercher une variante par nom, SKU ou code-barres
et d’ajouter les articles au panier. La validation vérifie à nouveau le stock
dans la base et enregistre le ticket, les paiements, le coût d’achat figé par
article, la remise et les mouvements de stock dans une transaction SQLite.
Les paiements peuvent être partagés entre espèces, carte/virement et chèque.
Une vente à crédit exige le nom du client ; le téléphone permet de retrouver
son solde. Les versements partiels sont historisés et diminuent la dette client
et celle du ticket dans une seule transaction. Un retour partiel ou complet
crée un document distinct, réintègre les articles au stock et calcule le
remboursement à partir du prix effectivement payé, remise répartie comprise.
Un ticket encore dû doit être soldé avant retour.

Un caissier peut mettre jusqu’à 50 paniers en attente, les nommer, puis les
reprendre ou les supprimer. Ils sont privés au compte qui les a créés et ne
réservent pas le stock; disponibilité et prix sont revérifiés à la reprise.

La TVA est désactivée par défaut. Le gérant peut activer un taux global et choisir
si les prix de vente la comprennent déjà. Le taux, le montant de taxe et le mode
de calcul sont figés sur chaque vente et chaque ligne afin de préserver les
tickets historiques; les retours remboursent la taxe correspondante. Le
bénéfice est calculé hors TVA. Les modes de paiement sont configurables (les
espèces restent obligatoires) et les modes désactivés ne sont pas acceptés pour
les nouvelles ventes, retours ou versements.

Les tickets enregistrés peuvent être imprimés en thermique 58 mm ou 80 mm, ou
au format A4. Ils affichent l’identité configurée du magasin, le logo, les
articles, les paiements, le solde éventuel et le détail de TVA.
Les échanges directs restent à réaliser; utilisez pour l’instant un retour puis
une nouvelle vente.

## Tableau de bord et clôture de caisse

L’onglet **Tableau de bord**, accessible au gérant et au caissier, permet de
choisir une date et de consulter les encaissements nets des remboursements, le
nombre de tickets et d’articles, le panier moyen, les crédits accordés et les
modes de paiement. Le bénéfice brut et la marge sont calculés depuis les coûts
figés dans les lignes de vente et ne sont visibles que par le gérant. Les
retours sont comptabilisés au jour de leur création.

La clôture journalière enregistre le fond de caisse, les espèces attendues
(ventes en espèces moins remboursements, paiements fournisseurs, avances et
salaires et dépenses payés en espèces), les espèces comptées, l’écart et le
compte qui l’a validée. Une clôture est définitive : les opérations en espèces
sont ensuite bloquées pour cette journée. Le justificatif peut être imprimé ou
enregistré en PDF depuis la fenêtre d’impression.

## Statistiques mensuelles

L’onglet **Statistiques**, réservé au gérant, compare le chiffre d’affaires net,
le bénéfice brut et le nombre de ventes avec le mois précédent. Il présente
également l’évolution quotidienne et sur douze mois, les paiements, catégories,
produits, vendeurs, tailles/couleurs, heures/jours de pointe, les produits sans
vente depuis 90 jours et la valeur actuelle du stock. Les retours sont imputés
à leur date de traitement et les coûts historiques proviennent des lignes de
vente.

Le rapport peut être imprimé ou enregistré en PDF via la fenêtre d’impression,
ou exporté en CSV compatible avec Excel. Le bénéfice net correspond au bénéfice
brut, diminué des dépenses saisies et de la masse salariale des paies
enregistrées pour le mois sélectionné.

## Employés et paie

L’onglet **Employés**, réservé au gérant, permet de créer et modifier les
employés, de lier facultativement un compte de vendeur ou magasinier, et de
pointer les présences du jour. Les commissions sont calculées sur les ventes du
mois après déduction des retours. La paie prend en compte le salaire de base,
les primes, les retenues et les avances; une paie ne peut être enregistrée
qu’une seule fois par employé et par mois. Les paiements en espèces sont
intégrés à la clôture de caisse. Une fiche de paie peut être imprimée ou
enregistrée en PDF depuis la fenêtre d’impression.

## Clients et fournisseurs

L’onglet **Clients / Fournisseurs**, réservé au gérant, permet de maintenir les
coordonnées, de consulter les soldes de crédit/dette et l’historique des ventes
ou des achats avec leurs paiements. Les fiches existantes issues des ventes à
crédit et des réceptions d’achat sont conservées; les soldes restent gérés par
les opérations de vente, versement, achat et paiement correspondantes.

## Dépenses

L’onglet **Dépenses**, réservé au gérant, enregistre les charges par date,
catégorie, montant et mode de paiement. Les sorties en espèces sont incluses
dans la caisse attendue et bloquées après clôture. Les dépenses sont conservées
dans un journal local; la page Statistiques déduit les dépenses et la masse
salariale enregistrée du bénéfice brut pour calculer le bénéfice net.

## Inventaire physique

L’onglet **Inventaire**, réservé au gérant et au magasinier, démarre un comptage
des variantes actives avec leur stock théorique figé. Le lecteur de code-barres
ou le SKU incrémente la quantité comptée; il est aussi possible de saisir le
nombre constaté manuellement. Les variantes non comptées ne sont pas modifiées.
À la validation, les écarts sont appliqués dans une transaction SQLite et
ajoutés à l’historique des mouvements avec le compte responsable et la référence
de l’inventaire. Si le stock a bougé depuis le début du comptage, la validation
est refusée en entier : annulez et recommencez avec un nouvel état du stock.
Les inventaires annulés et validés restent consultables.

## Paramètres et sauvegardes

L’onglet **Paramètres**, réservé au gérant, permet d’enregistrer le nom du
magasin, ses coordonnées et identifiants commerciaux. Le nom choisi apparaît
dans l’en-tête de l’application. La devise de la V1 reste le dinar algérien.

Une sauvegarde cohérente de la base SQLite est créée automatiquement une fois
par jour (au démarrage et pendant que l’application est ouverte), dans le
dossier affiché dans les paramètres. Par défaut, il s’agit du sous-dossier
`backups` du dossier local de l’application. Le gérant peut choisir un autre
dossier, y compris un support amovible, régler la rotation des sauvegardes
automatiques de 1 à 365 jours, créer une sauvegarde manuelle ailleurs et
restaurer un fichier `.db`. La restauration vérifie l’intégrité SQLite, crée
d’abord une copie de sécurité de l’état actuel et redémarre l’application.
Une sauvegarde externe ou sur clé USB reste recommandée pour protéger les
données en cas de panne du disque.

Le logo est stocké localement, affiché dans l’application et intégré aux
tickets imprimés. Les paramètres de TVA, modes de paiement et largeur du ticket
sont appliqués aux ventes et à l’impression.

## Sécurité

- Electron utilise `contextIsolation`, `nodeIntegration: false` et un preload
  exposant les fonctions nécessaires ; les canaux IPC vérifient la fenêtre, la
  session et le rôle de l’utilisateur.
- Le premier compte gérant ne peut être créé qu’une seule fois dans la base.
- Les mots de passe sont hachés avec bcrypt (coût 12).
- Les rôles `ADMIN`, `CASHIER` et `STOCK_MANAGER` sont conservés.
- Les connexions, réceptions, paiements et annulations sont journalisés.

La base et les comptes sont locaux à chaque ordinateur. Pour un usage multi-poste
en réseau, il faudra concevoir une synchronisation ou migrer vers un serveur
centralisé distinct.
