// What is different about this copy of the app, when a Freenet node is serving
// it (docs/FREENET.md §6 Phase 3, step 10).
//
// Nothing else in the interface says where the app is running, and three of the
// answers are things somebody would otherwise have to discover: their posts are
// not in this browser, their peers did not come from a tracker, and a new
// version will arrive on its own. Two more are absences — a feature that is
// missing is better named than silently gone, and the parts of the interface
// that offered them are not there to be asked (NoticesCard, Composer).
//
// Device linking is deliberately *not* in the list. It was expected to be
// missing, because a delegate's secrets do not sync between devices
// (freenet-core#3050), and it turned out not to be: linking copies an identity
// over a connection the two devices make themselves, and inside a container
// that connection comes from a contract. Measured — two tabs in one container
// link in about five seconds (test/e2e/freenet-rendezvous.js) — so the card says
// nothing, because there is nothing to say.
//
// Linking to a device *outside* Freenet needs the second rendezvous, because a
// room needs a mechanism that reaches both and a page on the public site has
// none in common with this one (docs/FREENET.md §12.5, §12.9). That is offered
// beside the code, in the linking dialog (components/Devices.jsx), where
// somebody is about to need it — not in a card they would have had to think of
// opening first. It is not a missing feature, so it is not in the list.
//
// Rendered only in a container, which is also why the question is asked here
// and not taken from the network state: `freenetAvailable` means "a contract is
// in hand, so rooms can be addressed through a node", which is true of any web
// page that found one (docs/FREENET.md §12), and this card is about the
// narrower thing — the node is serving this page, so the storage, the updates
// and the missing features are its.

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { inFreenetContainer } from '../../../core/freenet-container.js';
import { useT } from '../../i18n/index.jsx';
import { Section } from '../../components/common.jsx';

const DIFFERENCES = ['network.inFreenetStore', 'network.inFreenetPeers', 'network.inFreenetUpdate'];
const MISSING = ['network.inFreenetNoPush', 'network.inFreenetNoCamera'];

// A plain `ul`, not a `Stack`: a Stack is a flex container, and a flex child
// shows no list marker.
function Lines({ keys, t }) {
  return (
    <Box component="ul" sx={{ pl: 3, my: 1 }}>
      {keys.map((key) => (
        <Typography component="li" variant="body2" color="text.secondary" key={key} sx={{ mb: 0.75 }}>
          {t(key)}
        </Typography>
      ))}
    </Box>
  );
}

export function FreenetCard() {
  const t = useT();
  if (!inFreenetContainer()) return null;
  return (
    <Section title={t('network.inFreenet')} className="in-freenet">
      <Typography>{t('network.inFreenetDesc')}</Typography>
      <Lines keys={DIFFERENCES} t={t} />
      <Typography>{t('network.inFreenetMissing')}</Typography>
      <Lines keys={MISSING} t={t} />
    </Section>
  );
}
