// Switches for the ways of finding peers. Choices are saved with the profile.
//
// The first switch is one question — find peers over the network, or don't —
// and two mechanisms: trackers on the web, contracts where a Freenet node is
// serving the app (network.js `enableInternet`). The wording follows the
// mechanism, because "find peers through public WebTorrent trackers" inside a
// container describes something that is not merely off but unreachable
// (docs/FREENET.md §6 Phase 3). `freenetAvailable` is the same question
// network.js dispatches on, so the switch cannot describe one thing and do
// another.

import { Fragment } from 'react';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { useServices } from '../../state/services.jsx';
import { useNetworkState } from '../../state/network.js';
import { useT } from '../../i18n/index.jsx';
import { Section } from '../../components/common.jsx';

export function DiscoveryCard() {
  const t = useT();
  const { network, rooms, settings, saveSettings } = useServices();
  const { internetEnabled, localEnabled, roomsEnabled, throughContracts } = useNetworkState();

  const toggles = [
    {
      key: 'internet',
      title: throughContracts ? 'network.freenet' : 'network.internet',
      description: throughContracts ? 'network.freenetDesc' : 'network.internetDesc',
      on: internetEnabled,
      apply: (on) => (on ? network.enableInternet() : network.disableInternet()),
    },
    {
      key: 'rooms',
      title: 'network.rooms',
      description: throughContracts ? 'network.roomsFreenetDesc' : 'network.roomsDesc',
      on: roomsEnabled,
      apply: (on) => rooms?.setEnabled(on),
    },
    {
      key: 'local',
      title: 'network.local',
      description: 'network.localDesc',
      on: localEnabled,
      apply: (on) => (on ? network.enableLocal() : network.disableLocal()),
    },
  ];

  const change = async (toggle, on) => {
    settings[toggle.key] = on;
    toggle.apply(on);
    await saveSettings(settings);
  };

  return (
    <Section title={t('network.discovery')}>
      {toggles.map((toggle, i) => (
        <Fragment key={toggle.key}>
          {i > 0 && <Divider />}
          <Box component="label" className="toggle" sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start', py: 1, cursor: 'pointer' }}>
            <Switch name={toggle.key} checked={toggle.on} onChange={(event) => change(toggle, event.target.checked)} sx={{ mt: -0.5 }} />
            <Box>
              <Typography sx={{ fontWeight: 650 }}>{t(toggle.title)}</Typography>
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
