import React, { useEffect, useState } from 'react';
import { FlatList, Modal, StyleSheet, View } from 'react-native';
import { FAB, Text } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StashTagHeader } from '../../../src/components/ui/StashTagHeader';
import { HouseholdSwitcher } from '../../../src/components/ui/HouseholdSwitcher';
import { OfflineBanner } from '../../../src/components/ui/OfflineBanner';
import { BoxCard } from '../../../src/components/ui/BoxCard';
import { QRScanner } from '../../../src/components/QRScanner';
import { useHousehold } from '../../../src/contexts/HouseholdContext';
import { supabase } from '../../../src/lib/supabase';
import { getBoxes, saveBoxes } from '../../../src/lib/storage';
import { Box } from '../../../src/types';

export default function Home(): JSX.Element {
  const router = useRouter();
  const { currentHousehold } = useHousehold();
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [scanning, setScanning] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!currentHousehold) return;
    const load = async () => {
      setLoading(true);
      const cached = await getBoxes(currentHousehold.id);
      if (cached) setBoxes(cached);
      try {
        const { data, error } = await supabase
          .from('boxes')
          .select('*')
          .eq('household_id', currentHousehold.id)
          .eq('is_archived', false)
          .order('updated_at', { ascending: false })
          .limit(10);
        if (!error && data) {
          setBoxes(data as Box[]);
          await saveBoxes(currentHousehold.id, data as Box[]);
        }
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [currentHousehold]);

  const handleScan = (data: string) => {
    setScanning(false);
    const boxId = data.replace('stashtag://box/', '');
    router.push(`/(app)/boxes/${boxId}`);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <StashTagHeader
        title="StashTag"
        right={<HouseholdSwitcher />}
      />
      <OfflineBanner />
      <FlatList
        data={boxes}
        keyExtractor={(b) => b.id}
        renderItem={({ item }) => (
          <BoxCard box={item} onPress={() => router.push(`/(app)/boxes/${item.id}`)} />
        )}
        ListHeaderComponent={
          <Text style={styles.sectionTitle}>Recent Boxes</Text>
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            {!loading && <Text style={styles.emptyText}>No boxes yet. Create one to get started!</Text>}
          </View>
        }
        contentContainerStyle={{ paddingBottom: 100 }}
      />
      <FAB
        icon="qrcode-scan"
        style={styles.scanFab}
        onPress={() => setScanning(true)}
        label="Scan"
        color="#0F1F3D"
        customSize={52}
      />
      <FAB
        icon="plus"
        style={styles.addFab}
        onPress={() => router.push('/(app)/boxes/create')}
        color="#fff"
        customSize={52}
      />
      <Modal visible={scanning} animationType="slide">
        <QRScanner onScan={handleScan} onClose={() => setScanning(false)} />
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f8f8f8' },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#888', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4, letterSpacing: 0.8, textTransform: 'uppercase' },
  empty: { alignItems: 'center', paddingTop: 60 },
  emptyText: { color: '#aaa', fontSize: 15, textAlign: 'center' },
  scanFab: { position: 'absolute', bottom: 24, right: 88, backgroundColor: '#F5A623' },
  addFab: { position: 'absolute', bottom: 24, right: 24, backgroundColor: '#0F1F3D' },
});
