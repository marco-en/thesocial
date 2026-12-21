// Short notices at the bottom of the screen: const toast = useToast(); toast('Saved.', 'success').

import { createContext, useCallback, useContext, useState } from 'react';
import Snackbar from '@mui/material/Snackbar';
import Alert from '@mui/material/Alert';

const ToastContext = createContext(() => {});
const TOAST_MS = 4000;

export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null); // { text, kind, hash, key }
  const [open, setOpen] = useState(false);

  /**
   * kind: 'info' | 'success' | 'warning' | 'error'.
   *
   * `hash` makes the line itself the way to what it is about — a notice opens
   * the notifications screen (docs/NOTIFICATIONS.md §4.6). The hash rather than
   * a router link, because this provider sits above the router: it has to be
   * able to say something while the page that failed to route is on screen.
   */
  const show = useCallback((text, kind = 'info', { hash = null } = {}) => {
    setToast({ text, kind, hash, key: Date.now() });
    setOpen(true);
  }, []);

  const close = (_event, reason) => reason !== 'clickaway' && setOpen(false);
  const follow = (event) => {
    // The close button lives inside the Alert, so its click arrives here too.
    if (!toast?.hash || event.target.closest('button')) return;
    location.hash = toast.hash;
    setOpen(false);
  };

  return (
    <ToastContext.Provider value={show}>
      {children}
      <Snackbar
        key={toast?.key}
        open={open}
        autoHideDuration={TOAST_MS}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ bottom: { xs: 80, md: 24 } }}
      >
        <Alert
          onClose={close}
          severity={toast?.kind ?? 'info'}
          variant="filled"
          className={toast?.hash ? 'toast tappable' : 'toast'}
          onClick={toast?.hash ? follow : undefined}
          sx={{ width: '100%', ...(toast?.hash && { cursor: 'pointer' }) }}
        >
          {toast?.text}
        </Alert>
      </Snackbar>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
