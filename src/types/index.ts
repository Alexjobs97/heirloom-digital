// ─── Ingredient ────────────────────────────────────────────────────────────────

export interface Ingredient {
  id: string;
  qty: number | string;
  unit: "ml" | "g" | "";
  displayName: string;
  canonicalId: string;
  checked?: boolean;
  note?: string;
}

// ─── Nutrition (per 100 g/ml dell'ingrediente) ────────────────────────────────

export interface NutritionPer100 {
  energia_kcal: number;
  grassi: number;
  grassi_saturi: number;
  carboidrati: number;
  zuccheri: number;
  proteine: number;
  fibre: number;
  sale: number;
  extra?: Record<string, number>; // oligoelementi
}

// ─── Ingredient Dictionary entry (esteso) ────────────────────────────────────

export interface DictionaryEntry {
  canonicalId: string;
  names: { it: string[]; ja: string[]; en: string[] };
  defaultUnit?: "g" | "ml" | "";
  isSolid?: boolean;
  nutrition?: NutritionPer100;
  peso_medio_unità?: number; // grammi per "1 unità" (es. 1 uovo = 60g)
}

export type IngredientDictionary = Record<string, DictionaryEntry>;

// ─── Totali nutrizionali calcolati ────────────────────────────────────────────

export interface NutritionTotals {
  energia_kcal: number;
  proteine: number;
  carboidrati: number;
  zuccheri: number;
  grassi: number;
  grassi_saturi: number;
  fibre: number;
  sale: number;
  extra: Record<string, number>;
  /** grammi totali conteggiati (ingredienti con nutrition trovata) */
  gramsAccountedFor: number;
}

// ─── Shopping list ────────────────────────────────────────────────────────────

export interface ShoppingListItem {
  id: string;           // UUID
  canonicalId: string;  // "" per voci manuali
  displayName: string;
  qty: number;          // 0 = nessuna quantità specificata
  unit: "g" | "ml" | "";
  checked: boolean;
  isManual: boolean;
  addedFrom?: string;   // titolo ricetta sorgente
}

// ─── Bilingual locale ─────────────────────────────────────────────────────────

export interface RecipeLocale {
  title: string;
  ingredients: Ingredient[];
  steps: string[];
}

// ─── Recipe ───────────────────────────────────────────────────────────────────

export type RecipeLanguage = "it" | "ja" | "en";

export interface Recipe {
  id: string;
  title: string;
  coverImage?: string;
  yield: number;
  totalTime: number;
  prepTime?: number;
  cookTime?: number;
  ingredients: Ingredient[];
  steps: string[];
  tags: string[];
  cuisine?: string;
  dishType?: string;
  difficulty?: "facile" | "media" | "impegnativa";
  language: RecipeLanguage;
  starred?: boolean;
  createdAt: string;
  updatedAt?: string;
  lastCooked?: string;
  source?: string;
  notes?: string;
  personalNote?: string; // note private dell'utente
  ja?: RecipeLocale;

  /** Flag interno: usato dalla griglia per lazy-load immagini senza tenerle in cache.
   *  Presente solo nelle ricette restituite da getAllRecipesLight(). */
  _hasCoverImage?: boolean;
}

// ─── Parser ───────────────────────────────────────────────────────────────────

export interface RawIngredient {
  raw: string;
  qty: number | string;
  unit: string;
  name: string;
  canonicalId?: string;
  convertedQty?: number;
  convertedUnit?: "ml" | "g" | "";
  ambiguous?: boolean;
}

export interface ParsedResult {
  title: string;
  yield: number;
  totalTime: number;
  prepTime?: number;
  cookTime?: number;
  ingredients: RawIngredient[];
  steps: string[];
  tags: string[];
  language: RecipeLanguage;
  warnings: string[];
  ja?: { title: string; ingredients: RawIngredient[]; steps: string[] };
  isBilingual: boolean;
}

// ─── Timer ────────────────────────────────────────────────────────────────────

export interface TimerState {
  id: string;
  label: string;
  durationSeconds: number;
  remainingSeconds: number;
  running: boolean;
  finished: boolean;
}

// ─── Daily Planner (legacy, tenuto per compatibilità DB) ──────────────────────

