import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Ingredient } from "../types";
import type { PantryLocation, PantryUnit } from "../hooks/usePantry";
import { DEFAULT_STAPLES, usePantry } from "../hooks/usePantry";
import { canonicalFoodId, normalizeFoodName, sameFood } from "../lib/pantryMatching";
import { useRecipes } from "../hooks/useRecipes";
import { useShoppingList } from "../hooks/useShoppingList";
import { formatTime } from "../lib/scaling";

const LOCATIONS: Array<{ value: PantryLocation; label: string; emoji: string }> = [
  { value: "frigo", label: "Frigorifero", emoji: "❄️" },
  { value: "dispensa", label: "Dispensa", emoji: "🥫" },
  { value: "freezer", label: "Freezer", emoji: "🧊" },
];
const UNITS: PantryUnit[] = ["pz", "g", "kg", "ml", "l"];

function amountInIngredientUnit(quantity: number, stockUnit: PantryUnit, ingredientUnit: Ingredient["unit"] | ""): number {
  if (stockUnit === ingredientUnit) return quantity;
  if (stockUnit === "kg" && ingredientUnit === "g") return quantity * 1000;
  if (stockUnit === "g" && ingredientUnit === "kg") return quantity / 1000;
  if (stockUnit === "l" && ingredientUnit === "ml") return quantity * 1000;
  if (stockUnit === "ml" && ingredientUnit === "l") return quantity / 1000;
  if (!ingredientUnit && stockUnit === "pz") return quantity;
  return 0;
}

type Availability = { available: boolean; required: number; inStock: number; missing: string[] };

function getAvailability(
  ingredients: Ingredient[],
  pantry: ReturnType<typeof usePantry>["items"],
  stapleIds: Set<string>
): Availability {
  const relevant = ingredients.filter(ingredient => {
    const qty = typeof ingredient.qty === "number"
      ? ingredient.qty
      : Number(String(ingredient.qty).replace(",", "."));
    return Number.isFinite(qty) && qty > 0;
  });

  const missing = relevant.filter(ingredient => {
    const canonical = canonicalFoodId(ingredient.displayName, ingredient.canonicalId);
    if (stapleIds.has(canonical)) return false;
    const targetQty = Number(ingredient.qty);
    const matchingItems = pantry.filter(item =>
      sameFood(item.name, item.canonicalId, ingredient.displayName, ingredient.canonicalId)
    );
    const availableQty = matchingItems.reduce(
      (sum, item) => sum + amountInIngredientUnit(item.quantity, item.unit, ingredient.unit),
      0
    );
    return availableQty + 0.0001 < targetQty;
  });

  return {
    available: missing.length === 0,
    required: relevant.length,
    inStock: relevant.length - missing.length,
    missing: missing.map(ingredient => ingredient.displayName),
  };
}

function DateLabel({ value }: { value?: string }) {
  if (!value) return null;
  const days = Math.ceil((new Date(value).getTime() - new Date().setHours(0, 0, 0, 0)) / 86400000);
  const label = days < 0 ? "Scaduto" : days === 0 ? "Oggi" : days === 1 ? "Domani" : `Tra ${days} giorni`;
  return <span className={`pantry-date ${days <= 2 ? "urgent" : ""}`}>{label}</span>;
}

