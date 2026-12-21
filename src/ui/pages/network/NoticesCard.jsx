// What this device does about notifications (docs/NOTIFICATIONS.md §6).
//
// A card of its own beside Images and Videos, in the section where "what this
// device does with the network" already lives — although nothing here touches
// the network at all: a notice is derived from logs already held (§4.2), and
// the count on the app's icon needs no permission and no service.
//
// The second switch is the one worth reading twice. Anyone can make a keypair,
// so a stranger's like is in the app under "Everyone" but lights nothing up
// until somebody asks for it (§4.5). Waking a phone whose app is closed is a
// different question with a different answer, and it is not here yet.

import { Fragment } from 'react';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { useServices } from '../../state/services.jsx';
import { useNotices } from '../../state/notices.jsx';
import { useT } from '../../i18n/index.jsx';
import { Section } from '../../components/common.jsx';

export function NoticesCard() {
  const t = useT();
  const { settings, saveSettings } = useServices();
  // Read through the provider, so flipping a switch moves the badge at once.
  const { refresh } = useNotices();

  const toggles = [
    { key: 'noticesInApp', title: 'network.noticesInApp', description: 'network.noticesInAppDesc', on: settings.noticesInApp !== false },
    {
      key: 'noticesEveryone',
      title: 'network.noticesEveryone',
      description: 'network.noticesEveryoneDesc',
      on: settings.noticesEveryone === true,
      disabled: settings.noticesInApp === false,
    },
  ];

  const change = async (toggle, on) => {
    settings[toggle.key] = on;
    refresh();
    await saveSettings(settings);
  };

  return (
    <Section title={t('network.notices')} className="notices-settings">
      {toggles.map((toggle, i) => (
        <Fragment key={toggle.key}>
          {i > 0 && <Divider />}
          <Box
            component="label"
            className="toggle"
            sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start', py: 1, cursor: toggle.disabled ? 'default' : 'pointer' }}
          >
            <Switch
              name={toggle.key}
              checked={toggle.on}
              disabled={toggle.disabled}
              onChange={(event) => change(toggle, event.target.checked)}
              sx={{ mt: -0.5 }}
            />
            <Box>
              <Typography sx={{ fontWeight: 650, color: toggle.disabled ? 'text.disabled' : 'text.primary' }}>{t(toggle.title)}</Typography>
              <Typography variant="body2" color="text.secondary">
                {t(toggle.description)}
              </Typography>
            </Box>
          </Box>
        </Fragment>
      ))}
    </Section>
  );
}
