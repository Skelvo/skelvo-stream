/* ==========================================================================
   Skelvo Stream — registre des outils (une seule source pour l'accueil, la
   recherche, les favoris et « récemment utilisés »).
   conn : ''          aucune connexion
          'optional'  marche sans, la connexion Twitch ajoute des choses
   status : 'ready' | 'soon'
   thumb  : miniature réelle (assets/thumbs/<id>.webp, générée par
            tools/thumbs.js à partir du vrai rendu de l'outil)
   ========================================================================== */
window.SK_CATS = [
  { id: 'overlays', name: 'Overlays et habillage', icon: 'layers' },
  { id: 'alerts', name: 'Alertes et notifications', icon: 'bell' },
  { id: 'chat', name: 'Interaction avec le tchat', icon: 'chat' },
  { id: 'games', name: 'Animation et jeux', icon: 'gamepad' },
  { id: 'goals', name: 'Objectifs et compteurs', icon: 'target' },
  { id: 'create', name: 'Outils de création', icon: 'wand' },
  { id: 'connect', name: 'Connexions et intégrations', icon: 'plug' }
];
window.SK_TOOLS = [
  { id: 'kit', cat: 'create', icon: 'layers', name: 'Kit de stream complet', desc: 'Un pack, ta chaîne : toutes tes scènes OBS assorties en 2 minutes.', featured: 1, k: 'kit pack scenes obs import complet' },
  { id: 'cadre', cat: 'overlays', icon: 'frame', name: 'Cadre caméra animé', desc: 'Contour animé pour ta webcam, à tes couleurs et à ton nom.', featured: 1, k: 'webcam camera cadre contour bordure neon' },
  { id: 'tchat', cat: 'overlays', icon: 'chat', name: 'Tchat à l\'écran', desc: 'Ton tchat Twitch sur le stream, avec les emotes 7TV, BTTV et FFZ.', featured: 1, k: 'chat tchat messages emotes' },
  { id: 'alertes', cat: 'alerts', icon: 'bell', name: 'Alertes', desc: 'Abonnements, bits, raids, follows et points de chaîne, avec un son.', featured: 1, conn: 'optional', k: 'alertes alerts sub follow bits raid don' },
  { id: 'ecrans', cat: 'overlays', icon: 'monitor', name: 'Écrans d\'attente', desc: 'Début, pause et fin de live, avec compte à rebours et récap.', k: 'ecran starting soon pause brb fin ending compte a rebours' },
  { id: 'musique', cat: 'overlays', icon: 'music', name: 'Musique en cours', desc: 'Titre, artiste et pochette de ce que tu écoutes.', k: 'musique spotify deezer now playing lastfm' },
  { id: 'sous-titres', cat: 'overlays', icon: 'captions', name: 'Sous-titres en direct', desc: 'Ce que tu dis s\'affiche à l\'écran, traduit si tu veux.', k: 'sous-titres captions traduction voix micro' },
  { id: 'horloge', cat: 'overlays', icon: 'clock', name: 'Horloge et durée du live', desc: 'L\'heure, la date ou depuis combien de temps tu es en live.', k: 'horloge heure uptime duree compte a rebours' },
  { id: 'derniers', cat: 'alerts', icon: 'trophy', name: 'Derniers et tops', desc: 'Dernier abonné, dernier raid, tops du jour.', conn: 'optional', k: 'dernier abonne top bits latest' },
  { id: 'epingle', cat: 'alerts', icon: 'pin', name: 'Message épinglé et shoutout', desc: '!pin pour une info importante, !so pour remercier un ami.', k: 'pin epingle shoutout so raid' },
  { id: 'voix', cat: 'alerts', icon: 'mic', name: 'Lecture vocale', desc: 'Abonnements, bits et récompenses lus à voix haute.', conn: 'optional', k: 'tts voix lecture vocale text to speech' },
  { id: 'sondage', cat: 'chat', icon: 'poll', name: 'Sondage', desc: 'Ton tchat vote en tapant 1, 2, 3… Résultats en direct.', k: 'sondage poll vote' },
  { id: 'giveaway', cat: 'chat', icon: 'gift', name: 'Tirage au sort', desc: '!participer, puis une roue désigne le gagnant.', k: 'giveaway tirage au sort concours roue' },
  { id: 'sons', cat: 'chat', icon: 'volume', name: 'Sons du tchat', desc: 'Klaxon, ba-dum-tss… déclenchés par commande ou points.', conn: 'optional', k: 'sons soundboard klaxon bruitage points' },
  { id: 'classement', cat: 'chat', icon: 'leaderboard', name: 'Top tchatteurs', desc: 'Les viewers les plus actifs du jour ou du mois.', k: 'classement top tchatteurs leaderboard' },
  { id: 'emotes', cat: 'games', icon: 'sparkles', name: 'Pluie d\'emotes', desc: 'Les emotes du tchat tombent et rebondissent à l\'écran.', k: 'emotes pluie rain wall' },
  { id: 'jeux', cat: 'games', icon: 'gamepad', name: 'Jeux du tchat', desc: 'Duels entre viewers et courses animées.', k: 'jeux duel course mini-jeux' },
  { id: 'bingo', cat: 'games', icon: 'grid', name: 'Bingo du stream', desc: 'Une grille que tes modos cochent depuis le tchat.', k: 'bingo grille' },
  { id: 'objectif', cat: 'goals', icon: 'target', name: 'Barre d\'objectif', desc: 'Objectif d\'abonnés ou de bits qui se remplit tout seul.', k: 'objectif goal barre progression subs' },
  { id: 'minuteur', cat: 'goals', icon: 'timer', name: 'Minuteur de subathon', desc: 'Chaque abonnement ou bit ajoute du temps.', k: 'subathon minuteur timer' },
  { id: 'compteur', cat: 'goals', icon: 'counter', name: 'Compteur', desc: 'Morts, victoires… tes modos le pilotent depuis le tchat.', k: 'compteur morts deaths counter' },
  { id: 'images', cat: 'create', icon: 'image', name: 'Atelier images', desc: 'Emotes, badges, panneaux, bannières, planning et « En live ».', k: 'emotes badges panneaux banniere planning images' },
  { id: 'transitions', cat: 'create', icon: 'film', name: 'Transitions de scène', desc: 'Une transition animée assortie à ton pack.', k: 'transition stinger scene obs video' },
  { id: 'connexion', cat: 'connect', icon: 'plug', name: 'Connexions', desc: 'Relie Twitch et StreamElements pour les follows, points et dons.', k: 'connexion twitch streamelements login' },
  { id: 'yt', cat: 'connect', icon: 'globe', name: 'YouTube et Kick', desc: 'Ton tchat YouTube et Kick à l\'écran, en plus de Twitch.', status: 'soon', k: 'youtube kick multi' },
  { id: 'app', cat: 'connect', icon: 'monitor', name: 'Tchat sur un seul écran', desc: 'Une petite appli : ton tchat toujours visible pendant que tu joues.', status: 'soon', k: 'appli desktop un ecran' }
];
