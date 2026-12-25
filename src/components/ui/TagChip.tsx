import React from 'react';
import { Chip } from 'react-native-paper';

interface Props {
  label: string;
  onRemove?: () => void;
}

export function TagChip({ label, onRemove }: Props): JSX.Element {
  return (
    <Chip
      compact
      onClose={onRemove}
      style={{ backgroundColor: '#F5A623', marginRight: 4, marginBottom: 4 }}
      textStyle={{ color: '#0F1F3D', fontWeight: '600', fontSize: 12 }}
    >
      {label}
    </Chip>
  );
}
