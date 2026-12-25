import React, { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Searchbar, Text } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StashTagHeader } from '../../../src/components/ui/StashTagHeader';
import { BoxCard } from '../../../src/components/ui/BoxCard';
import { useHousehold } from '../../../src/contexts/HouseholdContext';
import { supabase } from '../../../src/lib/supabase';
import { Box } from '../../../src/types';

export default function Search(): JSX.Element {
  const router = useRouter();
  const { currentHousehold } = useHousehold();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Box[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  const handleSearch = async (q: string) => {
    setQuery(q);
    if (!q.trim() || !currentHousehold) { setResults([]); setSearched(false); return; }
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('boxes')
        .select('*')
        .eq('household_id', currentHousehold.id)
        .eq('is_archived', false)
        .or(`name.ilike.%${q}%,description.ilike.%${q}%,location.ilike.%${q}%`);
      if (!error && data) {
        const all = data as Box[];
        const tagMatches = all.filter((b) => b.tags.some((t) => t.toLowerCase().includes(q.toLowerCase())));
        const unique = [...new Map([...all, ...tagMatches].map((b) => [b.id, b])).values()];
        setResults(unique);
      }
    } finally {
      setLoading(false);
      setSearched(true);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <StashTagHeader title="Search" />
      <Searchbar
        placeholder="Search boxes, tags, locations..."
        value={query}
        onChangeText={handleSearch}
        style={styles.search}
        inputStyle={{ fontSize: 14 }}
        autoFocus
      />
      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color="#0F1F3D" />
      ) : (
        <FlatList
          data={results}
          keyExtractor={(b) => b.id}
          renderItem={({ item }) => (
            <BoxCard box={item} onPress={() => router.push(`/(app)/boxes/${item.id}`)} />
          )}
          ListEmptyComponent={
            searched ? (
              <View style={styles.empty}>
                <Text style={styles.emptyText}>No results for "{query}"</Text>
              </View>
            ) : null
          }
          contentContainerStyle={{ paddingBottom: 40 }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f8f8f8' },
  search: { margin: 12, borderRadius: 10 },
  empty: { alignItems: 'center', paddingTop: 60 },
  emptyText: { color: '#aaa', fontSize: 15, textAlign: 'center' },
});
