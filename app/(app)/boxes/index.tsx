import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { FAB, Searchbar, Text } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StashTagHeader } from '../../../src/components/ui/StashTagHeader';
import { OfflineBanner } from '../../../src/components/ui/OfflineBanner';
import { BoxCard } from '../../../src/components/ui/BoxCard';
import { useHousehold } from '../../../src/contexts/HouseholdContext';
import { supabase } from '../../../src/lib/supabase';
import { getBoxes, saveBoxes } from '../../../src/lib/storage';
import { Box } from '../../../src/types';

export default function Boxes(): JSX.Element {
  const router = useRouter();
  const { currentHousehold } = useHousehold();
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);

  const fetchBoxes = useCallback(async () => {
    if (!currentHousehold) return;
    setLoading(true);
    const cached = await getBoxes(currentHousehold.id);
    if (cached) setBoxes(cached);
    try {
      const { data, error } = await supabase
        .from('boxes')
        .select('*')
        .eq('household_id', currentHousehold.id)
        .eq('is_archived', false)
        .order('name');
      if (!error && data) {
        setBoxes(data as Box[]);
        await saveBoxes(currentHousehold.id, data as Box[]);
      }
    } finally {
      setLoading(false);
    }
  }, [currentHousehold]);

  useEffect(() => { fetchBoxes(); }, [fetchBoxes]);

  const filtered = boxes.filter((b) => {
    if (!query) return true;
    const q = query.toLowerCase();
    return b.name.toLowerCase().includes(q)
      || (b.description ?? '').toLowerCase().includes(q)
      || (b.location ?? '').toLowerCase().includes(q)
      || b.tags.some((t) => t.toLowerCase().includes(q));
  });

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <StashTagHeader title="Boxes" />
      <OfflineBanner />
      <Searchbar
        placeholder="Filter boxes..."
        value={query}
        onChangeText={setQuery}
        style={styles.search}
        inputStyle={{ fontSize: 14 }}
      />
      <FlatList
        data={filtered}
        keyExtractor={(b) => b.id}
        renderItem={({ item }) => (
          <BoxCard box={item} onPress={() => router.push(`/(app)/boxes/${item.id}`)} />
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            {!loading && <Text style={styles.emptyText}>{query ? 'No boxes match your search.' : 'No boxes yet.'}</Text>}
          </View>
        }
        contentContainerStyle={{ paddingBottom: 100 }}
        onRefresh={fetchBoxes}
        refreshing={loading}
      />
      <FAB
        icon="plus"
        style={styles.fab}
        onPress={() => router.push('/(app)/boxes/create')}
        color="#fff"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f8f8f8' },
  search: { margin: 12, borderRadius: 10 },
  empty: { alignItems: 'center', paddingTop: 60 },
  emptyText: { color: '#aaa', fontSize: 15, textAlign: 'center' },
  fab: { position: 'absolute', bottom: 24, right: 24, backgroundColor: '#0F1F3D' },
});
