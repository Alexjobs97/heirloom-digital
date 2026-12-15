import { useState, useEffect, useCallback, useRef } from "react";
import type { Ingredient } from "../types";
import { SUPABASE_URL, SUPABASE_ANON_KEY, SYNC_ENABLED, getSyncId } from "../lib/supabase";
import { canonicalFoodId, sameFood, normalizeFoodName } from "../lib/pantryMatching";

export type PantryUnit = "g" | "kg" | "ml" | "l" | "pz";
export type PantryLocation = "frigo" | "dispensa" | "freezer";

export interface PantryItem {
  id: string;
  name: string;
  canonicalId: string;
  quantity: number;
  unit: PantryUnit;
  location: PantryLocation;
  expiresAt?: string;
  updatedAt: string;
  deletedAt?: string;
  isStaple?: boolean;
}

const LOCAL_KEY = "heirloom_pantry_v1";
const REMOTE_SUFFIX = ":pantry-v1";
const BASE = SUPABASE_URL + "/rest/v1";
export const DEFAULT_STAPLES = [
  { id: "water", name: "Acqua" },
  { id: "salt", name: "Sale" },
  { id: "black_pepper", name: "Pepe nero" },
  { id: "sugar", name: "Zucchero" },
  { id: "flour", name: "Farina" },
] as const;

function uuid(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0;
        return (c === "x" ? r : (r & 3 | 8)).toString(16);
      });
}

export { normalizeFoodName };

function defaultStapleItems(): PantryItem[] {
  const now = new Date().toISOString();
  return DEFAULT_STAPLES.map(staple => ({
    id: `staple:${staple.id}`,
    name: staple.name,
    canonicalId: staple.id,
    quantity: 0,
    unit: "pz" as const,
    location: "dispensa" as const,
    updatedAt: now,
    isStaple: true,
  }));
}

function loadLocal(): PantryItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return defaultStapleItems();
    const parsed = JSON.parse(raw);
    const saved = Array.isArray(parsed) ? parsed as PantryItem[] : [];
    const savedIds = new Set(saved.map(item => item.id));
    return [...saved, ...defaultStapleItems().filter(item => !savedIds.has(item.id))];
  } catch {
    return defaultStapleItems();
  }
}

function saveLocal(items: PantryItem[]): void {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(items)); } catch {}
}

function mergeItems(local: PantryItem[], remote: PantryItem[]): PantryItem[] {
  const merged = new Map<string, PantryItem>();
  for (const item of [...remote, ...local]) {
    const previous = merged.get(item.id);
    const currentTime = new Date(item.updatedAt ?? 0).getTime();
    const previousTime = previous ? new Date(previous.updatedAt ?? 0).getTime() : -1;
    if (!previous || currentTime >= previousTime) merged.set(item.id, item);
  }
  return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name, "it"));
}

function headers(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
  };
}

async function fetchRemote(syncId: string): Promise<PantryItem[] | null> {
  if (!SYNC_ENABLED) return null;
  const remoteId = syncId + REMOTE_SUFFIX;
  const response = await fetch(
    `${BASE}/shopping_lists?sync_id=eq.${encodeURIComponent(remoteId)}&select=items,updated_at`,
    { headers: headers() }
  );
  if (!response.ok) throw new Error(`Lettura cloud non riuscita (${response.status})`);
  const rows = await response.json() as Array<{ items?: PantryItem[] }>;
  return Array.isArray(rows[0]?.items) ? rows[0].items! : (rows.length ? [] : null);
}

async function pushRemote(syncId: string, items: PantryItem[]): Promise<void> {
  if (!SYNC_ENABLED) return;
  const remoteId = syncId + REMOTE_SUFFIX;
  const response = await fetch(`${BASE}/shopping_lists`, {
    method: "POST",
    headers: { ...headers(), Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ sync_id: remoteId, items, updated_at: new Date().toISOString() }),
  });
  if (!response.ok) throw new Error(`Salvataggio cloud non riuscito (${response.status})`);
}

function asNumber(value: number | string): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", "."));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function ingredientMatch(item: PantryItem, ingredient: Ingredient): boolean {
  return sameFood(item.name, item.canonicalId, ingredient.displayName, ingredient.canonicalId);
}

