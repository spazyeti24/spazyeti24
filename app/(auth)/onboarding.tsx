import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function Onboarding(): JSX.Element {
  const router = useRouter();
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.container}>
        <MaterialCommunityIcons name="tag-multiple" size={80} color="#F5A623" />
        <Text style={styles.title}>StashTag</Text>
        <Text style={styles.subtitle}>Organize your storage with QR codes.{'\n'}Find anything, instantly.</Text>
        <Button
          mode="contained"
          onPress={() => router.push('/(auth)/signup')}
          style={styles.btn}
          contentStyle={styles.btnContent}
          buttonColor="#F5A623"
          textColor="#0F1F3D"
        >
          Get Started
        </Button>
        <Button
          mode="text"
          onPress={() => router.push('/(auth)/login')}
          textColor="#0F1F3D"
        >
          I already have an account
        </Button>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F1F3D' },
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 },
  title: { fontSize: 36, fontWeight: '800', color: '#fff', letterSpacing: 1 },
  subtitle: { fontSize: 16, color: 'rgba(255,255,255,0.8)', textAlign: 'center', lineHeight: 24 },
  btn: { width: '100%', borderRadius: 10 },
  btnContent: { paddingVertical: 6 },
});
