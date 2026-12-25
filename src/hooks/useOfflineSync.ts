import { useEffect, useRef } from 'react';
import { useNetworkStatus } from './useNetworkStatus';
import { getSyncQueue, saveSyncQueue } from '../lib/storage';
import { supabase } from '../lib/supabase';
import { Box, SyncQueueItem } from '../types';

const MAX_RETRIES = 3;

async function processItem(item: SyncQueueItem): Promise<boolean> {
  try {
    if (item.entity === 'box') {
      if (item.operation === 'create') {
        const box = item.payload as Box;
        const { error } = await supabase.from('boxes').insert({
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
        if (error) throw error;
      } else if (item.operation === 'update') {
        const box = item.payload as Box;
        const { error } = await supabase
          .from('boxes')
          .update({ name: box.name, description: box.description, location: box.location, photo_url: box.photo_url, tags: box.tags })
          .eq('id', box.id);
        if (error) throw error;
      } else if (item.operation === 'delete') {
        const { id } = item.payload as { id: string };
        const { error } = await supabase.from('boxes').delete().eq('id', id);
        if (error) throw error;
      }
    }
    return true;
  } catch (e) {
    console.error('[offlineSync] processItem failed', item.id, e);
    return false;
  }
}

export function useOfflineSync(): void {
  const { isOnline } = useNetworkStatus();
  const wasOffline = useRef(false);
  const isSyncing = useRef(false);

  useEffect(() => {
    if (!isOnline) {
      wasOffline.current = true;
      return;
    }
    if (!wasOffline.current) return;
    wasOffline.current = false;
    if (isSyncing.current) return;

    const run = async () => {
      isSyncing.current = true;
      try {
        const queue = await getSyncQueue();
        if (queue.length === 0) return;
        const remaining: SyncQueueItem[] = [];
        for (const item of queue) {
          const ok = await processItem(item);
          if (!ok) {
            const updated = { ...item, retries: item.retries + 1 };
            if (updated.retries < MAX_RETRIES) remaining.push(updated);
          }
        }
        await saveSyncQueue(remaining);
      } finally {
        isSyncing.current = false;
      }
    };

    run();
  }, [isOnline]);
}
