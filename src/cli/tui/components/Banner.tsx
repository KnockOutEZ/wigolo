import React, { useEffect } from 'react';
import { Box, Text } from 'ink';
import { getPackageVersion } from '../version.js';

interface BannerProps {
  onComplete: () => void;
}

export function Banner({ onComplete }: BannerProps) {
  useEffect(() => {
    const timer = setTimeout(onComplete, 1500);
    return () => clearTimeout(timer);
  }, [onComplete]);

  const version = getPackageVersion();

  return (
    <Box flexDirection="column" paddingX={2} paddingY={1}>
      <Text bold>WIGOLO</Text>
      <Text dimColor>Local-first web intelligence for AI agents</Text>
      <Text dimColor>v{version}</Text>
    </Box>
  );
}
