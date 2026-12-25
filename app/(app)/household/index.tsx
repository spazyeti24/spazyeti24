import React, { useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { Avatar, Button, Divider, FAB, List, Modal, Portal, RadioButton, Text, TextInput } from 'react-native-paper';
import Toast from 'react-native-toast-message';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StashTagHeader } from '../../../src/components/ui/StashTagHeader';
import { useHousehold } from '../../../src/contexts/HouseholdContext';
import { UserRole } from '../../../src/types';

export default function Household(): JSX.Element {
  const { currentHousehold, members, userRole, inviteMember, removeMember, createHousehold } = useHousehold();
  const [inviteVisible, setInviteVisible] = useState(false);
  const [createVisible, setCreateVisible] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('viewer');
  const [newHouseholdName, setNewHouseholdName] = useState('');
  const [loading, setLoading] = useState(false);
  const canManage = userRole === 'head';

  const handleInvite = async () => {
    if (!inviteEmail.trim()) return;
    setLoading(true);
    try {
      await inviteMember(inviteEmail.trim(), inviteRole);
      Toast.show({ type: 'success', text1: 'Invitation sent!' });
      setInviteEmail('');
      setInviteVisible(false);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to invite';
      Toast.show({ type: 'error', text1: msg });
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async () => {
    if (!newHouseholdName.trim()) return;
    setLoading(true);
    try {
      await createHousehold(newHouseholdName.trim());
      Toast.show({ type: 'success', text1: 'Household created!' });
      setNewHouseholdName('');
      setCreateVisible(false);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to create';
      Toast.show({ type: 'error', text1: msg });
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <StashTagHeader title={currentHousehold?.name ?? 'Household'} />
      <FlatList
        data={members}
        keyExtractor={(m) => m.id}
        ListHeaderComponent={
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Members ({members.length})</Text>
          </View>
        }
        renderItem={({ item }) => (
          <List.Item
            title={item.profile?.full_name ?? item.invited_email ?? 'Unknown'}
            description={`${item.role} · ${item.status}`}
            left={(props) => (
              <Avatar.Text
                {...props}
                size={40}
                label={(item.profile?.full_name ?? item.invited_email ?? '?').slice(0, 2).toUpperCase()}
                style={{ backgroundColor: '#0F1F3D' }}
              />
            )}
            right={
              canManage && item.status !== 'removed'
                ? (props) => (
                    <Button
                      {...props}
                      compact
                      textColor="red"
                      onPress={() => removeMember(item.id)}
                    >
                      Remove
                    </Button>
                  )
                : undefined
            }
          />
        )}
        ItemSeparatorComponent={() => <Divider />}
        contentContainerStyle={{ paddingBottom: 100 }}
      />
      {canManage ? (
        <FAB
          icon="account-plus"
          style={styles.fab}
          onPress={() => setInviteVisible(true)}
          color="#fff"
        />
      ) : null}
      <Portal>
        <Modal visible={inviteVisible} onDismiss={() => setInviteVisible(false)} contentContainerStyle={styles.modal}>
          <Text style={styles.modalTitle}>Invite Member</Text>
          <TextInput
            label="Email address"
            value={inviteEmail}
            onChangeText={setInviteEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            mode="outlined"
            style={{ marginBottom: 12 }}
          />
          <Text style={styles.roleLabel}>Role</Text>
          <RadioButton.Group onValueChange={(v) => setInviteRole(v as UserRole)} value={inviteRole}>
            <RadioButton.Item label="Editor (can add/edit boxes)" value="editor" />
            <RadioButton.Item label="Viewer (read only)" value="viewer" />
          </RadioButton.Group>
          <Button mode="contained" onPress={handleInvite} loading={loading} disabled={loading} buttonColor="#0F1F3D" style={{ marginTop: 8 }}>
            Send Invite
          </Button>
        </Modal>
        <Modal visible={createVisible} onDismiss={() => setCreateVisible(false)} contentContainerStyle={styles.modal}>
          <Text style={styles.modalTitle}>New Household</Text>
          <TextInput
            label="Household name"
            value={newHouseholdName}
            onChangeText={setNewHouseholdName}
            mode="outlined"
            style={{ marginBottom: 12 }}
          />
          <Button mode="contained" onPress={handleCreate} loading={loading} disabled={loading} buttonColor="#0F1F3D">
            Create
          </Button>
        </Modal>
      </Portal>
      <Button
        mode="text"
        icon="plus"
        onPress={() => setCreateVisible(true)}
        textColor="#0F1F3D"
        style={{ position: 'absolute', bottom: 80, alignSelf: 'center' }}
      >
        New Household
      </Button>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f8f8f8' },
  sectionHeader: { padding: 16, paddingBottom: 4 },
  sectionTitle: { fontSize: 12, fontWeight: '700', color: '#888', textTransform: 'uppercase' },
  fab: { position: 'absolute', bottom: 24, right: 24, backgroundColor: '#0F1F3D' },
  modal: { backgroundColor: '#fff', margin: 24, padding: 20, borderRadius: 12 },
  modalTitle: { fontSize: 18, fontWeight: '700', marginBottom: 16, color: '#0F1F3D' },
  roleLabel: { fontSize: 13, color: '#666', marginBottom: 4 },
});
