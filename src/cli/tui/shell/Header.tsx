import { Box, Text } from 'ink';
import { semantic } from '../theme/palette.js';
import { reducedMotion } from '../theme/motion-guard.js';
import { spinner } from '../theme/motion.js';
import type { ActivityStore } from '../state/activity-store.js';
import type { ShellWidth } from './width.js';
import type { ReactNode } from 'react';
import { useState, useEffect } from 'react';

type Status = 'ok' | 'warn' | 'err';

export function toastColor(sev: Status): string {
  return sev === 'ok' ? semantic.ok : sev === 'warn' ? semantic.warn : semantic.err;
}

export function Header(props: {
  status: Status;
  pending: number;
  toast: { message: string; severity: Status } | null;
  activityStore?: ActivityStore;
  width?: ShellWidth;
  breadcrumb?: string;
  /** Unified save-state label. When provided, replaces the "N pending" badge. */
  saveLabel?: string;
}): JSX.Element {
  const rm = reducedMotion();

  const [busy, setBusy] = useState(() => props.activityStore?.busy() ?? false);
  const [pulseFrame, setPulseFrame] = useState(0);

  // Subscribe to activityStore changes
  useEffect(() => {
    if (!props.activityStore) return;
    const unsub = props.activityStore.subscribe(() => {
      setBusy(props.activityStore!.busy());
    });
    return unsub;
  }, [props.activityStore]);

  // Pulse interval: advance every 250ms while busy and not reduced motion
  useEffect(() => {
    if (rm || !busy) {
      setPulseFrame(0);
      return;
    }
    const t = setInterval(() => setPulseFrame((f) => (f + 1) % spinner.pulse.length), 250);
    return () => clearInterval(t);
  }, [rm, busy]);

  const dotColor =
    props.status === 'ok'
      ? semantic.ok
      : props.status === 'warn'
        ? semantic.warn
        : semantic.err;

  const dotChar = busy && !rm ? spinner.pulse[pulseFrame] : spinner.pulse[0];

  const width = props.width ?? 'wide';

  const title: ReactNode = width !== 'wide' ? (
    <Text color={semantic.textDim}>{props.breadcrumb ?? 'wigolo'}</Text>
  ) : (
    <Text color={semantic.accent} bold>wigolo</Text>
  );

  // Unified right-side info: saveLabel > toast > pending (legacy)
  const rightInfo: React.ReactElement | null = (() => {
    if (width === 'tiny') return null;
    if (props.saveLabel !== undefined) {
      return <Text color={dotColor}>{props.saveLabel}</Text>;
    }
    if (props.toast) {
      return <Text color={toastColor(props.toast.severity)}>{props.toast.message}</Text>;
    }
    if (props.pending > 0) {
      return <Text color={semantic.accent}>{props.pending} pending</Text>;
    }
    return null;
  })();

  return (
    <Box justifyContent="space-between" paddingX={1}>
      {title}
      <Box gap={2}>
        <Text color={dotColor}>{dotChar}</Text>
        {rightInfo}
      </Box>
    </Box>
  );
}
