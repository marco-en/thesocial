// English: the catalogue every other language is measured against
// (test/i18n.test.js fails when one is missing a key or has one too many), and
// the one a missing translation falls back to.
//
// Writing a message:
//   - `{name}` is a value filled in at run time; a number gets the language's
//     own digits and grouping.
//   - a count-dependent message is an object of plural categories; English
//     needs `one` and `other`, other languages need the categories their own
//     Intl.PluralRules produces (see format.js).
//   - `<b>…</b>` marks what should stand out; it becomes <strong>.
//   - **"The Social" is the product's name and is never translated**, in any
//     locale: not "La Social", "Le Social", "ザ・ソーシャル" or "الاجتماعي". It
//     is also the address people type (thesocial.website), so a translated name
//     is a different product to whoever reads it. Unlike "Wisp", this name
//     looks like an ordinary phrase and so invites translation — re-check it
//     after any translation pass (docs/RENAME.md §8).
//   - the keys here keep the old vocabulary (`composer.rewisp`,
//     `thread.rewispedBy`…) while the values say "repost". That is deliberate:
//     the message type on the wire is frozen as `rewisp` (docs/RENAME.md §4.1),
//     so the code matches the protocol and only the values follow the product.
//   - `errors.*` translate a code carried by an error from src/core or src/net,
//     whose own message stays English as a fallback.