export default function PantryPage() {
  const navigate = useNavigate();
  const {
    items, stapleItems, expiringItems, syncStatus, syncError, lastSync,
    addItem, adjustQuantity, setQuantity, removeItem, setStaple, syncNow,
  } = usePantry();
  const { allRecipes } = useRecipes();
  const { addManual } = useShoppingList();

  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<PantryUnit>("pz");
  const [location, setLocation] = useState<PantryLocation>("dispensa");
  const [expiry, setExpiry] = useState("");
  const [filter, setFilter] = useState<PantryLocation | "tutti">("tutti");
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState("");

  const activeStaples = useMemo(() => new Set(stapleItems.map(item => item.canonicalId)), [stapleItems]);
  const stapleCount = activeStaples.size;

  const filteredItems = useMemo(() => items
    .filter(item => filter === "tutti" || item.location === filter)
    .filter(item => !query.trim() || normalizeFoodName(item.name).includes(normalizeFoodName(query)))
    .sort((a, b) => {
      if (a.expiresAt && b.expiresAt) return a.expiresAt.localeCompare(b.expiresAt);
      if (a.expiresAt) return -1;
      if (b.expiresAt) return 1;
      return a.name.localeCompare(b.name, "it");
    }), [items, filter, query]);

  const suggestions = useMemo(() => allRecipes.map(recipe => ({
    recipe,
    ...getAvailability(recipe.ingredients, items, activeStaples),
  })).sort((a, b) => {
    if (a.available !== b.available) return a.available ? -1 : 1;
    const aMissing = a.required - a.inStock;
    const bMissing = b.required - b.inStock;
    if (aMissing !== bMissing) return aMissing - bMissing;
    return a.recipe.totalTime - b.recipe.totalTime;
  }).slice(0, 8), [allRecipes, items, activeStaples]);

  const addOne = (event: React.FormEvent) => {
    event.preventDefault();
    const cleanName = name.trim();
    const amount = Number(quantity.replace(",", "."));
    if (!cleanName || !Number.isFinite(amount) || amount <= 0) return;
    addItem({ name: cleanName, quantity: amount, unit, location, expiresAt: expiry || undefined });
    setName("");
    setQuantity("1");
    setExpiry("");
    setToast(`${cleanName} aggiunto alla dispensa`);
  };

  const addMissingToList = (missing: string[]) => {
    const unique = [...new Set(missing)];
    unique.forEach(item => addManual(item));
    setToast(unique.length === 1 ? "Ingrediente aggiunto alla spesa" : `${unique.length} ingredienti aggiunti alla spesa`);
  };

  const syncLabel = syncStatus === "synced" ? "Sincronizzata"
    : syncStatus === "syncing" ? "Sincronizzazione…"
    : syncStatus === "error" ? "Da verificare"
    : "Solo dispositivo";

  return (
    <div className="pantry-page pantry-rework">
      <section className="pantry-heading">
        <div>
          <div className="eyebrow">HEIRLOOM / LA TUA CUCINA</div>
          <h1>Dispensa</h1>
          <p>Un inventario semplice, per sapere cosa puoi cucinare davvero.</p>
        </div>
        <div className="pantry-heading-mark" aria-hidden="true">✳</div>
      </section>

      <div className="pantry-overview">
        <div className="pantry-overview-card">
          <span className="overview-icon">◫</span>
          <div><strong>{items.length}</strong><small>prodotti in dispensa</small></div>
        </div>
        <div className="pantry-overview-card">
          <span className="overview-icon">⌁</span>
          <div><strong>{stapleCount}</strong><small>ingredienti di base</small></div>
        </div>
        <div className="pantry-overview-card">
          <span className="overview-icon">◷</span>
          <div><strong>{expiringItems.length}</strong><small>in scadenza</small></div>
        </div>
      </div>

      <div className="pantry-layout">
        <div className="pantry-main-column">
          <section className="pantry-panel pantry-add-panel">
            <div className="pantry-panel-top">
              <div><span className="section-index">01 / INVENTARIO</span><h2>Aggiungi un prodotto</h2></div>
              <span className="panel-emoji">＋</span>
            </div>
            <form onSubmit={addOne} className="pantry-entry-form">
              <label className="pantry-field pantry-name-field">
                <span>Ingrediente</span>
                <input className="input" value={name} onChange={event => setName(event.target.value)} placeholder="Es. arance, latte, noodles di riso…" />
              </label>
              <div className="pantry-entry-row">
                <label className="pantry-field">
                  <span>Quantità</span>
                  <input className="input" value={quantity} onChange={event => setQuantity(event.target.value)} type="number" min="0.01" step="any" />
                </label>
                <label className="pantry-field">
                  <span>Unità</span>
                  <select className="input" value={unit} onChange={event => setUnit(event.target.value as PantryUnit)}>
                    {UNITS.map(value => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
                <label className="pantry-field pantry-location-field">
                  <span>Posizione</span>
                  <select className="input" value={location} onChange={event => setLocation(event.target.value as PantryLocation)}>
                    {LOCATIONS.map(option => <option key={option.value} value={option.value}>{option.emoji} {option.label}</option>)}
                  </select>
                </label>
              </div>
              <div className="pantry-entry-bottom">
                <label className="pantry-expiry-field">
                  <span>Scadenza (facoltativa)</span>
                  <input className="input" type="date" value={expiry} onChange={event => setExpiry(event.target.value)} />
                </label>
                <button className="btn btn-primary" type="submit" disabled={!name.trim() || !(Number(quantity.replace(",", ".")) > 0)}>
                  Aggiungi alla dispensa <span aria-hidden="true">↗</span>
                </button>
              </div>
            </form>
            <p className="pantry-hint">Puoi scrivere al singolare o al plurale: “arancia” e “arance” vengono riconosciute come lo stesso ingrediente.</p>
          </section>

          <section className="pantry-panel">
            <div className="pantry-panel-top">
              <div><span className="section-index">02 / SCORTE</span><h2>Quello che hai</h2></div>
              <span className="pantry-count">{filteredItems.length} prodotti</span>
            </div>
            <div className="pantry-inventory-tools">
              <input className="input" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Cerca nella dispensa…" />
              <div className="pantry-filter-tabs">
                {(["tutti", "frigo", "dispensa", "freezer"] as const).map(value => (
                  <button type="button" key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>
                    {value === "tutti" ? "Tutto" : LOCATIONS.find(option => option.value === value)?.label}
                  </button>
                ))}
              </div>
            </div>
            {filteredItems.length > 0 ? (
              <div className="pantry-inventory">
                {filteredItems.map(item => (
                  <article className="pantry-inventory-row" key={item.id}>
                    <div className="pantry-product-icon">{LOCATIONS.find(option => option.value === item.location)?.emoji ?? "🥬"}</div>
                    <div className="pantry-product-copy">
                      <strong>{item.name}</strong>
                      <small>{LOCATIONS.find(option => option.value === item.location)?.label}{item.expiresAt ? <> · <DateLabel value={item.expiresAt} /></> : null}</small>
                    </div>
                    <label className="pantry-quantity-control">
                      <input aria-label={`Quantità ${item.name}`} type="number" min="0" step="any" value={item.quantity} onChange={event => setQuantityForItem(event.target.value, item.id, setQuantity, setItemQuantity => setQuantityForItemRef.current = setItemQuantity)} />
                      <span>{item.unit}</span>
                    </label>
                    <div className="pantry-row-actions">
                      <button type="button" aria-label={`Riduci ${item.name}`} onClick={() => adjustQuantity(item.id, item.unit === "g" || item.unit === "ml" ? -50 : -1)}>−</button>
                      <button type="button" aria-label={`Aumenta ${item.name}`} onClick={() => adjustQuantity(item.id, item.unit === "g" || item.unit === "ml" ? 50 : 1)}>＋</button>
                    </div>
                    <button className="pantry-delete" type="button" aria-label={`Rimuovi ${item.name}`} onClick={() => removeItem(item.id)}>×</button>
                  </article>
                ))}
              </div>
            ) : (
              <div className="pantry-empty-state">
                <span>◫</span><strong>{query ? "Nessun prodotto trovato" : "La dispensa è vuota"}</strong>
                <p>{query ? "Prova con un altro nome o una forma singolare." : "Aggiungi il primo prodotto qui sopra."}</p>
              </div>
            )}
          </section>
        </div>

        <aside className="pantry-side-column">
          <section className="pantry-panel pantry-staples-panel">
            <div className="pantry-panel-top">
              <div><span className="section-index">03 / SEMPRE IN CASA</span><h2>Ingredienti di base</h2></div>
              <span className="panel-emoji">✳</span>
            </div>
            <p className="pantry-panel-description">Questi ingredienti sono considerati sempre disponibili. Non serve inserirne le quantità e non vengono scalati quando cucini.</p>
            <div className="pantry-staples">
              {DEFAULT_STAPLES.map(staple => {
                const enabled = activeStaples.has(staple.id);
                return (
                  <label className={`pantry-staple ${enabled ? "enabled" : ""}`} key={staple.id}>
                    <input type="checkbox" checked={enabled} onChange={event => setStaple(staple.id, event.target.checked)} />
                    <span className="staple-check">{enabled ? "✓" : ""}</span>
                    <span>{staple.name}</span>
                    <small>{enabled ? "Sempre disponibile" : "Da controllare"}</small>
                  </label>
                );
              })}
            </div>
            <p className="pantry-hint">Togli la spunta quando finisci temporaneamente un ingrediente: le ricette che lo richiedono verranno aggiornate.</p>
          </section>

          <section className="pantry-panel pantry-expiring-panel">
            <div className="pantry-panel-top">
              <div><span className="section-index">04 / DA USARE PRESTO</span><h2>In scadenza</h2></div>
              <span className="panel-emoji">◷</span>
            </div>
            {expiringItems.length ? expiringItems.slice(0, 6).map(item => (
              <div className="pantry-expiring-row" key={item.id}>
                <span>{item.name}</span><DateLabel value={item.expiresAt} />
              </div>
            )) : <p className="pantry-panel-description">Nessun prodotto in scadenza nei prossimi giorni.</p>}
          </section>
        </aside>
      </div>

      <section className="pantry-panel pantry-suggestions-panel">
        <div className="pantry-panel-top">
          <div><span className="section-index">05 / IDEE PER OGGI</span><h2>Che cosa puoi cucinare?</h2></div>
          <span className="pantry-count">{suggestions.length} suggerimenti</span>
        </div>
        <p className="pantry-panel-description">Le ricette sono confrontate con le scorte effettive e con gli ingredienti di base selezionati sopra. Le quantità vengono convertite tra g/kg e ml/l.</p>
        {suggestions.length ? (
          <div className="pantry-suggestion-grid">
            {suggestions.map(({ recipe, available, required, inStock, missing }) => (
              <article className="pantry-suggestion-card" key={recipe.id}>
                <div className="pantry-suggestion-image">
                  {recipe.coverImage ? <img src={recipe.coverImage} alt="" /> : <span>✳</span>}
                  {available && <span className="pantry-ready-badge">Hai tutto</span>}
                </div>
                <div className="pantry-suggestion-copy">
                  <div className="pantry-suggestion-meta">
                    {recipe.dishType && <span>{recipe.dishType}</span>}
                    {recipe.totalTime > 0 && <span>{formatTime(recipe.totalTime)}</span>}
                  </div>
                  <h3>{recipe.title}</h3>
                  <div className="pantry-match-line"><span style={{ width: `${required ? Math.round(inStock / required * 100) : 100}%` }} /></div>
                  <small>{required ? `${inStock} di ${required} ingredienti presenti` : "Nessuna quantità verificabile"}</small>
                  {!available && missing.length > 0 && <p>Mancano: {missing.slice(0, 3).join(", ")}{missing.length > 3 ? "…" : ""}</p>}
                  <div className="pantry-suggestion-actions">
                    <button type="button" className="btn btn-secondary" onClick={() => navigate(`/ricette/${recipe.id}`)}>Apri ricetta</button>
                    {!available && missing.length > 0 && <button type="button" className="text-action" onClick={() => addMissingToList(missing)}>Aggiungi mancanti alla spesa</button>}
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : <div className="pantry-empty-state"><span>✳</span><strong>Nessuna ricetta salvata</strong><p>Aggiungi una ricetta al tuo ricettario per ricevere suggerimenti.</p></div>}
      </section>

      <div className="pantry-sync-bar">
        <span><span className={`sync-dot ${syncStatus}`} /> {syncLabel}</span>
        <span>{lastSync ? `Ultimo aggiornamento ${new Date(lastSync).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}` : "Salvataggio automatico"}</span>
        <button type="button" className="text-action" onClick={() => void syncNow()}>Sincronizza ora ↗</button>
      </div>
      {syncError && <p className="pantry-sync-error">{syncError}</p>}
      {toast && <button type="button" className="pantry-toast" onClick={() => setToast("")}>{toast}</button>}
    </div>
  );

  function setQuantityForItem(value: string, id: string, _set: typeof setQuantity, _callback: (fn: (value: string) => void) => void) {
    // Removed; quantity is updated with a bounded stepper below.
  }
}
