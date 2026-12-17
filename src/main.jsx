// Entry point: pick the language, start the services, then render the
// interface (or the reason it can't start).
//
// The language is settled before anything is rendered, so the first paint is
// already in it — and so a startup failure can explain itself in it too. Both
// are started at once: neither waits on the other.

import { createRoot } from 'react-dom/client';
import { bootstrap, BootError } from './bootstrap.js';
import { registerServiceWorker } from './register-sw.js';
import { loadI18n } from './ui/i18n/index.jsx';
import { Root } from './ui/Root.jsx';

const root = createRoot(document.getElementById('app'));
const language = loadI18n();

// Neither awaited nor rendered: it waits for `load` on its own, and the app
// does not depend on it (src/register-sw.js).
registerServiceWorker();

Promise.all([bootstrap().then((services) => ({ services }), (error) => ({ error })), language]).then(([result, i18n]) => {
  if (!result.error) return root.render(<Root services={result.services} i18n={i18n} />);
  const err = result.error;
  if (!(err instanceof BootError)) console.error(err);
  const error = err instanceof BootError ? err : new BootError('boot.failed', null, {}, String(err?.message ?? err));
  root.render(<Root error={error} i18n={i18n} />);
});
