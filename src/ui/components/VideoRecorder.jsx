// Recording a clip in the app (DESIGN.md §4.6): the camera, a timer against
// the length limit, and one button.
//
// This is the half of posting video that needs no encoder and no dependency —
// MediaRecorder on a constrained getUserMedia stream encodes while filming — so
// it is the path a phone takes and the one that works where WebCodecs does not.
// What it produces is handed to the composer, which prepares it exactly as it
// prepares an imported file: from here on the two paths are one.

import { useEffect, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import CameraswitchOutlinedIcon from '@mui/icons-material/CameraswitchOutlined';
import FiberManualRecordIcon from '@mui/icons-material/FiberManualRecord';
import StopIcon from '@mui/icons-material/Stop';
import { LIMITS } from '../../core/feed.js';
import { useI18n } from '../i18n/index.jsx';
import { errorMessage } from '../i18n/errors.js';
import { closeCamera, openCamera, recordingSupport, startRecording } from '../lib/video-record.js';

/** mm:ss, for a clip that is never longer than a minute. */
const clock = (ms) => {
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

export function VideoRecorder({ onCaptured, onClose }) {
  const { t } = useI18n();
  const preview = useRef(null);
  const stream = useRef(null);
  const recording = useRef(null);
  const [facing, setFacing] = useState('user');
  const [state, setState] = useState('opening'); // opening | ready | recording | saving
  const [silent, setSilent] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState(null);

  // The camera, re-opened when the person turns it round. A refused microphone
  // is not a refused recording (src/ui/lib/video-record.js): the clip is
  // silent, and the note below says so.
  useEffect(() => {
    let live = true;
    setState('opening');
    openCamera({ facing }).then(
      ({ stream: opened, silent: noSound }) => {
        if (!live) {
          closeCamera(opened);
          return;
        }
        stream.current = opened;
        setSilent(noSound);
        if (preview.current) preview.current.srcObject = opened;
        setState('ready');
      },
      (err) => live && setError(err),
    );
    return () => {
      live = false;
      closeCamera(stream.current);
      stream.current = null;
    };
  }, [facing]);

  // Stop the camera for good when the dialog goes, whatever took it away.
  useEffect(
    () => () => {
      recording.current?.cancel();
      closeCamera(stream.current);
    },
    [],
  );

  const start = () => {
    try {
      setElapsed(0);
      setState('recording');
      // Both ceilings are the recorder's own business: it stops itself at the
      // length limit and before the byte limit, so nobody is told afterwards
      // that what they filmed cannot be posted.
      recording.current = startRecording(stream.current, { onTick: (ms) => setElapsed(ms), silent });
      recording.current.done.then(
        (produced) => {
          recording.current = null;
          if (!produced) return; // cancelled
          setState('saving');
          onCaptured(produced);
        },
        (err) => {
          recording.current = null;
          setState('ready');
          setError(err);
        },
      );
    } catch (err) {
      setState('ready');
      setError(err);
    }
  };

  const stop = () => {
    setState('saving');
    recording.current?.stop();
  };

  const support = recordingSupport();
  const full = Math.min(100, (elapsed / LIMITS.videoMs) * 100);

  return (
    <Dialog open onClose={state === 'recording' ? undefined : onClose} fullWidth maxWidth="sm" className="video-recorder">
      <DialogTitle>{t('composer.recordTitle')}</DialogTitle>
      <DialogContent>
        {error ? (
          <Alert severity="error" className="recorder-error">
            {errorMessage(t, error)}
          </Alert>
        ) : !support.ok ? (
          <Alert severity="warning" className="recorder-error">
            {t('errors.video.noRecorder')}
          </Alert>
        ) : (
          <>
            <Box sx={{ position: 'relative', bgcolor: 'common.black', borderRadius: 1, overflow: 'hidden' }}>
              <Box
                component="video"
                ref={preview}
                className="recorder-preview"
                autoPlay
                muted
                playsInline
                sx={{ display: 'block', width: '100%', maxHeight: 360, objectFit: 'contain' }}
              />
              {state === 'opening' && (
                <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
                  <CircularProgress size={28} sx={{ color: 'common.white' }} />
                </Box>
              )}
              {state === 'recording' && (
                <Stack
                  direction="row"
                  spacing={0.5}
                  className="recorder-elapsed"
                  sx={{ position: 'absolute', top: 8, left: 8, alignItems: 'center', bgcolor: 'rgba(0,0,0,0.6)', color: '#fff', borderRadius: 1, px: 0.75 }}
                >
                  <FiberManualRecordIcon fontSize="small" color="error" />
                  <Typography variant="caption">{`${clock(elapsed)} / ${clock(LIMITS.videoMs)}`}</Typography>
                </Stack>
              )}
            </Box>
            <LinearProgress
              variant="determinate"
              value={state === 'recording' ? full : 0}
              className="recorder-progress"
              sx={{ mt: 1, visibility: state === 'recording' ? 'visible' : 'hidden' }}
            />
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
              {t('composer.recordHint', { seconds: LIMITS.videoMs / 1000 })}
            </Typography>
            {silent && (
              <Typography variant="caption" color="warning.main" component="p" className="recorder-silent" sx={{ mt: 0.5 }}>
                {t('composer.recordSilent')}
              </Typography>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        {support.ok && state !== 'recording' && (
          <Tooltip title={t('composer.recordSwitch')}>
            <span>
              <IconButton
                aria-label={t('composer.recordSwitch')}
                className="recorder-switch"
                disabled={state !== 'ready'}
                onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}
                sx={{ mr: 'auto' }}
              >
                <CameraswitchOutlinedIcon />
              </IconButton>
            </span>
          </Tooltip>
        )}
        <Button onClick={onClose} disabled={state === 'saving'} className="recorder-close">
          {t('common.cancel')}
        </Button>
        {state === 'recording' ? (
          <Button variant="contained" color="error" startIcon={<StopIcon />} onClick={stop} className="recorder-stop">
            {t('composer.recordStop')}
          </Button>
        ) : (
          <Button
            variant="contained"
            startIcon={<FiberManualRecordIcon />}
            onClick={start}
            disabled={state !== 'ready' || !support.ok}
            className="recorder-start"
          >
            {t('composer.recordStart')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