export function usePantry() {
  const [syncId, setSyncId] = useState(getSyncId);
  const [items, setItems] = useState<PantryItem[]>(loadLocal);
  const [syncStatus, setSyncStatus] = useState<"local" | "syncing" | "synced" | "error">(
    SYNC_ENABLED ? "syncing" : "local"
  );
  const [lastSync, setLastSync] = useState<string | null>(() => {
    try { return localStorage.getItem("heirloom_pantry_last_sync"); } catch { return null; }
  });
  const [syncError, setSyncError] = useState<string | null>(null);
  const itemsRef = useRef(items);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  itemsRef.current = items;

  const replaceItems = useCallback((next: PantryItem[]) => {
    itemsRef.current = next;
    setItems(next);
    saveLocal(next);
  }, []);

  const refresh = useCallback(async () => {
    if (!SYNC_ENABLED) {
      setSyncStatus("local");
      return;
    }
    setSyncStatus("syncing");
    setSyncError(null);
    try {
      const remote = await fetchRemote(syncId);
      const merged = mergeItems(itemsRef.current, remote ?? []);
      replaceItems(merged);
      if (remote !== null || merged.length > 0) await pushRemote(syncId, merged);
      const now = new Date().toISOString();
      setLastSync(now);
      try { localStorage.setItem("heirloom_pantry_last_sync", now); } catch {}
      setSyncStatus("synced");
    } catch (error) {
      setSyncStatus("error");
      setSyncError(error instanceof Error ? error.message : "Errore di sincronizzazione");
    }
  }, [syncId, replaceItems]);

  useEffect(() => {
    const onSyncIdChange = () => setSyncId(getSyncId());
    window.addEventListener("heirloom-sync-id-change", onSyncIdChange);
    return () => window.removeEventListener("heirloom-sync-id-change", onSyncIdChange);
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 60000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      if (pushTimer.current) clearTimeout(pushTimer.current);
    };
  }, [refresh]);

  const persist = useCallback((next: PantryItem[]) => {
    replaceItems(next);
    if (!SYNC_ENABLED) return;
    if (pushTimer.current) clearTimeout(pushTimer.current);
    const snapshot = next;
    pushTimer.current = setTimeout(async () => {
      setSyncStatus("syncing");
      setSyncError(null);
      try {
        const remote = await fetchRemote(syncId);
        const merged = mergeItems(snapshot, remote ?? []);
        await pushRemote(syncId, merged);
        replaceItems(merged);
        const now = new Date().toISOString();
        setLastSync(now);
        try { localStorage.setItem("heirloom_pantry_last_sync", now); } catch {}
        setSyncStatus("synced");
      } catch (error) {
        setSyncStatus("error");
        setSyncError(error instanceof Error ? error.message : "Errore di sincronizzazione");
      }
    }, 900);
  }, [syncId, replaceItems]);

  const addItem = useCallback((input: {
    name: string; quantity: number; unit: PantryUnit;
    location: PantryLocation; expiresAt?: string;
  }) => {
    const name = input.name.trim();
    if (!name) return;
    const canonicalId = canonicalFoodId(name);
    const now = new Date().toISOString();
    const current = itemsRef.current;
    const existing = current.find(item =>
      !item.deletedAt && !item.isStaple &&
      canonicalFoodId(item.name, item.canonicalId) === canonicalId &&
      item.location === input.location &&
      item.unit === input.unit
    );
    let next: PantryItem[];
    if (existing) {
      next = current.map(item => item.id === existing.id ? {
        ...item,
        name,
        canonicalId,
        quantity: Math.max(0, item.quantity) + Math.max(0, input.quantity),
        expiresAt: input.expiresAt || item.expiresAt,
        updatedAt: now,
      } : item);
    } else {
      next = [...current, {
        id: uuid(),
        name,
        canonicalId,
        quantity: Math.max(0, input.quantity),
        unit: input.unit,
        location: input.location,
        expiresAt: input.expiresAt || undefined,
        updatedAt: now,
      }];
    }
    persist(next);
  }, [persist]);

  const setStaple = useCallback((canonicalId: string, enabled: boolean) => {
    const staple = DEFAULT_STAPLES.find(item => item.id === canonicalId);
    if (!staple) return;
    const id = `staple:${canonicalId}`;
    const now = new Date().toISOString();
    const current = itemsRef.current.filter(item => item.id !== id);
    const next = enabled ? [...current, {
      id,
      name: staple.name,
      canonicalId,
      quantity: 0,
      unit: "pz" as const,
      location: "dispensa" as const,
      updatedAt: now,
      isStaple: true,
    }] : [...current, {
      id,
      name: staple.name,
      canonicalId,
      quantity: 0,
      unit: "pz" as const,
      location: "dispensa" as const,
      updatedAt: now,
      deletedAt: now,
      isStaple: true,
    }];
    persist(next);
  }, [persist]);

  const adjustQuantity = useCallback((id: string, delta: number) => {
    const now = new Date().toISOString();
    persist(itemsRef.current.map(item => item.id === id && !item.deletedAt && !item.isStaple
      ? { ...item, quantity: Math.max(0, item.quantity + delta), updatedAt: now }
      : item
    ));
  }, [persist]);

  const setQuantity = useCallback((id: string, quantity: number) => {
    const now = new Date().toISOString();
    persist(itemsRef.current.map(item => item.id === id && !item.deletedAt && !item.isStaple
      ? { ...item, quantity: Math.max(0, quantity), updatedAt: now }
      : item
    ));
  }, [persist]);

  const removeItem = useCallback((id: string) => {
    const now = new Date().toISOString();
    persist(itemsRef.current.map(item => item.id === id
      ? { ...item, deletedAt: now, updatedAt: now }
      : item
    ));
  }, [persist]);

  const consumeIngredients = useCallback((ingredients: Ingredient[], servingsFactor = 1) => {
    const now = new Date().toISOString();
    let next = [...itemsRef.current];
    for (const ingredient of ingredients) {
      const amount = asNumber(ingredient.qty);
      if (amount === null || amount <= 0) continue;
      const canonical = canonicalFoodId(ingredient.displayName, ingredient.canonicalId);
      if (DEFAULT_STAPLES.some(staple => staple.id === canonical) &&
          next.some(item => item.isStaple && !item.deletedAt && item.canonicalId === canonical)) continue;

      let remaining = amount * servingsFactor;
      const candidates = next.filter(item =>
        !item.deletedAt && !item.isStaple && item.quantity > 0 && ingredientMatch(item, ingredient)
      );
      for (const candidate of candidates) {
        if (remaining <= 0) break;
        let factor = 1;
        if (ingredient.unit === "g" && candidate.unit === "kg") factor = 1000;
        else if (ingredient.unit === "ml" && candidate.unit === "l") factor = 1000;
        else if (ingredient.unit === "g" && candidate.unit !== "g" && candidate.unit !== "kg") continue;
        else if (ingredient.unit === "ml" && candidate.unit !== "ml" && candidate.unit !== "l") continue;
        else if (!ingredient.unit && candidate.unit !== "pz") continue;

        const available = candidate.quantity * factor;
        const consumed = Math.min(remaining, available);
        next = next.map(item => item.id === candidate.id
          ? { ...item, quantity: Math.max(0, item.quantity - consumed / factor), updatedAt: now }
          : item
        );
        remaining -= consumed;
      }
    }
    if (next.some((item, index) => item !== itemsRef.current[index])) persist(next);
  }, [persist]);

  const activeItems = items.filter(item => !item.deletedAt && !item.isStaple);
  const stapleItems = items.filter(item => item.isStaple && !item.deletedAt);
  const lowItems = activeItems.filter(item => item.quantity <= 0);
  const expiringItems = activeItems
    .filter(item => item.expiresAt && item.quantity > 0)
    .filter(item => {
      const days = (new Date(item.expiresAt!).getTime() - Date.now()) / 86400000;
      return days <= 5;
    })
    .sort((a, b) => (a.expiresAt ?? "").localeCompare(b.expiresAt ?? ""));

  return {
    items: activeItems,
    stapleItems,
    lowItems,
    expiringItems,
    syncStatus,
    syncError,
    lastSync,
    addItem,
    setStaple,
    adjustQuantity,
    setQuantity,
    removeItem,
    consumeIngredients,
    syncNow: refresh,
  };
}
