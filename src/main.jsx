// Entry point: pick the language, run the profile, then render the interface
// (or the reason it can't run here).
//
// The language is settled before anything is rendered, so the first paint is
// already in it — and so a startup failure can explain itself in it too. Both
// are started at once: neither waits on the other.
//
// What is rendered follows the session (src/session.js), which hands the
// profile back and forth with the app's other tabs: every turn brings its own
// services, and between turns the last screen stays up, frozen.

import { createRoot } from 'react-dom/client';
import { startSession } from './session.js';
import { registerServiceWorker } from './register-sw.js';
import { containerContractId } from './core/freenet-container.js';
import { loadI18n } from './ui/i18n/index.jsx';
import { Root } from './ui/Root.jsx';

const root = createRoot(document.getElementById('app'));

// Neither awaited nor rendered: it waits for `load` on its own, and the app
// does not depend on it (src/register-sw.js).
//
// In a try because this runs before the session does: an exception here would
// abort the whole entry point and leave the page on "Starting…" with no app and
// no explanation. That module promises not to throw into the startup path; this
// is the line that holds it to it rather than trusting it. It happened once —
// reading `navigator.serviceWorker` throws in Freenet's sandboxed frame — and
// the cost of being wrong again is the whole app.
try {
  registerServiceWorker();
} catch (error) {
  console.warn('service worker not registered:', error);
}

// The same job, for the build that has no service worker to do it: inside a
// Freenet container the page watches its own contract and reloads when a new
// version is published (src/freenet-update.js, docs/FREENET.md §7.3).
// Dynamic, because that module carries Freenet's WebSocket SDK and no ordinary
// web install should download it; and given the contract id rather than
// reading it, so that nothing but bootstrap() depends on where it comes from.
const contractId = containerContractId();
if (contractId) {
  import('./freenet-update.js')
    .then(({ watchForNewVersion }) => watchForNewVersion({ contractId }))
    .catch((error) => console.warn('the update watch did not start:', error));
}

let i18n = null;
let turn = null;

function paint() {
  if (!i18n || !turn) return;
  if (turn.error) return root.render(<Root error={turn.error} i18n={i18n} />);
  // Still starting, and nothing to show yet: the page's own "Starting…"
  // (index.html) stays up rather than being replaced by an empty tree.
  if (!turn.services) return;
  root.render(
    <Root
      services={turn.services}
      generation={turn.generation}
      standby={turn.state !== 'active'}
      onResume={turn.resume}
      i18n={i18n}
    />,
  );
}

loadI18n().then((loaded) => {
  i18n = loaded;
  paint();
});

startSession({
  onChange: (snapshot) => {
    turn = snapshot;
    paint();
  },
});
