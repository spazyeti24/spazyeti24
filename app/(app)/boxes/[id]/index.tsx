import React, { useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, Divider, IconButton, Menu, Text } from 'react-native-paper';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Toast from 'react-native-toast-message';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../../../../src/lib/supabase';
import { useHousehold } from '../../../../src/contexts/HouseholdContext';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Box } from '../../../../src/types';
import { TagChip } from '../../../../src/components/ui/TagChip';

export default function BoxDetail(): JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { userRole } = useHousehold();
  const [box, setBox] = useState<Box | null>(null);
  const [menuVisible, setMenuVisible] = useState(false);
  const canEdit = userRole === 'head' || userRole === 'editor';
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    if (!id) return;
    supabase.from('boxes').select('*').eq('id', id).single().then(({ data }) => {
      if (mounted.current && data) setBox(data as Box);
    });
    return () => { mounted.current = false; };
  }, [id]);

  const handleArchive = async () => {
    if (!box) return;
    setMenuVisible(false);
    const { error } = await supabase.from('boxes').update({ is_archived: true }).eq('id', box.id);
    if (error) { Toast.show({ type: 'error', text1: 'Failed to archive' }); return; }
    Toast.show({ type: 'success', text1: 'Box archived' });
    router.back();
  };

  if (!box) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.header}>
          <IconButton icon="arrow-left" onPress={() => router.back()} iconColor="#fff" />
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text>Loading...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <IconButton icon="arrow-left" onPress={() => router.back()} iconColor="#fff" />
        <Text style={styles.headerTitle} numberOfLines={1}>{box.name}</Text>
        {canEdit ? (
          <Menu
            visible={menuVisible}
            onDismiss={() => setMenuVisible(false)}
            anchor={
              <IconButton icon="dots-vertical" iconColor="#fff" onPress={() => setMenuVisible(true)} />
            }
          >
            <Menu.Item leadingIcon="archive-outline" title="Archive Box" onPress={handleArchive} />
          </Menu>
        ) : <View style={{ width: 48 }} />}
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {box.photo_url ? (
          <Image source={{ uri: box.photo_url }} style={styles.photo} />
        ) : null}
        <Text style={styles.name}>{box.name}</Text>
        {box.location ? (
          <View style={styles.row}>
            <MaterialCommunityIcons name="map-marker-outline" size={16} color="#666" />
            <Text style={styles.meta}>{box.location}</Text>
          </View>
        ) : null}
        {box.description ? (
          <Text style={styles.desc}>{box.description}</Text>
        ) : null}
        <Divider style={{ marginVertical: 12 }} />
        {box.tags.length > 0 ? (
          <View>
            <Text style={styles.sectionLabel}>Tags</Text>
            <View style={styles.tags}>
              {box.tags.map((t) => <TagChip key={t} label={t} />)}
            </View>
            <Divider style={{ marginVertical: 12 }} />
          </View>
        ) : null}
        <Button
          mode="contained"
          icon="qrcode"
          onPress={() => router.push(`/(app)/boxes/${box.id}/qr`)}
          buttonColor="#F5A623"
          textColor="#0F1F3D"
          style={styles.qrBtn}
        >
          View / Print QR Code
        </Button>
        <Text style={styles.qrHint}>QR code: {box.qr_code}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#fff' },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0F1F3D', paddingRight: 8 },
  headerTitle: { flex: 1, color: '#fff', fontSize: 18, fontWeight: '700' },
  content: { padding: 16, gap: 8 },
  photo: { width: '100%', height: 200, borderRadius: 12, marginBottom: 8 },
  name: { fontSize: 24, fontWeight: '800', color: '#0F1F3D' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  meta: { fontSize: 14, color: '#666' },
  desc: { fontSize: 15, color: '#444', lineHeight: 22 },
  sectionLabel: { fontSize: 12, fontWeight: '700', color: '#888', textTransform: 'uppercase', marginBottom: 6 },
  tags: { flexDirection: 'row', flexWrap: 'wrap' },
  qrBtn: { borderRadius: 10, marginTop: 4 },
  qrHint: { fontSize: 11, color: '#ccc', marginTop: 4, textAlign: 'center' },
});
