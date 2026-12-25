import React, { useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';

interface Props {
  onScan: (data: string) => void;
  onClose: () => void;
}

export function QRScanner({ onScan, onClose }: Props): JSX.Element {
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [scanned, setScanned] = useState(false);

  if (!permission?.granted) {
    return (
      <View style={styles.permContainer}>
        <MaterialCommunityIcons name="camera-off" size={48} color="#666" />
        <Text style={styles.permText}>Camera permission required</Text>
        <TouchableOpacity style={styles.permBtn} onPress={requestPermission}>
          <Text style={{ color: '#fff', fontWeight: '600' }}>Grant Permission</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onClose} style={{ marginTop: 12 }}>
          <Text style={{ color: '#F5A623' }}>Cancel</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={
          scanned
            ? undefined
            : ({ data }) => {
                setScanned(true);
                onScan(data);
              }
        }
      />
      <View style={styles.overlay}>
        <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
          <MaterialCommunityIcons name="close" size={28} color="#fff" />
        </TouchableOpacity>
        <View style={styles.reticleContainer}>
          <View style={styles.reticle}>
            <View style={[styles.corner, styles.tl]} />
            <View style={[styles.corner, styles.tr]} />
            <View style={[styles.corner, styles.bl]} />
            <View style={[styles.corner, styles.br]} />
          </View>
          <Text style={styles.hint}>Point at a StashTag QR code</Text>
        </View>
        <TouchableOpacity style={styles.torchBtn} onPress={() => setTorch((v) => !v)}>
          <MaterialCommunityIcons
            name={torch ? 'flashlight-off' : 'flashlight'}
            size={28}
            color={torch ? '#F5A623' : '#fff'}
          />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const CORNER = 24;
const BORDER = 3;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  overlay: { flex: 1, justifyContent: 'space-between', padding: 24 },
  closeBtn: { alignSelf: 'flex-end', padding: 8 },
  torchBtn: { alignSelf: 'center', padding: 8, marginBottom: 24 },
  reticleContainer: { alignItems: 'center' },
  reticle: {
    width: 220,
    height: 220,
    position: 'relative',
  },
  hint: { color: '#fff', marginTop: 16, fontSize: 14, opacity: 0.9, textAlign: 'center' },
  corner: { position: 'absolute', width: CORNER, height: CORNER, borderColor: '#F5A623' },
  tl: { top: 0, left: 0, borderTopWidth: BORDER, borderLeftWidth: BORDER },
  tr: { top: 0, right: 0, borderTopWidth: BORDER, borderRightWidth: BORDER },
  bl: { bottom: 0, left: 0, borderBottomWidth: BORDER, borderLeftWidth: BORDER },
  br: { bottom: 0, right: 0, borderBottomWidth: BORDER, borderRightWidth: BORDER },
  permContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
  permText: { textAlign: 'center', color: '#444', marginVertical: 8 },
  permBtn: {
    backgroundColor: '#0F1F3D',
    paddingVertical: 12, paddingHorizontal: 24,
    borderRadius: 8,
  },
});
