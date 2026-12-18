// Top of the React tree: language, theme and baseline styles around either the
// app or a startup failure.
//
// The order matters. The language comes first, because the theme and the style
// cache both depend on the writing direction it chooses, and because the
// startup-failure page has to be translated too.
//
// `generation` counts the turns this tab has had with the profile
// (src/session.js). It keys the app, so a turn that comes after a standby
// builds the interface again on the new services rather than leaving a screen
// behind that is reading from the old, closed ones.

import { Component, StrictMode } from 'react';
import { CacheProvider } from '@emotion/react';
import { ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { I18nProvider, useI18n } from './i18n/index.jsx';
import { themeFor } from './theme.js';
import { styleCacheFor } from './styles.js';
import { App } from './App.jsx';
import { Fatal } from './components/Fatal.jsx';
import { Standby } from './components/Standby.jsx';

export function Root({ services, error, i18n, standby = false, generation = 0, onResume }) {
  return (
    <StrictMode>
      <I18nProvider language={i18n.language} messages={i18n.messages}>
        <Styled>
          {error ? (
            <Fatal error={error} />
          ) : (
            <>
              {/* Inert while another tab has the profile: the screen is the
                  one this tab was left on, and nothing behind it is running. */}
              <div inert={standby}>
                <Frozen frozen={standby}>
                  <App key={generation} services={services} />
                </Frozen>
              </div>
              {standby && <Standby onResume={onResume} />}
            </>
          )}
        </Styled>
      </I18nProvider>
    </StrictMode>
  );
}

/**
 * Keeps a frozen screen from taking the page down with it. On standby the app
 * below is still mounted but its services are closed, so a component that
 * happens to re-render — a clock ticking over, say — can read from something
 * that is no longer there. Nothing can be done about it and nobody is looking:
 * what matters is that the standby layer above stays, and that the next turn
 * can still mount.
 */
class Frozen extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous) {
    if (previous.frozen && !this.props.frozen && this.state.failed) this.setState({ failed: false });
  }

  render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

/** Theme and styles for the current writing direction. */
function Styled({ children }) {
  const { direction } = useI18n();
  return (
    <CacheProvider value={styleCacheFor(direction)}>
      <ThemeProvider theme={themeFor(direction)} defaultMode="system" disableTransitionOnChange>
        <CssBaseline enableColorScheme />
        {children}
      </ThemeProvider>
    </CacheProvider>
  );
}
