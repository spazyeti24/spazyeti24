import AsyncStorage from '@react-native-async-storage/async-storage';
import { Box, Household, SyncQueueItem } from '../types';

const KEYS = {
  boxes: (hid: string) => `@stashtag:boxes:${hid}`,
  syncQueue: '@stashtag:syncQueue',
  currentHousehold: '@stashtag:currentHousehold',
};

export async function saveBoxes(householdId: string, boxes: Box[]): Promise<void> {
  try {
    await AsyncStorage.setItem(KEYS.boxes(householdId), JSON.stringify(boxes));
  } catch (e) {
    console.error('[storage] saveBoxes', e);
  }
}

export async function getBoxes(householdId: string): Promise<Box[] | null> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.boxes(householdId));
    return raw ? (JSON.parse(raw) as Box[]) : null;
  } catch (e) {
    console.error('[storage] getBoxes', e);
    return null;
  }
}

export async function saveSyncQueue(items: SyncQueueItem[]): Promise<void> {
  try {
    await AsyncStorage.setItem(KEYS.syncQueue, JSON.stringify(items));
  } catch (e) {
    console.error('[storage] saveSyncQueue', e);
  }
}

export async function getSyncQueue(): Promise<SyncQueueItem[]> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.syncQueue);
    return raw ? (JSON.parse(raw) as SyncQueueItem[]) : [];
  } catch (e) {
    console.error('[storage] getSyncQueue', e);
    return [];
  }
}

export async function enqueueSyncItem(item: SyncQueueItem): Promise<void> {
  const queue = await getSyncQueue();
  queue.push(item);
  await saveSyncQueue(queue);
}

export async function saveCurrentHousehold(h: Household): Promise<void> {
  try {
    await AsyncStorage.setItem(KEYS.currentHousehold, JSON.stringify(h));
  } catch (e) {
    console.error('[storage] saveCurrentHousehold', e);
  }
}

export async function getCurrentHousehold(): Promise<Household | null> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.currentHousehold);
    return raw ? (JSON.parse(raw) as Household) : null;
  } catch (e) {
    console.error('[storage] getCurrentHousehold', e);
    return null;
  }
}
