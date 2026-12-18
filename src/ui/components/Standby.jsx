// The layer over a tab that has handed the profile to another one.
//
// A profile is written by one tab at a time (src/profile-lock.js), and the one
// in front gets it (src/session.js). This is what the other one looks like:
// its last screen, still there but inert, behind a note saying why nothing on
// it moves. Returning to the tab takes the profile back on its own, so most of
// the time nobody reads this — it is for the case the app cannot see, two
// windows side by side, where the tab is in plain view while another has the
// profile. Clicking anywhere takes it back without waiting for focus.

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import { useT } from '../i18n/index.jsx';

export function Standby({ onResume }) {
  const t = useT();

  return (
    <Box
      onClick={onResume}
      sx={(theme) => ({
        position: 'fixed',
        inset: 0,
        zIndex: theme.zIndex.tooltip + 1, // over everything, dialogs included
        display: 'grid',
        placeItems: 'center',
        backdropFilter: 'blur(3px)',
        bgcolor: 'rgba(0, 0, 0, 0.45)',
      })}
    >
      <Card className="card standby" sx={{ maxWidth: 420, mx: 2 }}>
        <CardContent>
          <Typography variant="h2" gutterBottom>
            {t('standby.title')}
          </Typography>
          <Typography sx={{ mb: 2 }}>{t('standby.text')}</Typography>
          <Button variant="contained" onClick={onResume}>
            {t('standby.resume')}
          </Button>
        </CardContent>
      </Card>
    </Box>
  );
}
