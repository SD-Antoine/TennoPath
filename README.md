# TennoPath

Application Windows **gratuite, open source (licence MIT) et non officielle** pour Warframe : elle n'est ni affiliée ni approuvée par Digital Extremes Ltd. Warframe est une marque de Digital Extremes Ltd.

**Télécharger** : [dernière version](https://github.com/SD-Antoine/TennoPath/releases/latest) (`TennoPath-Setup-<version>.exe`, Windows 10 ou 11, 64 bits). Signature : voir la [politique de signature du code](#code-signing-policy).

> **English** — TennoPath is a free, open-source (MIT) and unofficial Windows companion app for Warframe, in English and French: inventory with warframe.market prices, a Market page (search, prices, listings, and your own warframe.market orders), build simulator with DPS estimates, mission and farming finder, detailed crafting goals (quests, blueprints, materials), relic tracking (squad rewards and their value, history) and in-game overlays. It runs on your computer: nothing is sent to the publisher. Not affiliated with or endorsed by Digital Extremes Ltd.; Warframe is a trademark of Digital Extremes Ltd. [Download the latest release](https://github.com/SD-Antoine/TennoPath/releases/latest) · [Code signing policy](#code-signing-policy)

Menu latéral : Tableau de bord, Simulateur de builds, Farm & recommandations, Inventaire & prix, Marché, Missions, Reliques, À faire, Complétion, Paramètres ; tant que le compte n'est pas lié (ou s'il faut le lier de nouveau : profil introuvable, autre compte connecté dans le jeu), un bouton **Liaison au jeu** s'affiche en haut du menu et mène à la section correspondante des Paramètres.


- **Tableau de bord** :
  - **bannière du profil** : glyphe équipé, pseudo, rang de maîtrise avec l'icône de son palier, titre équipé, temps de jeu, crédits, endo et platinum avec leurs icônes, nom et numéro du clan, emblème du clan (image à choisir avec le bouton crayon qui apparaît au survol), ennemis tués, missions effectuées et taux de réussite (missions terminées ÷ missions lancées, échecs, abandons et interruptions compris) ;
  - **arsenal équipé** (préréglage actif) : warframe (boucliers, santé, vitesse de course, armure, énergie, régénération de bouclier), armes principale, secondaire et de mêlée (chance et dégâts critiques, cadence ou vitesse d'attaque) et compagnon (santé, type), avec **vos mods** à leur rang ; Zaw et kitguns calculés pièce par pièce ;
  - armes et pouvoirs les plus utilisés, ennemis les plus éliminés. La maîtrise par catégorie et la carte stellaire sont sur la page Complétion.
- **Complétion** (anciennement « Profil ») : pourcentages de complétion et totaux — warframes (une warframe et sa version Prime comptent pour une), chaque type d'arme, compagnons, quêtes, cosmétiques (par catégorie), chaque planète de la carte stellaire et total, avec la partie Steel Path.
- **À faire** : **objectifs détaillés** pour un objet à fabriquer (warframe, arme, compagnon, archwing…) : maîtrise (rang requis, points gagnés au rang maximum), quête(s) à faire (missions faites sur le total, %) et jonctions à franchir pour ouvrir la planète d'un drop, puis chaque schéma obtenu ou à obtenir avec sa meilleure source (quête, marché, mission et rotation, relique, contrat, offrandes de Cephalon Simaris) et ses matériaux nécessaires (possédé / requis, total quand un matériau sert à plusieurs schémas). Une icône d'œil par partie choisit ce qui s'affiche sur l'overlay, pour chaque objectif. Aussi : objets à réunir avec une quantité, quêtes, valeurs à atteindre (crédits, endo, rang de maîtrise…) et objectifs libres. Progression recalculée à chaque synchronisation.
- **Paramètres** : liaison au jeu, mises à jour automatiques, **apparence** (thème sombre par défaut, thème clair, ou thème personnalisé : chaque couleur de l'application modifiable, en couleur unie ou en dégradé pour les fonds, la couleur principale, la couleur secondaire et les barres ; opacité des cadres ; image ou GIF d'arrière-plan avec ajustement et assombrissement), overlays en jeu (avec leurs couleurs : comme l'application ou personnalisées, dégradés compris) et données de jeu.
- **Inventaire & prix** : warframes, armes, compagnons, mods (cartes avec illustration et cadre du jeu), arcanes, reliques, composants, ressources ; pour chaque objet échangeable, le prix le plus bas actuel (vendeurs en ligne, au rang ou raffinement de votre objet) et le prix moyen des ventes des 30 derniers jours sur warframe.market, bouton vers la page de vente ; tri en cliquant sur les noms de colonnes (croissant, décroissant, sans tri).
- **Simulateur de builds** : warframes, armes, **compagnons** (sentinelles, kubrows, kavats, vulpaphylas, prédasites, chargeur helminth, MOA, molosses : 10 emplacements, préceptes, mods « Link » selon la warframe choisie, profils Survie / Butin / Équilibré) et **armes robotiques** ; build A avec *vos* mods, build B avec *tous* les mods (cartes de mods façon jeu) ; mods incompatibles interdits comme en jeu (ex. Délai Critique et Frappe Tendue, liste du wiki officiel) ; polarités par emplacement (forma, Umbra), aura/posture/exilus, rangs, capacité, réacteur/catalyseur ; **Configuration automatique** (meilleure combinaison selon l'arme ou la warframe, la faction et le nombre de formas) ; estimation du **DPS** (rafale, soutenu, statuts, effectif contre un ennemi et TTK).
- **Marché** (warframe.market) : recherche de tous les objets échangeables (vos objets possédés en premier), page d'un objet avec prix de vente et d'achat des joueurs en jeu, prix moyen sur 30 jours, courbe des ventes sur 90 jours, listes des vendeurs et acheteurs avec copie du message à envoyer en jeu ; **connexion facultative à votre compte warframe.market** pour créer, modifier, marquer vendues ou supprimer vos annonces et régler votre statut (automatiquement « en jeu » pendant que Warframe tourne). L'adresse e-mail et le mot de passe ne sont envoyés qu'à warframe.market et jamais enregistrés ; la clé de session est chiffrée par Windows (DPAPI).
- **Missions** : recherche et filtres (planète, type, faction, niveau, récompenses de fin de mission par rotation, ressources trouvables, progression).
- **Reliques** : pendant les fissures du Néant, objets proposés à l'escouade sur l'écran des récompenses avec leur valeur (platine warframe.market, ducats), meilleur choix en tête, puis historique des objets obtenus et des reliques ouvertes. Trois modes : **lecture d'écran** (recommandée, avec avertissement à l'activation : capture de la seule zone des récompenses, lue par la reconnaissance de texte de Windows sur le PC, rien n'est enregistré ni envoyé), **sans lecture d'écran** (objets obtenus et reliques ouvertes déduits de l'inventaire synchronisé en fin de mission) ou désactivé. Essai de lecture sur une capture d'écran dans les Paramètres.
- **Farm & recommandations** : toutes les sources d'un objet (rotations, ressources de planète, reliques, primes…) triées par temps estimé, avec l'équipement conseillé calculé à partir de *votre* inventaire et de vos builds. Mode **Crédits** (Profit-Taker, l'Index, Arbitrages, Laomedeia, secteurs sombres…). **Bonus de butin** : boosters de ressources, de chance de drop et de crédits, bonus de la 1re mission du jour (00:00 UTC), boost du week-end, Effigie de Chroma, Steel Path, mods de compagnon Loyal / Resourceful / Prosperous Retriever (à votre rang), warframe de butin.

## Installer et lancer

**Application installée (recommandé)** : lancez `TennoPath-Setup-<version>.exe` (installation pour l'utilisateur courant, sans droits administrateur, raccourcis Bureau et menu Démarrer). L'application s'ouvre dans sa propre fenêtre, avec une icône dans la zone de notification ; Node.js n'est pas nécessaire. Données : `%APPDATA%\TennoPath` (réglages, inventaire, builds, thème, images, cache, journal `logs/app.log`), conservées à la désinstallation.

**Paramètres › Application** : « Ouvrir l'application au lancement de Warframe », en fenêtre normale ou réduite dans la barre des tâches. L'application démarre alors avec Windows sans fenêtre (icône dans la zone de notification), vérifie toutes les 4 secondes si `Warframe.x64.exe` tourne (liste des processus, sans lire le jeu) et s'ouvre quand il démarre. Fermer la fenêtre la laisse dans la zone de notification ; clic droit sur l'icône › Quitter pour l'arrêter.

**Depuis les sources** : double-cliquez sur **`Lancer.bat`** (ou `npm start`, Node.js ≥ 18), puis ouvrez <http://localhost:4377> ; `npm run app` ouvre la même chose dans la fenêtre Electron. Les données sont alors dans `user/` et `data/` à côté du code.
Au premier lancement, les données du jeu sont téléchargées (≈ 25 Mo) puis mises en cache.

## Construire l'installeur

```
npm install
npm run dist
```

Résultat : `dist/TennoPath-Setup-<version>.exe` (≈ 115 Mo) et `dist/win-unpacked/`. `npm run dist` compile d'abord les petits programmes C# (`scripts/compile-native.mjs`, compilateur de .NET Framework fourni avec Windows) : le lecteur du jeton de session, les overlays et la lecture de l'écran des reliques, qui ne passent ainsi plus par PowerShell (moins de faux positifs des antivirus). `npm run icon` régénère l'icône depuis `public/favicon.svg`.

Le dossier du projet doit avoir un chemin court (moins de ~170 caractères) : l'outil d'installeur NSIS ne gère pas les chemins Windows de plus de 260 caractères.

### Signature du code

Sans certificat, l'application fonctionne mais Windows SmartScreen affiche « éditeur inconnu ». Même signé, un nouvel éditeur gagne sa réputation SmartScreen au fil des téléchargements.

- **SignPath Foundation (gratuit, projets open source) — choix retenu, demande en cours** : dépôt public sous licence OSI, projet déjà publié, builds automatisés depuis le dépôt, double authentification sur GitHub et SignPath, approbation manuelle de chaque signature, métadonnées identiques sur tous les .exe signés (produit « TennoPath », version de `package.json` : `scripts/compile-native.mjs` les applique aussi aux programmes C#). Le certificat est au nom de SignPath Foundation (pas de pièce d'identité) ; la section « Code signing policy » ci-dessous porte la mention requise. Le workflow `.github/workflows/release.yml` construit, fait signer l'application puis l'installeur et publie la version quand les variables SignPath sont définies.
- **Certum « Open Source Code Signing »** (49 € par an dans le cloud SimplySign, 69 € avec carte ; certificat au nom figurant sur la pièce d'identité, préfixé « Open Source Developer ») : installez SimplySign Desktop, puis `set WIN_SIGN_SHA1=<empreinte du certificat>` avant `npm run dist` : `scripts/sign.cjs` signe l'application, les programmes C#, l'installeur et le désinstalleur avec signtool (Windows SDK, ou `WIN_SIGNTOOL`), horodatage DigiCert (`WIN_SIGN_TIMESTAMP` pour en changer).
- Microsoft Artifact Signing (ex-Trusted Signing) n'est ouvert aux particuliers qu'aux États-Unis et au Canada ; les organisations de l'Union européenne y ont accès.

## Avant la publication

1. Informations de publication : `public/js/about.js` (éditeur, dépôt, hébergeur, lien « Me soutenir »), nom dans `LICENSE`, `electron/assets/license_*.txt` et `package.json` (author, copyright). Pas d'adresse de contact publique : les phrases qui la citent sont retirées des pages juridiques (blocs `{{#CONTACT}}…{{/CONTACT}}`) ; renseigner `contact` les fait réapparaître. Créer le dépôt public `SD-Antoine/TennoPath` avant la publication : les pages juridiques et le bouton « Code source » y renvoient.
2. Relire les pages juridiques (Paramètres › À propos : politique de confidentialité, conditions d'utilisation, mentions légales, licences et crédits). Ce sont des modèles rédigés avec soin, pas un avis juridique.
3. Le nom « TennoPath » ne reprend pas la marque Warframe ; Digital Extremes interdit l'usage de ses logos sans accord écrit et demande d'indiquer clairement le caractère non officiel : la mention reste affichée partout.
4. Publier : mettre la version dans `package.json`, puis pousser un tag `vX.Y.Z` ; le workflow construit l'installeur (signé si SignPath est configuré) et crée la version GitHub. Une fois SignPath accepté, retirer la phrase « application in progress » de la section « Code signing policy ».

## Lier votre compte

**Paramètres › Liaison au jeu** — deux méthodes, utilisables ensemble :

1. **Profil public (sans risque)** : API publique officielle de DE. Rang de maîtrise, XP de chaque objet, complétion des nœuds (dont Steel Path), statistiques. Nécessite l'identifiant de compte (rempli automatiquement après une synchronisation par la méthode 2).
2. **Synchronisation depuis le jeu (inventaire complet)** : jeu lancé et connecté, l'application lit en lecture seule le jeton de session que le client garde en mémoire (`?accountId=…&nonce=…`), puis télécharge l'inventaire depuis l'API officielle du jeu (même principe qu'AlecaFrame). Mods et rangs, ressources, reliques, plans, composants. **Avertissement** : DE n'autorise pas explicitement ce type d'outil ; le risque pour le compte est faible mais non nul. Le jeton n'est jamais écrit sur le disque, le mot de passe n'est jamais demandé. Consentement explicite requis.

## Mises à jour automatiques et overlays

**Paramètres** (méthode 2 autorisée pour la synchronisation automatique) :

- **Synchronisation automatique** : à chaque fin de mission, quand le jeu recharge lui-même l'inventaire (achat, fonderie, échange…) et/ou à intervalle fixe. Les fins de mission sont détectées dans le journal du jeu (`EE.log`, lu sans rien modifier).
- **Overlays en jeu** (Windows) : trois petites fenêtres toujours au premier plan : la liste à faire, la mission en cours (nom, type, faction, niveaux, durée, rotation et prochaine récompense, récompenses possibles, objectifs disponibles sur le nœud, puis gains exacts en fin de mission) et, autour des écrans de récompenses des fissures, les reliques (objets de l'escouade et leur valeur, meilleur choix en tête, objets obtenus récemment). Le panneau « À faire » détaille l'objectif suivi (parties choisies sur la page) et résume les autres en une ligne. Raccourcis : `Ctrl+Alt+T`, `Ctrl+Alt+M`, `Ctrl+Alt+R` (reliques), `Ctrl+Alt+N` (objectif suivant), `Ctrl+Alt+L` (verrouiller : les clics traversent). Warframe doit être en plein écran sans bordure ou fenêtré : l'application avertit quand le jeu est réglé en plein écran exclusif (lu dans `EE.cfg` et le journal du jeu). Le jeu ne publie pas les objets ramassés pendant la mission : leur détail s'affiche à la fin. Les couleurs des panneaux suivent le thème choisi (envoyées avec chaque mise à jour du contenu, sans relancer les overlays).

Le jeu n'enregistre pas l'inventaire sur le disque. Les options avancées (import d'un export JSON d'un autre outil, saisie manuelle des mods en dernier recours) sont derrière le bouton « Options avancées ».

## Langue

**Français ou anglais.** L'installateur demande la langue au début (installateur, licence, puis langue de l'application au premier lancement) ; elle se change ensuite dans **Paramètres › Langue** (la page se recharge, quelques secondes pour préparer les noms d'objets). Sans installateur, la langue de Windows sert par défaut.

- Noms d'objets, mods (avec leurs effets), pouvoirs, ressources, schémas et reliques : noms officiels du jeu (traductions WFCD) et de warframe.market en français, noms d'origine en anglais ; la recherche marche dans les deux langues. Un fichier de données par langue (`data/bundle.json`, `data/bundle.en.json`).
- Interface : le code est écrit en français ; en anglais, chaque texte affiché est traduit par le dictionnaire `public/js/i18n-en.js` (clé = texte français, `#` = un nombre, `@` = un nom), le même pour la page, le serveur local (messages d'erreur, objectifs), les overlays et l'icône de la zone de notification. Un texte absent du dictionnaire reste en français : l'ajouter suffit.
- Pages juridiques : `public/legal/` (français) et `public/legal/en/` (anglais).
- La langue choisie à l'installation est écrite dans `language.txt` à côté de l'exécutable ; une réinstallation avec une autre langue la réapplique.

## Ancien nom

L'application s'appelait « Compagnon Warframe ». Au premier lancement, TennoPath déplace les réglages, l'inventaire, les builds, la liste à faire et le cache de `%APPDATA%\Compagnon Warframe` vers `%APPDATA%\TennoPath`, puis retire l'ancien dossier et l'ancien cache de mise à jour (`%LOCALAPPDATA%\warframe-companion-updater`). Si l'ancienne application est encore ouverte, les données sont seulement copiées. Désinstaller ensuite « Compagnon Warframe » (Paramètres Windows › Applications) retire son dossier de programme et son raccourci du menu Démarrer.

## Données et limites

- Sources : exports officiels DE et wiki via WFCD (`warframe-items`, `warframe-worldstate-data`), tables de drop officielles (`drops.warframestat.us`), modules de données du wiki officiel (incompatibilités des mods, pièces de Zaw / kitguns / MOA / molosses, stats des warframes au rang 30), API de warframe.market (v2 : ordres en ligne ; v1 : statistiques des ventes), recettes de tous les schémas et étapes / récompenses des quêtes (`ExportRecipes` et `ExportKeys` de `warframe-public-export-plus`, la source de browse.wf), icônes du jeu (rangs de maîtrise, crédits, endo, platinum) republiées par `browse.wf` — toutes téléchargées d'un coup (environ 16 Mo, une seule fois) pour ne pas révéler votre rang.
- Warframes : statistiques au rang 30 (santé +100, boucliers +100, énergie +50 par rapport au rang 0, sauf valeurs particulières du wiki) ; régénération de bouclier = (15 + 5 % des boucliers max) × (1 + bonus des mods).
- Arsenal du tableau de bord : comme l'arsenal du jeu, les bonus conditionnels (sur élimination, en visant, combo…) ne sont pas comptés, ni les arcanes, éclats d'archonte, pouvoirs et mods Riven. L'équipement vient du profil public s'il est plus récent que l'inventaire ; les mods viennent toujours de l'inventaire synchronisé. Le jeu ne publie pas les emblèmes de clan : choisissez l'image vous-même (elle reste sur l'ordinateur).
- Le DPS est une **estimation théorique** (critique moyen, combinaisons élémentaires selon l'ordre des emplacements, statuts, faiblesses de faction ×1,5 / ×0,5, armure ennemie 90 % × armure/2700, mise à l'échelle des ennemis U31+). Rivens, arcanes, évolutions Incarnon, buffs de pouvoirs et précision ne sont pas simulés.
- Les données publiques ne chiffrent pas les pouvoirs des warframes : l'optimisation porte sur Puissance / Durée / Portée / Efficacité et PV effectifs, selon un profil (Puissance, Zone, Durée, Efficacité, Tank, Équilibré).
- Les durées et débits de farm sont des ordres de grandeur. Montants de crédits et effets des bonus : wiki officiel (crédits de fin de mission = 1 000 + 100 × (niveau minimum − 1) + bonus de secteur sombre).
- Compagnons : PV, boucliers et armure × mods, réduction de dégâts armure / (armure + 300) ; les préceptes ne sont pas chiffrés ; MOA et molosses : 350 / 350 / 350 dans le simulateur ; dans l'arsenal, le noyau et le support réellement montés sont pris en compte. Les griffes des bêtes ne sont pas encore simulées.

Fichiers personnels : `user/` (configuration, profil, inventaire, builds, liste à faire, thème, emblème du tableau de bord, image d'arrière-plan, réglages de l'application de bureau) — dans `%APPDATA%\TennoPath` pour l'application installée. Les cartes de mods gardent les couleurs de rareté du jeu, quel que soit le thème. Cache : `data/`.

## Code signing policy

*Politique de signature du code.*

Windows releases are signed with free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org). The application to SignPath Foundation is in progress: version 1.0.0 is not signed.

- Committers and reviewers: [SD-Antoine](https://github.com/SD-Antoine)
- Approvers: [SD-Antoine](https://github.com/SD-Antoine)

Signed files are built automatically from this repository by GitHub Actions ([`.github/workflows/release.yml`](.github/workflows/release.yml)); every signing request is approved manually.

**Privacy**: this program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it. It only contacts the services it needs, listed in its privacy policy (Settings › About › Privacy policy): Warframe's servers (public profile, and inventory if the user enables game sync), warframe.market (prices, and the user's warframe.market account if they connect it) and public game data sources. The optional relic screen reading runs entirely on the user's computer (no image is saved or sent). Nothing is sent to the publisher.

## Licence

Code source sous licence MIT, © 2026 Solla (fichier [LICENSE](LICENSE)). Warframe et Digital Extremes sont des marques de Digital Extremes Ltd. ; les noms, images et données du jeu restent la propriété de Digital Extremes Ltd. et ne sont pas couverts par cette licence. Les données et icônes téléchargées par l'application gardent les licences de leurs sources (voir Paramètres › À propos › Licences et crédits).
