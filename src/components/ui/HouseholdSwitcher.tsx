import React, { useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Menu, Text } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useHousehold } from '../../contexts/HouseholdContext';

export function HouseholdSwitcher(): JSX.Element {
  const { households, currentHousehold, setCurrentHousehold } = useHousehold();
  const [visible, setVisible] = useState(false);

  if (!currentHousehold) return <View />;

  return (
    <Menu
      visible={visible}
      onDismiss={() => setVisible(false)}
      anchor={
        <TouchableOpacity style={styles.trigger} onPress={() => setVisible(true)}>
          <Text style={styles.name} numberOfLines={1}>{currentHousehold.name}</Text>
          <MaterialCommunityIcons name="chevron-down" size={18} color="#F5A623" />
        </TouchableOpacity>
      }
    >
      {households.map((h) => (
        <Menu.Item
          key={h.id}
          title={h.name}
          onPress={() => { setCurrentHousehold(h); setVisible(false); }}
          leadingIcon={h.id === currentHousehold.id ? 'check' : undefined}
        />
      ))}
    </Menu>
  );
}

const styles = StyleSheet.create({
  trigger: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { color: '#fff', fontSize: 14, fontWeight: '600', maxWidth: 160 },
});
