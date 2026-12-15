// #/messages: the conversations this device holds, and the requests waiting.
//
// One list holds both kinds. A conversation is keyed by the other person's root
// id or by a group id (docs/MESSAGING.md §6.2), which have the same shape
// because both are hashes, so "newest first" and one unread count mean the
// same thing for a group as for a person.
//
// A DM is a message in its sender's own log, so a conversation only exists here
// once that log has arrived — which is why a first message from someone outside
// your social distance can take a while, and why there is nothing to retry. A
// group frame is the same, in every member's log at once.

import { Fragment, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import Badge from '@mui/material/Badge';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Divider from '@mui/material/Divider';
import ListItemButton from '@mui/material/ListItemButton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import GroupAddOutlinedIcon from '@mui/icons-material/GroupAddOutlined';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import { useServices } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useChats } from '../state/chats.jsx';
import { useNow } from '../state/useEmitter.js';
import { useI18n, useT } from '../i18n/index.jsx';
import { EmptyState, Section } from '../components/common.jsx';
import { UserAvatar } from '../components/UserAvatar.jsx';
import { DisplayName, ShortId } from '../components/people.jsx';
import { GroupAvatar, NewGroupDialog } from '../components/groups.jsx';

export function MessagesPage() {
  const t = useT();
  const { groups } = useServices();
  // Blocked people's conversations are already out of this snapshot, counts
  // included (src/ui/state/chats.jsx, DESIGN.md §7.3).
  const { open, requests, scanning } = useChats();
  const [making, setMaking] = useState(false);

  return (
    <Stack spacing={1.5}>
      <Section className="messages-intro">
        <Typography variant="body2" color="text.secondary">
          {t('messages.intro')}
        </Typography>
        {/* A client built without the group service has 1:1 conversations and
            no groups (§18), and then there is nothing here to offer. */}
        {groups && (
          <Button
            variant="outlined"
            size="small"
            className="new-group"
            startIcon={<GroupAddOutlinedIcon />}
            sx={{ mt: 1.5 }}
            onClick={() => setMaking(true)}
          >
            {t('groups.new')}
          </Button>
        )}
      </Section>
      {requests.length > 0 && (
        <Box className="requests">
          <Typography variant="h2" component="h2" sx={{ mb: 0.75, px: 0.5 }}>
            {t('messages.requests', { count: requests.length })}
          </Typography>
          <ConversationList conversations={requests} />
        </Box>
      )}
      {open.length > 0 ? (
        <ConversationList conversations={open} />
      ) : (
        requests.length === 0 && <EmptyState>{t(scanning ? 'messages.reading' : 'messages.empty')}</EmptyState>
      )}
      {making && <NewGroupDialog onClose={() => setMaking(false)} />}
    </Stack>
  );
}

function ConversationList({ conversations }) {
  return (
    <Card className="card conversations">
      <CardContent sx={{ py: 0, px: 0 }}>
        {conversations.map((conversation, i) => (
          <Fragment key={conversation.key}>
            {i > 0 && <Divider />}
            <ConversationRow conversation={conversation} />
          </Fragment>
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * One row. A group and a person differ in three details and nothing else: the
 * avatar, what stands in for the name, and that a group's preview says who
 * spoke — a line on its own tells you nothing in a group of twelve.
 */
function ConversationRow({ conversation }) {
  const { t, fmt } = useI18n();
  const views = useViews();
  const now = useNow();
  const { key, partner, group, last, unread } = conversation;
  const name = partner ? views.nameOf(partner) : null;

  return (
    <ListItemButton
      component={RouterLink}
      to={`/messages/${key}`}
      className={group ? 'conversation group' : 'conversation'}
      data-key={key}
      {...(partner ? { 'data-partner': partner } : { 'data-group': key })}
      sx={{ py: 1.5, px: 2 }}
    >
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', width: '100%', minWidth: 0 }}>
        <Badge color="primary" badgeContent={unread} max={99} overlap="circular">
          {group ? <GroupAvatar id={key} /> : <UserAvatar id={partner} name={name} />}
        </Badge>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
            <Typography component="span" className="title" sx={{ fontWeight: unread ? 750 : 650 }}>
              {group ? group.name : <DisplayName name={name} />}
            </Typography>
            {group ? (
              <Typography component="span" variant="body2" color="text.secondary">
                {t('groups.members', { count: group.members.length })}
              </Typography>
            ) : (
              <ShortId id={partner} />
            )}
            {last && (
              <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 'auto' }} title={fmt.dateTime(last.ts)}>
                {fmt.timeAgo(Math.min(last.ts, last.receivedAt), now)}
              </Typography>
            )}
          </Stack>
          <Typography
            variant="body2"
            color={unread ? 'text.primary' : 'text.secondary'}
            className="preview"
            sx={{ mt: 0.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {last ? <Preview message={last} inGroup={Boolean(group)} /> : t('messages.nothingYet')}
          </Typography>
        </Box>
      </Stack>
    </ListItemButton>
  );
}

/** The last line of a conversation, one line only: who wrote it, and what of. */
function Preview({ message, inGroup }) {
  const t = useT();
  const views = useViews();
  const text = message.text ?? t('messages.imageCount', { count: message.images.length });
  const speaker = inGroup ? (views.nameOf(message.partner) ?? message.partner.slice(0, 8)) : null;
  const line = message.outgoing ? t('messages.youSaid', { text }) : speaker ? t('groups.theySaid', { name: speaker, text }) : text;
  return (
    <>
      {!message.text && <ImageOutlinedIcon fontSize="inherit" sx={{ verticalAlign: '-0.15em', mr: 0.5 }} />}
      {line}
    </>
  );
}
