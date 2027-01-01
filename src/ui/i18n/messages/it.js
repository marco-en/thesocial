// Italiano. Vedi en.js per le regole di scrittura di un messaggio.
//
// «The Social» è il nome del prodotto: NON SI TRADUCE e non si adatta — né «Il
// Social», né «La Social», né «La Rete». È anche l'indirizzo che si digita
// (thesocial.website), quindi un nome tradotto è un altro prodotto per chi lo
// legge. Mantenere la grafia inglese, maiuscole comprese, in tutte le lingue
// (vedi docs/RENAME.md §8).
//
// Il prodotto si chiamava Wisp e un messaggio era «un wisp»: ora è «un post», e
// il verbo «rewisp» è diventato «ripubblicare». Le chiavi di questi messaggi
// conservano il vecchio nome (`composer.rewisp`…) perché il tipo sul filo è
// congelato (docs/RENAME.md §4.1): non rinominarle.

export const messages = {
  'nav.home': 'Home',
  'nav.everyone': 'Tutti',
  'nav.people': 'Persone',
  'nav.messages': 'Privati',
  'nav.notifications': 'Notifiche',
  'nav.network': 'Rete',
  'nav.profile': 'Profilo',
  'nav.sections': 'Sezioni',

  'shell.network': 'Rete',
  'shell.yourProfile': 'Il tuo profilo',
  'shell.you': 'Tu',
  'shell.sourceCode': 'Codice sorgente',
  'shell.version': 'Versione',
  'shell.about': 'Informazioni su The Social',
  'shell.peers': { one: '{count} peer', other: '{count} peer' },

  'theme.system': 'Tema: sistema',
  'theme.light': 'Tema: chiaro',
  'theme.dark': 'Tema: scuro',

  'language.label': 'Lingua',
  'language.choose': 'Scegli una lingua',

  'common.cancel': 'Annulla',
  'common.save': 'Salva',
  'common.remove': 'Rimuovi',
  'common.back': 'Indietro',
  'common.done': 'Fatto',
  'common.startOver': 'Ricomincia',
  'common.showMore': 'Mostra altri',
  'common.retry': 'Riprova',
  'common.show': 'Mostra',
  'common.copy': 'Copia',
  'common.copied': 'Copiato',
  'common.copyFailed': 'Copia non riuscita',
  'common.copyId': 'Copia l’ID',
  'common.selectAndCopy': 'Seleziona e copia a mano',
  'common.code': 'Codice',
  'common.chooseFile': 'Scegli un file',
  'common.noFileChosen': 'Nessun file scelto',
  'common.dismiss': 'Nascondi',
  'common.unnamed': 'Senza nome',
  'common.notAvailableYet': 'Non ancora disponibile',

  'time.now': 'ora',
  'time.minutes': '{n} min',
  'time.hours': '{n} h',
  'time.days': '{n} g',

  'units.kb': '{size} KB',
  'units.mb': '{size} MB',

  'home.empty':
    'Il tuo feed mostra i tuoi messaggi e quelli delle persone che segui, insieme a ciò che fanno passare. Trova persone in Tutti o Persone.',

  'everyone.intro': 'Tutti i messaggi arrivati a questo dispositivo, dal più recente.',
  'everyone.empty': 'Nessun messaggio per ora. Collegati a dei peer dalla sezione Rete, o scrivi il primo.',

  'notices.like': '{who} ha messo Mi piace al tuo messaggio',
  'notices.rewisp': '{who} ha ripubblicato il tuo messaggio',
  'notices.reply': '{who} ti ha risposto',
  'notices.mention': '{who} ti ha menzionato',
  'notices.follow': '{who} ha iniziato a seguirti',
  'notices.whoTwo': '{first} e {second}',
  'notices.whoMany': { one: '{first} e {count} altro', other: '{first} e altri {count}' },
  'notices.sectionFollows': 'Le persone che segui',
  'notices.sectionEveryone': 'Tutti',
  'notices.everyoneIntro':
    'Chiunque può crearsi un’identità: Mi piace, risposte e follow di chi non segui restano qui, dove non contano da nessuna parte.',
  'notices.empty':
    'Ancora niente. Mi piace, ripubblicazioni, risposte, menzioni e nuovi follower delle persone che segui compaiono qui.',
  'notices.emptyEveryone': 'Niente dagli altri.',
  'notices.someone': 'Qualcuno',

  'people.followById': 'Segui tramite ID',
  'people.pasteId': 'Incolla l’ID di qualcuno',
  'people.idToFollow': 'ID da seguire',
  'people.follow': 'Segui',
  'people.following': 'Segui già',
  'people.invalidId': 'Questo non è un ID valido: un ID è di {length} caratteri.',
  'people.ownId': 'Questo è il tuo ID.',
  'people.followedSearching': 'Seguito. Cerco persone che hanno i suoi messaggi…',
  'people.followedWaiting': 'Seguito. I suoi messaggi compariranno appena un peer collegato li avrà.',
  'people.empty': 'Qui non c’è ancora nessuno. Collegati a dei peer dalla sezione Rete, o segui qualcuno tramite ID.',
  'people.posts': { one: '{count} messaggio', other: '{count} messaggi' },
  'people.followers': { one: '{count} follower', other: '{count} follower' },

  // --------------------------------------------------------------- messages
  'messages.message': 'Scrivi',
  'messages.intro':
    'I messaggi privati sono cifrati end-to-end: potete leggerli solo voi due. A chi scrivi resta nascosto, che tu abbia scritto no.',
  'messages.empty': 'Ancora nessun messaggio privato. Apri la pagina di qualcuno e scegli Scrivi.',
  'messages.reading': 'Sto leggendo quello che è arrivato…',
  'messages.conversationEmpty': 'Qui non c’è ancora nulla. Scrivi il primo messaggio.',
  'messages.notesToSelf': 'Le tue note',
  'messages.notesEmpty': 'Note per te stesso. Solo i tuoi dispositivi possono leggerle.',
  'messages.nothingYet': 'Ancora nulla',
  'messages.youSaid': 'Tu: {text}',
  'messages.imageCount': { one: '{count} immagine', other: '{count} immagini' },
  'messages.placeholder': 'Scrivi un messaggio',
  'messages.cannotWrite': 'Non puoi ancora scrivere a questa persona',
  'messages.yourMessage': 'Il tuo messaggio',
  'messages.send': 'Invia',
  'messages.more': 'Altro',
  'messages.viewProfile': 'Vedi il profilo',
  'messages.openImage': 'Apri {label} a schermo intero',
  'messages.requests': { one: '{count} richiesta', other: '{count} richieste' },
  'messages.requestNote': 'Ti ha scritto qualcuno che non segui. Niente di suo viene caricato finché non accetti.',
  'messages.accept': 'Accetta',
  'messages.decline': 'Rifiuta',
  'messages.declinedNote': 'Hai rifiutato questa conversazione. L’altra persona non è stata avvisata.',
  'messages.noKeyShort': 'Questa persona non ha ancora pubblicato un profilo.',
  'messages.noKeyNote':
    'Questa persona non ha ancora pubblicato un profilo, quindi non c’è una chiave con cui cifrare. Potrai scriverle appena il suo profilo arriva a questo dispositivo.',
  'messages.forget': 'Rimuovi da questo dispositivo',
  'messages.forgetTitle': 'Rimuovere questa conversazione?',
  'messages.forgetText':
    'I messaggi vengono rimossi da questo dispositivo, che smette di leggerli. Un messaggio arrivato in un frame col ratchet non potrà più essere letto da nessuno: la chiave che l’ha aperto è stata spesa al primo uso. I vecchi messaggi sigillati restano nei registri a cui appartengono — il tuo e il suo — perché un registro ad aggiunta sola non può dimenticare. Gli altri tuoi dispositivi conservano le loro copie.',

  'groups.new': 'Nuovo gruppo',
  'groups.newTitle': 'Nuovo gruppo',
  'groups.newIntro':
    'Chi è in un gruppo può leggere tutto quello che vi si dice, e tutti vedono chi altro c’è. Non c’è nulla da mandare: le persone che scegli vengono invitate da questo dispositivo, in forma cifrata, appena il gruppo esiste.',
  'groups.nameLabel': 'Nome del gruppo',
  'groups.create': 'Crea il gruppo',
  'groups.addTitle': 'Aggiungi persone a {name}',
  'groups.addIntro':
    'I nuovi membri leggono quello che si dice da ora in poi, e nulla di quello detto prima che entrassero: non hanno nessuna delle chiavi precedenti.',
  'groups.addMember': 'Aggiungi',
  'groups.idToInvite': 'ID da invitare',
  'groups.nobodyToAdd': 'Ancora nessuno da aggiungere. Le persone compaiono qui appena le loro chiavi arrivano su questo dispositivo.',
  'groups.noBundleNote': {
    one: '{count} persona che questo dispositivo conosce non può essere aggiunta: i suoi dispositivi non hanno ancora pubblicato chiavi per messaggio.',
    other:
      '{count} persone che questo dispositivo conosce non possono essere aggiunte: i loro dispositivi non hanno ancora pubblicato chiavi per messaggio.',
  },
  'groups.members': { one: '{count} membro', other: '{count} membri' },
  'groups.admin': 'Admin',
  'groups.you': 'Tu',
  'groups.youAreAdmin': 'sei admin',
  'groups.memberActions': 'Azioni per {name}',
  'groups.promote': 'Rendi admin',
  'groups.removeMember': 'Rimuovi dal gruppo',
  'groups.rename': 'Rinomina il gruppo',
  'groups.renameTitle': 'Rinomina questo gruppo',
  'groups.renameIntro':
    'Rinominare rinnova le chiavi del gruppo: il nome nuovo raggiunge ogni membro insieme a nuove chiavi di messaggio.',
  'groups.leave': 'Esci dal gruppo',
  'groups.leaveTitle': 'Uscire da {name}?',
  'groups.leaveText':
    'Gli altri lo vengono a sapere e rinnovano le chiavi senza di te: non potrai leggere quello che verrà detto dopo. Quello che hai già letto resta su questo dispositivo finché non rimuovi la conversazione.',
  'groups.leftNote':
    'Non fai più parte di questo gruppo. Quello che hai letto è ancora qui; quello detto dopo che ne sei uscito non può essere letto su questo dispositivo.',
  'groups.mergedNote':
    'Due persone hanno cambiato nello stesso momento chi è in questo gruppo. Non c’è un server che li metta in ordine, quindi i due cambiamenti sono stati uniti per regola: le rimozioni vincono sulle aggiunte. Controlla l’elenco dei membri qui sotto.',
  'groups.gapNote': {
    one: '{count} messaggio che qualcuno di questo gruppo ha letto non è ancora arrivato su questo dispositivo.',
    other: '{count} messaggi che qualcuno di questo gruppo ha letto non sono ancora arrivati su questo dispositivo.',
  },
  'groups.delivered': { one: '· letto da {count}', other: '· letto da {count}' },
  'groups.conversationEmpty': 'Qui non è stato ancora detto nulla. Scrivi il primo messaggio.',
  'groups.declinedNote': 'Hai rifiutato questo gruppo. Nessuno è stato avvisato e non ne viene caricato nulla.',
  'groups.requestNote': 'Una persona che non segui ti ha aggiunto a {name}. Nulla di questo gruppo viene caricato prima che accetti.',
  'groups.theySaid': '{name}: {text}',
  'groups.gone': 'Questo gruppo non è su questo dispositivo.',
  'groups.forgetTitle': 'Rimuovere questo gruppo da questo dispositivo?',
  'groups.forgetText':
    'I messaggi vengono rimossi da questo dispositivo, che smette di leggerli. Non potranno più essere letti da nessuno: ogni chiave che ne ha aperto uno è stata spesa al primo uso. Gli altri tuoi dispositivi conservano le loro copie.',
  'groups.forgetTextMember':
    'Prima esci dal gruppo, così gli altri rinnovano le chiavi senza di te, poi i suoi messaggi vengono rimossi da questo dispositivo. Non potranno più essere letti da nessuno: ogni chiave che ne ha aperto uno è stata spesa al primo uso. Gli altri tuoi dispositivi conservano le loro copie.',

  'person.tabPosts': 'Messaggi',
  'person.tabReplies': 'Risposte',
  'person.noPosts': 'Nessun messaggio per ora.',
  'person.noReplies': 'Nessuna risposta per ora.',
  'person.followingCount': '{count} seguiti',
  'person.notReached': 'Di questa persona non è ancora arrivato nulla a questo dispositivo.',
  'person.lookingWithPeers': {
    one: 'Cerco i suoi messaggi: {count} peer nella sua stanza, mi collego…',
    other: 'Cerco i suoi messaggi: {count} peer nella sua stanza, mi collego…',
  },
  'person.looking':
    'Cerco i suoi messaggi. Nessuno di chi li ha è online in questo momento; questa pagina si riempirà appena lo sarà.',

  'profile.welcomeTitle': 'Benvenuto su The Social',
  'profile.welcomeText':
    'Non ci sono account né server. La tua identità è una coppia di chiavi creata in questo browser, e i messaggi viaggiano direttamente da un browser all’altro. Scegli un nome per farti riconoscere.',
  'profile.yourProfile': 'Il tuo profilo',
  'profile.name': 'Nome',
  'profile.namePlaceholder': 'Il tuo nome',
  'profile.bio': 'Bio',
  'profile.bioPlaceholder': 'Due parole su di te (facoltativo)',
  'profile.createProfile': 'Crea il profilo',
  'profile.saved': 'Profilo salvato.',
  'profile.linkExisting': 'Collega a un account esistente',
  'profile.restoreBackup': 'Ripristina da un backup',
  'profile.noProfileYet': 'Ancora nessun profilo',
  'profile.editOnMain': 'Modifica il profilo dal dispositivo principale.',
  'profile.yourId': 'Il tuo ID',
  'profile.idIsPublicKey': 'Il tuo ID è la tua chiave pubblica. Condividilo perché le persone possano seguirti.',
  'profile.keysHere':
    'Le tue chiavi esistono solo in questo browser (profilo «{profile}»). Cancellare i dati di questo sito elimina la tua identità, a meno che tu non abbia un backup.',
  'profile.deviceKeyHere':
    'Questo browser tiene una chiave di dispositivo propria (profilo «{profile}»), non la tua chiave principale. Cancellare i dati di questo sito la rimuove da questo browser; la tua identità resta sul dispositivo principale.',
  'profile.yourPosts': 'I tuoi messaggi',
  'profile.nothingPosted': 'Non hai ancora pubblicato nulla.',

  'composer.newPost': 'Nuovo messaggio',
  'composer.reply': 'Rispondi',
  'composer.quote': 'Cita',
  'composer.postPlaceholder': 'A cosa stai pensando?',
  'composer.replyPlaceholder': 'Scrivi una risposta',
  'composer.quotePlaceholder': 'Aggiungi qualcosa di tuo',
  'composer.post': 'Pubblica',
  'composer.rewisp': 'Ripubblica',
  'composer.preparing': 'Preparazione…',
  'composer.replyDialogTitle': 'Rispondi',
  'composer.quoteDialogTitle': 'Ripubblica con un commento',
  'composer.replyingTo': 'In risposta a {name}',
  'composer.them': 'questa persona',
  'composer.sensitive': 'Sensibile',
  'composer.addMedia': 'Aggiungi immagini o un video',
  'composer.addMediaHint': 'Aggiungi immagini o un video (oppure incolla, o trascinali qui)',
  'composer.sendHint': 'Ctrl/⌘ + Invio per inviare',
  'composer.yourMedia': 'Su questo dispositivo: {size}',
  'composer.addsThis': 'questa aggiunge {size}',
  'composer.gifNote': 'Le GIF vengono pubblicate come immagine fissa: solo il primo fotogramma.',
  'composer.onlyImages': 'Si possono allegare solo immagini.',
  'composer.upToImages': {
    one: 'Fino a {count} immagine per messaggio.',
    other: 'Fino a {count} immagini per messaggio.',
  },
  'composer.alreadyAttached': 'Questa immagine è già allegata.',
  'composer.imageFailed': '{name}: {reason}',
  'composer.unnamedImage': 'Immagine',
  'composer.tooLong':
    'Troppo lungo per essere pubblicato con queste immagini: accorcia il testo o le descrizioni delle immagini.',
  'composer.couldNotSaveImages': 'Non è stato possibile salvare le immagini: {reason}',
  'composer.imageLabel': 'immagine {n}',
  'composer.preparingImage': 'Preparazione dell’{label}',
  'composer.removeImage': 'Rimuovi l’{label}',
  'composer.moveEarlier': 'Sposta l’{label} più avanti',
  'composer.moveLater': 'Sposta l’{label} più indietro',
  'composer.altAdd': '+ ALT',
  'composer.altSet': 'ALT ✓',
  'composer.describeImage': 'Descrivi questa immagine',
  'composer.altPlaceholder': 'Cosa mostra? Chi non la vede sentirà questo.',
  'composer.altLabel': 'Descrizione dell’immagine',
  'composer.mentionList': 'Persone che puoi nominare',

  // Video in the composer (DESIGN.md §4.6)
  'composer.record': 'Registra un video',
  'composer.recordHintShort': 'Registra un video con la fotocamera',
  'composer.recordTitle': 'Registra un video',
  'composer.recordStart': 'Registra',
  'composer.recordStop': 'Ferma',
  'composer.recordSwitch': 'Cambia fotocamera',
  'composer.recordHint': 'Fino a {seconds} secondi. La registrazione si ferma da sola al limite.',
  'composer.recordSilent': 'Il microfono non è stato autorizzato: questo video sarà senza audio.',
  'composer.recordedClip': 'Video registrato',
  'composer.unnamedVideo': 'Video',
  'composer.videoEncoding': 'Preparazione di {name} su questo dispositivo…',
  'composer.videoPreparing': 'Completamento di {name}…',
  'composer.videoFailed': 'Non è stato possibile preparare questo video: {reason}',
  'composer.videoTrimmed': 'Vengono pubblicati solo i primi {seconds} secondi.',
  'composer.videoSilent': 'Questo video non ha audio.',
  'composer.removeVideo': 'Togli questo video',
  'composer.cancelVideo': 'Ferma la preparazione di questo video',
  'composer.describeVideo': 'Descrivi questo video',
  'composer.altVideoPlaceholder': 'Che cosa si vede? Chi non può vederlo sentirà questo.',
  'composer.altVideoLabel': 'Descrizione del video',
  'composer.eitherOr': 'Un post porta immagini oppure un video, non entrambi.',
  'composer.oneVideo': 'Un post porta un solo video.',
  'composer.couldNotSaveVideo': 'Non è stato possibile salvare il video: {reason}',

  'posts.replyAction': 'Rispondi ({replies} qui)',
  'posts.rewispAction': 'Ripubblica, o cita',
  'posts.rewispedAction': 'Ripubblicato: fallo passare di nuovo, annulla, o cita',
  'posts.undoRewisp': 'Annulla la ripubblicazione',
  'posts.like': 'Mi piace',
  'posts.unlike': 'Non mi piace più',

  'thread.replies': { one: '{count} risposta', other: '{count} risposte' },
  'thread.repliesHere': { one: '{count} risposta qui', other: '{count} risposte qui' },
  'thread.repliesHeading': 'Risposte',
  'thread.noReplies':
    'Nessuna risposta è arrivata a questo dispositivo. Le risposte vivono nel registro di chi le ha scritte, quindi alcune possono essere ancora in viaggio.',
  'thread.replyingTo': 'In risposta a ',
  'thread.rewispedBy': '{name} ha ripubblicato',
  'thread.rewispedByTwo': '{first} e {second} hanno ripubblicato',
  'thread.rewispedByMany': {
    one: '{first} e {count} altro hanno ripubblicato',
    other: '{first} e altri {count} hanno ripubblicato',
  },
  'thread.missingLooking': 'Cerco questo messaggio. Comparirà qui appena qualcuno che lo ha sarà online.',
  'thread.missingNotYet': 'Questo messaggio non è ancora arrivato a questo dispositivo.',
  'thread.fromLink': 'Questo post è arrivato con il link, e la sua firma è valida. Sto cercando il resto della conversazione.',

  'share.action': 'Condividi questo post',
  'share.title': 'Un post',
  'share.share': 'Condividi…',
  'share.copyLink': 'Copia il link',
  'share.copySeeded': 'Copia il link con il post dentro',
  'share.copySeededHint': 'Si apre anche se nessuno è in linea, e mostra il testo a chiunque gestisca il link',
  'share.copied': 'Link copiato.',

  // ----------------------------------------------------------------- blocks
  'blocks.more': 'Altro',
  'blocks.mute': 'Silenzia',
  'blocks.muteHint': 'Toglili dai tuoi flussi. Privato a questo dispositivo.',
  'blocks.unmute': 'Non silenziare più',
  'blocks.muted': 'Silenziato. Lo sa solo questo dispositivo.',
  'blocks.unmuted': 'Non più silenziato.',
  'blocks.block': 'Blocca',
  'blocks.blockHint': 'Smetti di trasmetterli, e dillo pubblicamente.',
  'blocks.unblock': 'Sblocca',
  'blocks.unblocked': 'Sbloccato. I suoi post torneranno ad arrivare.',
  'blocks.blockedToast': 'Bloccato. I suoi post sono stati cancellati da questo dispositivo.',
  'blocks.blockTitle': 'Bloccare {name}?',
  'blocks.blockPublic':
    'Un blocco è un <b>messaggio pubblico nel tuo registro</b>. Quella persona potrà vedere che l’hai bloccata, e chiunque altro pure. Non si può ritirare — solo smentire con un messaggio successivo, e restano entrambi nel registro per sempre.',
  'blocks.blockEffect':
    'I suoi post vengono cancellati da questo dispositivo e i prossimi rifiutati, così smetti di passarli a chiunque. Sbloccare li richiede di nuovo dall’inizio.',
  'blocks.blockAlternative': 'Per nascondere qualcuno senza dirlo a nessuno, silenzialo invece.',
  'blocks.state.blocked': 'Bloccato',
  'blocks.state.muted': 'Silenziato',
  'blocks.pageBlocked': 'Hai bloccato questa persona. I suoi post sono stati cancellati da questo dispositivo e i nuovi sono rifiutati.',
  'blocks.pageMuted': 'Hai silenziato questa persona. I suoi post sono ancora qui; restano fuori dai tuoi flussi.',

  'blocks.demoted': {
    one: '{count} persona che segui ha bloccato questo autore',
    other: '{count} persone che segui hanno bloccato questo autore',
  },
  'blocks.demotedWho': 'Chi',
  'blocks.demotedNote': 'Nessuno ha deciso per te: è un conteggio, non un verdetto.',

  'blocks.title': 'Blocchi e silenziamenti',
  'blocks.intro':
    'Non c’è nessuno a cui segnalare qualcuno, e nessun account da bandire. Quello che hai è questo: nascondere qualcuno dai tuoi flussi, oppure rifiutarti di trasmetterlo e dirlo, così chi ti segue può contarlo.',
  'blocks.blockedHeading': { one: 'Bloccato ({count})', other: 'Bloccati ({count})' },
  'blocks.mutedHeading': { one: 'Silenziato ({count})', other: 'Silenziati ({count})' },
  'blocks.noneBlocked': 'Non hai bloccato nessuno.',
  'blocks.noneMuted': 'Non hai silenziato nessuno.',
  'blocks.thresholdTitle': 'Comprimi i post il cui autore è bloccato da persone che segui',
  'blocks.thresholdDesc':
    'Contano solo i blocchi delle persone che segui, mai un totale — chiunque può creare chiavi e bloccare chi vuole. Un post compresso è sempre a un tocco di distanza.',
  'blocks.thresholdOff': 'Non comprimere mai',
  'blocks.thresholdAt': {
    one: 'Quando {count} persona che segui l’ha bloccato',
    other: 'Quando {count} persone che segui l’hanno bloccato',
  },

  'images.image': 'Immagine',
  'images.imageOf': 'Immagine {n} di {count}',
  'images.open': 'Apri {label}',
  'images.alt': 'ALT',
  'images.sensitive': 'Contenuto sensibile',

  'video.video': 'Video',
  'video.sizeAndLength': '{size} · {length}',
  'video.play': 'Riproduci il video',
  'video.readyOf': '{ready} di {length} pronti',
  'video.waiting': 'In attesa del resto di questo video dalle persone che ce l’hanno.',
  'video.unplayable': 'Questo video non si può riprodurre: quello che l’autore ha pubblicato non corrisponde a quello che ha dichiarato.',

  'network.discovery': 'Scoperta',
  'network.internet': 'Internet',
  'network.internetDesc':
    'Trova peer tramite tracker WebTorrent pubblici. I tracker vedono il tuo indirizzo IP e il fatto che usi questa applicazione, mai i tuoi messaggi.',
  'network.rooms': 'Stanze d’autore',
  'network.roomsDesc':
    'Trova le persone che segui: entra in una stanza di tracker per ognuna di loro (e per te), dove si incontra chi ha i loro messaggi. I tracker scoprono a quali autori si interessa il tuo indirizzo IP.',
  'network.local': 'Schede di questo browser',
  'network.localDesc':
    'Collegati alle altre schede di questo browser. Apri l’app con ?profile=<nome> per dare a una scheda un’identità propria.',

  'network.images': 'Immagini',
  'network.imagesTitle': 'Scarica in background le immagini delle persone che segui',
  'network.imagesDesc':
    'Tiene le loro immagini su questo dispositivo, così compaiono subito e puoi farle passare anche quando sono offline. Le immagini sullo schermo si caricano sempre. I browser diversi da Chrome ed Edge non dicono quando sei sui dati mobili.',
  'network.imagesAlways': 'Sempre',
  'network.imagesUnmetered': 'Non sui dati mobili',
  'network.imagesNever': 'Mai',
  'network.imagesUsage':
    'Memorizzato qui: {total}, di cui {cached} sono immagini di persone che non segui (conservate fino a {cap}).',
  'network.imagesEvicting':
    'È tutto lo spazio che questo browser concede all’app, quindi le immagini viste più tempo fa lasciano posto a quelle nuove. Torneranno dagli altri peer quando ti serviranno.',
  'network.imagesFull':
    'Le tue immagini e gli allegati dei messaggi riempiono da soli quello spazio, e nulla li cancella. Il salvataggio di nuove immagini può iniziare a fallire: fai un backup, poi elimina qualche post con immagini per recuperare spazio.',

  'network.videos': 'Video',
  'network.videosTitle': 'Scarica in background i video delle persone che segui',
  'network.videosDesc':
    'Un minuto di video pesa circa dieci megabyte, una foto duecento kilobyte: per questo la scelta è separata. I video sullo schermo si caricano sempre quando premi play, e nessuno di questi scarica sui dati mobili.',
  'network.videosAlways': 'Video interi',
  'network.videosOpening': 'Primi secondi',
  'network.videosNever': 'Mai',

  'network.notices': 'Notifiche',
  'network.noticesInApp': 'Notifiche nell’app',
  'network.noticesInAppDesc':
    'Un numero sulla campanella, sull’icona dell’app dove è installata, e una riga in fondo allo schermo quando succede qualcosa mentre sei qui.',
  'network.noticesEveryone': 'Conta anche «Tutti»',
  'network.noticesEveryoneDesc':
    'Chiunque può crearsi un’identità, perciò di base contano solo le persone che segui. Quello che fanno gli altri resta comunque nelle notifiche.',

  'network.pushExplain':
    'Chi produce il tuo telefono (Google, Apple o Mozilla) saprà quando succede qualcosa per te, mai che cosa. Le persone che segui ricevono una chiave che permette loro di svegliare il tuo telefono; puoi riprendertela quando vuoi.',
  'network.pushWake': 'Sveglia questo dispositivo quando è chiuso',
  'network.pushWakeDesc':
    'Mi piace, ripubblicazioni, risposte, menzioni e nuovi follower delle persone che segui ti raggiungono anche quando l’app non è in esecuzione.',
  'network.pushDetail': 'Mostra chi e cosa sulla schermata di blocco',
  'network.pushDetailDesc':
    'Se è spento, una notifica dice soltanto che è successo qualcosa. In nessuno dei due casi viene inviato il nome: viene letto da questo dispositivo.',
  'network.pushAny': 'Nuova attività',
  'network.pushInstall': 'Su iPhone o iPad, aggiungi prima questa app alla schermata Home.',
  'network.pushNoService': 'Questo browser non ha un servizio di notifiche, quindi non c’è nulla da svegliare. Tutto il resto di questa schermata funziona.',
  'network.pushDenied': 'Questo browser rifiuta le notifiche. Consentile per questo sito e riprova.',

  'network.invite': 'Codici d’invito',
  'network.inviteDesc':
    'Collegati a qualcuno direttamente, senza alcun server: scambiatevi due codici via chat, e-mail o qualunque altro mezzo.',
  'network.createInvite': 'Crea un invito',
  'network.haveInvite': 'Ho un invito',
  'network.creatingInvite': 'Creazione dell’invito…',
  'network.inviteFailed': 'Non è stato possibile creare un invito: {reason}',
  'network.sendInvite': 'Invia questo codice d’invito all’altra persona:',
  'network.pasteTheirReply': 'Incolla il codice di risposta che ti rimanda:',
  'network.theirReplyPlaceholder': 'Incolla qui il suo codice di risposta',
  'network.pasteInvite': 'Incolla il codice d’invito che hai ricevuto:',
  'network.invitePlaceholder': 'Incolla qui il codice d’invito',
  'network.createReplyCode': 'Crea il codice di risposta',
  'network.sendReplyCode': 'Rimanda questo codice di risposta a chi ti ha invitato:',
  'network.connect': 'Collega',
  'network.connecting': 'Collegamento…',
  'network.waitingForPaste': 'In attesa che incolli la tua risposta…',
  'network.connected': 'Collegato.',
  'network.connectionFailed': 'Il collegamento è stato annullato o non è stato possibile stabilirlo.',
  'network.step': '{number}.',

  'network.relay': 'Relay',
  'network.relayDesc':
    'La maggior parte dei collegamenti va diretta all’altra persona. Un relay serve per il resto: i peer la cui rete non permette alcun collegamento diretto. Deve essere tuo — autogestito, o un servizio che paghi. Nulla di quanto sta qui viene condiviso con i peer.',
  'network.relayAddress': 'Indirizzo del relay',
  'network.relayAddressHelp':
    'Uno per riga. «turns:» è cifrato; sulla porta 443 sembra un qualsiasi collegamento HTTPS.',
  'network.relayUserName': 'Nome utente',
  'network.relayPassword': 'Password',
  'network.relayOnly': 'Collegati solo attraverso il relay',
  'network.relayOnlyDesc':
    'I peer vedono l’indirizzo del relay invece del tuo, e i collegamenti funzionano anche su una rete che blocca quelli diretti. Tutto ciò che invii e ricevi passa per quell’unico server: più lento, e chi lo gestisce può vedere con chi parli e quanto, ma non cosa dici — messaggi e conversazioni restano cifrati end-to-end.',
  'network.relayOnlyNeeds': ' Richiede un relay qui sopra, con nome utente e password.',
  'network.testRelay': 'Prova il relay',
  'network.testingRelay': 'Prova in corso…',
  'network.relaySaved': 'Salvato. I nuovi collegamenti usano il relay quando quello diretto non riesce.',
  'network.relaySavedOnly': 'Salvato. I nuovi collegamenti usano il relay e nient’altro.',
  'network.relaySavedNone': 'Salvato. Nessun relay: i collegamenti sono diretti, come prima.',
  'network.notSaved': 'Non ancora salvato.',

  'network.trackers': 'Tracker',
  'network.internetOff': 'La scoperta via Internet è disattivata.',
  'network.trackerOpen': 'collegato',
  'network.trackerConnecting': 'collegamento…',
  'network.trackerClosed': 'scollegato',

  'network.authorRooms': 'Stanze d’autore ({count})',
  'network.authorRoomsDesc':
    'Stanze di tracker dove si incontra chi ha i messaggi di qualcuno. «Collegati» conta i peer a cui sei unito che li hanno.',
  'network.roomsOff': 'Le stanze d’autore sono disattivate.',
  'network.noRooms': 'Nessuna stanza per ora.',
  'network.roomConnected': { one: '{count} collegato', other: '{count} collegati' },
  'network.roomOthers': '{count} nella stanza',
  'network.roomOthersUnknown': '? nella stanza',
  'network.reasonOwn': 'la tua stanza',
  'network.reasonViewing': 'in visione',
  'network.reasonFollow': 'seguito',
  'network.reasonRef': 'un messaggio che qualcuno ha fatto passare',
  'network.reasonRecent': 'visto di recente',
  'network.reasonLeaving': 'in uscita',

  'network.peersTitle': 'Peer ({count})',
  'network.noPeers': 'Nessun peer collegato per ora.',
  'network.handshaking': 'Handshake…',
  'network.sourceInternet': 'internet',
  'network.sourceLocal': 'questo browser',
  'network.sourceManual': 'invito',
  'network.sourceUnknown': 'sconosciuto',
  'network.viaYourRoom': 'dalla tua stanza',
  'network.viaRoom': 'dalla stanza di {name}',

  'network.freenet': 'Freenet',
  'network.freenetDesc':
    'Trova peer tramite contratti nella rete Freenet invece che tramite tracker pubblici. La rete scopre a quali stanze si interessa questo nodo, mai i tuoi messaggi.',
  'network.roomsFreenetDesc':
    'Trova le persone che segui: entra in un contratto per ognuna di loro (e per te), dove si incontra chi ha i loro messaggi. Ogni stanza è un contratto a sé, diverso ogni mezz’ora.',
  'network.node': 'Nodo Freenet',
  'network.trackersAndNode': 'Tracker e nodo',
  'network.internetAndFreenetDesc': 
    'Trova peer tramite i tracker pubblici WebTorrent e tramite il nodo Freenet di questo computer: entrambi insieme, così le persone che ciascuno dei due presenta formano una rete sola e non due.',
  'network.roomsBothDesc': 
    'Trova le persone che segui: entra in una stanza per ognuna di loro (e per te), dove si incontra chi ha i loro messaggi — sia come stanza di tracker sia come contratto Freenet, così incontri le persone di entrambe. I tracker scoprono a quali messaggi si interessa il tuo indirizzo IP.',
  'network.authorRoomsBothDesc': 
    'Stanze di tracker e contratti Freenet dove si incontra chi ha i messaggi di qualcuno. «Collegati» conta i peer a cui sei unito che li hanno.',
  'network.freenetOff': 'La ricerca tramite Freenet è disattivata.',
  'network.sourceFreenet': 'Freenet',
  'network.authorRoomsFreenetDesc':
    'Contratti Freenet dove si incontra chi ha i messaggi di qualcuno. «Collegati» conta i peer a cui sei unito che li hanno.',
  'network.pushInFreenet':
    'Qui le notifiche sulla schermata di blocco non sono disponibili: una pagina servita da un nodo Freenet non può registrare il worker in background che richiedono. Tutto il resto qui sopra funziona.',
  'network.inFreenet': 'In esecuzione su Freenet',
  'network.inFreenetDesc': 'Questa copia di The Social è servita da un nodo Freenet, e questo cambia tre cose.',
  'network.inFreenetStore':
    'La tua identità, i tuoi messaggi e le tue immagini stanno nel nodo invece che in questo browser: una pagina servita così non può conservare nulla di proprio.',
  'network.inFreenetPeers':
    'I peer si trovano tramite contratti nella rete invece che tramite tracker pubblici — l’unica infrastruttura che questa applicazione altrimenti deve farsi prestare.',
  'network.inFreenetUpdate':
    'Una nuova versione arriva da sola: questa pagina osserva il proprio contratto e si ricarica quando ne viene pubblicata una, a meno che tu non stia facendo qualcosa.',
  'network.inFreenetMissing': 'Qui mancano due cose:',
  'network.inFreenetNoPush':
    'Niente notifiche sulla schermata di blocco: richiedono un worker in background, che una pagina servita così non può registrare.',
  'network.inFreenetNoCamera':
    'Niente registrazione dalla fotocamera: la sandbox la rifiuta. Un video girato altrove si può comunque pubblicare.',

  'network.thisDevice': 'Questo dispositivo',
  'network.storedMessages': {
    one: '{messages} da {count} persona memorizzati in questo browser.',
    other: '{messages} da {count} persone memorizzati in questo browser.',
  },
  'network.messages': { one: '{count} messaggio', other: '{count} messaggi' },

  'backup.title': 'Backup',
  'backup.onMainDevice':
    'I backup si fanno dal dispositivo principale, quello che tiene la tua chiave principale. Un backup contiene ciò che hai pubblicato da ogni dispositivo.',
  'backup.intro':
    'Un file di backup contiene le tue chiavi, i tuoi messaggi, i «mi piace» e i «segui», e le tue immagini, cifrati con una password che scegli tu. Usalo per riavere la tua identità se i dati di questo browser vanno perduti, o per spostarla su un altro dispositivo. Ci sono anche le tue conversazioni, e da ora questo file ne è l’unica copia: un messaggio si legge una volta sola, e le chiavi che l’hanno aperto non ci sono più.',
  'backup.none': 'Ancora nessun backup. Se i dati di questo browser vanno perduti, la tua identità va con loro.',
  'backup.outOfDate':
    'Ultimo backup: {date}. Da allora hai pubblicato, messo «mi piace» o seguito qualcuno, quindi non è più aggiornato.',
  'backup.upToDate': 'Ultimo backup: {date}. È aggiornato.',
  'backup.download': 'Scarica un backup',
  'backup.restore': 'Ripristina da un backup',
  'backup.downloadTitle': 'Scarica un backup',
  'backup.downloadIntro':
    'Scegli una password per cifrare il file. Chi ha il file e la password può pubblicare a tuo nome, e una password dimenticata non si può recuperare: una frase lunga che ricorderai è la scelta migliore.',
  'backup.password': 'Password',
  'backup.passwordHelp': 'Almeno {min} caratteri',
  'backup.repeatPassword': 'Ripeti la password',
  'backup.tooShort': 'Usa almeno {min} caratteri.',
  'backup.mismatch': 'Le due password sono diverse.',
  'backup.encrypting': 'Cifratura…',
  'backup.downloadAction': 'Scarica',
  'backup.downloaded': 'Backup scaricato. Conservalo da qualche parte che non sia questo dispositivo.',
  'backup.downloadedMissing': {
    one: 'Backup scaricato. Conservalo da qualche parte che non sia questo dispositivo. {count} immagine dei tuoi messaggi non è in questo browser e non è stato possibile includerla.',
    other:
      'Backup scaricato. Conservalo da qualche parte che non sia questo dispositivo. {count} immagini dei tuoi messaggi non sono in questo browser e non è stato possibile includerle.',
  },
  'backup.couldNotMake': 'Non è stato possibile fare il backup: {reason}',
  'backup.restoreTitle': 'Ripristina da un backup',
  'backup.restoreIntro': 'Scegli un file di backup scaricato da The Social e inserisci la password con cui è stato fatto.',
  'backup.fileTooLarge': 'Questo file è troppo grande per essere un backup di The Social.',
  'backup.couldNotRead': 'Non è stato possibile leggere il backup: {reason}',
  'backup.couldNotRestore': 'Non è stato possibile ripristinare il backup: {reason}',
  'backup.summary': 'Backup di <b>{name}</b> ({id}), fatto il {date}: {posts} e {images}.',
  'backup.unnamedIdentity': 'un’identità senza nome',
  'backup.posts': { one: '{count} messaggio', other: '{count} messaggi' },
  'backup.images': { one: '{count} immagine', other: '{count} immagini' },
  'backup.sameIdentity':
    'È l’identità già presente in questo browser. Il ripristino aggiunge ciò che qui manca.',
  'backup.replaces':
    'Questo sostituisce l’identità di questo browser, {name} ({id}). Scaricane prima un backup se vuoi conservarla: senza, va perduta.',
  'backup.oneAtATime':
    'Usa un’identità su un dispositivo alla volta: dopo il ripristino, smetti di usarla nel browser da cui viene questo backup. Se da lì hai pubblicato dopo il {date}, aspetta che quei messaggi compaiano qui prima di pubblicare, così i due dispositivi non scriveranno versioni in conflitto del tuo registro.',
  'backup.decrypting': 'Decifratura…',
  'backup.openBackup': 'Apri il backup',
  'backup.restoring': 'Ripristino…',
  'backup.restoreAction': 'Ripristina',
  'backup.replaceAndRestore': 'Sostituisci e ripristina',
  'backup.restored': 'Identità ripristinata dal backup.',

  // ------------------------------------------- storage (docs/INSTALL.md §8)
  'storage.exposed':
    'Safari cancella i dati di questa applicazione — la tua identità, i tuoi post, le tue conversazioni — dopo sette giorni senza una visita, e nulla nella pagina può impedirlo. Un file di backup è l’unica copia che sopravvivrebbe.',
  'storage.covered':
    'Safari cancella i dati di questa applicazione dopo sette giorni senza una visita. Il tuo backup è aggiornato, quindi potresti ripristinarlo — ma installare l’applicazione la toglie del tutto da quel conto alla rovescia.',
  'storage.installHomeScreen':
    'Aggiungi The Social alla schermata Home (Condividi → Aggiungi a Home): una copia installata è esente. Si apre con un database vuoto, quindi fai prima il backup e ripristinalo lì, altrimenti il tuo account resta dentro Safari.',
  'storage.installElsewhere':
    'Apple concede quell’esenzione alle app sulla schermata Home di un iPhone o di un iPad, quindi su un computer è il backup a proteggerti. Tienilo in un posto diverso da questa macchina.',

  'devices.title': 'Dispositivi',
  'devices.removedWarning':
    'Questo browser è stato rimosso dai tuoi dispositivi dal dispositivo principale. Ciò che pubblichi qui non compare più come tuo. Per usarlo di nuovo, cancella i dati di questo sito e collegalo un’altra volta.',
  'devices.mainIntro':
    'Usa The Social come te stesso sugli altri tuoi telefoni e computer. Ogni dispositivo riceve una chiave propria; i tuoi messaggi, «mi piace» e «segui» da ognuno di essi compaiono come tuoi.',
  'devices.linkedIntro':
    'Questo browser è uno dei tuoi dispositivi. È il dispositivo principale che aggiunge e rimuove dispositivi, e che gestisce profilo e backup.',
  'devices.mainDevice': 'Dispositivo principale',
  'devices.holdsMainKey': 'Tiene la tua chiave principale',
  'devices.addedOn': 'Aggiunto il {date}',
  'devices.thisDevice': 'Questo dispositivo',
  'devices.add': 'Aggiungi un dispositivo',
  'devices.addTitle': 'Aggiungi un dispositivo',
  'devices.addIntro':
    'Sul nuovo telefono o computer, apri The Social e scegli <b>Collega a un account esistente</b> nella pagina di benvenuto. Mostrerà un codice: inseriscilo qui. Tieni entrambi i dispositivi su questa pagina finché non si saranno trovati.',
  'devices.codeLabel': 'Codice dal nuovo dispositivo',
  'devices.badCode': 'Il codice è di {length} lettere e cifre, come lo mostra il nuovo dispositivo.',
  'devices.looking': 'Cerco il nuovo dispositivo…',
  'devices.linkDevice': 'Collega il dispositivo',
  'devices.couldNotAdd': 'Non è stato possibile aggiungere il dispositivo: {reason}',
  'devices.nowYours': '{name} è ora uno dei tuoi dispositivi.',
  'devices.removeTitle': 'Rimuovere {name}?',
  'devices.removeIntro':
    'Ciò che ha pubblicato finora resta. Quello che pubblicherà da ora in poi non comparirà più come tuo. Fallo per un dispositivo che non usi più, o che è stato perso o rubato.',
  'devices.removed': '{name} è stato rimosso.',
  'devices.removedWithGroups': {
    one: '{name} è stato rimosso, e {count} gruppo ha ricevuto chiavi nuove senza di lui.',
    other: '{name} è stato rimosso, e {count} gruppi hanno ricevuto chiavi nuove senza di lui.',
  },
  'devices.couldNotRemove': 'Non è stato possibile rimuovere il dispositivo: {reason}',
  'devices.linkTitle': 'Collega a un account esistente',
  'devices.linkIntro':
    'Usa l’identità che hai già su un altro dispositivo. Quel dispositivo resta il principale: tiene la tua chiave principale e collega questo. Questo browser riceve una chiave propria.',
  'devices.nameLabel': 'Nome di questo dispositivo',
  'devices.nameHelp': 'Mostrato nella tua lista di dispositivi',
  'devices.showCode': 'Mostra il codice',
  'devices.showNewCode': 'Mostra un nuovo codice',
  'devices.codeIntro':
    'Sul dispositivo principale, apri <b>Profilo → Dispositivi → Aggiungi un dispositivo</b> e inserisci questo codice. Funziona una volta sola, nei prossimi 10 minuti.',
  'devices.waitingForMain': 'In attesa del dispositivo principale…',
  'devices.codeInFreenet':
    'Questa copia gira su Freenet: il codice breve raggiunge solo un dispositivo principale in grado di raggiungere un nodo Freenet su questa macchina — un’altra copia su Freenet, o una servita da <b>localhost</b>. Una pagina su <b>thesocial.website</b> non può: un nodo risponde solo a una pagina che ha servito lui. Per quella usa il codice lungo qui sotto: non richiede nulla in comune.',
  'devices.addNotFreenet':
    'Se l’altro dispositivo gira su Freenet, questa pagina non può sentirlo: un nodo risponde solo a una pagina che ha servito lui. Chiedigli il codice lungo — ne offre uno sotto quello breve — e incollalo qui.',
  'devices.codeOrLinkCode':
    'Oppure incolla il codice lungo, se il nuovo dispositivo ne mostra uno.',
  'devices.makeReply': 'Crea un codice di risposta',
  'devices.replyIntro':
    'Copia questo codice di risposta e incollalo sul nuovo dispositivo. Tieni aperta questa finestra finché non risulta collegato.',
  'devices.waitingForNew': 'In attesa del nuovo dispositivo…',
  'devices.acrossOpen': 'Non si trovano?',
  'devices.acrossIntro':
    'Due dispositivi che non hanno modo di incontrarsi — uno su Freenet e uno sul web — si possono collegare portando due codici dall’uno all’altro. Il collegamento è lo stesso.',
  'devices.acrossPreparing': 'Preparazione del codice…',
  'devices.acrossStep1':
    '<b>1.</b> Copia questo e incollalo sul dispositivo principale, dove chiede il codice. Tienilo per te: collega un dispositivo alla tua identità.',
  'devices.acrossStep2': '2. Incolla qui il codice di risposta che ti restituisce.',
  'devices.acrossReplyPlaceholder': 'p2pl1a…',
  'devices.acrossConnect': 'Connetti',
  'devices.linkingFailed': 'Collegamento non riuscito: {reason}',
  'devices.thisBrowserLinked': 'Questo browser è ora uno dei tuoi dispositivi.',
  'devices.nameOn': '{browser} su {system}',
  'devices.newDevice': 'Nuovo dispositivo',

  'actions.removedDevice':
    'Questo browser è stato rimosso dai tuoi dispositivi: ciò che pubblichi qui non compare più come tuo.',
  'actions.editOnMain': 'Modifica il profilo dal dispositivo principale.',
  'actions.couldNotPublish': 'Pubblicazione non riuscita: {reason}',

  'boot.invalidProfile': 'Nome del profilo non valido',
  'boot.invalidProfileText': 'Usa da 1 a 32 lettere, cifre, «-» o «_», per esempio ?profile=alice.',
  'boot.insecure': 'Serve un collegamento sicuro',
  'boot.insecureText': 'Apri questa applicazione in HTTPS, o su http://localhost mentre sviluppi.',
  'boot.unsupported': 'Questo browser non è supportato',
  'boot.unsupportedText':
    'The Social ha bisogno di Ed25519 e X25519 nella Web Crypto API. Usa una versione recente di Chrome, Edge, Firefox o Safari.',
  'boot.noStorage': 'Questo browser non lascia salvare niente all’app',
  'boot.noStorageText':
    'The Social tiene la tua identità e i tuoi messaggi su questo dispositivo, e questo browser le sta negando l’accesso all’archiviazione. Una finestra privata o in incognito di solito lo fa, e lo fa anche una pagina aperta dentro un riquadro isolato. Prova in una finestra normale.',
  'boot.failed': 'Qualcosa è andato storto all’avvio',

  'standby.title': 'In pausa',
  'standby.text': 'Un’altra scheda di questo browser sta usando questo profilo. Questa scheda lo riprende appena ci torni.',
  'standby.resume': 'Usalo qui',

  'errors.backup.damaged': 'Questo file di backup è danneggiato o incompleto.',
  'errors.backup.notMainDevice':
    'I backup si fanno dal dispositivo principale: questo dispositivo non tiene la tua chiave principale.',
  'errors.backup.passwordTooShort': 'Usa una password di almeno {min} caratteri.',
  'errors.backup.keysNotExportable':
    'Questo browser non esporta le tue chiavi, quindi non è possibile farne un backup.',
  'errors.backup.tooLarge': 'Questo file è troppo grande per essere un backup di The Social.',
  'errors.backup.notABackup': 'Questo non è un file di backup di The Social.',
  'errors.backup.wrongPassword': 'Password sbagliata, o file danneggiato.',
  'errors.backup.newerVersion':
    'Questo backup è stato fatto da una versione più recente di The Social. Aggiorna questa pagina (ricaricala) e riprova.',
  'errors.backup.forked':
    'Questo browser tiene già una versione diversa del registro di questa identità. Ripristinarlo lo biforcherebbe, quindi non è stato cambiato nulla.',

  'errors.pairing.cancelled': 'Annullato.',
  'errors.pairing.closed': 'Il collegamento all’altro dispositivo si è chiuso.',
  'errors.pairing.stoppedAnswering': 'L’altro dispositivo non risponde più.',
  'errors.pairing.unexpected': 'L’altro dispositivo ha mandato qualcosa di inatteso.',
  'errors.pairing.wrongCode': 'L’altro dispositivo non ha questo codice.',
  'errors.pairing.mainDeviceOnly': 'I dispositivi si aggiungono dal dispositivo principale.',
  'errors.pairing.invalidKey': 'L’altro dispositivo ha mandato una chiave non valida.',
  'errors.pairing.otherIdentity': 'Quel dispositivo appartiene a un’altra identità.',
  'errors.pairing.wasRemoved':
    'Quel dispositivo è stato rimosso dalla tua identità. Collegalo di nuovo con un nuovo codice dalla sua pagina di benvenuto.',
  'errors.pairing.invalidIdentity': 'L’altro dispositivo ha mandato un’identità non valida.',
  'errors.pairing.incomplete': 'Dall’altro dispositivo non è arrivato tutto.',
  'errors.pairing.invalidMessages': 'Parte di ciò che l’altro dispositivo ha mandato non era valido.',
  'errors.pairing.notLinked': 'L’altro dispositivo non ha collegato questo.',
  'errors.pairing.keyMismatch': 'L’altro dispositivo ha mandato una chiave che non corrisponde al suo profilo.',
  'errors.pairing.noAnswer': 'Nessun dispositivo ha risposto. Controlla il codice e che entrambi siano online.',
  'errors.pairing.notALinkCode': 'Questo non è un codice di un nuovo dispositivo.',
  'errors.pairing.damagedLinkCode': 'Questo codice è danneggiato — copialo per intero.',
  'errors.pairing.replyUsed': 'Questo codice di risposta è già stato usato.',
  'errors.pairing.neverConnected': 'L’altro dispositivo non si è mai connesso.',
  'errors.pairing.badCodeLength': 'Un codice è di {length} lettere e cifre.',
  'errors.pairing.discoveryOff':
    'Attiva i collegamenti Internet o Schede (sezione Rete) per collegare un dispositivo.',
  'errors.pairing.failed': 'Collegamento non riuscito: {reason}',

  'errors.turn.empty': 'Vuoto.',
  'errors.turn.noScheme': 'Deve cominciare con «turns:» o «turn:».',
  'errors.turn.isStun': 'Questo è un indirizzo STUN. Un relay è un servizio diverso, a un indirizzo «turns:» o «turn:».',
  'errors.turn.wrongScheme': '«{scheme}:» non è un indirizzo di relay. Usa «turns:» (cifrato) o «turn:».',
  'errors.turn.doubleSlash': 'Nessun «//» dopo «turns:».',
  'errors.turn.credentialsInUrl': 'Nome utente e password vanno nei loro campi, non nell’indirizzo.',
  'errors.turn.badTransport': 'Dopo «?» sono ammessi solo «transport=udp» o «transport=tcp».',
  'errors.turn.pathInUrl': 'Un indirizzo di relay non ha nulla dopo host e porta.',
  'errors.turn.unclosedBracket': 'La «[» dell’indirizzo IPv6 non viene mai chiusa.',
  'errors.turn.portAfterIpv6': 'Atteso «:porta» dopo l’indirizzo IPv6.',
  'errors.turn.tooManyColons': 'Troppi «:» — un indirizzo IPv6 va scritto tra [parentesi quadre].',
  'errors.turn.noHost': 'Nessun host.',
  'errors.turn.badHost': 'L’host contiene caratteri che non può contenere.',
  'errors.turn.badPort': '«{port}» non è un numero di porta.',
  'errors.turn.entry': '{entry} — {reason}',
  'errors.turn.needsCredentials': 'Un relay ha bisogno di nome utente e password.',

  'errors.relay.noAddress': 'Inserisci prima un indirizzo di relay.',
  'errors.relay.browserRefused': 'Il browser ha rifiutato il relay: {reason}',
  'errors.relay.timeout': 'Il relay non ha risposto in tempo.',
  'errors.relay.noCandidate': 'Il relay non ci ha dato nessun indirizzo, senza dire perché.',
  'errors.relay.worksAt': 'Il relay funziona. Ci ha dato {address}.',
  'errors.relay.works': 'Il relay funziona.',
  'errors.relay.testFailed': 'Non è stato possibile avviare la prova: {reason}',
  'errors.relay.400': 'Il relay non ha capito la richiesta.',
  'errors.relay.401': 'Il relay ha rifiutato nome utente e password.',
  'errors.relay.403': 'Il relay ha rifiutato la richiesta.',
  'errors.relay.437': 'Il relay non ha voluto aprire una nuova allocazione. Riprova tra un momento.',
  'errors.relay.441': 'Il relay ha rifiutato nome utente e password.',
  'errors.relay.486': 'Il relay dice che la quota di questo utente è esaurita.',
  'errors.relay.508': 'Il relay dice che non ha più capacità.',
  'errors.relay.701':
    'Non è stato possibile raggiungere il relay: indirizzo o porta sbagliati, o qualcosa in mezzo lo blocca.',
  'errors.relay.unknownCode': 'Il relay ha risposto con l’errore {code}.',

  'errors.image.notAnImage': 'Si possono allegare solo immagini.',
  'errors.image.unreadable': 'Questo browser non sa aprire questo formato di immagine.',
  'errors.image.tooManyBytes': 'Questo file supera i {max} MB.',
  'errors.image.tooManyPixels': 'Questa immagine supera i {max} megapixel.',
  'errors.image.emptyImage': 'Questa immagine è vuota.',
  'errors.image.noPreview': 'Non è stato possibile fare un’anteprima di questa immagine.',
  'errors.image.stillTooLarge': 'Questa immagine resta troppo grande anche a dimensioni ridotte.',
  'errors.image.failed': 'Non è stato possibile elaborare questa immagine.',

  // Preparing a video (src/ui/lib, DESIGN.md §4.6)
  'errors.video.tooManyBytes': 'Questo file supera {max} MB.',
  'errors.video.noVideoTrack': 'In questo file non c’è video.',
  'errors.video.tooShort': 'Questo video dura meno di {seconds} secondo.',
  'errors.video.tooLong': 'Questo video è più lungo di quanto un post possa portare.',
  'errors.video.tooLarge': 'Questo video supera {max} MB una volta codificato.',
  'errors.video.segmentTooLarge': 'Un pezzo di questo video supera {max} KB, più di quanto un blob possa contenere.',
  'errors.video.manifestTooLarge': 'Questo video è diviso in troppi pezzi per essere descritto.',
  'errors.video.unreadable': 'Non è stato possibile leggere questo file come video.',
  'errors.video.noEncoder': 'Questo browser non sa codificare video. Puoi comunque registrarne uno qui.',
  'errors.video.cannotEncode': 'Questo video non può essere codificato su questo dispositivo.',
  'errors.video.encodeFailed': 'Non è stato possibile codificare questo video.',
  'errors.video.cancelled': 'Fermato.',
  'errors.video.notFragmented': 'Questo video non è stato scritto in una forma che si possa dividere.',
  'errors.video.notPlayable': 'Non è stato possibile rileggere questo video dopo la codifica: non viene pubblicato.',
  'errors.video.noPoster': 'Non è stato possibile ricavare un fotogramma da questo video.',
  'errors.video.noRecorder': 'Questo browser non sa registrare video.',
  'errors.video.recordingFailed': 'La registrazione si è fermata prima della fine.',
  'errors.video.unknownFormat': 'Questo browser ha registrato un formato che l’app non sa descrivere.',
  'errors.video.noCamera': 'Nessuna fotocamera trovata.',
  'errors.video.cameraRefused': 'La fotocamera non è stata autorizzata.',
  'errors.video.cameraFailed': 'Non è stato possibile aprire la fotocamera.',
  // Scrivere un messaggio (src/core/chats.js)
  'errors.chat.noKey': 'Questa persona non ha ancora pubblicato un profilo, quindi non c’è una chiave con cui cifrare.',
  'errors.chat.noDevice': 'Questa persona non ha, in questo momento, nessun dispositivo che possa ricevere un messaggio cifrato.',
  'errors.chat.badPartner': 'Questo ID non è valido.',
  'errors.chat.tooLong': 'Questo messaggio è troppo lungo per essere cifrato in un pezzo solo. Manda meno testo, o meno immagini.',
  'errors.chat.empty': 'Non c’è nulla da mandare.',
  'errors.chat.badAttachment': 'Un allegato non è stato salvato.',
  'errors.chat.groupName': 'Un gruppo ha bisogno di un nome, di {max} caratteri al massimo.',
  'errors.chat.groupEmpty': 'Un gruppo ha bisogno di qualcun altro.',
  'errors.chat.groupFull': 'Questo gruppo è pieno: un altro membro non starebbe in un solo messaggio.',
  'errors.chat.notAdmin': 'Solo un amministratore di questo gruppo può farlo.',
  'errors.chat.notMember': 'Questo non è un gruppo di cui fai parte.',
  'errors.chat.notInGroup': 'Questa persona non fa parte di questo gruppo.',
  'errors.chat.leaveInstead': 'Per tirarti fuori da un gruppo, escine.',
};
