// Español. Véase en.js para las reglas de escritura de un mensaje.
//
// «The Social» es el nombre del producto: NO SE TRADUCE ni se adapta — ni «La
// Social», ni «El Social», ni «La Red». Es además la dirección que se teclea
// (thesocial.website), así que un nombre traducido es otro producto para quien
// lo lee. Mantener la grafía inglesa, mayúsculas incluidas, en todos los
// idiomas (véase docs/RENAME.md §8).
//
// El producto se llamaba Wisp y un mensaje era «un wisp»: ahora es «una
// publicación», y el verbo «rewisp» pasó a ser «republicar». Las claves de
// estos mensajes conservan el nombre antiguo (`composer.rewisp`…) porque el
// tipo en el cable está congelado (docs/RENAME.md §4.1): no renombrarlas.

export const messages = {
  'nav.home': 'Inicio',
  'nav.everyone': 'Todos',
  'nav.people': 'Personas',
  'nav.messages': 'Privados',
  'nav.notifications': 'Notificaciones',
  'nav.network': 'Red',
  'nav.profile': 'Perfil',
  'nav.sections': 'Secciones',

  'shell.network': 'Red',
  'shell.yourProfile': 'Tu perfil',
  'shell.you': 'Tú',
  'shell.sourceCode': 'Código fuente',
  'shell.version': 'Versión',
  'shell.about': 'Acerca de The Social',
  'shell.peers': { one: '{count} par', other: '{count} pares' },

  'theme.system': 'Tema: sistema',
  'theme.light': 'Tema: claro',
  'theme.dark': 'Tema: oscuro',

  'language.label': 'Idioma',
  'language.choose': 'Elegir un idioma',

  'common.cancel': 'Cancelar',
  'common.save': 'Guardar',
  'common.remove': 'Quitar',
  'common.back': 'Atrás',
  'common.done': 'Listo',
  'common.startOver': 'Empezar de nuevo',
  'common.showMore': 'Mostrar más',
  'common.retry': 'Reintentar',
  'common.show': 'Mostrar',
  'common.copy': 'Copiar',
  'common.copied': 'Copiado',
  'common.copyFailed': 'No se pudo copiar',
  'common.copyId': 'Copiar el ID',
  'common.selectAndCopy': 'Selecciona y copia a mano',
  'common.code': 'Código',
  'common.chooseFile': 'Elegir archivo',
  'common.noFileChosen': 'Ningún archivo elegido',
  'common.dismiss': 'Ocultar',
  'common.unnamed': 'Sin nombre',
  'common.notAvailableYet': 'Aún no disponible',

  'time.now': 'ahora',
  'time.minutes': '{n} min',
  'time.hours': '{n} h',
  'time.days': '{n} d',

  'units.kb': '{size} KB',
  'units.mb': '{size} MB',

  'home.empty':
    'Tu inicio muestra tus mensajes y los de las personas que sigues, junto con lo que ellas pasan adelante. Encuentra personas en Todos o Personas.',

  'everyone.intro': 'Todos los mensajes que han llegado a este dispositivo, del más reciente al más antiguo.',
  'everyone.empty': 'Aún no hay mensajes. Conéctate a pares desde la sección Red, o escribe el primero.',

  'notices.like': 'A {who} le ha gustado tu mensaje',
  'notices.rewisp': '{who} ha republicado tu mensaje',
  'notices.reply': '{who} te ha respondido',
  'notices.mention': '{who} te ha mencionado',
  'notices.follow': '{who} ha empezado a seguirte',
  'notices.whoTwo': '{first} y {second}',
  'notices.whoMany': { one: '{first} y {count} más', other: '{first} y {count} más' },
  'notices.sectionFollows': 'Personas a las que sigues',
  'notices.sectionEveryone': 'Todos',
  'notices.everyoneIntro':
    'Cualquiera puede crearse una identidad: los me gusta, respuestas y seguimientos de quienes no sigues se quedan aquí, donde no cuentan para nada.',
  'notices.empty':
    'Nada por ahora. Los me gusta, republicaciones, respuestas, menciones y nuevos seguidores de las personas a las que sigues aparecen aquí.',
  'notices.emptyEveryone': 'Nada de los demás.',
  'notices.someone': 'Alguien',

  'people.followById': 'Seguir por ID',
  'people.pasteId': 'Pega el ID de alguien',
  'people.idToFollow': 'ID a seguir',
  'people.follow': 'Seguir',
  'people.following': 'Siguiendo',
  'people.invalidId': 'Ese no es un ID válido: un ID tiene {length} caracteres.',
  'people.ownId': 'Ese es tu propio ID.',
  'people.followedSearching': 'Siguiendo. Buscando personas que tengan sus mensajes…',
  'people.followedWaiting': 'Siguiendo. Sus mensajes aparecerán en cuanto un par conectado los tenga.',
  'people.empty': 'Aún no hay nadie aquí. Conéctate a pares desde la sección Red, o sigue a alguien por su ID.',
  'people.posts': { one: '{count} mensaje', other: '{count} mensajes' },
  'people.followers': { one: '{count} seguidor', other: '{count} seguidores' },

  // --------------------------------------------------------------- messages
  'messages.message': 'Escribir',
  'messages.intro':
    'Los mensajes privados van cifrados de extremo a extremo: solo las dos personas de la conversación pueden leerlos. A quién escribes queda oculto; que hayas escrito, no.',
  'messages.empty': 'Aún no hay mensajes privados. Abre la página de alguien y elige Escribir.',
  'messages.reading': 'Leyendo lo que ha llegado…',
  'messages.conversationEmpty': 'Aquí todavía no hay nada. Escribe el primer mensaje.',
  'messages.notesToSelf': 'Tus propias notas',
  'messages.notesEmpty': 'Notas para ti. Solo tus dispositivos pueden leerlas.',
  'messages.nothingYet': 'Nada todavía',
  'messages.youSaid': 'Tú: {text}',
  'messages.imageCount': { one: '{count} imagen', other: '{count} imágenes' },
  'messages.placeholder': 'Escribe un mensaje',
  'messages.cannotWrite': 'Todavía no puedes escribir a esta persona',
  'messages.yourMessage': 'Tu mensaje',
  'messages.send': 'Enviar',
  'messages.more': 'Más',
  'messages.viewProfile': 'Ver el perfil',
  'messages.openImage': 'Abrir {label} a tamaño completo',
  'messages.requests': { one: '{count} solicitud', other: '{count} solicitudes' },
  'messages.requestNote': 'Te ha escrito alguien a quien no sigues. No se carga nada suyo hasta que aceptes.',
  'messages.accept': 'Aceptar',
  'messages.decline': 'Rechazar',
  'messages.declinedNote': 'Has rechazado esta conversación. A la otra persona no se le ha dicho nada.',
  'messages.noKeyShort': 'Esta persona aún no ha publicado un perfil.',
  'messages.noKeyNote':
    'Esta persona aún no ha publicado un perfil, así que no hay clave con la que cifrar. Podrás escribirle cuando su perfil llegue a este dispositivo.',
  'messages.forget': 'Quitar de este dispositivo',
  'messages.forgetTitle': '¿Quitar esta conversación?',
  'messages.forgetText':
    'Los mensajes se quitan de este dispositivo, que deja de leerlos. Un mensaje que llegó en una trama con ratchet no podrá volver a leerse nunca, por nadie: la clave que lo abrió se gastó al usarla una vez. Los mensajes sellados más antiguos se quedan en los registros a los que pertenecen —el tuyo y el suyo— porque un registro que solo crece no puede olvidar. Tus otros dispositivos conservan sus propias copias.',

  'groups.new': 'Nuevo grupo',
  'groups.newTitle': 'Nuevo grupo',
  'groups.newIntro':
    'Todos los del grupo pueden leer todo lo que se dice en él, y todos ven quién más está. No hay nada que enviar: a las personas que elijas las invita este dispositivo, cifrado, en cuanto el grupo existe.',
  'groups.nameLabel': 'Nombre del grupo',
  'groups.create': 'Crear el grupo',
  'groups.addTitle': 'Añadir personas a {name}',
  'groups.addIntro':
    'Los nuevos miembros leen lo que se diga a partir de ahora, y nada de lo dicho antes de entrar: no tienen ninguna de las claves anteriores.',
  'groups.addMember': 'Añadir',
  'groups.idToInvite': 'ID para invitar',
  'groups.nobodyToAdd': 'Todavía no hay a quién añadir. Las personas aparecen aquí cuando sus claves llegan a este dispositivo.',
  'groups.noBundleNote': {
    one: '{count} persona que este dispositivo conoce no se puede añadir: sus dispositivos aún no han publicado claves por mensaje.',
    other: '{count} personas que este dispositivo conoce no se pueden añadir: sus dispositivos aún no han publicado claves por mensaje.',
  },
  'groups.members': { one: '{count} miembro', other: '{count} miembros' },
  'groups.admin': 'Admin',
  'groups.you': 'Tú',
  'groups.youAreAdmin': 'eres admin',
  'groups.memberActions': 'Acciones para {name}',
  'groups.promote': 'Hacer admin',
  'groups.removeMember': 'Quitar del grupo',
  'groups.rename': 'Cambiar el nombre',
  'groups.renameTitle': 'Cambiar el nombre de este grupo',
  'groups.renameIntro':
    'Cambiar el nombre renueva las claves del grupo: el nombre nuevo llega a cada miembro junto con claves de mensaje nuevas.',
  'groups.leave': 'Salir del grupo',
  'groups.leaveTitle': '¿Salir de {name}?',
  'groups.leaveText':
    'A los demás se les avisa y renuevan las claves sin ti: no podrás leer lo que se diga después. Lo que ya has leído se queda en este dispositivo hasta que quites la conversación.',
  'groups.leftNote':
    'Ya no estás en este grupo. Lo que leíste sigue aquí; lo que se haya dicho después de tu salida no se puede leer en este dispositivo.',
  'groups.mergedNote':
    'Dos personas cambiaron a la vez quién está en este grupo. No hay servidor que los ponga en orden, así que los dos cambios se fusionaron por regla: las bajas ganan a las altas. Revisa la lista de miembros de abajo.',
  'groups.gapNote': {
    one: '{count} mensaje que alguien de este grupo ha leído aún no ha llegado a este dispositivo.',
    other: '{count} mensajes que alguien de este grupo ha leído aún no han llegado a este dispositivo.',
  },
  'groups.delivered': { one: '· leído por {count}', other: '· leído por {count}' },
  'groups.conversationEmpty': 'Aquí todavía no se ha dicho nada. Escribe el primer mensaje.',
  'groups.declinedNote': 'Rechazaste este grupo. No se avisó a nadie y no se carga nada de él.',
  'groups.requestNote': 'Alguien a quien no sigues te añadió a {name}. No se carga nada de este grupo hasta que aceptes.',
  'groups.theySaid': '{name}: {text}',
  'groups.gone': 'Este grupo no está en este dispositivo.',
  'groups.forgetTitle': '¿Quitar este grupo de este dispositivo?',
  'groups.forgetText':
    'Los mensajes se quitan de este dispositivo, que deja de leerlos. No podrán volver a leerse nunca, por nadie: cada clave que abrió uno se gastó al usarla una vez. Tus otros dispositivos conservan sus propias copias.',
  'groups.forgetTextMember':
    'Primero sales del grupo, para que los demás renueven las claves sin ti, y luego sus mensajes se quitan de este dispositivo. No podrán volver a leerse nunca, por nadie: cada clave que abrió uno se gastó al usarla una vez. Tus otros dispositivos conservan sus propias copias.',

  'person.tabPosts': 'Mensajes',
  'person.tabReplies': 'Respuestas',
  'person.noPosts': 'Aún no hay mensajes.',
  'person.noReplies': 'Aún no hay respuestas.',
  'person.followingCount': '{count} siguiendo',
  'person.notReached': 'Aún no ha llegado nada de esta persona a este dispositivo.',
  'person.lookingWithPeers': {
    one: 'Buscando sus mensajes: {count} par en su sala, conectando…',
    other: 'Buscando sus mensajes: {count} pares en su sala, conectando…',
  },
  'person.looking':
    'Buscando sus mensajes. Ahora mismo no hay nadie en línea que los tenga; esta página se llenará en cuanto lo haya.',

  'profile.welcomeTitle': 'Bienvenido a The Social',
  'profile.welcomeText':
    'No hay cuenta ni servidor. Tu identidad es un par de claves creado en este navegador, y los mensajes viajan directamente de un navegador a otro. Elige un nombre para que la gente te reconozca.',
  'profile.yourProfile': 'Tu perfil',
  'profile.name': 'Nombre',
  'profile.namePlaceholder': 'Tu nombre',
  'profile.bio': 'Biografía',
  'profile.bioPlaceholder': 'Unas palabras sobre ti (opcional)',
  'profile.createProfile': 'Crear perfil',
  'profile.saved': 'Perfil guardado.',
  'profile.linkExisting': 'Vincular a una cuenta existente',
  'profile.restoreBackup': 'Restaurar desde una copia de seguridad',
  'profile.noProfileYet': 'Aún sin perfil',
  'profile.editOnMain': 'Edita tu perfil en tu dispositivo principal.',
  'profile.yourId': 'Tu ID',
  'profile.idIsPublicKey': 'Tu ID es tu clave pública. Compártelo para que la gente pueda seguirte.',
  'profile.keysHere':
    'Tus claves existen solo en este navegador (ranura de perfil «{profile}»). Borrar los datos de este sitio elimina tu identidad, a menos que tengas una copia de seguridad.',
  'profile.deviceKeyHere':
    'Este navegador guarda una clave de dispositivo propia (ranura de perfil «{profile}»), no tu clave principal. Borrar los datos de este sitio la quita de este navegador; tu identidad sigue en tu dispositivo principal.',
  'profile.yourPosts': 'Tus mensajes',
  'profile.nothingPosted': 'Aún no has publicado nada.',

  'composer.newPost': 'Mensaje nuevo',
  'composer.reply': 'Responder',
  'composer.quote': 'Citar',
  'composer.postPlaceholder': '¿Qué estás pensando?',
  'composer.replyPlaceholder': 'Escribe una respuesta',
  'composer.quotePlaceholder': 'Añade algo de tu parte',
  'composer.post': 'Publicar',
  'composer.rewisp': 'Republicar',
  'composer.preparing': 'Preparando…',
  'composer.replyDialogTitle': 'Responder',
  'composer.quoteDialogTitle': 'Republicar con un comentario',
  'composer.replyingTo': 'En respuesta a {name}',
  'composer.them': 'esta persona',
  'composer.sensitive': 'Sensible',
  'composer.addMedia': 'Añadir imágenes o un vídeo',
  'composer.addMediaHint': 'Añadir imágenes o un vídeo (o pegar, o soltarlos aquí)',
  'composer.sendHint': 'Ctrl/⌘ + Intro para enviar',
  'composer.yourMedia': 'En este dispositivo: {size}',
  'composer.addsThis': 'esta añade {size}',
  'composer.gifNote': 'Los GIF se publican como imagen fija: solo el primer fotograma.',
  'composer.onlyImages': 'Solo se pueden adjuntar imágenes.',
  'composer.upToImages': {
    one: 'Hasta {count} imagen por mensaje.',
    other: 'Hasta {count} imágenes por mensaje.',
  },
  'composer.alreadyAttached': 'Esta imagen ya está adjunta.',
  'composer.imageFailed': '{name}: {reason}',
  'composer.unnamedImage': 'Imagen',
  'composer.tooLong':
    'Demasiado largo para publicarlo con estas imágenes: acorta el texto o las descripciones de las imágenes.',
  'composer.couldNotSaveImages': 'No se pudieron guardar las imágenes: {reason}',
  'composer.imageLabel': 'imagen {n}',
  'composer.preparingImage': 'Preparando la {label}',
  'composer.removeImage': 'Quitar la {label}',
  'composer.moveEarlier': 'Mover la {label} hacia delante',
  'composer.moveLater': 'Mover la {label} hacia atrás',
  'composer.altAdd': '+ ALT',
  'composer.altSet': 'ALT ✓',
  'composer.describeImage': 'Describe esta imagen',
  'composer.altPlaceholder': '¿Qué muestra? Quien no pueda verla escuchará esto.',
  'composer.altLabel': 'Descripción de la imagen',
  'composer.mentionList': 'Personas a las que puedes nombrar',

  // Video in the composer (DESIGN.md §4.6)
  'composer.record': 'Grabar un vídeo',
  'composer.recordHintShort': 'Grabar un vídeo con la cámara',
  'composer.recordTitle': 'Grabar un vídeo',
  'composer.recordStart': 'Grabar',
  'composer.recordStop': 'Parar',
  'composer.recordSwitch': 'Cambiar de cámara',
  'composer.recordHint': 'Hasta {seconds} segundos. La grabación se para sola al llegar al límite.',
  'composer.recordSilent': 'No se permitió el micrófono, así que este clip no tendrá sonido.',
  'composer.recordedClip': 'Clip grabado',
  'composer.unnamedVideo': 'Vídeo',
  'composer.videoEncoding': 'Preparando {name} en este dispositivo…',
  'composer.videoPreparing': 'Terminando {name}…',
  'composer.videoFailed': 'No se pudo preparar este vídeo: {reason}',
  'composer.videoTrimmed': 'Solo se publican los primeros {seconds} segundos.',
  'composer.videoSilent': 'Este clip no tiene sonido.',
  'composer.removeVideo': 'Quitar este vídeo',
  'composer.cancelVideo': 'Dejar de preparar este vídeo',
  'composer.describeVideo': 'Describe este vídeo',
  'composer.altVideoPlaceholder': '¿Qué ocurre en él? Quien no pueda verlo oirá esto.',
  'composer.altVideoLabel': 'Descripción del vídeo',
  'composer.eitherOr': 'Una publicación lleva imágenes o un vídeo, no las dos cosas.',
  'composer.oneVideo': 'Una publicación lleva un solo vídeo.',
  'composer.couldNotSaveVideo': 'No se pudo guardar el vídeo: {reason}',

  'posts.replyAction': 'Responder ({replies} aquí)',
  'posts.rewispAction': 'Republicar, o citar',
  'posts.rewispedAction': 'Republicado: pásalo adelante otra vez, deshaz, o cita',
  'posts.undoRewisp': 'Deshacer la republicación',
  'posts.like': 'Me gusta',
  'posts.unlike': 'Ya no me gusta',

  'thread.replies': { one: '{count} respuesta', other: '{count} respuestas' },
  'thread.repliesHere': { one: '{count} respuesta aquí', other: '{count} respuestas aquí' },
  'thread.repliesHeading': 'Respuestas',
  'thread.noReplies':
    'No ha llegado ninguna respuesta a este dispositivo. Las respuestas viven en el registro de quien las escribió, así que algunas pueden estar todavía en camino.',
  'thread.replyingTo': 'En respuesta a ',
  'thread.rewispedBy': '{name} ha republicado',
  'thread.rewispedByTwo': '{first} y {second} han republicado',
  'thread.rewispedByMany': {
    one: '{first} y {count} más han republicado',
    other: '{first} y {count} más han republicado',
  },
  'thread.missingLooking': 'Buscando este mensaje. Aparecerá aquí en cuanto esté en línea alguien que lo tenga.',
  'thread.missingNotYet': 'Este mensaje aún no ha llegado a este dispositivo.',
  'thread.fromLink': 'Esta publicación llegó con el enlace, y su firma es válida. Buscando el resto de la conversación.',

  'share.action': 'Compartir esta publicación',
  'share.title': 'Una publicación',
  'share.share': 'Compartir…',
  'share.copyLink': 'Copiar enlace',
  'share.copySeeded': 'Copiar enlace con la publicación dentro',
  'share.copySeededHint': 'Se abre aunque no haya nadie en línea, y muestra el texto a quien gestione el enlace',
  'share.copied': 'Enlace copiado.',

  // ----------------------------------------------------------------- blocks
  'blocks.more': 'Más',
  'blocks.mute': 'Silenciar',
  'blocks.muteHint': 'Quitarlos de tus flujos. Privado a este dispositivo.',
  'blocks.unmute': 'Dejar de silenciar',
  'blocks.muted': 'Silenciado. Solo lo sabe este dispositivo.',
  'blocks.unmuted': 'Ya no está silenciado.',
  'blocks.block': 'Bloquear',
  'blocks.blockHint': 'Dejar de transmitirlos, y decirlo públicamente.',
  'blocks.unblock': 'Desbloquear',
  'blocks.unblocked': 'Desbloqueado. Sus publicaciones volverán a llegar.',
  'blocks.blockedToast': 'Bloqueado. Sus publicaciones se han borrado de este dispositivo.',
  'blocks.blockTitle': '¿Bloquear a {name}?',
  'blocks.blockPublic':
    'Un bloqueo es un <b>mensaje público en tu registro</b>. Esa persona podrá ver que la bloqueaste, y cualquier otra también. No se puede retirar: solo desmentir con un mensaje posterior, y ambos quedan en tu registro para siempre.',
  'blocks.blockEffect':
    'Sus publicaciones se borran de este dispositivo y las siguientes se rechazan, así que dejas de pasarlas a nadie. Desbloquear las vuelve a pedir desde el principio.',
  'blocks.blockAlternative': 'Para ocultar a alguien sin decírselo a nadie, siléncialo en su lugar.',
  'blocks.state.blocked': 'Bloqueado',
  'blocks.state.muted': 'Silenciado',
  'blocks.pageBlocked': 'Bloqueaste a esta persona. Sus publicaciones se borraron de este dispositivo y las nuevas se rechazan.',
  'blocks.pageMuted': 'Silenciaste a esta persona. Sus publicaciones siguen aquí; quedan fuera de tus flujos.',

  'blocks.demoted': {
    one: '{count} persona que sigues bloqueó a este autor',
    other: '{count} personas que sigues bloquearon a este autor',
  },
  'blocks.demotedWho': 'Quién',
  'blocks.demotedNote': 'Nadie lo decidió por ti: es un recuento, no un veredicto.',

  'blocks.title': 'Bloqueos y silencios',
  'blocks.intro':
    'No hay nadie a quien denunciar a alguien, ni cuenta que expulsar. Lo que tienes es esto: ocultar a alguien de tus propios flujos, o negarte a transmitirlo y decirlo, lo que permite a quienes te siguen contarlo.',
  'blocks.blockedHeading': { one: 'Bloqueado ({count})', other: 'Bloqueados ({count})' },
  'blocks.mutedHeading': { one: 'Silenciado ({count})', other: 'Silenciados ({count})' },
  'blocks.noneBlocked': 'No has bloqueado a nadie.',
  'blocks.noneMuted': 'No has silenciado a nadie.',
  'blocks.thresholdTitle': 'Plegar las publicaciones cuyo autor han bloqueado personas que sigues',
  'blocks.thresholdDesc':
    'Solo cuentan los bloqueos de las personas que sigues, nunca un total: cualquiera puede crear claves y bloquear a quien quiera. Una publicación plegada está siempre a una pulsación.',
  'blocks.thresholdOff': 'No plegar nunca',
  'blocks.thresholdAt': {
    one: 'Cuando {count} persona que sigues lo haya bloqueado',
    other: 'Cuando {count} personas que sigues lo hayan bloqueado',
  },

  'images.image': 'Imagen',
  'images.imageOf': 'Imagen {n} de {count}',
  'images.open': 'Abrir {label}',
  'images.alt': 'ALT',
  'images.sensitive': 'Contenido sensible',

  'video.video': 'Vídeo',
  'video.sizeAndLength': '{size} · {length}',
  'video.play': 'Reproducir el vídeo',
  'video.readyOf': '{ready} de {length} listos',
  'video.waiting': 'Esperando el resto de este vídeo de las personas que lo tienen.',
  'video.unplayable': 'Este vídeo no se puede reproducir: lo que publicó quien lo escribió no coincide con lo que anunció.',

  'network.discovery': 'Descubrimiento',
  'network.internet': 'Internet',
  'network.internetDesc':
    'Encontrar pares a través de rastreadores WebTorrent públicos. Los rastreadores ven tu dirección IP y que usas esta aplicación, nunca tus mensajes.',
  'network.rooms': 'Salas de autor',
  'network.roomsDesc':
    'Encontrar a las personas que sigues: entrar en una sala de rastreador por cada una de ellas (y por ti), donde se reúne todo el que tiene sus mensajes. Los rastreadores averiguan por qué autores se interesa tu dirección IP.',
  'network.local': 'Pestañas de este navegador',
  'network.localDesc':
    'Conectarse a las otras pestañas de este navegador. Abre la aplicación con ?profile=<nombre> para dar a una pestaña su propia identidad.',

  'network.images': 'Imágenes',
  'network.imagesTitle': 'Descargar en segundo plano las imágenes de las personas que sigues',
  'network.imagesDesc':
    'Guarda sus imágenes en este dispositivo, así se muestran al instante y puedes pasarlas adelante mientras ellas están desconectadas. Las imágenes en pantalla siempre se cargan. Los navegadores que no son Chrome ni Edge no dicen cuándo estás con datos móviles.',
  'network.imagesAlways': 'Siempre',
  'network.imagesUnmetered': 'No con datos móviles',
  'network.imagesNever': 'Nunca',
  'network.imagesUsage':
    'Guardado aquí: {total}, de los cuales {cached} son imágenes de personas que no sigues (conservadas hasta {cap}).',
  'network.imagesEvicting':
    'Es todo el espacio que este navegador le da a la aplicación, así que las imágenes que viste hace más tiempo dejan sitio a las nuevas. Volverán desde otros pares cuando las necesites.',
  'network.imagesFull':
    'Tus propias imágenes y los archivos adjuntos de tus mensajes llenan ese espacio por sí solos, y nada los borra. Guardar imágenes nuevas puede empezar a fallar: haz una copia de seguridad y luego borra algunas publicaciones con imágenes para recuperar espacio.',

  'network.videos': 'Vídeos',
  'network.videosTitle': 'Descargar en segundo plano los vídeos de las personas que sigues',
  'network.videosDesc':
    'Un minuto de vídeo ocupa unos diez megabytes, y una foto doscientos kilobytes: por eso se pregunta aparte. Los vídeos en pantalla siempre se cargan cuando pulsas reproducir, y ninguno de estos se descarga con datos móviles.',
  'network.videosAlways': 'Vídeos enteros',
  'network.videosOpening': 'Primeros segundos',
  'network.videosNever': 'Nunca',

  'network.notices': 'Notificaciones',
  'network.noticesInApp': 'Notificaciones en la aplicación',
  'network.noticesInAppDesc':
    'Un número en la campana, en el icono de la aplicación donde esté instalada, y una línea al pie de la pantalla cuando pasa algo mientras estás aquí.',
  'network.noticesEveryone': 'Contar también «Todos»',
  'network.noticesEveryoneDesc':
    'Cualquiera puede crearse una identidad, así que de base solo se cuentan las personas a las que sigues. Lo que hacen los demás sigue estando en las notificaciones.',

  'network.pushExplain':
    'Quien fabrica tu teléfono (Google, Apple o Mozilla) sabrá cuándo pasa algo para ti, nunca qué. Las personas a las que sigues reciben una clave que les permite despertar tu teléfono; puedes retirarla cuando quieras.',
  'network.pushWake': 'Despertar este dispositivo cuando esté cerrado',
  'network.pushWakeDesc':
    'Los me gusta, republicaciones, respuestas, menciones y nuevos seguidores de las personas a las que sigues te llegan aunque la aplicación no esté abierta.',
  'network.pushDetail': 'Mostrar quién y qué en la pantalla de bloqueo',
  'network.pushDetailDesc':
    'Desactivado, una notificación solo dice que ha pasado algo. En ningún caso se envía el nombre: se lee en este dispositivo.',
  'network.pushAny': 'Nueva actividad',
  'network.pushInstall': 'En un iPhone o iPad, añade antes esta aplicación a la pantalla de inicio.',
  'network.pushNoService': 'Este navegador no tiene servicio de notificaciones, así que no hay nada que despertar. Todo lo demás de esta pantalla funciona.',
  'network.pushDenied': 'Este navegador está rechazando las notificaciones. Permítelas para este sitio y vuelve a intentarlo.',

  'network.invite': 'Códigos de invitación',
  'network.inviteDesc':
    'Conéctate con alguien directamente, sin ningún servidor: intercambiad dos códigos por chat, correo o cualquier otro medio.',
  'network.createInvite': 'Crear invitación',
  'network.haveInvite': 'Tengo una invitación',
  'network.creatingInvite': 'Creando la invitación…',
  'network.inviteFailed': 'No se pudo crear una invitación: {reason}',
  'network.sendInvite': 'Envía este código de invitación a la otra persona:',
  'network.pasteTheirReply': 'Pega el código de respuesta que te devuelva:',
  'network.theirReplyPlaceholder': 'Pega aquí su código de respuesta',
  'network.pasteInvite': 'Pega el código de invitación que has recibido:',
  'network.invitePlaceholder': 'Pega aquí el código de invitación',
  'network.createReplyCode': 'Crear código de respuesta',
  'network.sendReplyCode': 'Devuelve este código de respuesta a quien te invitó:',
  'network.connect': 'Conectar',
  'network.connecting': 'Conectando…',
  'network.waitingForPaste': 'Esperando a que pegue tu respuesta…',
  'network.connected': 'Conectado.',
  'network.connectionFailed': 'La conexión se canceló o no se pudo establecer.',
  'network.step': '{number}.',

  'network.relay': 'Retransmisor',
  'network.relayDesc':
    'La mayoría de las conexiones van directas a la otra persona. Un retransmisor es para el resto: pares cuya red no permite ninguna conexión directa. Tiene que ser tuyo — alojado por ti, o un servicio que pagues. Nada de lo que hay aquí se comparte con los pares.',
  'network.relayAddress': 'Dirección del retransmisor',
  'network.relayAddressHelp':
    'Una por línea. «turns:» va cifrado; en el puerto 443 parece una conexión HTTPS cualquiera.',
  'network.relayUserName': 'Nombre de usuario',
  'network.relayPassword': 'Contraseña',
  'network.relayOnly': 'Conectar solo a través del retransmisor',
  'network.relayOnlyDesc':
    'Los pares ven la dirección del retransmisor en vez de la tuya, y las conexiones funcionan en una red que bloquea las directas. Todo lo que envías y recibes pasa por ese único servidor: más lento, y quien lo gestiona puede ver con quién hablas y cuánto, aunque no qué dices — mensajes y conversaciones siguen cifrados de extremo a extremo.',
  'network.relayOnlyNeeds': ' Necesita un retransmisor arriba, con su nombre de usuario y contraseña.',
  'network.testRelay': 'Probar el retransmisor',
  'network.testingRelay': 'Probando…',
  'network.relaySaved': 'Guardado. Las conexiones nuevas usan el retransmisor cuando falla una directa.',
  'network.relaySavedOnly': 'Guardado. Las conexiones nuevas usan el retransmisor y nada más.',
  'network.relaySavedNone': 'Guardado. Sin retransmisor: las conexiones son directas, como antes.',
  'network.notSaved': 'Aún sin guardar.',

  'network.trackers': 'Rastreadores',
  'network.internetOff': 'El descubrimiento por Internet está desactivado.',
  'network.trackerOpen': 'conectado',
  'network.trackerConnecting': 'conectando…',
  'network.trackerClosed': 'desconectado',

  'network.authorRooms': 'Salas de autor ({count})',
  'network.authorRoomsDesc':
    'Salas de rastreador donde se reúne quien tiene los mensajes de alguien. «Conectados» cuenta los pares a los que estás unido y que los tienen.',
  'network.roomsOff': 'Las salas de autor están desactivadas.',
  'network.noRooms': 'Aún no hay salas.',
  'network.roomConnected': { one: '{count} conectado', other: '{count} conectados' },
  'network.roomOthers': '{count} en la sala',
  'network.roomOthersUnknown': '? en la sala',
  'network.reasonOwn': 'tu sala',
  'network.reasonViewing': 'en pantalla',
  'network.reasonFollow': 'seguido',
  'network.reasonRef': 'un mensaje que alguien pasó adelante',
  'network.reasonRecent': 'visto hace poco',
  'network.reasonLeaving': 'saliendo',

  'network.peersTitle': 'Pares ({count})',
  'network.noPeers': 'Aún no hay pares conectados.',
  'network.handshaking': 'Saludo inicial…',
  'network.sourceInternet': 'internet',
  'network.sourceLocal': 'este navegador',
  'network.sourceManual': 'invitación',
  'network.sourceUnknown': 'desconocido',
  'network.viaYourRoom': 'por tu sala',
  'network.viaRoom': 'por la sala de {name}',

  'network.freenet': 'Freenet',
  'network.freenetDesc':
    'Encontrar pares a través de contratos en la red Freenet en lugar de rastreadores públicos. La red averigua por qué salas se interesa este nodo, nunca tus mensajes.',
  'network.roomsFreenetDesc':
    'Encontrar a las personas que sigues: entrar en un contrato por cada una de ellas (y por ti), donde se reúne todo el que tiene sus mensajes. Cada sala es un contrato propio, y uno distinto cada media hora.',
  'network.node': 'Nodo Freenet',
  'network.trackersAndNode': 'Rastreadores y nodo',
  'network.internetAndFreenetDesc': 
    'Encontrar pares a través de rastreadores públicos de WebTorrent y a través del nodo Freenet de este ordenador: ambos a la vez, de modo que las personas que presenta cada uno formen una sola red y no dos.',
  'network.roomsBothDesc': 
    'Encontrar a las personas que sigues: entrar en una sala por cada una de ellas (y por ti), donde se reúne todo el que tiene sus mensajes, como sala de rastreador y como contrato de Freenet, así conoces a la gente de ambas. Los rastreadores averiguan por los mensajes de quién se interesa tu dirección IP.',
  'network.authorRoomsBothDesc': 
    'Salas de rastreador y contratos de Freenet donde se reúne quien tiene los mensajes de alguien. «Conectados» cuenta los pares a los que estás unido y que los tienen.',
  'network.freenetOff': 'La búsqueda por Freenet está desactivada.',
  'network.sourceFreenet': 'Freenet',
  'network.authorRoomsFreenetDesc':
    'Contratos de Freenet donde se reúne quien tiene los mensajes de alguien. «Conectados» cuenta los pares a los que estás unido y que los tienen.',
  'network.pushInFreenet':
    'Aquí no hay notificaciones en la pantalla de bloqueo: una página servida por un nodo Freenet no puede registrar el worker en segundo plano que necesitan. Todo lo de arriba sigue funcionando.',
  'network.inFreenet': 'Funcionando en Freenet',
  'network.inFreenetDesc': 'Un nodo Freenet está sirviendo esta copia de The Social, y eso cambia tres cosas.',
  'network.inFreenetStore':
    'Tu identidad, tus mensajes y tus imágenes se guardan en el nodo y no en este navegador: una página servida así no puede guardar nada propio.',
  'network.inFreenetPeers':
    'Los pares se encuentran por contratos en la red y no por rastreadores públicos: la única infraestructura que esta aplicación tiene que pedir prestada.',
  'network.inFreenetUpdate':
    'Una versión nueva llega sola: esta página observa su propio contrato y se recarga cuando se publica una, salvo que estés a mitad de algo.',
  'network.inFreenetMissing': 'Aquí faltan dos cosas:',
  'network.inFreenetNoPush':
    'Sin notificaciones en la pantalla de bloqueo: necesitan un worker en segundo plano, que una página servida así no puede registrar.',
  'network.inFreenetNoCamera':
    'Sin grabación con la cámara: la zona de aislamiento la rechaza. Un vídeo grabado en otro sitio sí se puede publicar.',

  'network.thisDevice': 'Este dispositivo',
  'network.storedMessages': {
    one: '{messages} de {count} persona guardados en este navegador.',
    other: '{messages} de {count} personas guardados en este navegador.',
  },
  'network.messages': { one: '{count} mensaje', other: '{count} mensajes' },

  'backup.title': 'Copia de seguridad',
  'backup.onMainDevice':
    'Las copias de seguridad se hacen en tu dispositivo principal, el que guarda tu clave principal. Una copia contiene lo que has publicado desde todos tus dispositivos.',
  'backup.intro':
    'Un archivo de copia de seguridad contiene tus claves, tus mensajes, «me gusta» y seguimientos, y tus imágenes, cifrados con una contraseña que eliges tú. Úsalo para recuperar tu identidad si se pierden los datos de este navegador, o para llevarla a otro dispositivo. También contiene tus conversaciones y, de ahora en adelante, este archivo es la única copia que hay de ellas: un mensaje se lee una vez, y las claves que lo abrieron desaparecen.',
  'backup.none': 'Aún no hay copia de seguridad. Si se pierden los datos de este navegador, tu identidad también.',
  'backup.outOfDate':
    'Última copia: {date}. Desde entonces has publicado, dado «me gusta» o seguido a alguien, así que no está al día.',
  'backup.upToDate': 'Última copia: {date}. Está al día.',
  'backup.download': 'Descargar copia de seguridad',
  'backup.restore': 'Restaurar desde una copia de seguridad',
  'backup.downloadTitle': 'Descargar una copia de seguridad',
  'backup.downloadIntro':
    'Elige una contraseña para cifrar el archivo. Cualquiera con el archivo y la contraseña puede publicar en tu nombre, y una contraseña olvidada no se puede recuperar: una frase larga que vayas a recordar es lo que mejor funciona.',
  'backup.password': 'Contraseña',
  'backup.passwordHelp': 'Al menos {min} caracteres',
  'backup.repeatPassword': 'Repite la contraseña',
  'backup.tooShort': 'Usa al menos {min} caracteres.',
  'backup.mismatch': 'Las dos contraseñas son distintas.',
  'backup.encrypting': 'Cifrando…',
  'backup.downloadAction': 'Descargar',
  'backup.downloaded': 'Copia de seguridad descargada. Guárdala en algún sitio que no sea este dispositivo.',
  'backup.downloadedMissing': {
    one: 'Copia de seguridad descargada. Guárdala en algún sitio que no sea este dispositivo. {count} imagen de tus mensajes no está en este navegador y no se pudo incluir.',
    other:
      'Copia de seguridad descargada. Guárdala en algún sitio que no sea este dispositivo. {count} imágenes de tus mensajes no están en este navegador y no se pudieron incluir.',
  },
  'backup.couldNotMake': 'No se pudo hacer la copia de seguridad: {reason}',
  'backup.restoreTitle': 'Restaurar desde una copia de seguridad',
  'backup.restoreIntro':
    'Elige un archivo de copia de seguridad descargado de The Social e introduce la contraseña con la que se hizo.',
  'backup.fileTooLarge': 'Este archivo es demasiado grande para ser una copia de seguridad de The Social.',
  'backup.couldNotRead': 'No se pudo leer la copia de seguridad: {reason}',
  'backup.couldNotRestore': 'No se pudo restaurar la copia de seguridad: {reason}',
  'backup.summary': 'Copia de <b>{name}</b> ({id}), hecha el {date}: {posts} y {images}.',
  'backup.unnamedIdentity': 'una identidad sin nombre',
  'backup.posts': { one: '{count} mensaje', other: '{count} mensajes' },
  'backup.images': { one: '{count} imagen', other: '{count} imágenes' },
  'backup.sameIdentity': 'Es la identidad que ya hay en este navegador. Restaurar añade lo que falte aquí.',
  'backup.replaces':
    'Esto sustituye la identidad de este navegador, {name} ({id}). Descarga primero una copia de seguridad si quieres conservarla: sin ella se pierde.',
  'backup.oneAtATime':
    'Usa una identidad en un dispositivo a la vez: después de restaurar, deja de usarla en el navegador del que vino esta copia. Si publicaste desde allí después del {date}, espera a que esos mensajes aparezcan aquí antes de publicar, para que los dos dispositivos no escriban versiones en conflicto de tu registro.',
  'backup.decrypting': 'Descifrando…',
  'backup.openBackup': 'Abrir la copia',
  'backup.restoring': 'Restaurando…',
  'backup.restoreAction': 'Restaurar',
  'backup.replaceAndRestore': 'Sustituir y restaurar',
  'backup.restored': 'Identidad restaurada desde la copia de seguridad.',

  // ------------------------------------------- storage (docs/INSTALL.md §8)
  'storage.exposed':
    'Safari borra los datos de esta aplicación —tu identidad, tus publicaciones, tus conversaciones— después de siete días sin una visita, y nada en la página puede impedirlo. Un archivo de copia de seguridad es la única copia que sobreviviría.',
  'storage.covered':
    'Safari borra los datos de esta aplicación después de siete días sin una visita. Tu copia de seguridad está al día, así que podría restaurarse, pero instalar la aplicación la saca por completo de esa cuenta atrás.',
  'storage.installHomeScreen':
    'Añade The Social a tu pantalla de inicio (Compartir → Añadir a inicio): una copia instalada queda exenta. Se abre con una base de datos vacía, así que haz primero la copia de seguridad y restáurala allí, o tu cuenta se quedará dentro de Safari.',
  'storage.installElsewhere':
    'Apple concede esa exención a las apps en la pantalla de inicio de un iPhone o un iPad, así que en un ordenador lo que te protege es la copia de seguridad. Guárdala en un sitio que no sea esta máquina.',

  'devices.title': 'Dispositivos',
  'devices.removedWarning':
    'Este navegador fue quitado de tus dispositivos desde tu dispositivo principal. Lo que publiques aquí ya no aparece como tuyo. Para volver a usarlo, borra los datos de este sitio y vincúlalo de nuevo.',
  'devices.mainIntro':
    'Usa The Social como tú mismo en tus otros teléfonos y ordenadores. Cada dispositivo recibe una clave propia; tus mensajes, «me gusta» y seguimientos desde todos ellos aparecen como tuyos.',
  'devices.linkedIntro':
    'Este navegador es uno de tus dispositivos. Es tu dispositivo principal el que añade y quita dispositivos, y el que gestiona tu perfil y tus copias de seguridad.',
  'devices.mainDevice': 'Dispositivo principal',
  'devices.holdsMainKey': 'Guarda tu clave principal',
  'devices.addedOn': 'Añadido el {date}',
  'devices.thisDevice': 'Este dispositivo',
  'devices.add': 'Añadir un dispositivo',
  'devices.addTitle': 'Añadir un dispositivo',
  'devices.addIntro':
    'En el teléfono u ordenador nuevo, abre The Social y elige <b>Vincular a una cuenta existente</b> en la página de bienvenida. Mostrará un código: introdúcelo aquí. Mantén los dos dispositivos en esta página hasta que se hayan encontrado.',
  'devices.codeLabel': 'Código del dispositivo nuevo',
  'devices.badCode': 'El código tiene {length} letras y cifras, tal como lo muestra el dispositivo nuevo.',
  'devices.looking': 'Buscando el dispositivo nuevo…',
  'devices.linkDevice': 'Vincular el dispositivo',
  'devices.couldNotAdd': 'No se pudo añadir el dispositivo: {reason}',
  'devices.nowYours': '{name} es ahora uno de tus dispositivos.',
  'devices.removeTitle': '¿Quitar {name}?',
  'devices.removeIntro':
    'Lo que ha publicado hasta ahora se queda. Lo que publique de aquí en adelante ya no aparecerá como tuyo. Hazlo con un dispositivo que ya no uses, o que se haya perdido o te hayan robado.',
  'devices.removed': '{name} fue quitado.',
  'devices.removedWithGroups': {
    one: '{name} fue quitado, y {count} grupo recibió claves nuevas sin él.',
    other: '{name} fue quitado, y {count} grupos recibieron claves nuevas sin él.',
  },
  'devices.couldNotRemove': 'No se pudo quitar el dispositivo: {reason}',
  'devices.linkTitle': 'Vincular a una cuenta existente',
  'devices.linkIntro':
    'Usa la identidad que ya tienes en otro dispositivo. Ese dispositivo sigue siendo el principal: guarda tu clave principal y vincula este. Este navegador recibe una clave propia.',
  'devices.nameLabel': 'Nombre de este dispositivo',
  'devices.nameHelp': 'Se muestra en tu lista de dispositivos',
  'devices.showCode': 'Mostrar el código',
  'devices.showNewCode': 'Mostrar un código nuevo',
  'devices.codeIntro':
    'En tu dispositivo principal, abre <b>Perfil → Dispositivos → Añadir un dispositivo</b> e introduce este código. Funciona una sola vez, durante los próximos 10 minutos.',
  'devices.waitingForMain': 'Esperando tu dispositivo principal…',
  'devices.codeInFreenet':
    'Esta copia se ejecuta en Freenet: el código corto solo llega a un dispositivo principal capaz de alcanzar un nodo de Freenet en esta máquina — otra copia en Freenet, o una servida desde <b>localhost</b>. Una página en <b>thesocial.website</b> no puede: un nodo solo responde a una página que sirvió él mismo. Para esa, usa el código largo de abajo: no necesita nada en común.',
  'devices.addNotFreenet':
    'Si el otro dispositivo se ejecuta en Freenet, esta página no puede oírlo: un nodo solo responde a una página que sirvió él mismo. Pídele su código largo — ofrece uno debajo del corto — y pégalo aquí.',
  'devices.codeOrLinkCode': 'O pega el código largo, si el dispositivo nuevo ofrece uno.',
  'devices.makeReply': 'Crear un código de respuesta',
  'devices.replyIntro':
    'Copia este código de respuesta y pégalo en el dispositivo nuevo. Deja esta ventana abierta hasta que quede vinculado.',
  'devices.waitingForNew': 'Esperando el dispositivo nuevo…',
  'devices.acrossOpen': '¿No se encuentran?',
  'devices.acrossIntro':
    'Dos dispositivos que no tienen forma de encontrarse — uno en Freenet y otro en la web — pueden vincularse llevando dos códigos de uno a otro. El vínculo es el mismo.',
  'devices.acrossPreparing': 'Preparando el código…',
  'devices.acrossStep1':
    '<b>1.</b> Copia esto y pégalo en tu dispositivo principal, donde pide el código. No lo compartas: vincula un dispositivo a tu identidad.',
  'devices.acrossStep2': '2. Pega aquí el código de respuesta que te devuelva.',
  'devices.acrossReplyPlaceholder': 'p2pl1a…',
  'devices.acrossConnect': 'Conectar',
  'devices.linkingFailed': 'La vinculación falló: {reason}',
  'devices.thisBrowserLinked': 'Este navegador es ahora uno de tus dispositivos.',
  'devices.nameOn': '{browser} en {system}',
  'devices.newDevice': 'Dispositivo nuevo',

  'actions.removedDevice':
    'Este navegador fue quitado de tus dispositivos: lo que publiques aquí ya no aparece como tuyo.',
  'actions.editOnMain': 'Edita tu perfil en tu dispositivo principal.',
  'actions.couldNotPublish': 'No se pudo publicar: {reason}',

  'boot.invalidProfile': 'Nombre de perfil no válido',
  'boot.invalidProfileText': 'Usa de 1 a 32 letras, cifras, «-» o «_», por ejemplo ?profile=alice.',
  'boot.insecure': 'Se necesita una conexión segura',
  'boot.insecureText': 'Abre esta aplicación por HTTPS, o en http://localhost mientras desarrollas.',
  'boot.unsupported': 'Este navegador no está admitido',
  'boot.unsupportedText':
    'The Social necesita Ed25519 y X25519 en la Web Crypto API. Usa una versión reciente de Chrome, Edge, Firefox o Safari.',
  'boot.noStorage': 'Este navegador no deja que la aplicación guarde nada',
  'boot.noStorageText':
    'The Social guarda tu identidad y tus mensajes en este dispositivo, y este navegador le está negando el acceso al almacenamiento. Una ventana privada o de incógnito suele hacerlo, y también una página abierta dentro de un marco aislado. Prueba en una ventana normal.',
  'boot.failed': 'Algo fue mal al arrancar',

  'standby.title': 'En pausa',
  'standby.text': 'Otra pestaña de este navegador está usando este perfil. Esta pestaña lo recupera en cuanto vuelvas a ella.',
  'standby.resume': 'Usarlo aquí',

  'errors.backup.damaged': 'Este archivo de copia de seguridad está dañado o incompleto.',
  'errors.backup.notMainDevice':
    'Las copias de seguridad se hacen en tu dispositivo principal: este dispositivo no guarda tu clave principal.',
  'errors.backup.passwordTooShort': 'Usa una contraseña de al menos {min} caracteres.',
  'errors.backup.keysNotExportable':
    'Este navegador no exporta tus claves, así que no se puede hacer una copia de seguridad de ellas.',
  'errors.backup.tooLarge': 'Este archivo es demasiado grande para ser una copia de seguridad de The Social.',
  'errors.backup.notABackup': 'Este no es un archivo de copia de seguridad de The Social.',
  'errors.backup.wrongPassword': 'Contraseña incorrecta, o archivo dañado.',
  'errors.backup.newerVersion':
    'Esta copia de seguridad la hizo una versión más reciente de The Social. Actualiza esta página (recárgala) e inténtalo de nuevo.',
  'errors.backup.forked':
    'Este navegador ya guarda una versión distinta del registro de esta identidad. Restaurarlo lo bifurcaría, así que no se cambió nada.',

  'errors.pairing.cancelled': 'Cancelado.',
  'errors.pairing.closed': 'La conexión con el otro dispositivo se cerró.',
  'errors.pairing.stoppedAnswering': 'El otro dispositivo dejó de responder.',
  'errors.pairing.unexpected': 'El otro dispositivo envió algo inesperado.',
  'errors.pairing.wrongCode': 'El otro dispositivo no tiene este código.',
  'errors.pairing.mainDeviceOnly': 'Los dispositivos se añaden desde tu dispositivo principal.',
  'errors.pairing.invalidKey': 'El otro dispositivo envió una clave no válida.',
  'errors.pairing.otherIdentity': 'Ese dispositivo pertenece a otra identidad.',
  'errors.pairing.wasRemoved':
    'Ese dispositivo fue quitado de tu identidad. Vincúlalo de nuevo con un código nuevo desde su página de bienvenida.',
  'errors.pairing.invalidIdentity': 'El otro dispositivo envió una identidad no válida.',
  'errors.pairing.incomplete': 'No llegó todo desde el otro dispositivo.',
  'errors.pairing.invalidMessages': 'Parte de lo que envió el otro dispositivo no era válido.',
  'errors.pairing.notLinked': 'El otro dispositivo no vinculó este.',
  'errors.pairing.keyMismatch': 'El otro dispositivo envió una clave que no coincide con su perfil.',
  'errors.pairing.noAnswer':
    'Ningún dispositivo respondió. Comprueba el código, y que los dos estén en línea.',
  'errors.pairing.notALinkCode': 'Eso no es un código de un dispositivo nuevo.',
  'errors.pairing.damagedLinkCode': 'Ese código está dañado — cópialo entero.',
  'errors.pairing.replyUsed': 'Ese código de respuesta ya se usó.',
  'errors.pairing.neverConnected': 'El otro dispositivo nunca se conectó.',
  'errors.pairing.badCodeLength': 'Un código tiene {length} letras y cifras.',
  'errors.pairing.discoveryOff':
    'Activa las conexiones de Internet o de Pestañas (sección Red) para vincular un dispositivo.',
  'errors.pairing.failed': 'La vinculación falló: {reason}',

  'errors.turn.empty': 'Vacío.',
  'errors.turn.noScheme': 'Tiene que empezar por «turns:» o «turn:».',
  'errors.turn.isStun':
    'Esa es una dirección STUN. Un retransmisor es otro servicio, en una dirección «turns:» o «turn:».',
  'errors.turn.wrongScheme':
    '«{scheme}:» no es una dirección de retransmisor. Usa «turns:» (cifrado) o «turn:».',
  'errors.turn.doubleSlash': 'Sin «//» después de «turns:».',
  'errors.turn.credentialsInUrl':
    'El nombre de usuario y la contraseña van en sus propios campos, no en la dirección.',
  'errors.turn.badTransport': 'Después de «?» solo se permite «transport=udp» o «transport=tcp».',
  'errors.turn.pathInUrl': 'Una dirección de retransmisor no lleva nada después del host y el puerto.',
  'errors.turn.unclosedBracket': 'El «[» de la dirección IPv6 no se cierra nunca.',
  'errors.turn.portAfterIpv6': 'Se esperaba «:puerto» después de la dirección IPv6.',
  'errors.turn.tooManyColons': 'Demasiados «:» — una dirección IPv6 se escribe entre [corchetes].',
  'errors.turn.noHost': 'Sin host.',
  'errors.turn.badHost': 'El host tiene caracteres que no puede llevar.',
  'errors.turn.badPort': '«{port}» no es un número de puerto.',
  'errors.turn.entry': '{entry} — {reason}',
  'errors.turn.needsCredentials': 'Un retransmisor necesita un nombre de usuario y una contraseña.',

  'errors.relay.noAddress': 'Rellena primero una dirección de retransmisor.',
  'errors.relay.browserRefused': 'El navegador rechazó el retransmisor: {reason}',
  'errors.relay.timeout': 'El retransmisor no respondió a tiempo.',
  'errors.relay.noCandidate': 'El retransmisor no nos dio ninguna dirección, sin decir por qué.',
  'errors.relay.worksAt': 'El retransmisor funciona. Nos dio {address}.',
  'errors.relay.works': 'El retransmisor funciona.',
  'errors.relay.testFailed': 'No se pudo iniciar la prueba: {reason}',
  'errors.relay.400': 'El retransmisor no entendió la petición.',
  'errors.relay.401': 'El retransmisor rechazó el nombre de usuario y la contraseña.',
  'errors.relay.403': 'El retransmisor rechazó la petición.',
  'errors.relay.437': 'El retransmisor no quiso abrir una asignación nueva. Inténtalo en un momento.',
  'errors.relay.441': 'El retransmisor rechazó el nombre de usuario y la contraseña.',
  'errors.relay.486': 'El retransmisor dice que la cuota de este usuario está agotada.',
  'errors.relay.508': 'El retransmisor dice que no le queda capacidad.',
  'errors.relay.701':
    'No se pudo alcanzar el retransmisor en absoluto: dirección o puerto equivocados, o algo lo bloquea por el camino.',
  'errors.relay.unknownCode': 'El retransmisor respondió con el error {code}.',

  'errors.image.notAnImage': 'Solo se pueden adjuntar imágenes.',
  'errors.image.unreadable': 'Este navegador no sabe abrir este formato de imagen.',
  'errors.image.tooManyBytes': 'Este archivo pasa de {max} MB.',
  'errors.image.tooManyPixels': 'Esta imagen pasa de {max} megapíxeles.',
  'errors.image.emptyImage': 'Esta imagen está vacía.',
  'errors.image.noPreview': 'No se pudo hacer una previsualización de esta imagen.',
  'errors.image.stillTooLarge': 'Esta imagen sigue siendo demasiado grande incluso a menor tamaño.',
  'errors.image.failed': 'No se pudo procesar esta imagen.',

  // Preparing a video (src/ui/lib, DESIGN.md §4.6)
  'errors.video.tooManyBytes': 'Este archivo supera {max} MB.',
  'errors.video.noVideoTrack': 'Este archivo no tiene vídeo.',
  'errors.video.tooShort': 'Este clip dura menos de {seconds} segundo.',
  'errors.video.tooLong': 'Este vídeo es más largo de lo que puede llevar una publicación.',
  'errors.video.tooLarge': 'Este vídeo supera {max} MB una vez codificado.',
  'errors.video.segmentTooLarge': 'Un trozo de este vídeo supera {max} KB, más de lo que cabe en un blob.',
  'errors.video.manifestTooLarge': 'Este vídeo está partido en demasiados trozos para describirlo.',
  'errors.video.unreadable': 'No se pudo leer este archivo como vídeo.',
  'errors.video.noEncoder': 'Este navegador no sabe codificar vídeo. Aun así puedes grabar uno aquí.',
  'errors.video.cannotEncode': 'Este vídeo no se puede codificar en este dispositivo.',
  'errors.video.encodeFailed': 'No se pudo codificar este vídeo.',
  'errors.video.cancelled': 'Parado.',
  'errors.video.notFragmented': 'Este vídeo no se escribió de una forma que se pueda partir.',
  'errors.video.notPlayable': 'No se pudo volver a leer este vídeo tras codificarlo: no se publica.',
  'errors.video.noPoster': 'No se pudo sacar un fotograma de este vídeo.',
  'errors.video.noRecorder': 'Este navegador no sabe grabar vídeo.',
  'errors.video.recordingFailed': 'La grabación se paró antes de terminar.',
  'errors.video.unknownFormat': 'Este navegador grabó un formato que la aplicación no sabe describir.',
  'errors.video.noCamera': 'No se encontró ninguna cámara.',
  'errors.video.cameraRefused': 'No se permitió la cámara.',
  'errors.video.cameraFailed': 'No se pudo abrir la cámara.',
  // Escribir un mensaje (src/core/chats.js)
  'errors.chat.noKey': 'Esta persona aún no ha publicado un perfil, así que no hay clave con la que cifrar.',
  'errors.chat.noDevice': 'Esta persona no tiene ahora mismo ningún dispositivo que pueda recibir un mensaje cifrado.',
  'errors.chat.badPartner': 'Ese ID no es válido.',
  'errors.chat.tooLong': 'Este mensaje es demasiado largo para cifrarlo de una pieza. Envía menos texto, o menos imágenes.',
  'errors.chat.empty': 'No hay nada que enviar.',
  'errors.chat.badAttachment': 'No se pudo guardar un adjunto.',
  'errors.chat.groupName': 'Un grupo necesita un nombre, de {max} caracteres como máximo.',
  'errors.chat.groupEmpty': 'Un grupo necesita a alguien más.',
  'errors.chat.groupFull': 'Este grupo está lleno: otro miembro no cabría en un solo mensaje.',
  'errors.chat.notAdmin': 'Solo un administrador de este grupo puede hacer eso.',
  'errors.chat.notMember': 'Este no es un grupo del que formes parte.',
  'errors.chat.notInGroup': 'Esa persona no está en este grupo.',
  'errors.chat.leaveInstead': 'Para quitarte de un grupo, sal de él.',
};