export const messages = {
  // ------------------------------------------------------------------ shell
  'nav.home': 'Home',
  'nav.everyone': 'Everyone',
  'nav.people': 'People',
  'nav.messages': 'Messages',
  'nav.notifications': 'Notifications',
  'nav.network': 'Network',
  'nav.profile': 'Profile',
  'nav.sections': 'Sections',

  'shell.network': 'Network',
  'shell.yourProfile': 'Your profile',
  'shell.you': 'You',
  'shell.sourceCode': 'Source code',
  // Followed by the commit hash of the build (AppShell.jsx), so that a running
  // copy can be told from another.
  'shell.version': 'Version',
  'shell.about': 'About The Social',
  'shell.peers': { one: '{count} peer', other: '{count} peers' },

  'theme.system': 'Theme: system',
  'theme.light': 'Theme: light',
  'theme.dark': 'Theme: dark',

  'language.label': 'Language',
  'language.choose': 'Choose a language',

  // ----------------------------------------------------------------- common
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.remove': 'Remove',
  'common.back': 'Back',
  'common.done': 'Done',
  'common.startOver': 'Start over',
  'common.showMore': 'Show more',
  'common.retry': 'Retry',
  'common.show': 'Show',
  'common.copy': 'Copy',
  'common.copied': 'Copied',
  'common.copyFailed': 'Copy failed',
  'common.copyId': 'Copy ID',
  'common.selectAndCopy': 'Select and copy manually',
  'common.code': 'Code',
  'common.chooseFile': 'Choose file',
  'common.noFileChosen': 'No file chosen',
  'common.dismiss': 'Dismiss',
  'common.unnamed': 'Unnamed',
  'common.notAvailableYet': 'Not available yet',

  // Relative times, kept short: the context says they are in the past.
  'time.now': 'now',
  'time.minutes': '{n}m',
  'time.hours': '{n}h',
  'time.days': '{n}d',

  'units.kb': '{size} KB',
  'units.mb': '{size} MB',

  // ------------------------------------------------------------------- home
  'home.empty':
    'Your home feed shows your posts and the people you follow, and what they pass on. Find people under Everyone or People.',

  // --------------------------------------------------------------- everyone
  'everyone.intro': 'Every post that has reached this device, newest first.',
  'everyone.empty': 'No posts yet. Connect to peers from the Network section, or write the first one.',

  // ---------------------------------------------------------- notifications
  // What happened to something of yours (docs/NOTIFICATIONS.md §4). The keys
  // keep the wire's vocabulary (`rewisp`) while the values say "reposted", as
  // the composer's and the thread's do.
  'notices.like': '{who} liked your post',
  'notices.rewisp': '{who} reposted your post',
  'notices.reply': '{who} replied to you',
  'notices.mention': '{who} mentioned you',
  'notices.follow': '{who} followed you',
  'notices.whoTwo': '{first} and {second}',
  'notices.whoMany': { one: '{first} and {count} other', other: '{first} and {count} others' },
  'notices.sectionFollows': 'People you follow',
  'notices.sectionEveryone': 'Everyone',
  'notices.everyoneIntro':
    'Anyone can make an identity, so likes, replies and follows from people you don’t follow are kept here, where they count towards nothing.',
  'notices.empty': 'Nothing yet. Likes, reposts, replies, mentions and new followers from the people you follow show up here.',
  'notices.emptyEveryone': 'Nothing from anyone else.',
  // The name on a lock screen when the profile has not arrived: a push can
  // outrun replication, which is the point of it (docs/NOTIFICATIONS.md §5.5).
  'notices.someone': 'Someone',

  // ----------------------------------------------------------------- people
  'people.followById': 'Follow by ID',
  'people.pasteId': "Paste someone's ID",
  'people.idToFollow': 'ID to follow',
  'people.follow': 'Follow',
  'people.following': 'Following',
  'people.invalidId': 'That is not a valid ID: IDs are {length} characters long.',
  'people.ownId': "That's your own ID.",
  'people.followedSearching': 'Followed. Looking for people who have their posts…',
  'people.followedWaiting': 'Followed. Their posts appear once a connected peer has them.',
  'people.empty': 'Nobody here yet. Connect to peers from the Network section, or follow someone by ID.',
  'people.posts': { one: '{count} post', other: '{count} posts' },
  'people.followers': { one: '{count} follower', other: '{count} followers' },

  // --------------------------------------------------------------- messages
  'messages.message': 'Message',
  'messages.intro':
    'Messages are encrypted end to end: only the two of you can read one. Who you write to is hidden, that you wrote is not.',
  'messages.empty': 'No messages yet. Open someone’s page and choose Message.',
  'messages.reading': 'Reading what has arrived…',
  'messages.conversationEmpty': 'Nothing here yet. Write the first message.',
  'messages.notesToSelf': 'Your own notes',
  'messages.notesEmpty': 'Notes to yourself. Only your devices can read these.',
  'messages.nothingYet': 'Nothing yet',
  'messages.youSaid': 'You: {text}',
  'messages.imageCount': { one: '{count} image', other: '{count} images' },
  'messages.placeholder': 'Write a message',
  'messages.cannotWrite': 'You can’t write to this person yet',
  'messages.yourMessage': 'Your message',
  'messages.send': 'Send',
  'messages.more': 'More',
  'messages.viewProfile': 'View profile',
  'messages.openImage': 'Open {label} full size',
  'messages.requests': { one: '{count} request', other: '{count} requests' },
  'messages.requestNote': 'Someone you don’t follow has written to you. Nothing of theirs is loaded until you accept.',
  'messages.accept': 'Accept',
  'messages.decline': 'Decline',
  'messages.declinedNote': 'You declined this conversation. The other person was not told.',
  'messages.noKeyShort': 'This person has not published a profile yet.',
  'messages.noKeyNote':
    'This person has not published a profile yet, so there is no key to encrypt to. You can write to them once their profile reaches this device.',
  'messages.forget': 'Remove from this device',
  'messages.forgetTitle': 'Remove this conversation?',
  'messages.forgetText':
    'The messages are removed from this device, which stops reading them. A message that arrived in a ratcheted frame can never be read again, by anyone: the key that opened it was spent on first use. Older sealed messages stay in the logs they belong to — yours and theirs — because an append-only log cannot forget. Other devices of yours keep their own copies.',

  // ----------------------------------------------------------------- groups
  'groups.new': 'New group',
  'groups.newTitle': 'New group',
  'groups.newIntro':
    'Everyone in a group can read everything said in it, and everyone sees who else is in it. There is nothing to send out: the people you choose are invited by this device, encrypted, the moment the group exists.',
  'groups.nameLabel': 'Group name',
  'groups.create': 'Create group',
  'groups.addTitle': 'Add people to {name}',
  'groups.addIntro': 'New members read what is said from now on, and nothing said before they joined: they hold none of the earlier keys.',
  'groups.addMember': 'Add',
  'groups.idToInvite': 'ID to invite',
  'groups.nobodyToAdd': 'Nobody to add yet. People appear here once their keys have reached this device.',
  'groups.noBundleNote': {
    one: '{count} person this device knows of cannot be added: their devices have published no per-message keys yet.',
    other: '{count} people this device knows of cannot be added: their devices have published no per-message keys yet.',
  },
  'groups.members': { one: '{count} member', other: '{count} members' },
  'groups.admin': 'Admin',
  'groups.you': 'You',
  'groups.youAreAdmin': 'you are an admin',
  'groups.memberActions': 'Actions for {name}',
  'groups.promote': 'Make an admin',
  'groups.removeMember': 'Remove from the group',
  'groups.rename': 'Rename group',
  'groups.renameTitle': 'Rename this group',
  'groups.renameIntro': 'Renaming re-keys the group, so the new name reaches every member along with new message keys.',
  'groups.leave': 'Leave group',
  'groups.leaveTitle': 'Leave {name}?',
  'groups.leaveText':
    'The others are told, and they re-key without you: you will not be able to read what is said after this. What you have already read stays on this device until you remove the conversation.',
  'groups.leftNote': 'You are no longer in this group. What you read is still here; anything said after you left cannot be read on this device.',
  'groups.mergedNote':
    'Two people changed who is in this group at the same moment. There is no server to put them in order, so the two changes were merged by rule: removals win over additions. Check the list of members below.',
  'groups.gapNote': {
    one: '{count} message somebody in this group has read has not reached this device yet.',
    other: '{count} messages somebody in this group has read have not reached this device yet.',
  },
  'groups.delivered': { one: '· read by {count}', other: '· read by {count}' },
  'groups.conversationEmpty': 'Nothing said here yet. Write the first message.',
  'groups.declinedNote': 'You declined this group. Nobody was told, and nothing of it is loaded.',
  'groups.requestNote': 'Someone you don’t follow added you to {name}. Nothing of this group is loaded until you accept.',
  'groups.theySaid': '{name}: {text}',
  'groups.gone': 'This group is not on this device.',
  'groups.forgetTitle': 'Remove this group from this device?',
  'groups.forgetText':
    'The messages are removed from this device, which stops reading them. They can never be read again, by anyone: each key that opened one was spent on first use. Other devices of yours keep their own copies.',
  'groups.forgetTextMember':
    'You leave the group first, so the others re-key without you, and then its messages are removed from this device. They can never be read again, by anyone: each key that opened one was spent on first use. Other devices of yours keep their own copies.',

  // ----------------------------------------------------------------- person
  'person.tabPosts': 'Posts',
  'person.tabReplies': 'Replies',
  'person.noPosts': 'No posts yet.',
  'person.noReplies': 'No replies yet.',
  'person.followingCount': '{count} following',
  'person.notReached': 'Nothing from this person has reached this device yet.',
  'person.lookingWithPeers': {
    one: 'Looking for their posts: {count} peer in their room, connecting…',
    other: 'Looking for their posts: {count} peers in their room, connecting…',
  },
  'person.looking':
    'Looking for their posts. Nobody who has them is online right now; this page fills in as soon as someone is.',

  // ---------------------------------------------------------------- profile
  'profile.welcomeTitle': 'Welcome to The Social',
  'profile.welcomeText':
    'There is no account and no server. Your identity is a key pair created in this browser, and posts travel directly between browsers. Pick a name so people recognize you.',
  'profile.yourProfile': 'Your profile',
  'profile.name': 'Name',
  'profile.namePlaceholder': 'Your name',
  'profile.bio': 'Bio',
  'profile.bioPlaceholder': 'A few words about you (optional)',
  'profile.createProfile': 'Create profile',
  'profile.saved': 'Profile saved.',
  'profile.linkExisting': 'Link to an existing account',
  'profile.restoreBackup': 'Restore from a backup',
  'profile.noProfileYet': 'No profile yet',
  'profile.editOnMain': 'Edit your profile on your main device.',
  'profile.yourId': 'Your ID',
  'profile.idIsPublicKey': 'Your ID is your public key. Share it so people can follow you.',
  'profile.keysHere':
    'Your keys exist only in this browser (profile slot “{profile}”). Clearing this site’s data deletes your identity unless you have a backup.',
  'profile.deviceKeyHere':
    'This browser holds a device key of its own (profile slot “{profile}”), not your main key. Clearing this site’s data removes it from this browser; your identity stays on your main device.',
  'profile.yourPosts': 'Your posts',
  'profile.nothingPosted': "You haven't posted yet.",

  // --------------------------------------------------------------- composer
  'composer.newPost': 'New post',
  'composer.reply': 'Reply',
  'composer.quote': 'Quote',
  'composer.postPlaceholder': "What's on your mind?",
  'composer.replyPlaceholder': 'Write a reply',
  'composer.quotePlaceholder': 'Add something of your own',
  'composer.post': 'Post',
  'composer.rewisp': 'Repost',
  'composer.preparing': 'Preparing…',
  'composer.replyDialogTitle': 'Reply',
  'composer.quoteDialogTitle': 'Repost with a comment',
  'composer.replyingTo': 'Replying to {name}',
  'composer.them': 'them',
  'composer.sensitive': 'Sensitive',
  'composer.addMedia': 'Add pictures or a video',
  'composer.addMediaHint': 'Add pictures or a video (or paste, or drop them here)',
  'composer.sendHint': 'Ctrl/⌘ + Enter to send',
  'composer.yourMedia': 'Yours on this device: {size}',
  'composer.addsThis': 'this one adds {size}',
  'composer.gifNote': 'GIFs are posted as a still picture: only the first frame.',
  'composer.onlyImages': 'Only images can be attached.',
  'composer.upToImages': { one: 'Up to {count} image per post.', other: 'Up to {count} images per post.' },
  'composer.alreadyAttached': 'This image is already attached.',
  'composer.imageFailed': '{name}: {reason}',
  'composer.unnamedImage': 'Image',
  'composer.tooLong': 'Too long to post with these images: shorten the text or the image descriptions.',
  'composer.couldNotSaveImages': 'Could not save the images: {reason}',
  'composer.imageLabel': 'image {n}',
  'composer.preparingImage': 'Preparing {label}',
  'composer.removeImage': 'Remove {label}',
  'composer.moveEarlier': 'Move {label} earlier',
  'composer.moveLater': 'Move {label} later',
  'composer.altAdd': '+ ALT',
  'composer.altSet': 'ALT ✓',
  'composer.describeImage': 'Describe this image',
  'composer.altPlaceholder': "What does it show? People who can't see it will hear this.",
  'composer.altLabel': 'Image description',
  'composer.mentionList': 'People you can name',

  // Video in the composer (DESIGN.md §4.6)
  'composer.record': 'Record a video',
  'composer.recordHintShort': 'Record a video with the camera',
  'composer.recordTitle': 'Record a video',
  'composer.recordStart': 'Record',
  'composer.recordStop': 'Stop',
  'composer.recordSwitch': 'Switch camera',
  'composer.recordHint': 'Up to {seconds} seconds. Recording stops by itself at the limit.',
  'composer.recordSilent': 'The microphone was not allowed, so this clip will have no sound.',
  'composer.recordedClip': 'Recorded clip',
  'composer.unnamedVideo': 'Video',
  'composer.videoEncoding': 'Preparing {name} on this device…',
  'composer.videoPreparing': 'Finishing {name}…',
  'composer.videoFailed': 'This video could not be prepared: {reason}',
  'composer.videoTrimmed': 'Only the first {seconds} seconds are posted.',
  'composer.videoSilent': 'This clip has no sound.',
  'composer.removeVideo': 'Remove this video',
  'composer.cancelVideo': 'Stop preparing this video',
  'composer.describeVideo': 'Describe this video',
  'composer.altVideoPlaceholder': 'What happens in it? People who can’t see it will hear this.',
  'composer.altVideoLabel': 'Video description',
  'composer.eitherOr': 'A post carries either pictures or one video, not both.',
  'composer.oneVideo': 'A post carries one video.',
  'composer.couldNotSaveVideo': 'Could not save the video: {reason}',

  // ------------------------------------------------------------------ posts
  'posts.replyAction': 'Reply ({replies} here)',
  'posts.rewispAction': 'Repost, or quote',
  'posts.rewispedAction': 'Reposted: pass it on again, undo, or quote',
  'posts.undoRewisp': 'Undo repost',
  'posts.like': 'Like',
  'posts.unlike': 'Unlike',

  // ----------------------------------------------------------------- thread
  'thread.replies': { one: '{count} reply', other: '{count} replies' },
  'thread.repliesHere': { one: '{count} reply here', other: '{count} replies here' },
  'thread.repliesHeading': 'Replies',
  'thread.noReplies':
    'No replies have reached this device. Replies live in the log of whoever wrote them, so some may still be on their way.',
  'thread.replyingTo': 'Replying to ',
  'thread.rewispedBy': '{name} reposted',
  'thread.rewispedByTwo': '{first} and {second} reposted',
  'thread.rewispedByMany': { one: '{first} and {count} other reposted', other: '{first} and {count} others reposted' },
  'thread.missingLooking': 'Looking for this post. It appears here as soon as someone who has it is online.',
  'thread.missingNotYet': 'This post hasn’t reached this device yet.',
  'thread.fromLink': 'This post came with the link, and its signature checks out. Looking for the rest of the thread.',

  // ------------------------------------------------------------------ share
  'share.action': 'Share this post',
  'share.title': 'A post',
  'share.share': 'Share…',
  'share.copyLink': 'Copy link',
  'share.copySeeded': 'Copy link with the post in it',
  'share.copySeededHint': 'Opens even when nobody is online, and shows the text to whoever handles the link',
  'share.copied': 'Link copied.',

  // ----------------------------------------------------------------- blocks
  // Muting and blocking (DESIGN.md §7.3). The wording keeps the two apart:
  // muting is private and reversible, blocking is a public message that can
  // only be countermanded, never withdrawn. Nothing here promises a ban.
  'blocks.more': 'More',
  'blocks.mute': 'Mute',
  'blocks.muteHint': 'Hide them from your feeds. Private to this device.',
  'blocks.unmute': 'Unmute',
  'blocks.muted': 'Muted. Only this device knows.',
  'blocks.unmuted': 'Unmuted.',
  'blocks.block': 'Block',
  'blocks.blockHint': 'Stop carrying them, and say so publicly.',
  'blocks.unblock': 'Unblock',
  'blocks.unblocked': 'Unblocked. Their posts will arrive again.',
  'blocks.blockedToast': 'Blocked. Their posts have been deleted from this device.',
  'blocks.blockTitle': 'Block {name}?',
  'blocks.blockPublic':
    'A block is a <b>public message in your log</b>. They will be able to see that you blocked them, and so will anyone else. It cannot be withdrawn — only countermanded by a later message, and both stay in your log for good.',
  'blocks.blockEffect':
    'Their posts are deleted from this device and new ones are refused, so you stop passing them on to anyone. Unblocking fetches their posts again from the start.',
  'blocks.blockAlternative': 'To hide someone without telling anybody, mute them instead.',
  'blocks.state.blocked': 'Blocked',
  'blocks.state.muted': 'Muted',
  'blocks.pageBlocked': 'You blocked this person. Their posts were deleted from this device, and new ones are refused.',
  'blocks.pageMuted': 'You muted this person. Their posts are still here; they are kept out of your feeds.',

  'blocks.demoted': {
    one: '{count} person you follow blocked this author',
    other: '{count} people you follow blocked this author',
  },
  'blocks.demotedWho': 'Who',
  'blocks.demotedNote': 'Nobody decided this for you: it is a count, not a verdict.',

  'blocks.title': 'Blocks and mutes',
  'blocks.intro':
    'There is nobody to report someone to, and no account to ban. What you have is this: hide someone from your own feeds, or refuse to carry them and say so, which lets the people who follow you count it.',
  'blocks.blockedHeading': { one: 'Blocked ({count})', other: 'Blocked ({count})' },
  'blocks.mutedHeading': { one: 'Muted ({count})', other: 'Muted ({count})' },
  'blocks.noneBlocked': 'You have blocked nobody.',
  'blocks.noneMuted': 'You have muted nobody.',
  'blocks.thresholdTitle': 'Collapse posts that people you follow have blocked',
  'blocks.thresholdDesc':
    'Only the blocks of people you follow are counted, never a total — anyone can make keys and block whoever they like. A collapsed post is always one press away.',
  'blocks.thresholdOff': 'Never collapse',
  'blocks.thresholdAt': {
    one: 'When {count} person you follow has blocked them',
    other: 'When {count} people you follow have blocked them',
  },

  // ----------------------------------------------------------------- images
  'images.image': 'Image',
  'images.imageOf': 'Image {n} of {count}',
  'images.open': 'Open {label}',
  'images.alt': 'ALT',
  'images.sensitive': 'Sensitive content',

  // ------------------------------------------------------------------ video
  'video.video': 'Video',
  'video.sizeAndLength': '{size} · {length}',
  'video.play': 'Play video',
  'video.readyOf': '{ready} of {length} ready',
  'video.waiting': 'Waiting for the rest of this video from the people who have it.',
  'video.unplayable': 'This video can’t be played: what the author posted doesn’t match what they described.',

  // ------------------------------------------------------- network: toggles
  'network.discovery': 'Discovery',
  'network.internet': 'Internet',
  'network.internetDesc':
    'Find peers through public WebTorrent trackers. Trackers see your IP address and that you use this app, never your posts.',
  'network.rooms': 'Author rooms',
  'network.roomsDesc':
    'Find the people you follow: join a tracker room for each of them (and for yourself), where everyone who has their posts meets. Trackers learn whose posts your IP address is interested in.',
  'network.local': 'Tabs in this browser',
  'network.localDesc':
    'Connect to other tabs of this browser. Open the app with ?profile=<name> to give a tab its own identity.',

  // -------------------------------------------------------- network: images
  'network.images': 'Images',
  'network.imagesTitle': 'Download images of people you follow in the background',
  'network.imagesDesc':
    'Keeps their images on this device, so they show at once and you can pass them on while they are offline. Images on screen always load. Browsers other than Chrome and Edge don’t say when you are on mobile data.',
  'network.imagesAlways': 'Always',
  'network.imagesUnmetered': 'Not on mobile data',
  'network.imagesNever': 'Never',
  'network.imagesUsage':
    'Stored here: {total}, of which {cached} are images of people you don’t follow (kept up to {cap}).',
  'network.imagesEvicting':
    'That is as much as this browser gives the app, so the images you looked at longest ago are making room for new ones. They come back from peers when you need them again.',
  'network.imagesFull':
    'Your own images and message attachments fill that space on their own, and nothing deletes those. Saving new ones may start to fail: make a backup, then delete some posts with pictures to get the room back.',

  // -------------------------------------------------------- network: videos
  'network.videos': 'Videos',
  'network.videosTitle': 'Download videos of people you follow in the background',
  'network.videosDesc':
    'A minute of video is about ten megabytes, where a picture is two hundred kilobytes, so this is asked separately. Videos on screen always load when you press play, and none of these download on mobile data.',
  'network.videosAlways': 'Whole videos',
  'network.videosOpening': 'First few seconds',
  'network.videosNever': 'Never',

  'network.notices': 'Notifications',
  'network.noticesInApp': 'Notifications in the app',
  'network.noticesInAppDesc':
    'A count on the bell, on this app’s icon where it is installed, and a line at the foot of the screen when something happens while you are here.',
  'network.noticesEveryone': 'Count “Everyone” in the count too',
  'network.noticesEveryoneDesc':
    'Anyone can make an identity, so by default only the people you follow are counted. What everyone else did is still on the notifications screen.',

  // Waking a phone whose app is closed (docs/NOTIFICATIONS.md §5). The
  // explanation comes before the switch, in the person's own words (§5.9).
  'network.pushExplain':
    'Your phone’s maker (Google, Apple or Mozilla) will know when something happens for you, though never what. The people you follow get a key that lets them wake your phone; you can take it back at any time.',
  'network.pushWake': 'Wake this device when it is closed',
  'network.pushWakeDesc': 'Likes, reposts, replies, mentions and new followers from the people you follow reach you even when the app is not running.',
  'network.pushDetail': 'Show who and what on the lock screen',
  'network.pushDetailDesc': 'Off, a notification says only that something happened. Nothing is sent either way: the name is read from this device.',
  'network.pushAny': 'New activity',
  'network.pushInstall': 'On an iPhone or iPad, add this app to the Home Screen first.',
  'network.pushNoService': 'This browser has no push service, so there is nothing to wake. Everything else on this screen still works.',
  'network.pushDenied': 'This browser is refusing notifications. Allow them for this site, then try again.',

  // -------------------------------------------------------- network: invite
  'network.invite': 'Invite codes',
  'network.inviteDesc':
    'Connect to someone directly, with no server at all: swap two codes over chat, email or anything else.',
  'network.createInvite': 'Create invite',
  'network.haveInvite': 'I have an invite',
  'network.creatingInvite': 'Creating invite…',
  'network.inviteFailed': 'Could not create an invite: {reason}',
  'network.sendInvite': 'Send this invite code to the other person:',
  'network.pasteTheirReply': 'Paste the reply code they send back:',
  'network.theirReplyPlaceholder': 'Paste their reply code here',
  'network.pasteInvite': 'Paste the invite code you received:',
  'network.invitePlaceholder': 'Paste the invite code here',
  'network.createReplyCode': 'Create reply code',
  'network.sendReplyCode': 'Send this reply code back to the person who invited you:',
  'network.connect': 'Connect',
  'network.connecting': 'Connecting…',
  'network.waitingForPaste': 'Waiting for them to paste your reply…',
  'network.connected': 'Connected.',
  'network.connectionFailed': 'The connection was cancelled or could not be established.',
  'network.step': '{number}.',

  // --------------------------------------------------------- network: relay
  'network.relay': 'Relay',
  'network.relayDesc':
    'Most connections go straight to the other person. A relay is for the rest: peers whose network allows no direct connection. It has to be your own — self-hosted, or a service you pay for. Nothing here is shared with peers.',
  'network.relayAddress': 'Relay address',
  'network.relayAddressHelp':
    'One per line. “turns:” is encrypted; on port 443 it looks like any other HTTPS connection.',
  'network.relayUserName': 'User name',
  'network.relayPassword': 'Password',
  'network.relayOnly': 'Connect only through the relay',
  'network.relayOnlyDesc':
    'Peers see the relay’s address instead of yours, and connections work on a network that blocks direct ones. Everything you send and receive passes through that one server: slower, and its operator can see whom you talk to and how much, though not what you say — posts and messages stay encrypted end to end.',
  'network.relayOnlyNeeds': ' Needs a relay above, with its user name and password.',
  'network.testRelay': 'Test relay',
  'network.testingRelay': 'Testing…',
  'network.relaySaved': 'Saved. New connections use the relay when a direct one fails.',
  'network.relaySavedOnly': 'Saved. New connections use the relay and nothing else.',
  'network.relaySavedNone': 'Saved. No relay: connections are direct, as before.',
  'network.notSaved': 'Not saved yet.',

  // -------------------------------------------------------- network: status
  'network.trackers': 'Trackers',
  'network.internetOff': 'Internet discovery is off.',
  'network.trackerOpen': 'connected',
  'network.trackerConnecting': 'connecting…',
  'network.trackerClosed': 'disconnected',

  'network.authorRooms': 'Author rooms ({count})',
  'network.authorRoomsDesc':
    'Tracker rooms where the people who have someone’s posts meet. “Connected” counts peers you are linked to that have them.',
  'network.roomsOff': 'Author rooms are off.',
  'network.noRooms': 'No rooms yet.',
  'network.roomConnected': '{count} connected',
  'network.roomOthers': '{count} in room',
  'network.roomOthersUnknown': '? in room',
  'network.reasonOwn': 'your room',
  'network.reasonViewing': 'viewing',
  'network.reasonFollow': 'following',
  'network.reasonRef': 'a post someone passed on',
  'network.reasonRecent': 'viewed recently',
  'network.reasonLeaving': 'leaving',

  'network.peersTitle': 'Peers ({count})',
  'network.noPeers': 'No peers connected yet.',
  'network.handshaking': 'Handshaking…',
  'network.sourceInternet': 'internet',
  'network.sourceLocal': 'this browser',
  'network.sourceManual': 'invite',
  'network.sourceUnknown': 'unknown',
  'network.viaYourRoom': 'via your room',
  'network.viaRoom': 'via {name}’s room',

  // ------------------------------------------------- network: on Freenet
  // The Freenet wording of the lines above, for a copy of the app a node is
  // serving: there the trackers are not switched off but out of reach, and a
  // room is a contract (docs/FREENET.md §6 Phase 3). Together rather than
  // beside each original, because they answer one question — where this copy
  // of the app is running.
  'network.freenet': 'Freenet',
  'network.freenetDesc':
    'Find peers through contracts in the Freenet network instead of public trackers. The network learns which rooms this node is interested in, never your posts.',
  'network.roomsFreenetDesc':
    'Find the people you follow: join a contract for each of them (and for yourself), where everyone who has their posts meets. A room is a contract of its own, and a different one every half hour.',
  'network.node': 'Freenet node',
  // Where both are in reach at once: the web, with a node found on this machine
  // (src/net/freenet-node.js). One network, two doors — docs/FREENET.md §12.
  'network.trackersAndNode': 'Trackers and node',
  'network.internetAndFreenetDesc': 
    'Find peers through public WebTorrent trackers and through the Freenet node on this computer — both at once, so the people each of them introduces are one network and not two.',
  'network.roomsBothDesc': 
    'Find the people you follow: join a room for each of them (and for yourself), where everyone who has their posts meets — as a tracker room and as a Freenet contract, so you meet the people in both. Trackers learn whose posts your IP address is interested in.',
  'network.authorRoomsBothDesc': 
    'Tracker rooms and Freenet contracts where the people who have someone’s posts meet. “Connected” counts peers you are linked to that have them.',
  'network.freenetOff': 'Freenet discovery is off.',
  'network.sourceFreenet': 'Freenet',
  'network.authorRoomsFreenetDesc':
    'Freenet contracts where the people who have someone’s posts meet. “Connected” counts peers you are linked to that have them.',
  'network.pushInFreenet':
    'Lock-screen notifications are not available here: a page served by a Freenet node may not register the background worker they need. Everything above still works.',
  'network.inFreenet': 'Running on Freenet',
  'network.inFreenetDesc': 'A Freenet node is serving this copy of The Social, which changes three things.',
  'network.inFreenetStore':
    'Your identity, your posts and your images are kept in the node rather than in this browser: a page served this way is not allowed to store anything of its own.',
  'network.inFreenetPeers':
    'Peers are found through contracts in the network rather than public trackers — the one piece of infrastructure this app otherwise has to borrow.',
  'network.inFreenetUpdate':
    'A new version arrives on its own: this page watches its own contract and reloads when one is published, unless you are in the middle of something.',
  'network.inFreenetMissing': 'Two things are missing here:',
  'network.inFreenetNoPush':
    'No lock-screen notifications: they need a background worker, which a page served this way may not register.',
  'network.inFreenetNoCamera': 'No recording from the camera: the sandbox refuses it. A clip filmed elsewhere can still be posted.',

  'network.thisDevice': 'This device',
  'network.storedMessages': {
    one: '{messages} from {count} person stored in this browser.',
    other: '{messages} from {count} people stored in this browser.',
  },
  'network.messages': { one: '{count} message', other: '{count} messages' },

  // ----------------------------------------------------------------- backup
  'backup.title': 'Backup',
  'backup.onMainDevice':
    'Backups are made on your main device, which holds your main key. A backup holds what you posted from every device.',
  'backup.intro':
    'A backup file holds your keys, your posts, likes and follows, and your images, encrypted with a password you choose. Use it to get your identity back if this browser’s data is lost, or to move it to another device. Your conversations are in it too, and from now on this file is the only copy of them: a message is read once, and the keys that opened it are gone.',
  'backup.none': 'No backup yet. If this browser’s data is lost, so is your identity.',
  'backup.outOfDate': 'Last backup: {date}. You have posted, liked or followed since, so it is out of date.',
  'backup.upToDate': 'Last backup: {date}. It is up to date.',
  'backup.download': 'Download backup',
  'backup.restore': 'Restore from a backup',
  'backup.downloadTitle': 'Download a backup',
  'backup.downloadIntro':
    'Choose a password to encrypt the file. Anyone with the file and the password can post as you, and a forgotten password can’t be recovered: a long phrase you will remember works best.',
  'backup.password': 'Password',
  'backup.passwordHelp': 'At least {min} characters',
  'backup.repeatPassword': 'Repeat the password',
  'backup.tooShort': 'Use at least {min} characters.',
  'backup.mismatch': 'The two passwords are different.',
  'backup.encrypting': 'Encrypting…',
  'backup.downloadAction': 'Download',
  'backup.downloaded': 'Backup downloaded. Keep it somewhere other than this device.',
  'backup.downloadedMissing': {
    one: 'Backup downloaded. Keep it somewhere other than this device. {count} image of your posts is not in this browser and could not be included.',
    other:
      'Backup downloaded. Keep it somewhere other than this device. {count} images of your posts are not in this browser and could not be included.',
  },
  'backup.couldNotMake': 'Could not make the backup: {reason}',
  'backup.restoreTitle': 'Restore from a backup',
  'backup.restoreIntro': 'Choose a backup file downloaded from The Social, and enter the password it was made with.',
  'backup.fileTooLarge': 'This file is too large to be a backup from The Social.',
  'backup.couldNotRead': 'Could not read the backup: {reason}',
  'backup.couldNotRestore': 'Could not restore the backup: {reason}',
  'backup.summary': 'Backup of <b>{name}</b> ({id}), made on {date}: {posts} and {images}.',
  'backup.unnamedIdentity': 'an unnamed identity',
  'backup.posts': { one: '{count} post', other: '{count} posts' },
  'backup.images': { one: '{count} image', other: '{count} images' },
  'backup.sameIdentity': 'This is the identity already in this browser. Restoring adds whatever in the backup is missing here.',
  'backup.replaces':
    'This replaces the identity in this browser, {name} ({id}). Download a backup of it first if you want to keep it: without one it is lost.',
  'backup.oneAtATime':
    'Use an identity on one device at a time: after restoring, stop using it in the browser this backup came from. If you posted from there after {date}, wait until those posts appear here before you post, so the two devices don’t write conflicting versions of your log.',
  'backup.decrypting': 'Decrypting…',
  'backup.openBackup': 'Open backup',
  'backup.restoring': 'Restoring…',
  'backup.restoreAction': 'Restore',
  'backup.replaceAndRestore': 'Replace and restore',
  'backup.restored': 'Identity restored from the backup.',

  // ------------------------------------------- storage (docs/INSTALL.md §8)
  'storage.exposed':
    'Safari deletes this app’s data — your identity, your posts, your conversations — after seven days without a visit, and nothing in the page can prevent it. A backup file is the only copy that would survive.',
  'storage.covered':
    'Safari deletes this app’s data after seven days without a visit. Your backup is current, so it could be restored — but installing the app takes it off that clock altogether.',
  'storage.installHomeScreen':
    'Add The Social to your Home Screen (Share → Add to Home Screen): an installed copy is exempt. It opens with an empty database, so make the backup first and restore it there, or your account stays behind in Safari.',
  'storage.installElsewhere':
    'Apple grants that exemption to apps on the Home Screen of an iPhone or iPad, so on a computer the backup is what protects you. Keep it somewhere other than this machine.',

  // ---------------------------------------------------------------- devices
  'devices.title': 'Devices',
  'devices.removedWarning':
    'This browser was removed from your devices on your main device. What you post here no longer shows as yours. To use it again, clear this site’s data and link it again.',
  'devices.mainIntro':
    'Use The Social as yourself on your other phones and computers. Each device gets a key of its own; your posts, likes and follows from all of them show as yours.',
  'devices.linkedIntro':
    'This browser is one of your devices. Your main device adds and removes devices, and your profile and backups are managed there.',
  'devices.mainDevice': 'Main device',
  'devices.holdsMainKey': 'Holds your main key',
  'devices.addedOn': 'Added {date}',
  'devices.thisDevice': 'This device',
  'devices.add': 'Add a device',
  'devices.addTitle': 'Add a device',
  'devices.addIntro':
    'On the new phone or computer, open The Social and choose <b>Link to an existing account</b> on the welcome page. It shows a code: enter it here. Keep both devices on this page until they have found each other.',
  'devices.codeLabel': 'Code from the new device',
  'devices.badCode': 'The code has {length} letters and digits, as the new device shows it.',
  'devices.looking': 'Looking for the new device…',
  'devices.linkDevice': 'Link device',
  'devices.couldNotAdd': 'Could not add the device: {reason}',
  'devices.nowYours': '{name} is now one of your devices.',
  'devices.removeTitle': 'Remove {name}?',
  'devices.removeIntro':
    'What it posted so far stays. Anything it posts from now on won’t show as yours. Do this for a device you no longer use, or one that was lost or stolen.',
  'devices.removed': '{name} was removed.',
  // Removing a device rolls every group epoch and drops the sessions with it
  // (docs/MESSAGING.md §12). It is work the person should know happened.
  'devices.removedWithGroups': {
    one: '{name} was removed, and {count} group was given new keys without it.',
    other: '{name} was removed, and {count} groups were given new keys without it.',
  },
  'devices.couldNotRemove': 'Could not remove the device: {reason}',
  'devices.linkTitle': 'Link to an existing account',
  'devices.linkIntro':
    'Use the identity you already have on another device. That device stays your main device: it holds your main key and links this one. This browser gets a key of its own.',
  'devices.nameLabel': 'Name of this device',
  'devices.nameHelp': 'Shown in your list of devices',
  'devices.showCode': 'Show code',
  'devices.showNewCode': 'Show a new code',
  'devices.codeIntro':
    'On your main device, open <b>Profile → Devices → Add a device</b> and enter this code. It works once, for the next 10 minutes.',
  'devices.waitingForMain': 'Waiting for your main device…',
  'devices.codeInFreenet':
    'This copy runs on Freenet, so the short code only reaches a main device that can reach a Freenet node on this machine: another copy on Freenet, or one served from <b>localhost</b>. A page on <b>thesocial.website</b> cannot — a node answers only a page it served itself. Use the long code below for that one; it needs nothing in common.',
  'devices.addNotFreenet':
    'If the other device is running on Freenet, this page cannot hear it: a node answers only a page it served itself. Ask that device for its long code — it offers one under the short one — and paste that here instead.',
  'devices.codeOrLinkCode': 'Or paste the long code, if the new device offered one.',
  'devices.makeReply': 'Make a reply code',
  'devices.replyIntro':
    'Copy this reply code and paste it on the new device. Keep this window open until it says it is linked.',
  'devices.waitingForNew': 'Waiting for the new device…',
  'devices.acrossOpen': 'They can’t find each other?',
  'devices.acrossIntro':
    'Two devices that share no way of meeting — one on Freenet and one on the web — can be linked by carrying two codes between them instead. The link itself is the same.',
  'devices.acrossPreparing': 'Preparing the code…',
  'devices.acrossStep1':
    '<b>1.</b> Copy this and paste it on your main device, where it asks for the code. Keep it to yourself: it links a device to your identity.',
  'devices.acrossStep2': '2. Paste the reply code it gives you back here.',
  'devices.acrossReplyPlaceholder': 'p2pl1a…',
  'devices.acrossConnect': 'Connect',
  'devices.linkingFailed': 'Linking failed: {reason}',
  'devices.thisBrowserLinked': 'This browser is now one of your devices.',
  'devices.nameOn': '{browser} on {system}',
  'devices.newDevice': 'New device',

  // ---------------------------------------------------------------- actions
  'actions.removedDevice': 'This browser was removed from your devices: what you post here no longer shows as yours.',
  'actions.editOnMain': 'Edit your profile on your main device.',
  'actions.couldNotPublish': 'Could not publish: {reason}',

  // -------------------------------------------------------------- startup
  'boot.invalidProfile': 'Invalid profile name',
  'boot.invalidProfileText': 'Use 1–32 letters, digits, "-" or "_", e.g. ?profile=alice.',
  'boot.insecure': 'A secure connection is required',
  'boot.insecureText': 'Open this app over HTTPS, or on http://localhost while developing.',
  'boot.unsupported': 'This browser is not supported',
  'boot.unsupportedText':
    'The Social needs Ed25519 and X25519 in the Web Crypto API. Use a current version of Chrome, Edge, Firefox or Safari.',
  'boot.noStorage': 'This browser will not let the app store anything',
  'boot.noStorageText':
    'The Social keeps your identity and your posts on this device, and this browser is refusing it access to storage. A private or incognito window usually does, and so does a page opened inside a sandboxed frame. Try an ordinary window.',
  'boot.failed': 'Something went wrong while starting',

  // Another tab of the app has taken the profile over (src/session.js)
  'standby.title': 'Paused',
  'standby.text': 'Another tab of this browser is using this profile. This tab takes it back as soon as you come back to it.',
  'standby.resume': 'Use it here',

  // ----------------------------------------------------------------- errors
  // Backup (src/core/backup.js)
  'errors.backup.damaged': 'This backup file is damaged or incomplete.',
  'errors.backup.notMainDevice': 'Backups are made on your main device: this device doesn’t hold your main key.',
  'errors.backup.passwordTooShort': 'Use a password of at least {min} characters.',
  'errors.backup.keysNotExportable': 'This browser won’t export your keys, so they can’t be backed up.',
  'errors.backup.tooLarge': 'This file is too large to be a backup from The Social.',
  'errors.backup.notABackup': 'This is not a backup file from The Social.',
  'errors.backup.wrongPassword': 'Wrong password, or the file is damaged.',
  'errors.backup.newerVersion': 'This backup was made by a newer version of The Social. Update this page (reload it) and try again.',
  'errors.backup.forked':
    'This browser already holds a different version of this identity’s log. Restoring would fork it, so nothing was changed.',

  // Pairing (src/net/pairing.js)
  'errors.pairing.cancelled': 'Cancelled.',
  'errors.pairing.closed': 'The connection to the other device closed.',
  'errors.pairing.stoppedAnswering': 'The other device stopped answering.',
  'errors.pairing.unexpected': 'The other device sent something unexpected.',
  'errors.pairing.wrongCode': 'The other device doesn’t have this code.',
  'errors.pairing.mainDeviceOnly': 'Devices are added on your main device.',
  'errors.pairing.invalidKey': 'The other device sent an invalid key.',
  'errors.pairing.otherIdentity': 'That device belongs to another identity.',
  'errors.pairing.wasRemoved': 'That device was removed from your identity. Link it again with a new code from its welcome page.',
  'errors.pairing.invalidIdentity': 'The other device sent an invalid identity.',
  'errors.pairing.incomplete': 'Not everything arrived from the other device.',
  'errors.pairing.invalidMessages': 'Some of what the other device sent was invalid.',
  'errors.pairing.notLinked': 'The other device didn’t link this one.',
  'errors.pairing.keyMismatch': 'The other device sent a key that doesn’t match its profile.',
  'errors.pairing.noAnswer': 'No device answered. Check the code, and that both devices are online.',
  'errors.pairing.notALinkCode': 'That is not a code from a new device.',
  'errors.pairing.damagedLinkCode': 'That code is damaged — copy the whole of it.',
  'errors.pairing.replyUsed': 'That reply code was already used.',
  'errors.pairing.neverConnected': 'The other device never connected.',
  'errors.pairing.badCodeLength': 'A code has {length} letters and digits.',
  'errors.pairing.discoveryOff': 'Turn on Internet or Tabs connections (Network section) to link a device.',
  'errors.pairing.failed': 'Linking failed: {reason}',

  // Relay addresses (src/net/turn.js)
  'errors.turn.empty': 'Empty.',
  'errors.turn.noScheme': 'Has to start with “turns:” or “turn:”.',
  'errors.turn.isStun': 'That is a STUN address. A relay is a different service, at a “turns:” or “turn:” address.',
  'errors.turn.wrongScheme': '“{scheme}:” is not a relay address. Use “turns:” (encrypted) or “turn:”.',
  'errors.turn.doubleSlash': 'No “//” after “turns:”.',
  'errors.turn.credentialsInUrl': 'The user name and password go in their own fields, not in the address.',
  'errors.turn.badTransport': 'After “?” only “transport=udp” or “transport=tcp” is allowed.',
  'errors.turn.pathInUrl': 'A relay address has nothing after the host and port.',
  'errors.turn.unclosedBracket': 'The “[” of the IPv6 address is never closed.',
  'errors.turn.portAfterIpv6': 'Expected “:port” after the IPv6 address.',
  'errors.turn.tooManyColons': 'Too many “:” — an IPv6 address has to be written in [brackets].',
  'errors.turn.noHost': 'No host.',
  'errors.turn.badHost': 'The host has characters that cannot be in one.',
  'errors.turn.badPort': '“{port}” is not a port number.',
  'errors.turn.entry': '{entry} — {reason}',
  'errors.turn.needsCredentials': 'A relay needs a user name and a password.',

  // Testing a relay (src/net/turn.js)
  'errors.relay.noAddress': 'Fill in a relay address first.',
  'errors.relay.browserRefused': 'The browser refused the relay: {reason}',
  'errors.relay.timeout': 'The relay did not answer in time.',
  'errors.relay.noCandidate': 'The relay gave us no address, without saying why.',
  'errors.relay.worksAt': 'The relay works. It gave us {address}.',
  'errors.relay.works': 'The relay works.',
  'errors.relay.testFailed': 'The test could not be started: {reason}',
  'errors.relay.400': 'The relay did not understand the request.',
  'errors.relay.401': 'The relay rejected the user name and password.',
  'errors.relay.403': 'The relay refused the request.',
  'errors.relay.437': 'The relay would not open a new allocation. Try again in a moment.',
  'errors.relay.441': 'The relay rejected the user name and password.',
  'errors.relay.486': 'The relay says this user’s quota is used up.',
  'errors.relay.508': 'The relay says it has no capacity left.',
  'errors.relay.701': 'The relay could not be reached at all: wrong address or port, or something in between is blocking it.',
  'errors.relay.unknownCode': 'The relay answered with error {code}.',

  // Preparing an image (src/ui/lib)
  'errors.image.notAnImage': 'Only images can be attached.',
  'errors.image.unreadable': 'This browser can’t open this image format.',
  'errors.image.tooManyBytes': 'This file is over {max} MB.',
  'errors.image.tooManyPixels': 'This image is over {max} megapixels.',
  'errors.image.emptyImage': 'This image is empty.',
  'errors.image.noPreview': 'Could not make a preview of this image.',
  'errors.image.stillTooLarge': 'This image stays too large even at a smaller size.',
  'errors.image.failed': 'Could not process this image.',

  // Preparing a video (src/ui/lib, DESIGN.md §4.6)
  'errors.video.tooManyBytes': 'This file is over {max} MB.',
  'errors.video.noVideoTrack': 'There is no video in this file.',
  'errors.video.tooShort': 'This clip is shorter than {seconds} second.',
  'errors.video.tooLong': 'This video is longer than a post can carry.',
  'errors.video.tooLarge': 'This video came out over {max} MB.',
  'errors.video.segmentTooLarge': 'A piece of this video is over {max} KB, which is more than one blob can hold.',
  'errors.video.manifestTooLarge': 'This video is cut into too many pieces to describe.',
  'errors.video.unreadable': 'This file could not be read as a video.',
  'errors.video.noEncoder': 'This browser can’t encode video. You can still record one here.',
  'errors.video.cannotEncode': 'This video can’t be encoded on this device.',
  'errors.video.encodeFailed': 'This video could not be encoded.',
  'errors.video.cancelled': 'Stopped.',
  'errors.video.notFragmented': 'This video was not written in a form that can be split up.',
  'errors.video.notPlayable': 'This video could not be read back after encoding, so it is not posted.',
  'errors.video.noPoster': 'Could not take a still from this video.',
  'errors.video.noRecorder': 'This browser can’t record video.',
  'errors.video.recordingFailed': 'The recording stopped before it was finished.',
  'errors.video.unknownFormat': 'This browser recorded a format this app can’t describe.',
  'errors.video.noCamera': 'No camera was found.',
  'errors.video.cameraRefused': 'The camera was not allowed.',
  'errors.video.cameraFailed': 'The camera could not be opened.',

  // Writing a message (src/core/chats.js)
  'errors.chat.noKey': 'This person has not published a profile yet, so there is no key to encrypt to.',
  'errors.chat.noDevice': 'This person has no device that can take an encrypted message right now.',
  'errors.chat.badPartner': 'That is not a valid ID.',
  'errors.chat.tooLong': 'This message is too long to encrypt in one piece. Send less text, or fewer images.',
  'errors.chat.empty': 'There is nothing to send.',
  'errors.chat.badAttachment': 'An attachment could not be stored.',
  'errors.chat.groupName': 'A group needs a name, of {max} characters or fewer.',
  'errors.chat.groupEmpty': 'A group needs somebody else in it.',
  'errors.chat.groupFull': 'This group is full: another member would not fit in one message.',
  'errors.chat.notAdmin': 'Only an admin of this group can do that.',
  'errors.chat.notMember': 'This is not a group you are in.',
  'errors.chat.notInGroup': 'That person is not in this group.',
  'errors.chat.leaveInstead': 'To take yourself out of a group, leave it.',
};