export interface DailyPlan {
  date: string;
  recipeIds: string[];
}

// ─── Settings ─────────────────────────────────────────────────────────────────

export interface AppSettings {
  language: RecipeLanguage;
  darkMode: boolean;
  defaultServings: number;
}

// ─── Search ───────────────────────────────────────────────────────────────────

export interface SearchFilters {
  query: string;
  starred?: boolean;
  maxTime?: number;
  tags?: string[];
  recentOnly?: boolean;
}

// ── Query parser con operatori logici ─────────────────────────────────────────

export interface ParsedQuery {
  /** Termini che devono TUTTI essere presenti (AND/virgola) */
  must: string[];
  /** Termini di cui almeno uno deve essere presente (OR/+) */
  should: string[][];   // array di gruppi OR — ogni gruppo è [a, b] dove a OR b
  /** Termini che devono essere ASSENTI (NOT/-) */
  mustNot: string[];
  /** True se c'è qualche operatore/virgola */
  hasOperators: boolean;
}

/**
 * Parsa la query di ricerca con supporto operatori:
 *  - ","  o "、" → AND (tutti gli ingredienti devono essere presenti)
 *  - "-"  o "not" (spazio-delimitato) → NOT (ingrediente deve essere assente)
 *  - "+"  o "or"  (spazio-delimitato) → OR (almeno uno del gruppo)
 *
 * Esempi:
 *   "uova, riso - spinaci - funghi"
 *     → must:[uova, riso], mustNot:[spinaci, funghi]
 *
 *   "pasta, sugo or pesto, cipolla"
 *     → must:[pasta, cipolla], should:[[sugo, pesto]]
 *
 *   "pollo + tacchino"
 *     → should:[[pollo, tacchino]]
 */
export function parseSearchQuery(raw: string): ParsedQuery {
  if (!raw.trim()) return { must: [], should: [], mustNot: [], hasOperators: false };

  const must: string[] = [];
  const should: string[][] = [];
  const mustNot: string[] = [];

  // Parole AND/OR/NOT e simboli legacy: virgola = AND, + = OR, - = NOT.
  const normalized = raw
    .replace(/[()]/g, " ")
    .replace(/\\bAND\\b/gi, ",")
    .replace(/\\bOR\\b/gi, " + ")
    .replace(/\\bNOT\\s+/gi, " NOT ")
    .replace(/\\s+-\\s+/g, " NOT ");

  const addPositive = (value: string) => {
    const cleaned = value.trim().replace(/^[-–+]\s*/, "").replace(/\s+/g, " ");
    if (!cleaned) return;
    const alternatives = cleaned.split(/\s*\+\s*/).map(x => x.trim()).filter(Boolean);
    if (alternatives.length > 1) should.push(alternatives);
    else must.push(cleaned);
  };

  const addNegative = (value: string) => {
    value.split(/\s*(?:\+|\\bOR\\b|,|\\bAND\\b)\s*/i)
      .map(x => x.trim().replace(/^[-–]\s*/, ""))
      .filter(Boolean)
      .forEach(x => mustNot.push(x));
  };

  for (const segment of normalized.split(/[,;、]+/)) {
    const parts = segment.split(/\\bNOT\\b/i);
    if (parts[0]?.trim()) {
      if (/^\s*[-–]/.test(parts[0])) addNegative(parts[0]);
      else addPositive(parts[0]);
    }
    for (const negative of parts.slice(1)) addNegative(negative);
  }

  return {
    must,
    should,
    mustNot,
    hasOperators: mustNot.length > 0 || should.length > 0 || must.length > 1,
  };
}

/** Legacy helper (backward compat) */
export function parseIngredientTerms(query: string): string[] {
  const { must } = parseSearchQuery(query);
  return must;
}

export function isMultiIngredientQuery(query: string): boolean {
  const { hasOperators, must } = parseSearchQuery(query);
  return hasOperators || must.length > 1;
}

// ─── Cloud Sync ───────────────────────────────────────────────────────────────

export type SyncStatus = "idle" | "syncing" | "synced" | "error" | "disabled";

export interface SyncState {
  status: SyncStatus;
  lastSync: string | null;
  error: string | null;
}
