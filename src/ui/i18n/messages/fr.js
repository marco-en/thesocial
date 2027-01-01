// Français. Voir en.js pour les règles d'écriture d'un message.
//
// « The Social » est le nom du produit : il NE SE TRADUIT PAS, et ne se décline
// pas non plus — ni « La Social », ni « Le Social », ni « Le Réseau ». C'est
// aussi l'adresse que l'on tape (thesocial.website), donc un nom traduit est un
// autre produit pour qui le lit. Garder la graphie anglaise, majuscules
// comprises, dans toutes les langues (voir docs/RENAME.md §8).
//
// Le produit s'appelait Wisp et un message était « un wisp » ; c'est désormais
// « une publication », et le verbe « rewisp » est devenu « republier ». Les
// clés de ces messages gardent l'ancien nom (`composer.rewisp`…) parce que le
// type sur le fil, lui, est gelé (docs/RENAME.md §4.1) : ne pas les renommer.

export const messages = {
  'nav.home': 'Accueil',
  'nav.everyone': 'Tout le monde',
  'nav.people': 'Personnes',
  'nav.messages': 'Messages',
  'nav.notifications': 'Notifications',
  'nav.network': 'Réseau',
  'nav.profile': 'Profil',
  'nav.sections': 'Sections',

  'shell.network': 'Réseau',
  'shell.yourProfile': 'Votre profil',
  'shell.you': 'Vous',
  'shell.sourceCode': 'Code source',
  'shell.version': 'Version',
  'shell.about': 'À propos de The Social',
  'shell.peers': { one: '{count} pair', other: '{count} pairs' },

  'theme.system': 'Thème : système',
  'theme.light': 'Thème : clair',
  'theme.dark': 'Thème : sombre',

  'language.label': 'Langue',
  'language.choose': 'Choisir une langue',

  'common.cancel': 'Annuler',
  'common.save': 'Enregistrer',
  'common.remove': 'Retirer',
  'common.back': 'Retour',
  'common.done': 'Terminé',
  'common.startOver': 'Recommencer',
  'common.showMore': 'Afficher plus',
  'common.retry': 'Réessayer',
  'common.show': 'Afficher',
  'common.copy': 'Copier',
  'common.copied': 'Copié',
  'common.copyFailed': 'Copie impossible',
  'common.copyId': 'Copier l’ID',
  'common.selectAndCopy': 'Sélectionnez et copiez à la main',
  'common.code': 'Code',
  'common.chooseFile': 'Choisir un fichier',
  'common.noFileChosen': 'Aucun fichier choisi',
  'common.dismiss': 'Masquer',
  'common.unnamed': 'Sans nom',
  'common.notAvailableYet': 'Pas encore disponible',

  'time.now': 'à l’instant',
  'time.minutes': '{n} min',
  'time.hours': '{n} h',
  'time.days': '{n} j',

  'units.kb': '{size} Ko',
  'units.mb': '{size} Mo',

  'home.empty':
    'Votre fil d’accueil montre vos messages et ceux des personnes que vous suivez, ainsi que ce qu’elles font passer. Trouvez des personnes dans Tout le monde ou Personnes.',

  'everyone.intro': 'Tous les messages parvenus à cet appareil, du plus récent au plus ancien.',
  'everyone.empty':
    'Aucun message pour l’instant. Connectez-vous à des pairs depuis la section Réseau, ou écrivez le premier.',

  'notices.like': '{who} a aimé votre message',
  'notices.rewisp': '{who} a republié votre message',
  'notices.reply': '{who} vous a répondu',
  'notices.mention': '{who} vous a mentionné',
  'notices.follow': '{who} vous suit désormais',
  'notices.whoTwo': '{first} et {second}',
  'notices.whoMany': { one: '{first} et {count} autre', other: '{first} et {count} autres' },
  'notices.sectionFollows': 'Les personnes que vous suivez',
  'notices.sectionEveryone': 'Tout le monde',
  'notices.everyoneIntro':
    'N’importe qui peut se créer une identité : les j’aime, réponses et abonnements de personnes que vous ne suivez pas restent ici, où ils ne comptent nulle part.',
  'notices.empty':
    'Rien pour l’instant. Les j’aime, republications, réponses, mentions et nouveaux abonnés des personnes que vous suivez apparaissent ici.',
  'notices.emptyEveryone': 'Rien de la part des autres.',
  'notices.someone': 'Quelqu’un',

  'people.followById': 'Suivre par ID',
  'people.pasteId': 'Collez l’ID de quelqu’un',
  'people.idToFollow': 'ID à suivre',
  'people.follow': 'Suivre',
  'people.following': 'Suivi',
  'people.invalidId': 'Ce n’est pas un ID valide : un ID fait {length} caractères.',
  'people.ownId': 'C’est votre propre ID.',
  'people.followedSearching': 'Suivi. Recherche de personnes qui ont ses messages…',
  'people.followedWaiting': 'Suivi. Ses messages apparaîtront dès qu’un pair connecté les aura.',
  'people.empty':
    'Personne ici pour l’instant. Connectez-vous à des pairs depuis la section Réseau, ou suivez quelqu’un par son ID.',
  'people.posts': { one: '{count} message', other: '{count} messages' },
  'people.followers': { one: '{count} abonné', other: '{count} abonnés' },

  // --------------------------------------------------------------- messages
  'messages.message': 'Écrire',
  'messages.intro':
    'Les messages privés sont chiffrés de bout en bout : vous seuls deux pouvez les lire. À qui vous écrivez reste caché, le fait que vous ayez écrit non.',
  'messages.empty': 'Aucun message privé pour l’instant. Ouvrez la page de quelqu’un et choisissez Écrire.',
  'messages.reading': 'Lecture de ce qui est arrivé…',
  'messages.conversationEmpty': 'Rien ici pour l’instant. Écrivez le premier message.',
  'messages.notesToSelf': 'Vos propres notes',
  'messages.notesEmpty': 'Des notes pour vous-même. Seuls vos appareils peuvent les lire.',
  'messages.nothingYet': 'Rien pour l’instant',
  'messages.youSaid': 'Vous : {text}',
  'messages.imageCount': { one: '{count} image', other: '{count} images' },
  'messages.placeholder': 'Écrivez un message',
  'messages.cannotWrite': 'Vous ne pouvez pas encore écrire à cette personne',
  'messages.yourMessage': 'Votre message',
  'messages.send': 'Envoyer',
  'messages.more': 'Plus',
  'messages.viewProfile': 'Voir le profil',
  'messages.openImage': 'Ouvrir {label} en grand',
  'messages.requests': { one: '{count} demande', other: '{count} demandes' },
  'messages.requestNote':
    'Quelqu’un que vous ne suivez pas vous a écrit. Rien de cette personne n’est chargé avant que vous acceptiez.',
  'messages.accept': 'Accepter',
  'messages.decline': 'Refuser',
  'messages.declinedNote': 'Vous avez refusé cette conversation. L’autre personne n’en a pas été informée.',
  'messages.noKeyShort': 'Cette personne n’a pas encore publié de profil.',
  'messages.noKeyNote':
    'Cette personne n’a pas encore publié de profil : il n’y a donc aucune clé pour chiffrer. Vous pourrez lui écrire dès que son profil parviendra à cet appareil.',
  'messages.forget': 'Retirer de cet appareil',
  'messages.forgetTitle': 'Retirer cette conversation ?',
  'messages.forgetText':
    'Les messages sont retirés de cet appareil, qui cesse de les lire. Un message arrivé dans une trame à cliquet ne pourra plus jamais être lu, par personne : la clé qui l’a ouvert a été consommée à la première lecture. Les anciens messages scellés restent dans les journaux auxquels ils appartiennent — le vôtre et le sien — car un journal en ajout seul ne peut rien oublier. Vos autres appareils gardent leurs propres copies.',

  'groups.new': 'Nouveau groupe',
  'groups.newTitle': 'Nouveau groupe',
  'groups.newIntro':
    'Tout le monde dans un groupe peut lire tout ce qui s’y dit, et chacun voit qui d’autre en fait partie. Il n’y a rien à envoyer : les personnes que vous choisissez sont invitées par cet appareil, de façon chiffrée, dès que le groupe existe.',
  'groups.nameLabel': 'Nom du groupe',
  'groups.create': 'Créer le groupe',
  'groups.addTitle': 'Ajouter des personnes à {name}',
  'groups.addIntro':
    'Les nouveaux membres lisent ce qui se dit à partir de maintenant, et rien de ce qui a été dit avant leur arrivée : ils n’ont aucune des clés précédentes.',
  'groups.addMember': 'Ajouter',
  'groups.idToInvite': 'Identifiant à inviter',
  'groups.nobodyToAdd': 'Personne à ajouter pour l’instant. Les gens apparaissent ici dès que leurs clés arrivent sur cet appareil.',
  'groups.noBundleNote': {
    one: '{count} personne connue de cet appareil ne peut pas être ajoutée : ses appareils n’ont encore publié aucune clé par message.',
    other:
      '{count} personnes connues de cet appareil ne peuvent pas être ajoutées : leurs appareils n’ont encore publié aucune clé par message.',
  },
  'groups.members': { one: '{count} membre', other: '{count} membres' },
  'groups.admin': 'Admin',
  'groups.you': 'Vous',
  'groups.youAreAdmin': 'vous êtes admin',
  'groups.memberActions': 'Actions pour {name}',
  'groups.promote': 'Nommer admin',
  'groups.removeMember': 'Retirer du groupe',
  'groups.rename': 'Renommer le groupe',
  'groups.renameTitle': 'Renommer ce groupe',
  'groups.renameIntro':
    'Renommer renouvelle les clés du groupe : le nouveau nom atteint chaque membre en même temps que de nouvelles clés de message.',
  'groups.leave': 'Quitter le groupe',
  'groups.leaveTitle': 'Quitter {name} ?',
  'groups.leaveText':
    'Les autres en sont informés et renouvellent leurs clés sans vous : vous ne pourrez pas lire ce qui sera dit ensuite. Ce que vous avez déjà lu reste sur cet appareil jusqu’à ce que vous retiriez la conversation.',
  'groups.leftNote':
    'Vous ne faites plus partie de ce groupe. Ce que vous avez lu est toujours là ; ce qui a été dit après votre départ ne peut pas être lu sur cet appareil.',
  'groups.mergedNote':
    'Deux personnes ont changé la composition de ce groupe au même moment. Il n’y a pas de serveur pour les mettre dans l’ordre, donc les deux changements ont été fusionnés par une règle : les retraits l’emportent sur les ajouts. Vérifiez la liste des membres ci-dessous.',
  'groups.gapNote': {
    one: '{count} message lu par quelqu’un de ce groupe n’est pas encore arrivé sur cet appareil.',
    other: '{count} messages lus par quelqu’un de ce groupe ne sont pas encore arrivés sur cet appareil.',
  },
  'groups.delivered': { one: '· lu par {count}', other: '· lu par {count}' },
  'groups.conversationEmpty': 'Rien n’a encore été dit ici. Écrivez le premier message.',
  'groups.declinedNote': 'Vous avez refusé ce groupe. Personne n’en a été informé et rien n’en est chargé.',
  'groups.requestNote':
    'Une personne que vous ne suivez pas vous a ajouté à {name}. Rien de ce groupe n’est chargé avant que vous n’acceptiez.',
  'groups.theySaid': '{name} : {text}',
  'groups.gone': 'Ce groupe n’est pas sur cet appareil.',
  'groups.forgetTitle': 'Retirer ce groupe de cet appareil ?',
  'groups.forgetText':
    'Les messages sont retirés de cet appareil, qui cesse de les lire. Ils ne pourront plus jamais être lus, par personne : chaque clé qui en a ouvert un a été consommée à la première lecture. Vos autres appareils gardent leurs propres copies.',
  'groups.forgetTextMember':
    'Vous quittez d’abord le groupe, pour que les autres renouvellent leurs clés sans vous, puis ses messages sont retirés de cet appareil. Ils ne pourront plus jamais être lus, par personne : chaque clé qui en a ouvert un a été consommée à la première lecture. Vos autres appareils gardent leurs propres copies.',

  'person.tabPosts': 'Messages',
  'person.tabReplies': 'Réponses',
  'person.noPosts': 'Aucun message pour l’instant.',
  'person.noReplies': 'Aucune réponse pour l’instant.',
  'person.followingCount': '{count} abonnements',
  'person.notReached': 'Rien de cette personne n’est encore parvenu à cet appareil.',
  'person.lookingWithPeers': {
    one: 'Recherche de ses messages : {count} pair dans son salon, connexion…',
    other: 'Recherche de ses messages : {count} pairs dans son salon, connexion…',
  },
  'person.looking':
    'Recherche de ses messages. Personne qui les a n’est en ligne pour l’instant ; cette page se remplira dès que ce sera le cas.',

  'profile.welcomeTitle': 'Bienvenue sur The Social',
  'profile.welcomeText':
    'Il n’y a ni compte ni serveur. Votre identité est une paire de clés créée dans ce navigateur, et les messages voyagent directement d’un navigateur à l’autre. Choisissez un nom pour qu’on vous reconnaisse.',
  'profile.yourProfile': 'Votre profil',
  'profile.name': 'Nom',
  'profile.namePlaceholder': 'Votre nom',
  'profile.bio': 'Bio',
  'profile.bioPlaceholder': 'Quelques mots sur vous (facultatif)',
  'profile.createProfile': 'Créer le profil',
  'profile.saved': 'Profil enregistré.',
  'profile.linkExisting': 'Associer à un compte existant',
  'profile.restoreBackup': 'Restaurer depuis une sauvegarde',
  'profile.noProfileYet': 'Pas encore de profil',
  'profile.editOnMain': 'Modifiez votre profil sur votre appareil principal.',
  'profile.yourId': 'Votre ID',
  'profile.idIsPublicKey': 'Votre ID est votre clé publique. Partagez-le pour qu’on puisse vous suivre.',
  'profile.keysHere':
    'Vos clés n’existent que dans ce navigateur (emplacement de profil « {profile} »). Effacer les données de ce site supprime votre identité, sauf si vous avez une sauvegarde.',
  'profile.deviceKeyHere':
    'Ce navigateur détient sa propre clé d’appareil (emplacement de profil « {profile} »), pas votre clé principale. Effacer les données de ce site la retire de ce navigateur ; votre identité reste sur votre appareil principal.',
  'profile.yourPosts': 'Vos messages',
  'profile.nothingPosted': 'Vous n’avez rien publié pour l’instant.',

  'composer.newPost': 'Nouveau message',
  'composer.reply': 'Répondre',
  'composer.quote': 'Citer',
  'composer.postPlaceholder': 'À quoi pensez-vous ?',
  'composer.replyPlaceholder': 'Écrire une réponse',
  'composer.quotePlaceholder': 'Ajoutez quelque chose de votre part',
  'composer.post': 'Publier',
  'composer.rewisp': 'Republier',
  'composer.preparing': 'Préparation…',
  'composer.replyDialogTitle': 'Répondre',
  'composer.quoteDialogTitle': 'Republier avec un commentaire',
  'composer.replyingTo': 'En réponse à {name}',
  'composer.them': 'cette personne',
  'composer.sensitive': 'Sensible',
  'composer.addMedia': 'Ajouter des images ou une vidéo',
  'composer.addMediaHint': 'Ajouter des images ou une vidéo (ou coller, ou déposer ici)',
  'composer.sendHint': 'Ctrl/⌘ + Entrée pour envoyer',
  'composer.yourMedia': 'Sur cet appareil : {size}',
  'composer.addsThis': 'celle-ci ajoute {size}',
  'composer.gifNote': 'Les GIF sont publiés en image fixe : seule la première image.',
  'composer.onlyImages': 'Seules des images peuvent être jointes.',
  'composer.upToImages': {
    one: 'Jusqu’à {count} image par message.',
    other: 'Jusqu’à {count} images par message.',
  },
  'composer.alreadyAttached': 'Cette image est déjà jointe.',
  'composer.imageFailed': '{name} : {reason}',
  'composer.unnamedImage': 'Image',
  'composer.tooLong':
    'Trop long pour être publié avec ces images : raccourcissez le texte ou les descriptions des images.',
  'composer.couldNotSaveImages': 'Impossible d’enregistrer les images : {reason}',
  'composer.imageLabel': 'image {n}',
  'composer.preparingImage': 'Préparation de l’{label}',
  'composer.removeImage': 'Retirer l’{label}',
  'composer.moveEarlier': 'Déplacer l’{label} vers le début',
  'composer.moveLater': 'Déplacer l’{label} vers la fin',
  'composer.altAdd': '+ ALT',
  'composer.altSet': 'ALT ✓',
  'composer.describeImage': 'Décrire cette image',
  'composer.altPlaceholder': 'Que montre-t-elle ? Les personnes qui ne la voient pas entendront ceci.',
  'composer.altLabel': 'Description de l’image',
  'composer.mentionList': 'Personnes que vous pouvez nommer',

  // Video in the composer (DESIGN.md §4.6)
  'composer.record': 'Enregistrer une vidéo',
  'composer.recordHintShort': 'Enregistrer une vidéo avec la caméra',
  'composer.recordTitle': 'Enregistrer une vidéo',
  'composer.recordStart': 'Enregistrer',
  'composer.recordStop': 'Arrêter',
  'composer.recordSwitch': 'Changer de caméra',
  'composer.recordHint': 'Jusqu’à {seconds} secondes. L’enregistrement s’arrête tout seul à la limite.',
  'composer.recordSilent': 'Le micro n’a pas été autorisé : ce clip n’aura pas de son.',
  'composer.recordedClip': 'Clip enregistré',
  'composer.unnamedVideo': 'Vidéo',
  'composer.videoEncoding': 'Préparation de {name} sur cet appareil…',
  'composer.videoPreparing': 'Finalisation de {name}…',
  'composer.videoFailed': 'Cette vidéo n’a pas pu être préparée : {reason}',
  'composer.videoTrimmed': 'Seules les {seconds} premières secondes sont publiées.',
  'composer.videoSilent': 'Ce clip n’a pas de son.',
  'composer.removeVideo': 'Retirer cette vidéo',
  'composer.cancelVideo': 'Arrêter la préparation de cette vidéo',
  'composer.describeVideo': 'Décrire cette vidéo',
  'composer.altVideoPlaceholder': 'Que s’y passe-t-il ? Les personnes qui ne la voient pas entendront ceci.',
  'composer.altVideoLabel': 'Description de la vidéo',
  'composer.eitherOr': 'Un message porte soit des images, soit une vidéo, pas les deux.',
  'composer.oneVideo': 'Un message porte une seule vidéo.',
  'composer.couldNotSaveVideo': 'Impossible d’enregistrer la vidéo : {reason}',

  'posts.replyAction': 'Répondre ({replies} ici)',
  'posts.rewispAction': 'Republier, ou citer',
  'posts.rewispedAction': 'Republié : faire passer à nouveau, annuler, ou citer',
  'posts.undoRewisp': 'Annuler la republication',
  'posts.like': 'J’aime',
  'posts.unlike': 'Je n’aime plus',

  'thread.replies': { one: '{count} réponse', other: '{count} réponses' },
  'thread.repliesHere': { one: '{count} réponse ici', other: '{count} réponses ici' },
  'thread.repliesHeading': 'Réponses',
  'thread.noReplies':
    'Aucune réponse n’est parvenue à cet appareil. Les réponses vivent dans le journal de qui les a écrites, certaines sont peut-être encore en route.',
  'thread.replyingTo': 'En réponse à ',
  'thread.rewispedBy': '{name} a republié',
  'thread.rewispedByTwo': '{first} et {second} ont republié',
  'thread.rewispedByMany': {
    one: '{first} et {count} autre ont republié',
    other: '{first} et {count} autres ont republié',
  },
  'thread.missingLooking':
    'Recherche de ce message. Il apparaîtra ici dès que quelqu’un qui l’a sera en ligne.',
  'thread.missingNotYet': 'Ce message n’est pas encore parvenu à cet appareil.',
  'thread.fromLink': 'Cette publication est arrivée avec le lien, et sa signature est valide. Recherche du reste du fil.',

  'share.action': 'Partager cette publication',
  'share.title': 'Une publication',
  'share.share': 'Partager…',
  'share.copyLink': 'Copier le lien',
  'share.copySeeded': 'Copier le lien avec la publication dedans',
  'share.copySeededHint': 'S’ouvre même si personne n’est en ligne, et montre le texte à tout service qui voit le lien',
  'share.copied': 'Lien copié.',

  // ----------------------------------------------------------------- blocks
  'blocks.more': 'Plus',
  'blocks.mute': 'Masquer',
  'blocks.muteHint': 'Les retirer de vos fils. Privé à cet appareil.',
  'blocks.unmute': 'Ne plus masquer',
  'blocks.muted': 'Masqué. Cet appareil est seul à le savoir.',
  'blocks.unmuted': 'Masquage retiré.',
  'blocks.block': 'Bloquer',
  'blocks.blockHint': 'Cesser de les relayer, et le dire publiquement.',
  'blocks.unblock': 'Débloquer',
  'blocks.unblocked': 'Débloqué. Leurs messages reviendront.',
  'blocks.blockedToast': 'Bloqué. Leurs messages ont été supprimés de cet appareil.',
  'blocks.blockTitle': 'Bloquer {name} ?',
  'blocks.blockPublic':
    'Un blocage est un <b>message public dans votre journal</b>. La personne pourra voir que vous l’avez bloquée, et n’importe qui d’autre aussi. Il ne peut pas être retiré — seulement contredit par un message ultérieur, et les deux restent dans votre journal pour toujours.',
  'blocks.blockEffect':
    'Leurs messages sont supprimés de cet appareil et les suivants sont refusés : vous cessez donc de les relayer à qui que ce soit. Débloquer les redemande depuis le début.',
  'blocks.blockAlternative': 'Pour masquer quelqu’un sans le dire à personne, masquez-le plutôt.',
  'blocks.state.blocked': 'Bloqué',
  'blocks.state.muted': 'Masqué',
  'blocks.pageBlocked':
    'Vous avez bloqué cette personne. Ses messages ont été supprimés de cet appareil, et les nouveaux sont refusés.',
  'blocks.pageMuted': 'Vous avez masqué cette personne. Ses messages sont toujours là ; ils restent hors de vos fils.',

  'blocks.demoted': {
    one: '{count} personne que vous suivez a bloqué cet auteur',
    other: '{count} personnes que vous suivez ont bloqué cet auteur',
  },
  'blocks.demotedWho': 'Qui',
  'blocks.demotedNote': 'Personne n’a décidé à votre place : c’est un décompte, pas un verdict.',

  'blocks.title': 'Blocages et masquages',
  'blocks.intro':
    'Il n’y a personne à qui signaler quelqu’un, et aucun compte à bannir. Ce que vous avez, c’est ceci : masquer quelqu’un de vos propres fils, ou refuser de le relayer et le dire, ce qui permet aux personnes qui vous suivent de le compter.',
  'blocks.blockedHeading': { one: 'Bloqué ({count})', other: 'Bloqués ({count})' },
  'blocks.mutedHeading': { one: 'Masqué ({count})', other: 'Masqués ({count})' },
  'blocks.noneBlocked': 'Vous n’avez bloqué personne.',
  'blocks.noneMuted': 'Vous n’avez masqué personne.',
  'blocks.thresholdTitle': 'Replier les messages dont l’auteur est bloqué par des personnes que vous suivez',
  'blocks.thresholdDesc':
    'Seuls les blocages des personnes que vous suivez sont comptés, jamais un total — n’importe qui peut créer des clés et bloquer qui il veut. Un message replié est toujours à une pression de là.',
  'blocks.thresholdOff': 'Ne jamais replier',
  'blocks.thresholdAt': {
    one: 'Quand {count} personne que vous suivez l’a bloqué',
    other: 'Quand {count} personnes que vous suivez l’ont bloqué',
  },

  'images.image': 'Image',
  'images.imageOf': 'Image {n} sur {count}',
  'images.open': 'Ouvrir {label}',
  'images.alt': 'ALT',
  'images.sensitive': 'Contenu sensible',

  'video.video': 'Vidéo',
  'video.sizeAndLength': '{size} · {length}',
  'video.play': 'Lire la vidéo',
  'video.readyOf': '{ready} sur {length} prêtes',
  'video.waiting': 'En attente du reste de cette vidéo auprès des personnes qui l’ont.',
  'video.unplayable': 'Cette vidéo ne peut pas être lue : ce que l’auteur a publié ne correspond pas à ce qu’il a annoncé.',

  'network.discovery': 'Découverte',
  'network.internet': 'Internet',
  'network.internetDesc':
    'Trouver des pairs via des trackers WebTorrent publics. Les trackers voient votre adresse IP et le fait que vous utilisez cette application, jamais vos messages.',
  'network.rooms': 'Salons d’auteur',
  'network.roomsDesc':
    'Trouver les personnes que vous suivez : rejoindre un salon de tracker pour chacune d’elles (et pour vous), où se retrouvent tous ceux qui ont leurs messages. Les trackers apprennent à quels auteurs votre adresse IP s’intéresse.',
  'network.local': 'Onglets de ce navigateur',
  'network.localDesc':
    'Se connecter aux autres onglets de ce navigateur. Ouvrez l’application avec ?profile=<nom> pour donner à un onglet sa propre identité.',

  'network.images': 'Images',
  'network.imagesTitle': 'Télécharger en arrière-plan les images des personnes que vous suivez',
  'network.imagesDesc':
    'Garde leurs images sur cet appareil : elles s’affichent aussitôt et vous pouvez les faire passer même quand ces personnes sont hors ligne. Les images à l’écran se chargent toujours. Les navigateurs autres que Chrome et Edge ne disent pas si vous êtes sur les données mobiles.',
  'network.imagesAlways': 'Toujours',
  'network.imagesUnmetered': 'Pas sur les données mobiles',
  'network.imagesNever': 'Jamais',
  'network.imagesUsage':
    'Stocké ici : {total}, dont {cached} d’images de personnes que vous ne suivez pas (conservées jusqu’à {cap}).',
  'network.imagesEvicting':
    'C’est tout ce que ce navigateur accorde à l’application : les images consultées il y a le plus longtemps laissent donc la place aux nouvelles. Elles reviendront des pairs quand vous en aurez besoin.',
  'network.imagesFull':
    'Vos propres images et les pièces jointes de vos messages remplissent cet espace à elles seules, et rien ne les supprime. L’enregistrement de nouvelles images peut commencer à échouer : faites une sauvegarde, puis supprimez des publications avec images pour récupérer de la place.',

  'network.videos': 'Vidéos',
  'network.videosTitle': 'Télécharger en arrière-plan les vidéos des personnes que vous suivez',
  'network.videosDesc':
    'Une minute de vidéo pèse une dizaine de mégaoctets, une photo deux cents kilooctets : le choix est donc séparé. Les vidéos à l’écran se chargent toujours quand vous appuyez sur lecture, et aucune ne se télécharge sur les données mobiles.',
  'network.videosAlways': 'Vidéos entières',
  'network.videosOpening': 'Premières secondes',
  'network.videosNever': 'Jamais',

  'network.notices': 'Notifications',
  'network.noticesInApp': 'Notifications dans l’application',
  'network.noticesInAppDesc':
    'Un compteur sur la cloche, sur l’icône de l’application là où elle est installée, et une ligne en bas de l’écran quand il se passe quelque chose pendant que vous êtes là.',
  'network.noticesEveryone': 'Compter « Tout le monde » aussi',
  'network.noticesEveryoneDesc':
    'N’importe qui peut se créer une identité : par défaut, seules les personnes que vous suivez sont comptées. Ce que font les autres reste visible dans les notifications.',

  'network.pushExplain':
    'Le fabricant de votre téléphone (Google, Apple ou Mozilla) saura quand il se passe quelque chose pour vous, jamais quoi. Les personnes que vous suivez reçoivent une clé qui leur permet de réveiller votre téléphone ; vous pouvez la reprendre à tout moment.',
  'network.pushWake': 'Réveiller cet appareil quand il est fermé',
  'network.pushWakeDesc':
    'Les j’aime, republications, réponses, mentions et nouveaux abonnés des personnes que vous suivez vous parviennent même quand l’application ne tourne pas.',
  'network.pushDetail': 'Afficher qui et quoi sur l’écran verrouillé',
  'network.pushDetailDesc':
    'Désactivé, une notification dit seulement qu’il s’est passé quelque chose. Rien n’est envoyé dans un cas comme dans l’autre : le nom est lu sur cet appareil.',
  'network.pushAny': 'Nouvelle activité',
  'network.pushInstall': 'Sur iPhone ou iPad, ajoutez d’abord cette application à l’écran d’accueil.',
  'network.pushNoService': 'Ce navigateur n’a pas de service de notifications : il n’y a rien à réveiller. Tout le reste de cet écran fonctionne.',
  'network.pushDenied': 'Ce navigateur refuse les notifications. Autorisez-les pour ce site, puis réessayez.',

  'network.invite': 'Codes d’invitation',
  'network.inviteDesc':
    'Connectez-vous directement à quelqu’un, sans aucun serveur : échangez deux codes par messagerie, e-mail ou n’importe quel autre moyen.',
  'network.createInvite': 'Créer une invitation',
  'network.haveInvite': 'J’ai une invitation',
  'network.creatingInvite': 'Création de l’invitation…',
  'network.inviteFailed': 'Impossible de créer une invitation : {reason}',
  'network.sendInvite': 'Envoyez ce code d’invitation à l’autre personne :',
  'network.pasteTheirReply': 'Collez le code de réponse qu’elle vous renvoie :',
  'network.theirReplyPlaceholder': 'Collez son code de réponse ici',
  'network.pasteInvite': 'Collez le code d’invitation que vous avez reçu :',
  'network.invitePlaceholder': 'Collez le code d’invitation ici',
  'network.createReplyCode': 'Créer le code de réponse',
  'network.sendReplyCode': 'Renvoyez ce code de réponse à la personne qui vous a invité :',
  'network.connect': 'Se connecter',
  'network.connecting': 'Connexion…',
  'network.waitingForPaste': 'En attente qu’elle colle votre réponse…',
  'network.connected': 'Connecté.',
  'network.connectionFailed': 'La connexion a été annulée ou n’a pas pu être établie.',
  'network.step': '{number}.',

  'network.relay': 'Relais',
  'network.relayDesc':
    'La plupart des connexions vont directement à l’autre personne. Un relais sert pour le reste : les pairs dont le réseau n’autorise aucune connexion directe. Il doit être le vôtre — auto-hébergé, ou un service que vous payez. Rien ici n’est partagé avec les pairs.',
  'network.relayAddress': 'Adresse du relais',
  'network.relayAddressHelp':
    'Une par ligne. « turns: » est chiffré ; sur le port 443, cela ressemble à n’importe quelle connexion HTTPS.',
  'network.relayUserName': 'Nom d’utilisateur',
  'network.relayPassword': 'Mot de passe',
  'network.relayOnly': 'Se connecter uniquement via le relais',
  'network.relayOnlyDesc':
    'Les pairs voient l’adresse du relais au lieu de la vôtre, et les connexions fonctionnent même sur un réseau qui bloque les connexions directes. Tout ce que vous envoyez et recevez passe par ce seul serveur : plus lent, et son exploitant peut voir à qui vous parlez et combien, mais pas ce que vous dites — messages et discussions restent chiffrés de bout en bout.',
  'network.relayOnlyNeeds': ' Nécessite un relais ci-dessus, avec son nom d’utilisateur et son mot de passe.',
  'network.testRelay': 'Tester le relais',
  'network.testingRelay': 'Test…',
  'network.relaySaved':
    'Enregistré. Les nouvelles connexions utilisent le relais quand une connexion directe échoue.',
  'network.relaySavedOnly': 'Enregistré. Les nouvelles connexions utilisent le relais et rien d’autre.',
  'network.relaySavedNone': 'Enregistré. Pas de relais : les connexions sont directes, comme avant.',
  'network.notSaved': 'Pas encore enregistré.',

  'network.trackers': 'Trackers',
  'network.internetOff': 'La découverte par Internet est désactivée.',
  'network.trackerOpen': 'connecté',
  'network.trackerConnecting': 'connexion…',
  'network.trackerClosed': 'déconnecté',

  'network.authorRooms': 'Salons d’auteur ({count})',
  'network.authorRoomsDesc':
    'Salons de tracker où se retrouvent les personnes qui ont les messages de quelqu’un. « Connectés » compte les pairs auxquels vous êtes relié et qui les ont.',
  'network.roomsOff': 'Les salons d’auteur sont désactivés.',
  'network.noRooms': 'Aucun salon pour l’instant.',
  'network.roomConnected': { one: '{count} connecté', other: '{count} connectés' },
  'network.roomOthers': '{count} dans le salon',
  'network.roomOthersUnknown': '? dans le salon',
  'network.reasonOwn': 'votre salon',
  'network.reasonViewing': 'consulté',
  'network.reasonFollow': 'suivi',
  'network.reasonRef': 'un message que quelqu’un a fait passer',
  'network.reasonRecent': 'consulté récemment',
  'network.reasonLeaving': 'en cours de sortie',

  'network.peersTitle': 'Pairs ({count})',
  'network.noPeers': 'Aucun pair connecté pour l’instant.',
  'network.handshaking': 'Poignée de main…',
  'network.sourceInternet': 'internet',
  'network.sourceLocal': 'ce navigateur',
  'network.sourceManual': 'invitation',
  'network.sourceUnknown': 'inconnu',
  'network.viaYourRoom': 'via votre salon',
  'network.viaRoom': 'via le salon de {name}',

  'network.freenet': 'Freenet',
  'network.freenetDesc':
    'Trouver des pairs via des contrats du réseau Freenet plutôt que via des trackers publics. Le réseau apprend à quels salons ce nœud s’intéresse, jamais vos messages.',
  'network.roomsFreenetDesc':
    'Trouver les personnes que vous suivez : rejoindre un contrat pour chacune d’elles (et pour vous), où se retrouvent tous ceux qui ont leurs messages. Chaque salon est un contrat à part, et un autre toutes les demi-heures.',
  'network.node': 'Nœud Freenet',
  'network.trackersAndNode': 'Trackers et nœud',
  'network.internetAndFreenetDesc': 
    'Trouver des pairs via les trackers WebTorrent publics et via le nœud Freenet de cet ordinateur — les deux à la fois, pour que les personnes présentées par l’un et par l’autre forment un seul réseau et non deux.',
  'network.roomsBothDesc': 
    'Trouver les personnes que vous suivez : rejoindre un salon pour chacune d’elles (et pour vous), où se retrouvent tous ceux qui ont leurs messages — à la fois comme salon de tracker et comme contrat Freenet, afin de rencontrer les gens des deux côtés. Les trackers apprennent de quels messages votre adresse IP s’intéresse.',
  'network.authorRoomsBothDesc': 
    'Salons de tracker et contrats Freenet où se retrouvent les personnes qui ont les messages de quelqu’un. « Connectés » compte les pairs auxquels vous êtes relié et qui les ont.',
  'network.freenetOff': 'La recherche via Freenet est désactivée.',
  'network.sourceFreenet': 'Freenet',
  'network.authorRoomsFreenetDesc':
    'Contrats Freenet où se retrouvent les personnes qui ont les messages de quelqu’un. « Connectés » compte les pairs auxquels vous êtes relié et qui les ont.',
  'network.pushInFreenet':
    'Pas de notifications sur l’écran verrouillé ici : une page servie par un nœud Freenet ne peut pas enregistrer le worker en arrière-plan qu’elles demandent. Tout le reste ci-dessus fonctionne.',
  'network.inFreenet': 'Exécuté sur Freenet',
  'network.inFreenetDesc': 'Un nœud Freenet sert cette copie de The Social, ce qui change trois choses.',
  'network.inFreenetStore':
    'Votre identité, vos messages et vos images sont conservés dans le nœud et non dans ce navigateur : une page servie ainsi n’a pas le droit de conserver quoi que ce soit.',
  'network.inFreenetPeers':
    'Les pairs sont trouvés via des contrats du réseau plutôt que via des trackers publics — la seule infrastructure que cette application doit sinon emprunter.',
  'network.inFreenetUpdate':
    'Une nouvelle version arrive d’elle-même : cette page surveille son propre contrat et se recharge quand il en paraît une, sauf si vous êtes en train de faire quelque chose.',
  'network.inFreenetMissing': 'Deux choses manquent ici :',
  'network.inFreenetNoPush':
    'Pas de notifications sur l’écran verrouillé : elles demandent un worker en arrière-plan, qu’une page servie ainsi ne peut pas enregistrer.',
  'network.inFreenetNoCamera':
    'Pas d’enregistrement avec la caméra : le bac à sable la refuse. Une vidéo filmée ailleurs reste publiable.',

  'network.thisDevice': 'Cet appareil',
  'network.storedMessages': {
    one: '{messages} de {count} personne stockés dans ce navigateur.',
    other: '{messages} de {count} personnes stockés dans ce navigateur.',
  },
  'network.messages': { one: '{count} message', other: '{count} messages' },

  'backup.title': 'Sauvegarde',
  'backup.onMainDevice':
    'Les sauvegardes se font sur votre appareil principal, celui qui détient votre clé principale. Une sauvegarde contient ce que vous avez publié depuis tous vos appareils.',
  'backup.intro':
    'Un fichier de sauvegarde contient vos clés, vos messages, vos j’aime et vos abonnements, ainsi que vos images, chiffrés avec un mot de passe de votre choix. Servez-vous-en pour retrouver votre identité si les données de ce navigateur sont perdues, ou pour la déplacer vers un autre appareil. Vos conversations y sont aussi, et ce fichier en est désormais la seule copie : un message n’est lu qu’une fois, et les clés qui l’ont ouvert disparaissent.',
  'backup.none': 'Aucune sauvegarde. Si les données de ce navigateur sont perdues, votre identité l’est aussi.',
  'backup.outOfDate':
    'Dernière sauvegarde : {date}. Vous avez publié, aimé ou suivi depuis, elle n’est donc plus à jour.',
  'backup.upToDate': 'Dernière sauvegarde : {date}. Elle est à jour.',
  'backup.download': 'Télécharger une sauvegarde',
  'backup.restore': 'Restaurer depuis une sauvegarde',
  'backup.downloadTitle': 'Télécharger une sauvegarde',
  'backup.downloadIntro':
    'Choisissez un mot de passe pour chiffrer le fichier. Quiconque a le fichier et le mot de passe peut publier en votre nom, et un mot de passe oublié est irrécupérable : une longue phrase dont vous vous souviendrez est la meilleure option.',
  'backup.password': 'Mot de passe',
  'backup.passwordHelp': 'Au moins {min} caractères',
  'backup.repeatPassword': 'Répétez le mot de passe',
  'backup.tooShort': 'Utilisez au moins {min} caractères.',
  'backup.mismatch': 'Les deux mots de passe sont différents.',
  'backup.encrypting': 'Chiffrement…',
  'backup.downloadAction': 'Télécharger',
  'backup.downloaded': 'Sauvegarde téléchargée. Conservez-la ailleurs que sur cet appareil.',
  'backup.downloadedMissing': {
    one: 'Sauvegarde téléchargée. Conservez-la ailleurs que sur cet appareil. {count} image de vos messages n’est pas dans ce navigateur et n’a pas pu être incluse.',
    other:
      'Sauvegarde téléchargée. Conservez-la ailleurs que sur cet appareil. {count} images de vos messages ne sont pas dans ce navigateur et n’ont pas pu être incluses.',
  },
  'backup.couldNotMake': 'Impossible de faire la sauvegarde : {reason}',
  'backup.restoreTitle': 'Restaurer depuis une sauvegarde',
  'backup.restoreIntro':
    'Choisissez un fichier de sauvegarde téléchargé depuis The Social, et saisissez le mot de passe avec lequel il a été fait.',
  'backup.fileTooLarge': 'Ce fichier est trop volumineux pour être une sauvegarde de The Social.',
  'backup.couldNotRead': 'Impossible de lire la sauvegarde : {reason}',
  'backup.couldNotRestore': 'Impossible de restaurer la sauvegarde : {reason}',
  'backup.summary': 'Sauvegarde de <b>{name}</b> ({id}), faite le {date} : {posts} et {images}.',
  'backup.unnamedIdentity': 'une identité sans nom',
  'backup.posts': { one: '{count} message', other: '{count} messages' },
  'backup.images': { one: '{count} image', other: '{count} images' },
  'backup.sameIdentity':
    'C’est l’identité déjà présente dans ce navigateur. La restauration ajoute ce qui manque ici.',
  'backup.replaces':
    'Cela remplace l’identité de ce navigateur, {name} ({id}). Téléchargez-en d’abord une sauvegarde si vous voulez la garder : sans cela, elle est perdue.',
  'backup.oneAtATime':
    'N’utilisez une identité que sur un appareil à la fois : après la restauration, cessez de l’utiliser dans le navigateur d’où vient cette sauvegarde. Si vous y avez publié après le {date}, attendez que ces messages apparaissent ici avant de publier, pour que les deux appareils n’écrivent pas deux versions contradictoires de votre journal.',
  'backup.decrypting': 'Déchiffrement…',
  'backup.openBackup': 'Ouvrir la sauvegarde',
  'backup.restoring': 'Restauration…',
  'backup.restoreAction': 'Restaurer',
  'backup.replaceAndRestore': 'Remplacer et restaurer',
  'backup.restored': 'Identité restaurée depuis la sauvegarde.',

  // ------------------------------------------- storage (docs/INSTALL.md §8)
  'storage.exposed':
    'Safari supprime les données de cette application — votre identité, vos publications, vos conversations — après sept jours sans visite, et rien dans la page ne peut l’en empêcher. Un fichier de sauvegarde est la seule copie qui y survivrait.',
  'storage.covered':
    'Safari supprime les données de cette application après sept jours sans visite. Votre sauvegarde est à jour, elle pourrait donc être restaurée — mais installer l’application la soustrait entièrement à ce compte à rebours.',
  'storage.installHomeScreen':
    'Ajoutez The Social à votre écran d’accueil (Partager → Sur l’écran d’accueil) : une copie installée est exemptée. Elle s’ouvre sur une base de données vide : faites donc la sauvegarde d’abord et restaurez-la là-bas, sinon votre compte reste dans Safari.',
  'storage.installElsewhere':
    'Apple réserve cette exemption aux applications placées sur l’écran d’accueil d’un iPhone ou d’un iPad ; sur un ordinateur, c’est la sauvegarde qui vous protège. Conservez-la ailleurs que sur cette machine.',

  'devices.title': 'Appareils',
  'devices.removedWarning':
    'Ce navigateur a été retiré de vos appareils depuis votre appareil principal. Ce que vous publiez ici n’apparaît plus comme vôtre. Pour l’utiliser à nouveau, effacez les données de ce site et associez-le de nouveau.',
  'devices.mainIntro':
    'Utilisez The Social en tant que vous-même sur vos autres téléphones et ordinateurs. Chaque appareil reçoit sa propre clé ; vos messages, j’aime et abonnements depuis chacun d’eux apparaissent comme vôtres.',
  'devices.linkedIntro':
    'Ce navigateur est l’un de vos appareils. C’est votre appareil principal qui ajoute et retire des appareils, et qui gère votre profil et vos sauvegardes.',
  'devices.mainDevice': 'Appareil principal',
  'devices.holdsMainKey': 'Détient votre clé principale',
  'devices.addedOn': 'Ajouté le {date}',
  'devices.thisDevice': 'Cet appareil',
  'devices.add': 'Ajouter un appareil',
  'devices.addTitle': 'Ajouter un appareil',
  'devices.addIntro':
    'Sur le nouveau téléphone ou ordinateur, ouvrez The Social et choisissez <b>Associer à un compte existant</b> sur la page d’accueil. Il affiche un code : saisissez-le ici. Gardez les deux appareils sur cette page jusqu’à ce qu’ils se soient trouvés.',
  'devices.codeLabel': 'Code du nouvel appareil',
  'devices.badCode': 'Le code fait {length} lettres et chiffres, tel que le nouvel appareil l’affiche.',
  'devices.looking': 'Recherche du nouvel appareil…',
  'devices.linkDevice': 'Associer l’appareil',
  'devices.couldNotAdd': 'Impossible d’ajouter l’appareil : {reason}',
  'devices.nowYours': '{name} est maintenant l’un de vos appareils.',
  'devices.removeTitle': 'Retirer {name} ?',
  'devices.removeIntro':
    'Ce qu’il a publié jusqu’ici reste. Ce qu’il publiera désormais n’apparaîtra plus comme vôtre. Faites-le pour un appareil que vous n’utilisez plus, ou qui a été perdu ou volé.',
  'devices.removed': '{name} a été retiré.',
  'devices.removedWithGroups': {
    one: '{name} a été retiré, et {count} groupe a reçu de nouvelles clés sans lui.',
    other: '{name} a été retiré, et {count} groupes ont reçu de nouvelles clés sans lui.',
  },
  'devices.couldNotRemove': 'Impossible de retirer l’appareil : {reason}',
  'devices.linkTitle': 'Associer à un compte existant',
  'devices.linkIntro':
    'Utilisez l’identité que vous avez déjà sur un autre appareil. Cet appareil reste votre appareil principal : il détient votre clé principale et associe celui-ci. Ce navigateur reçoit sa propre clé.',
  'devices.nameLabel': 'Nom de cet appareil',
  'devices.nameHelp': 'Affiché dans votre liste d’appareils',
  'devices.showCode': 'Afficher le code',
  'devices.showNewCode': 'Afficher un nouveau code',
  'devices.codeIntro':
    'Sur votre appareil principal, ouvrez <b>Profil → Appareils → Ajouter un appareil</b> et saisissez ce code. Il fonctionne une seule fois, pendant les 10 prochaines minutes.',
  'devices.waitingForMain': 'En attente de votre appareil principal…',
  'devices.codeInFreenet':
    'Cette copie s’exécute sur Freenet : le code court n’atteint qu’un appareil principal capable d’atteindre un nœud Freenet sur cette machine — une autre copie sur Freenet, ou une copie servie depuis <b>localhost</b>. Une page sur <b>thesocial.website</b> ne le peut pas : un nœud ne répond qu’à une page qu’il a lui-même servie. Pour celle-là, utilisez le code long ci-dessous : il n’exige rien de commun.',
  'devices.addNotFreenet':
    'Si l’autre appareil s’exécute sur Freenet, cette page ne peut pas l’entendre : un nœud ne répond qu’à une page qu’il a lui-même servie. Demandez-lui son code long — il en propose un sous le code court — et collez-le ici.',
  'devices.codeOrLinkCode': 'Ou collez le code long, si le nouvel appareil en propose un.',
  'devices.makeReply': 'Créer un code de réponse',
  'devices.replyIntro':
    'Copiez ce code de réponse et collez-le sur le nouvel appareil. Gardez cette fenêtre ouverte jusqu’à ce qu’il soit lié.',
  'devices.waitingForNew': 'En attente du nouvel appareil…',
  'devices.acrossOpen': 'Ils ne se trouvent pas ?',
  'devices.acrossIntro':
    'Deux appareils qui n’ont aucun moyen de se rencontrer — l’un sur Freenet, l’autre sur le web — peuvent être liés en portant deux codes de l’un à l’autre. La liaison elle-même est la même.',
  'devices.acrossPreparing': 'Préparation du code…',
  'devices.acrossStep1':
    '<b>1.</b> Copiez ceci et collez-le sur votre appareil principal, là où il demande le code. Gardez-le pour vous : il lie un appareil à votre identité.',
  'devices.acrossStep2': '2. Collez ici le code de réponse qu’il vous donne.',
  'devices.acrossReplyPlaceholder': 'p2pl1a…',
  'devices.acrossConnect': 'Connecter',
  'devices.linkingFailed': 'L’association a échoué : {reason}',
  'devices.thisBrowserLinked': 'Ce navigateur est maintenant l’un de vos appareils.',
  'devices.nameOn': '{browser} sur {system}',
  'devices.newDevice': 'Nouvel appareil',

  'actions.removedDevice':
    'Ce navigateur a été retiré de vos appareils : ce que vous publiez ici n’apparaît plus comme vôtre.',
  'actions.editOnMain': 'Modifiez votre profil sur votre appareil principal.',
  'actions.couldNotPublish': 'Publication impossible : {reason}',

  'boot.invalidProfile': 'Nom de profil invalide',
  'boot.invalidProfileText': 'Utilisez 1 à 32 lettres, chiffres, « - » ou « _ », par exemple ?profile=alice.',
  'boot.insecure': 'Une connexion sécurisée est requise',
  'boot.insecureText':
    'Ouvrez cette application en HTTPS, ou sur http://localhost pendant le développement.',
  'boot.unsupported': 'Ce navigateur n’est pas pris en charge',
  'boot.unsupportedText':
    'The Social a besoin d’Ed25519 et de X25519 dans l’API Web Crypto. Utilisez une version récente de Chrome, Edge, Firefox ou Safari.',
  'boot.noStorage': 'Ce navigateur ne laisse rien enregistrer à l’application',
  'boot.noStorageText':
    'The Social conserve votre identité et vos messages sur cet appareil, et ce navigateur lui refuse l’accès au stockage. Une fenêtre privée le fait souvent, tout comme une page ouverte dans un cadre isolé. Essayez une fenêtre ordinaire.',
  'boot.failed': 'Un problème est survenu au démarrage',

  'standby.title': 'En pause',
  'standby.text': 'Un autre onglet de ce navigateur utilise ce profil. Cet onglet le reprendra dès que vous y reviendrez.',
  'standby.resume': 'L’utiliser ici',

  'errors.backup.damaged': 'Ce fichier de sauvegarde est endommagé ou incomplet.',
  'errors.backup.notMainDevice':
    'Les sauvegardes se font sur votre appareil principal : cet appareil ne détient pas votre clé principale.',
  'errors.backup.passwordTooShort': 'Utilisez un mot de passe d’au moins {min} caractères.',
  'errors.backup.keysNotExportable':
    'Ce navigateur refuse d’exporter vos clés, elles ne peuvent donc pas être sauvegardées.',
  'errors.backup.tooLarge': 'Ce fichier est trop volumineux pour être une sauvegarde de The Social.',
  'errors.backup.notABackup': 'Ce n’est pas un fichier de sauvegarde de The Social.',
  'errors.backup.wrongPassword': 'Mot de passe incorrect, ou fichier endommagé.',
  'errors.backup.newerVersion':
    'Cette sauvegarde a été faite par une version plus récente de The Social. Mettez cette page à jour (rechargez-la) et réessayez.',
  'errors.backup.forked':
    'Ce navigateur détient déjà une version différente du journal de cette identité. La restaurer le dédoublerait, rien n’a donc été modifié.',

  'errors.pairing.cancelled': 'Annulé.',
  'errors.pairing.closed': 'La connexion à l’autre appareil s’est fermée.',
  'errors.pairing.stoppedAnswering': 'L’autre appareil ne répond plus.',
  'errors.pairing.unexpected': 'L’autre appareil a envoyé quelque chose d’inattendu.',
  'errors.pairing.wrongCode': 'L’autre appareil n’a pas ce code.',
  'errors.pairing.mainDeviceOnly': 'Les appareils s’ajoutent depuis votre appareil principal.',
  'errors.pairing.invalidKey': 'L’autre appareil a envoyé une clé invalide.',
  'errors.pairing.otherIdentity': 'Cet appareil appartient à une autre identité.',
  'errors.pairing.wasRemoved':
    'Cet appareil a été retiré de votre identité. Associez-le de nouveau avec un nouveau code depuis sa page d’accueil.',
  'errors.pairing.invalidIdentity': 'L’autre appareil a envoyé une identité invalide.',
  'errors.pairing.incomplete': 'Tout n’est pas arrivé depuis l’autre appareil.',
  'errors.pairing.invalidMessages': 'Une partie de ce que l’autre appareil a envoyé était invalide.',
  'errors.pairing.notLinked': 'L’autre appareil n’a pas associé celui-ci.',
  'errors.pairing.keyMismatch': 'L’autre appareil a envoyé une clé qui ne correspond pas à son profil.',
  'errors.pairing.noAnswer':
    'Aucun appareil n’a répondu. Vérifiez le code, et que les deux appareils sont en ligne.',
  'errors.pairing.notALinkCode': 'Ce n’est pas un code venant d’un nouvel appareil.',
  'errors.pairing.damagedLinkCode': 'Ce code est endommagé — copiez-le en entier.',
  'errors.pairing.replyUsed': 'Ce code de réponse a déjà servi.',
  'errors.pairing.neverConnected': 'L’autre appareil ne s’est jamais connecté.',
  'errors.pairing.badCodeLength': 'Un code fait {length} lettres et chiffres.',
  'errors.pairing.discoveryOff':
    'Activez les connexions Internet ou Onglets (section Réseau) pour associer un appareil.',
  'errors.pairing.failed': 'L’association a échoué : {reason}',

  'errors.turn.empty': 'Vide.',
  'errors.turn.noScheme': 'Doit commencer par « turns: » ou « turn: ».',
  'errors.turn.isStun':
    'C’est une adresse STUN. Un relais est un service différent, à une adresse « turns: » ou « turn: ».',
  'errors.turn.wrongScheme':
    '« {scheme}: » n’est pas une adresse de relais. Utilisez « turns: » (chiffré) ou « turn: ».',
  'errors.turn.doubleSlash': 'Pas de « // » après « turns: ».',
  'errors.turn.credentialsInUrl':
    'Le nom d’utilisateur et le mot de passe vont dans leurs propres champs, pas dans l’adresse.',
  'errors.turn.badTransport': 'Après « ? », seuls « transport=udp » ou « transport=tcp » sont permis.',
  'errors.turn.pathInUrl': 'Une adresse de relais ne contient rien après l’hôte et le port.',
  'errors.turn.unclosedBracket': 'Le « [ » de l’adresse IPv6 n’est jamais fermé.',
  'errors.turn.portAfterIpv6': '« :port » attendu après l’adresse IPv6.',
  'errors.turn.tooManyColons': 'Trop de « : » — une adresse IPv6 doit s’écrire entre [crochets].',
  'errors.turn.noHost': 'Pas d’hôte.',
  'errors.turn.badHost': 'L’hôte contient des caractères qui n’y ont pas leur place.',
  'errors.turn.badPort': '« {port} » n’est pas un numéro de port.',
  'errors.turn.entry': '{entry} — {reason}',
  'errors.turn.needsCredentials': 'Un relais a besoin d’un nom d’utilisateur et d’un mot de passe.',

  'errors.relay.noAddress': 'Renseignez d’abord une adresse de relais.',
  'errors.relay.browserRefused': 'Le navigateur a refusé le relais : {reason}',
  'errors.relay.timeout': 'Le relais n’a pas répondu à temps.',
  'errors.relay.noCandidate': 'Le relais ne nous a donné aucune adresse, sans dire pourquoi.',
  'errors.relay.worksAt': 'Le relais fonctionne. Il nous a donné {address}.',
  'errors.relay.works': 'Le relais fonctionne.',
  'errors.relay.testFailed': 'Le test n’a pas pu démarrer : {reason}',
  'errors.relay.400': 'Le relais n’a pas compris la requête.',
  'errors.relay.401': 'Le relais a rejeté le nom d’utilisateur et le mot de passe.',
  'errors.relay.403': 'Le relais a refusé la requête.',
  'errors.relay.437': 'Le relais a refusé d’ouvrir une nouvelle allocation. Réessayez dans un instant.',
  'errors.relay.441': 'Le relais a rejeté le nom d’utilisateur et le mot de passe.',
  'errors.relay.486': 'Le relais indique que le quota de cet utilisateur est épuisé.',
  'errors.relay.508': 'Le relais indique qu’il n’a plus de capacité.',
  'errors.relay.701':
    'Le relais n’a pas pu être joint du tout : adresse ou port erronés, ou quelque chose bloque entre les deux.',
  'errors.relay.unknownCode': 'Le relais a répondu avec l’erreur {code}.',

  'errors.image.notAnImage': 'Seules des images peuvent être jointes.',
  'errors.image.unreadable': 'Ce navigateur ne sait pas ouvrir ce format d’image.',
  'errors.image.tooManyBytes': 'Ce fichier dépasse {max} Mo.',
  'errors.image.tooManyPixels': 'Cette image dépasse {max} mégapixels.',
  'errors.image.emptyImage': 'Cette image est vide.',
  'errors.image.noPreview': 'Impossible de faire un aperçu de cette image.',
  'errors.image.stillTooLarge': 'Cette image reste trop lourde même à une taille réduite.',
  'errors.image.failed': 'Impossible de traiter cette image.',

  // Preparing a video (src/ui/lib, DESIGN.md §4.6)
  'errors.video.tooManyBytes': 'Ce fichier dépasse {max} Mo.',
  'errors.video.noVideoTrack': 'Ce fichier ne contient pas de vidéo.',
  'errors.video.tooShort': 'Ce clip dure moins de {seconds} seconde.',
  'errors.video.tooLong': 'Cette vidéo est plus longue que ce qu’un message peut porter.',
  'errors.video.tooLarge': 'Cette vidéo dépasse {max} Mo une fois encodée.',
  'errors.video.segmentTooLarge': 'Un morceau de cette vidéo dépasse {max} Ko, soit plus qu’un blob ne peut contenir.',
  'errors.video.manifestTooLarge': 'Cette vidéo est découpée en trop de morceaux pour être décrite.',
  'errors.video.unreadable': 'Ce fichier n’a pas pu être lu comme une vidéo.',
  'errors.video.noEncoder': 'Ce navigateur ne sait pas encoder de vidéo. Vous pouvez quand même en enregistrer une ici.',
  'errors.video.cannotEncode': 'Cette vidéo ne peut pas être encodée sur cet appareil.',
  'errors.video.encodeFailed': 'Cette vidéo n’a pas pu être encodée.',
  'errors.video.cancelled': 'Arrêté.',
  'errors.video.notFragmented': 'Cette vidéo n’a pas été écrite sous une forme que l’on peut découper.',
  'errors.video.notPlayable': 'Cette vidéo n’a pas pu être relue après encodage : elle n’est pas publiée.',
  'errors.video.noPoster': 'Impossible de prendre une image de cette vidéo.',
  'errors.video.noRecorder': 'Ce navigateur ne sait pas enregistrer de vidéo.',
  'errors.video.recordingFailed': 'L’enregistrement s’est arrêté avant la fin.',
  'errors.video.unknownFormat': 'Ce navigateur a enregistré un format que l’application ne sait pas décrire.',
  'errors.video.noCamera': 'Aucune caméra n’a été trouvée.',
  'errors.video.cameraRefused': 'La caméra n’a pas été autorisée.',
  'errors.video.cameraFailed': 'La caméra n’a pas pu être ouverte.',
  // Écrire un message (src/core/chats.js)
  'errors.chat.noKey': 'Cette personne n’a pas encore publié de profil : il n’y a aucune clé pour chiffrer.',
  'errors.chat.noDevice': 'Cette personne n’a pour l’instant aucun appareil pouvant recevoir un message chiffré.',
  'errors.chat.badPartner': 'Cet identifiant n’est pas valide.',
  'errors.chat.tooLong': 'Ce message est trop long pour être chiffré d’un seul bloc. Envoyez moins de texte, ou moins d’images.',
  'errors.chat.empty': 'Il n’y a rien à envoyer.',
  'errors.chat.badAttachment': 'Une pièce jointe n’a pas pu être enregistrée.',
  'errors.chat.groupName': 'Un groupe a besoin d’un nom, de {max} caractères au plus.',
  'errors.chat.groupEmpty': 'Un groupe a besoin de quelqu’un d’autre.',
  'errors.chat.groupFull': 'Ce groupe est complet : un membre de plus ne tiendrait pas dans un seul message.',
  'errors.chat.notAdmin': 'Seul un administrateur de ce groupe peut faire cela.',
  'errors.chat.notMember': 'Ce n’est pas un groupe dont vous faites partie.',
  'errors.chat.notInGroup': 'Cette personne ne fait pas partie de ce groupe.',
  'errors.chat.leaveInstead': 'Pour vous retirer d’un groupe, quittez-le.',
};
