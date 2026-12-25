import React, { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Button, IconButton, Text } from 'react-native-paper';
import { useLocalSearchParams, useRouter } from 'expo-router';
import QRCode from 'react-native-qrcode-svg';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import Toast from 'react-native-toast-message';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../../../../src/lib/supabase';
import { Box } from '../../../../src/types';

export default function BoxQR(): JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [box, setBox] = useState<Box | null>(null);
  const svgRef = useRef<{ toDataURL: (cb: (data: string) => void) => void } | null>(null);

  useEffect(() => {
    if (!id) return;
    supabase.from('boxes').select('*').eq('id', id).single().then(({ data }) => {
      if (data) setBox(data as Box);
    });
  }, [id]);

  const getBase64 = (): Promise<string> =>
    new Promise((resolve, reject) => {
      if (!svgRef.current) { reject(new Error('QR not ready')); return; }
      svgRef.current.toDataURL((data) => resolve(data));
    });

  const buildHtml = (base64: string, boxName: string) => `
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<style>
  body { margin: 0; display: flex; align-items: center; justify-content: center; min-height: 100vh; background: #fff; }
  .label { width: 2in; text-align: center; padding: 8px; border: 1px solid #ddd; border-radius: 6px; }
  img { width: 1.6in; height: 1.6in; }
  h2 { font-size: 11pt; font-family: Arial, sans-serif; margin: 4px 0 0; word-break: break-word; color: #0F1F3D; }
</style>
</head>
<body>
  <div class="label">
    <img src="data:image/png;base64,${base64}" />
    <h2>${boxName}</h2>
  </div>
</body>
</html>`;

  const handlePrint = async () => {
    if (!box) return;
    try {
      const b64 = await getBase64();
      await Print.printAsync({ html: buildHtml(b64, box.name) });
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Print failed' });
    }
  };

  const handleShare = async () => {
    if (!box) return;
    try {
      const b64 = await getBase64();
      const { uri } = await Print.printToFileAsync({ html: buildHtml(b64, box.name) });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `Share QR for ${box.name}` });
      }
    } catch (e) {
      Toast.show({ type: 'error', text1: 'Share failed' });
    }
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

  const qrValue = box.qr_code ?? `stashtag://box/${box.id}`;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <IconButton icon="arrow-left" onPress={() => router.back()} iconColor="#fff" />
        <Text style={styles.headerTitle}>QR Code</Text>
        <View style={{ width: 48 }} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.boxName}>{box.name}</Text>
        <View style={styles.qrContainer}>
          <QRCode
            value={qrValue}
            size={200}
            color="#0F1F3D"
            backgroundColor="#ffffff"
            getRef={(ref) => { svgRef.current = ref as typeof svgRef.current; }}
          />
        </View>
        <Text style={styles.hint}>Scan with the StashTag app to open this box</Text>
        <Button
          mode="contained"
          icon="printer"
          onPress={handlePrint}
          style={styles.btn}
          buttonColor="#0F1F3D"
        >
          Print Label
        </Button>
        {Platform.OS !== 'web' ? (
          <Button
            mode="outlined"
            icon="share-variant"
            onPress={handleShare}
            style={styles.btn}
            textColor="#0F1F3D"
          >
            Share PDF
          </Button>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#fff' },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0F1F3D', paddingRight: 8 },
  headerTitle: { flex: 1, color: '#fff', fontSize: 18, fontWeight: '700', textAlign: 'center' },
  content: { alignItems: 'center', padding: 24, gap: 16 },
  boxName: { fontSize: 20, fontWeight: '700', color: '#0F1F3D', textAlign: 'center' },
  qrContainer: {
    padding: 20, backgroundColor: '#fff', borderRadius: 16,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1, shadowRadius: 8, elevation: 4,
  },
  hint: { fontSize: 13, color: '#888', textAlign: 'center' },
  btn: { width: '100%', borderRadius: 10 },
});
