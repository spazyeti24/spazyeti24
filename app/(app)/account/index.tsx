import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Avatar, Button, Divider, List, Text, TextInput } from 'react-native-paper';
import Toast from 'react-native-toast-message';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { StashTagHeader } from '../../../src/components/ui/StashTagHeader';
import { useAuth } from '../../../src/contexts/AuthContext';

export default function Account(): JSX.Element {
  const router = useRouter();
  const { user, profile, signOut, updateProfile } = useAuth();
  const [editing, setEditing] = useState(false);
  const [newName, setNewName] = useState(profile?.full_name ?? '');
  const [loading, setLoading] = useState(false);

  const handleSave = async () => {
    if (!newName.trim()) return;
    setLoading(true);
    try {
      await updateProfile({ full_name: newName.trim() });
      Toast.show({ type: 'success', text1: 'Profile updated!' });
      setEditing(false);
    } catch {
      Toast.show({ type: 'error', text1: 'Failed to update profile' });
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut();
      router.replace('/(auth)/onboarding');
    } catch {
      Toast.show({ type: 'error', text1: 'Sign out failed' });
    }
  };

  const initials = (profile?.full_name ?? user?.email ?? '?').slice(0, 2).toUpperCase();

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <StashTagHeader title="Account" />
      <View style={styles.avatarSection}>
        <Avatar.Text size={72} label={initials} style={{ backgroundColor: '#0F1F3D' }} />
        {editing ? (
          <View style={styles.editRow}>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              mode="outlined"
              style={{ flex: 1 }}
              dense
            />
            <Button onPress={handleSave} loading={loading} disabled={loading} textColor="#0F1F3D">Save</Button>
            <Button onPress={() => setEditing(false)} textColor="#888">Cancel</Button>
          </View>
        ) : (
          <View style={styles.nameRow}>
            <Text style={styles.name}>{profile?.full_name ?? 'No name set'}</Text>
            <Button compact icon="pencil" onPress={() => { setNewName(profile?.full_name ?? ''); setEditing(true); }} textColor="#0F1F3D">Edit</Button>
          </View>
        )}
        <Text style={styles.email}>{user?.email}</Text>
      </View>
      <Divider />
      <List.Item
        title="Sign Out"
        left={(props) => <List.Icon {...props} icon="logout" color="red" />}
        onPress={handleSignOut}
        titleStyle={{ color: 'red' }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f8f8f8' },
  avatarSection: { alignItems: 'center', padding: 24, gap: 8, backgroundColor: '#fff' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  editRow: { flexDirection: 'row', alignItems: 'center', gap: 4, width: '100%' },
  name: { fontSize: 18, fontWeight: '700', color: '#0F1F3D' },
  email: { fontSize: 14, color: '#888' },
});
