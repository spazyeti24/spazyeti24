import React from 'react';
import { Image, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Card, Text } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Box } from '../../types';
import { TagChip } from './TagChip';

interface Props {
  box: Box;
  onPress: () => void;
}

export function BoxCard({ box, onPress }: Props): JSX.Element {
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.85}>
      <Card style={styles.card} mode="elevated">
        <View style={styles.row}>
          {box.photo_url ? (
            <Image source={{ uri: box.photo_url }} style={styles.photo} />
          ) : (
            <View style={styles.photoPlaceholder}>
              <MaterialCommunityIcons name="package-variant-closed" size={32} color="#0F1F3D" />
            </View>
          )}
          <View style={styles.info}>
            <Text style={styles.name} numberOfLines={1}>{box.name}</Text>
            {box.location ? (
              <View style={styles.locationRow}>
                <MaterialCommunityIcons name="map-marker-outline" size={14} color="#666" />
                <Text style={styles.location} numberOfLines={1}>{box.location}</Text>
              </View>
            ) : null}
            {box.description ? (
              <Text style={styles.desc} numberOfLines={2}>{box.description}</Text>
            ) : null}
            <View style={styles.tags}>
              {box.tags.slice(0, 3).map((t) => (
                <TagChip key={t} label={t} />
              ))}
              {box.tags.length > 3 ? (
                <Text style={styles.moreTags}>+{box.tags.length - 3}</Text>
              ) : null}
            </View>
          </View>
        </View>
      </Card>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, marginVertical: 6, borderRadius: 10 },
  row: { flexDirection: 'row', padding: 12, gap: 12 },
  photo: { width: 72, height: 72, borderRadius: 8 },
  photoPlaceholder: {
    width: 72, height: 72, borderRadius: 8,
    backgroundColor: '#f0f0f0', alignItems: 'center', justifyContent: 'center',
  },
  info: { flex: 1 },
  name: { fontSize: 16, fontWeight: '700', color: '#0F1F3D', marginBottom: 2 },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 2, marginBottom: 4 },
  location: { fontSize: 12, color: '#666', flex: 1 },
  desc: { fontSize: 13, color: '#444', marginBottom: 4 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 2 },
  moreTags: { fontSize: 11, color: '#888', marginLeft: 4, alignSelf: 'center' },
});
