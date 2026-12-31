// What this device does about notifications (docs/NOTIFICATIONS.md §6).
//
// A card of its own beside Images and Videos, in the section where "what this
// device does with the network" already lives. The first two switches touch no
// network at all: a notice is derived from logs already held (§4.2), and the
// count on the app's icon needs no permission and no service.
//
// The second switch is the one worth reading twice. Anyone can make a keypair,
// so a stranger's like is in the app under "Everyone" but lights nothing up
// until somebody asks for it (§4.5).
//
// Inside a Freenet container the last two switches are not there at all. A
// page served by a node may not register a service worker, so there is no way
// to be woken and nothing the switch could do — and a switch that explains
// itself by failing is worse than one that is not offered (docs/FREENET.md §6
// Phase 3). What takes their place is a line saying so.
//
// The third is the one with a real cost, and it is the reason this card has an
// explanation in it at all. Turning it on puts somebody else's push service in
// the path of your social activity, and hands the people you follow a key that
// rings your phone. Both are said in the person's own words at the moment it
// is offered, before anything is asked for (§5.9) — an app with no backend has
// earned the right to ask before it adds one to the path, even someone else's.

import { Fragment } from 'react';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { useServices } from '../../state/services.jsx';
import { useNotices } from '../../state/notices.jsx';
import { usePush } from '../../state/push.jsx';
import { useT } from '../../i18n/index.jsx';
import { Section } from '../../components/common.jsx';

/** One switch with its explanation. The card is five of these and a note. */
function Toggle({ name, title, description, checked, disabled, onChange }) {
  return (
    <Box
      component="label"
      className="toggle"
      sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start', py: 1, cursor: disabled ? 'default' : 'pointer' }}
    >
      <Switch name={name} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} sx={{ mt: -0.5 }} />
      <Box>
        <Typography sx={{ fontWeight: 650, color: disabled ? 'text.disabled' : 'text.primary' }}>{title}</Typography>
        <Typography variant="body2" color="text.secondary">
          {description}
        </Typography>
      </Box>
    </Box>
  );
}

export function NoticesCard() {
  const t = useT();
  const { settings, saveSettings } = useServices();
  // Read through the provider, so flipping a switch moves the badge at once.
  const { refresh } = useNotices();
  const push = usePush();

  const change = async (key, on) => {
    settings[key] = on;
    refresh();
    await saveSettings(settings);
  };

  const inApp = settings.noticesInApp !== false;

  return (
    <Section title={t('network.notices')} className="notices-settings">
      <Toggle
        name="noticesInApp"
        title={t('network.noticesInApp')}
        description={t('network.noticesInAppDesc')}
        checked={inApp}
        onChange={(on) => change('noticesInApp', on)}
      />
      <Divider />
      <Toggle
        name="noticesEveryone"
        title={t('network.noticesEveryone')}
        description={t('network.noticesEveryoneDesc')}
        checked={settings.noticesEveryone === true}
        disabled={!inApp}
        onChange={(on) => change('noticesEveryone', on)}
      />
      <Divider />

      {push.inFreenet ? (
        <Typography variant="body2" color="text.secondary" className="push-in-freenet" sx={{ py: 1.5 }}>
          {t('network.pushInFreenet')}
        </Typography>
      ) : (
        <PushToggles push={push} t={t} />
      )}
    </Section>
  );
}

/**
 * The two switches that need a push service, and the explanation that comes
 * before them. A component of its own so the card above can leave it out
 * entirely where there is no such service — a hook cannot be called
 * conditionally, and "offer nothing" has to mean rendering nothing.
 */
function PushToggles({ push, t }) {
  // Why the push switch cannot be used, when it cannot: three different
  // answers, each of which the person can do something different about — and
  // none of which is an error, because a refusing or missing push service is
  // one disabled feature (§5.2).
  const why = push.needsInstall
    ? 'network.pushInstall'
    : !push.supported || push.state === 'unavailable'
      ? 'network.pushNoService'
      : push.state === 'denied'
        ? 'network.pushDenied'
        : null;
  // Refused notifications are the one of the three the person can undo without
  // reloading: the copy says "allow them, then try again", so the switch stays
  // pressable and tries again. The other two cannot change while this page is
  // open, so the switch goes quiet rather than inviting a tap that does nothing.
  const unusable = push.needsInstall || !push.supported || push.state === 'unavailable';

  return (
    <>
      {/* §5.9, before anything is asked for and not after. */}
      <Typography variant="body2" color="text.secondary" className="push-explain" sx={{ pt: 1.5 }}>
        {t('network.pushExplain')}
      </Typography>
      <Toggle
        name="pushWake"
        title={t('network.pushWake')}
        description={t('network.pushWakeDesc')}
        checked={push.on}
        disabled={unusable || push.state === 'working'}
        onChange={(on) => (on ? push.turnOn() : push.turnOff())}
      />
      {why && (
        <Typography variant="body2" color="text.secondary" className="push-unavailable" sx={{ pb: 1, pl: 7 }}>
          {t(why)}
        </Typography>
      )}
      <Divider />
      <Toggle
        name="pushDetail"
        title={t('network.pushDetail')}
        description={t('network.pushDetailDesc')}
        checked={push.detail === 'who'}
        disabled={!push.on}
        onChange={(on) => push.setDetail(on ? 'who' : 'any')}
      />
    </>
  );
}
