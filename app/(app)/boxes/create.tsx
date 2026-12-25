import React, { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Button, HelperText, IconButton, Text, TextInput } from 'react-native-paper';
import { useRouter } from 'expo-router';
import Toast from 'react-native-toast-message';
import * as ImagePicker from 'expo-image-picker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../../../src/lib/supabase';
import { saveBoxes, getBoxes, enqueueSyncItem } from '../../../src/lib/storage';
import { useHousehold } from '../../../src/contexts/HouseholdContext';
import { useAuth } from '../../../src/contexts/AuthContext';
import { useNetworkStatus } from '../../../src/hooks/useNetworkStatus';
import { TagChip } from '../../../src/components/ui/TagChip';
import { Box } from '../../../src/types';

function uuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export default function CreateBox(): JSX.Element {
  const router = useRouter();
  const { currentHousehold } = useHousehold();
  const { user } = useAuth();
  const { isOnline } = useNetworkStatus();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const addTag = () => {
    const t = tagInput.trim();
    if (t && !tags.includes(t)) setTags([...tags, t]);
    setTagInput('');
  };

  const pickPhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.7,
    });
    if (!result.canceled) setPhotoUri(result.assets[0].uri);
  };

  const handleCreate = async () => {
    setError('');
    if (!name.trim()) { setError('Box name is required'); return; }
    if (!currentHousehold || !user) { setError('No household selected'); return; }
    setLoading(true);

    try {
      let photoUrl: string | null = null;

      if (photoUri && isOnline) {
        const filename = `${currentHousehold.id}/${uuid()}.jpg`;
        const response = await fetch(photoUri);
        const blob = await response.blob();
        const { data: upData, error: upErr } = await supabase.storage
          .from('box-photos')
          .upload(filename, blob, { contentType: 'image/jpeg', upsert: false });
        if (upErr) console.warn('[create] photo upload failed', upErr);
        else {
          const { data: { publicUrl } } = supabase.storage.from('box-photos').getPublicUrl(upData.path);
          photoUrl = publicUrl;
        }
      }

      const id = uuid();
      const qrCode = `stashtag://box/${id}`;
      const now = new Date().toISOString();
      const box: Box = {
        id,
        household_id: currentHousehold.id,
        created_by: user.id,
        name: name.trim(),
        description: description.trim() || null,
        location: location.trim() || null,
        photo_url: photoUrl,
        qr_code: qrCode,
        tags,
        is_archived: false,
        created_at: now,
        updated_at: now,
      };

      if (isOnline) {
        const { error: dbErr } = await supabase.from('boxes').insert({
          id: box.id,
          household_id: box.household_id,
          created_by: box.created_by,
          name: box.name,
          description: box.description,
          location: box.location,
          photo_url: box.photo_url,
          qr_code: box.qr_code,
          tags: box.tags,
          is_archived: box.is_archived,
        });
        if (dbErr) throw dbErr;
      } else {
        await enqueueSyncItem({ id: uuid(), operation: 'create', entity: 'box', payload: box, created_at: now, retries: 0 });
      }

      const cached = (await getBoxes(currentHousehold.id)) ?? [];
      await saveBoxes(currentHousehold.id, [box, ...cached]);

      Toast.show({ type: 'success', text1: 'Box created!' });
      router.replace(`/(app)/boxes/${id}`);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to create box';
      setError(msg);
      Toast.show({ type: 'error', text1: 'Error', text2: msg });
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <IconButton icon="arrow-left" onPress={() => router.back()} iconColor="#fff" />
        <Text style={styles.headerTitle}>New Box</Text>
        <View style={{ width: 48 }} />
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
          <TouchableOpacity style={styles.photoBtn} onPress={pickPhoto}>
            {photoUri ? (
              <Image source={{ uri: photoUri }} style={styles.photo} />
            ) : (
              <View style={styles.photoPlaceholder}>
                <Text style={{ color: '#666' }}>Add Photo</Text>
              </View>
            )}
          </TouchableOpacity>
          <TextInput label="Box Name *" value={name} onChangeText={setName} mode="outlined" style={styles.input} />
          <TextInput label="Description" value={description} onChangeText={setDescription} mode="outlined" multiline numberOfLines={3} style={styles.input} />
          <TextInput label="Location (e.g. Garage Shelf 2)" value={location} onChangeText={setLocation} mode="outlined" style={styles.input} />
          <View style={styles.tagRow}>
            <TextInput
              label="Add tag"
              value={tagInput}
              onChangeText={setTagInput}
              onSubmitEditing={addTag}
              mode="outlined"
              style={[styles.input, { flex: 1 }]}
            />
            <Button onPress={addTag} textColor="#0F1F3D">Add</Button>
          </View>
          <View style={styles.tags}>
            {tags.map((t) => (
              <TagChip key={t} label={t} onRemove={() => setTags(tags.filter((x) => x !== t))} />
            ))}
          </View>
          {error ? <HelperText type="error">{error}</HelperText> : null}
          <Button
            mode="contained"
            onPress={handleCreate}
            loading={loading}
            disabled={loading}
            style={styles.saveBtn}
            buttonColor="#0F1F3D"
          >
            Create Box
          </Button>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#fff' },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0F1F3D', paddingRight: 8 },
  headerTitle: { flex: 1, color: '#fff', fontSize: 18, fontWeight: '700', textAlign: 'center' },
  form: { padding: 16, gap: 12 },
  photoBtn: { alignSelf: 'center' },
  photo: { width: 120, height: 120, borderRadius: 10 },
  photoPlaceholder: {
    width: 120, height: 120, borderRadius: 10, borderWidth: 2, borderColor: '#ddd',
    borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center',
  },
  input: { backgroundColor: '#fff' },
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tags: { flexDirection: 'row', flexWrap: 'wrap' },
  saveBtn: { marginTop: 8, borderRadius: 8 },
});
