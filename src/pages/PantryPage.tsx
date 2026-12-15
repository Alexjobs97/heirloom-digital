import { useMemo, useRef, useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import type { PantryLocation, PantryUnit } from "../hooks/usePantry";
import { usePantry, normalizeFoodName } from "../hooks/usePantry";
import { useRecipes } from "../hooks/useRecipes";
import { useShoppingList } from "../hooks/useShoppingList";
import { formatTime } from "../lib/scaling";

declare global {
  interface Window {
    Tesseract?: {
      createWorker: (language: string) => Promise<{
        recognize: (image: File) => Promise<{ data: { text: string } }>;
        terminate: () => Promise<void>;
      }>;
    };
  }
}

type Candidate = { id: string; name: string; quantity: number; unit: PantryUnit };

const locations: Array<{ value: PantryLocation; label: string; emoji: string }> = [
  { value: "frigo", label: "Frigorifero", emoji: "🧊" },
  { value: "dispensa", label: "Dispensa", emoji: "🥫" },
  { value: "freezer", label: "Freezer", emoji: "❄️" },
];
const units: PantryUnit[] = ["pz", "g", "kg", "ml", "l"];

function foodKey(value: string) { return normalizeFoodName(value); }

function parseReceiptText(text: string): Candidate[] {
  return text.split(/\r?\n/)
    .map(line => line.replace(/\s{2,}/g, " ").trim())
    .filter(line => line.length > 2)
    .map((line, index) => {
      const cleaned = line
        .replace(/\b(?:totale|subtotale|pagamento|bancomat|carta|contanti|iva|sconto|importo|resto|grazie|p\.iva)\b.*$/i, "")
        .replace(/\s+\d{8,}.*$/, "")
        .replace(/\s+\d+[,.]\d{2}\s*(?:€|eur)?\s*$/i, "")
        .replace(/^\d+\s+/, "")
        .trim();
      const qtyMatch = cleaned.match(/(?:^|\s)(\d+(?:[,.]\d+)?)\s*(kg|g|ml|cl|l|pz|pezzi?)\b/i);
      const quantity = qtyMatch ? Number(qtyMatch[1].replace(",", ".")) * (unitRaw === "cl" ? 10 : 1) : 1;
      const unitRaw = qtyMatch?.[2].toLowerCase();
      const unit: PantryUnit = unitRaw === "cl" ? "ml"
        : unitRaw === "pezzo" || unitRaw === "pezzi" ? "pz"
        : (unitRaw as PantryUnit) || "pz";
      const name = cleaned
        .replace(/\b\d+(?:[,.]\d+)?\s*(?:kg|g|ml|cl|l|pz|pezzi?)\b/ig, "")
        .replace(/[|*_]/g, " ")
        .replace(/\s+/g, " ")
        .replace(/^[^a-zàèéìòù]+|[^a-zàèéìòù]+$/gi, "")
        .trim();
      return { id: `receipt-${index}-${foodKey(name)}`, name, quantity: qtyMatch ? quantity : 1, unit };
    })
    .filter(row => row.name.length > 2 && /[a-zàèéìòù]{2}/i.test(row.name));
}

function stockInUnit(stock: { quantity: number; unit: PantryUnit }, unit: PantryUnit): number {
  if (stock.unit === unit) return stock.quantity;
  if (stock.unit === "kg" && unit === "g") return stock.quantity * 1000;
  if (stock.unit === "g" && unit === "kg") return stock.quantity / 1000;
  if (stock.unit === "l" && unit === "ml") return stock.quantity * 1000;
  if (stock.unit === "ml" && unit === "l") return stock.quantity / 1000;
  return 0;
}

function ingredientStock(recipeIngredient: { displayName: string; canonicalId: string; qty: number | string; unit: "g" | "ml" | "" }, pantry: ReturnType<typeof usePantry>["items"]): boolean {
  const amount = typeof recipeIngredient.qty === "number" ? recipeIngredient.qty : Number(String(recipeIngredient.qty).replace(",", "."));
  if (!Number.isFinite(amount) || amount <= 0) return true;
  const unit: PantryUnit = recipeIngredient.unit || "pz";
  const key = recipeIngredient.canonicalId?.toLowerCase() || foodKey(recipeIngredient.displayName);
  const candidates = pantry.filter(item => {
    const same = (item.canonicalId && item.canonicalId.toLowerCase() === key) ||
      foodKey(item.name) === foodKey(recipeIngredient.displayName);
    return same && !item.deletedAt;
  });
  const available = candidates.reduce((sum, item) => sum + stockInUnit(item, unit), 0);
  return available >= amount;
}

function DateLabel({ value }: { value?: string }) {
  if (!value) return null;
  const days = Math.ceil((new Date(value).getTime() - Date.now()) / 86400000);
  const label = days < 0 ? "Scaduto" : days === 0 ? "Scade oggi" : days === 1 ? "Scade domani" : `Scade tra ${days} giorni`;
  return <span className={`pantry-expiry ${days <= 2 ? "urgent" : ""}`}>{label}</span>;
}

export default function PantryPage() {
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const receiptRef = useRef<HTMLInputElement>(null);
  const {
    items, lowItems, expiringItems, syncStatus, syncError, lastSync,
    addItem, adjustQuantity, removeItem, syncNow,
  } = usePantry();
  const { allRecipes } = useRecipes();
  const { addManual } = useShoppingList();

  const [location, setLocation] = useState<PantryLocation>("dispensa");
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<PantryUnit>("pz");
  const [expiry, setExpiry] = useState("");
  const [filter, setFilter] = useState<PantryLocation | "tutti">("tutti");
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptError, setReceiptError] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [fridgePhoto, setFridgePhoto] = useState<string | null>(null);
  const [fridgeNames, setFridgeNames] = useState("");
  const [showReceipt, setShowReceipt] = useState(false);
  const [showFridge, setShowFridge] = useState(false);
  const [toast, setToast] = useState("");

  useEffect(() => {
    if (!fridgePhoto) return;
    return () => URL.revokeObjectURL(fridgePhoto);
  }, [fridgePhoto]);

  const visibleItems = useMemo(() =>
    items.filter(item => filter === "tutti" || item.location === filter)
      .sort((a, b) => {
        if (a.expiresAt && b.expiresAt) return a.expiresAt.localeCompare(b.expiresAt);
        if (a.expiresAt) return -1;
        if (b.expiresAt) return 1;
        return a.name.localeCompare(b.name, "it");
      }),
    [items, filter]
  );

  const suggestions = useMemo(() => allRecipes.map(recipe => {
    const relevant = recipe.ingredients.filter(ingredient => {
      const qty = typeof ingredient.qty === "number" ? ingredient.qty : Number(String(ingredient.qty).replace(",", "."));
      return Number.isFinite(qty) && qty > 0;
    });
    const covered = relevant.filter(ingredient => ingredientStock(ingredient, items)).length;
    const missing = relevant.filter(ingredient => !ingredientStock(ingredient, items)).map(ingredient => ingredient.displayName);
    const percentage = relevant.length ? Math.round(covered / relevant.length * 100) : 0;
    return { recipe, covered, total: relevant.length, missing, percentage };
  }).sort((a, b) => b.percentage - a.percentage || a.recipe.totalTime - b.recipe.totalTime)
    .slice(0, 6), [allRecipes, items]);

  const addOne = (itemName = name, itemQty = quantity, itemUnit = unit) => {
    if (!itemName.trim()) return;
    addItem({
      name: itemName,
      quantity: Math.max(0, Number(itemQty.replace(",", ".")) || 0),
      unit: itemUnit,
      location,
      expiresAt: expiry || undefined,
    });
    setName("");
    setQuantity("1");
    setUnit("pz");
    setExpiry("");
  };

  const startReceiptOCR = async (file: File) => {
    setReceiptError("");
    setCandidates([]);
    setReceiptBusy(true);
    try {
      if (!file.type.startsWith("image/")) throw new Error("Seleziona una foto o un'immagine dello scontrino.");
      if (!window.Tesseract) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Non riesco a caricare il motore OCR. Controlla la connessione."));
          document.head.appendChild(script);
        });
      }
      if (!window.Tesseract) throw new Error("Motore OCR non disponibile.");
      const worker = await window.Tesseract.createWorker("ita");
      try {
        const result = await worker.recognize(file);
        const parsed = parseReceiptText(result.data.text);
        setCandidates(parsed);
        if (!parsed.length) setReceiptError("Non ho riconosciuto prodotti con sufficiente confidenza. Puoi inserire gli articoli manualmente.");
      } finally {
        await worker.terminate();
      }
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : "Errore durante la lettura dello scontrino.");
    } finally {
      setReceiptBusy(false);
    }
  };

  const updateCandidate = (id: string, field: keyof Candidate, value: string | number) => {
    setCandidates(old => old.map(row => row.id === id ? { ...row, [field]: value } : row));
  };
  const importCandidates = () => {
    for (const row of candidates) {
      if (!row.name.trim()) continue;
      addItem({ name: row.name, quantity: row.quantity, unit: row.unit, location });
    }
    setCandidates([]);
    setShowReceipt(false);
    setToast("Prodotti aggiunti alla dispensa");
  };

  const addToShopping = (itemName: string) => {
    addManual(itemName);
    setToast(`${itemName} aggiunto alla lista della spesa`);
  };

  const addFridgeItems = () => {
    const names = fridgeNames.split(/[,;\n]+/).map(x => x.trim()).filter(Boolean);
    names.forEach(value => addItem({ name: value, quantity: 1, unit: "pz", location }));
    setFridgeNames("");
    setShowFridge(false);
    setFridgePhoto(null);
    setToast(`${names.length} prodotti aggiunti`);
  };

  const syncLabel = syncStatus === "synced" ? "Sincronizzata" : syncStatus === "syncing" ? "Sincronizzazione…" : syncStatus === "error" ? "Errore cloud" : "Solo su questo dispositivo";

  return (
    <div className="pantry-page">
      <div className="pantry-hero">
        <div>
          <div className="pantry-eyebrow">LA TUA CUCINA, SOTTO CONTROLLO</div>
          <h1>La dispensa</h1>
          <p>Quello che hai, quello che manca e qualche idea per stasera.</p>
        </div>
        <div className="pantry-hero-icon">🥑</div>
      </div>

      <div className="pantry-stats">
        <div className="pantry-stat"><span className="pantry-stat-icon">🧺</span><strong>{items.length}</strong><small>prodotti in casa</small></div>
        <div className="pantry-stat"><span className="pantry-stat-icon">⏳</span><strong>{expiringItems.length}</strong><small>in scadenza</small></div>
        <div className="pantry-stat"><span className="pantry-stat-icon">🛒</span><strong>{lowItems.length}</strong><small>da ricomprare</small></div>
      </div>

      <section className="pantry-section">
        <div className="pantry-section-heading">
          <div><h2>Aggiungi alla dispensa</h2><p>Un'aggiunta veloce, una foto o uno scontrino.</p></div>
        </div>
        <form className="pantry-add-form" onSubmit={event => { event.preventDefault(); addOne(); }}>
          <div className="pantry-add-main">
            <input className="input" placeholder="Es. pomodori, riso, latte…" value={name} onChange={event => setName(event.target.value)} />
            <input className="input pantry-quantity" aria-label="Quantità" type="number" min="0" step="any" value={quantity} onChange={event => setQuantity(event.target.value)} />
            <select className="input pantry-unit" aria-label="Unità" value={unit} onChange={event => setUnit(event.target.value as PantryUnit)}>
              {units.map(value => <option key={value}>{value}</option>)}
            </select>
            <button type="submit" className="btn btn-primary" disabled={!name.trim()}>Aggiungi</button>
          </div>
          <div className="pantry-add-meta">
            <label>Posizione
              <select className="input" value={location} onChange={event => setLocation(event.target.value as PantryLocation)}>
                {locations.map(option => <option key={option.value} value={option.value}>{option.emoji} {option.label}</option>)}
              </select>
            </label>
            <label>Scadenza (facoltativa)<input className="input" type="date" value={expiry} onChange={event => setExpiry(event.target.value)} /></label>
          </div>
        </form>
        <div className="pantry-capture-actions">
          <button type="button" className="pantry-capture-card" onClick={() => { setShowReceipt(true); receiptRef.current?.click(); }}>
            <span>🧾</span><strong>Leggi uno scontrino</strong><small>OCR in italiano, con conferma prima di salvare</small>
          </button>
          <button type="button" className="pantry-capture-card" onClick={() => { setShowFridge(true); fileRef.current?.click(); }}>
            <span>📸</span><strong>Fotografa il frigo</strong><small>Usa la foto come riferimento e inserisci i prodotti visibili</small>
          </button>
          <input ref={receiptRef} type="file" accept="image/*" capture="environment" hidden onChange={event => {
            const file = event.target.files?.[0]; event.target.value = "";
            if (file) void startReceiptOCR(file);
          }} />
          <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={event => {
            const file = event.target.files?.[0]; event.target.value = "";
            if (file) { setFridgePhoto(URL.createObjectURL(file)); setShowFridge(true); }
          }} />
        </div>

        {showReceipt && (
          <div className="pantry-tool-panel">
            <div className="pantry-panel-heading"><div><h3>Importa dallo scontrino</h3><p>Controlla i risultati: i caratteri stampati non sono sempre leggibili.</p></div><button className="btn btn-ghost" onClick={() => { setShowReceipt(false); setCandidates([]); }}>Chiudi</button></div>
            {receiptBusy ? <p className="pantry-feedback">Sto leggendo lo scontrino… la prima volta scarico il modello OCR italiano.</p> : null}
            {receiptError && <p className="pantry-feedback error">{receiptError}</p>}
            {candidates.length > 0 && <>
              <div className="pantry-candidate-list">
                {candidates.map(row => <div className="pantry-candidate" key={row.id}>
                  <input value={row.name} aria-label="Nome prodotto" onChange={event => updateCandidate(row.id, "name", event.target.value)} />
                  <input type="number" min="0" step="any" value={row.quantity} aria-label="Quantità" onChange={event => updateCandidate(row.id, "quantity", Number(event.target.value))} />
                  <select value={row.unit} aria-label="Unità" onChange={event => updateCandidate(row.id, "unit", event.target.value)}>{units.map(value => <option key={value}>{value}</option>)}</select>
                </div>)}
              </div>
              <button className="btn btn-primary" onClick={importCandidates}>Aggiungi {candidates.length} prodotti</button>
            </>}
            <p className="pantry-small-note">La foto viene elaborata nel browser. Il motore e il modello linguistico OCR sono scaricati da un CDN pubblico; l'immagine non viene inviata a un servizio AI.</p>
          </div>
        )}

        {showFridge && (
          <div className="pantry-tool-panel">
            <div className="pantry-panel-heading"><div><h3>La foto del frigo</h3><p>Scrivi gli ingredienti che riconosci, separandoli con una virgola.</p></div><button className="btn btn-ghost" onClick={() => { setShowFridge(false); setFridgePhoto(null); }}>Chiudi</button></div>
            {fridgePhoto && <img className="pantry-fridge-preview" src={fridgePhoto} alt="Foto del frigorifero" />}
            <textarea className="input" rows={3} value={fridgeNames} onChange={event => setFridgeNames(event.target.value)} placeholder="Es. zucchine, parmigiano, yogurt, limoni…" />
            <p className="pantry-small-note">La foto serve come promemoria visivo: non uso un servizio AI a pagamento per identificare automaticamente gli alimenti. Puoi aggiungere i prodotti che riconosci qui sopra.</p>
            <button className="btn btn-primary" disabled={!fridgeNames.trim()} onClick={addFridgeItems}>Aggiungi prodotti</button>
          </div>
        )}
      </section>

      <section className="pantry-section">
        <div className="pantry-section-heading">
          <div><h2>Che cosa posso cucinare?</h2><p>Ricette ordinate in base agli ingredienti che hai già.</p></div>
          <span className="pantry-pill">DISPONIBILITÀ</span>
        </div>
        {suggestions.length ? <div className="pantry-recommendations">
          {suggestions.map(({ recipe, covered, total, missing, percentage }) => <article className="pantry-recipe" key={recipe.id}>
            <div className="pantry-recipe-image">{recipe.coverImage ? <img src={recipe.coverImage} alt="" /> : <span>🍲</span>}</div>
            <div className="pantry-recipe-info">
              <strong>{recipe.title}</strong>
              <div className="pantry-match"><span style={{ width: `${percentage}%` }} /></div>
              <small>{covered}/{total} ingredienti disponibili{recipe.totalTime ? ` · ${formatTime(recipe.totalTime)}` : ""}</small>
              {missing.length > 0 ? <p>Mancano: {missing.slice(0, 3).join(", ")}{missing.length > 3 ? "…" : ""}</p> : <p className="complete">Hai tutto per prepararla ✨</p>}
              <button className="btn btn-secondary" onClick={() => navigate(`/ricette/${recipe.id}`)}>Apri ricetta</button>
            </div>
          </article>)}
        </div> : <p className="pantry-empty">Aggiungi qualche ricetta per ricevere suggerimenti.</p>}
      </section>

      {(lowItems.length > 0 || expiringItems.length > 0) && <section className="pantry-alert-grid">
        {lowItems.length > 0 && <div className="pantry-alert">
          <h3>🛒 Da ricomprare</h3>
          <p>Hai esaurito questi prodotti mentre cucinavi.</p>
          {lowItems.map(item => <div className="pantry-alert-row" key={item.id}><span>{item.name}</span><button onClick={() => addToShopping(item.name)}>+ Lista</button></div>)}
        </div>}
        {expiringItems.length > 0 && <div className="pantry-alert">
          <h3>⏰ Da usare presto</h3>
          <p>Occhio alle prossime scadenze.</p>
          {expiringItems.map(item => <div className="pantry-alert-row" key={item.id}><span>{item.name}</span><DateLabel value={item.expiresAt} /></div>)}
        </div>}
      </section>}

      <section className="pantry-section">
        <div className="pantry-section-heading">
          <div><h2>Quello che hai in casa</h2><p>Modifica le quantità dopo aver fatto la spesa o cucinato.</p></div>
          <span className="pantry-sync-state">{syncStatus === "synced" ? "☁︎" : "◌"} {syncLabel}</span>
        </div>
        {syncError && <p className="pantry-feedback error">{syncError}</p>}
        <div className="pantry-filters">
          {(["tutti", "frigo", "dispensa", "freezer"] as const).map(value => <button key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{value === "tutti" ? "Tutto" : locations.find(x => x.value === value)?.label}</button>)}
        </div>
        {visibleItems.length ? <div className="pantry-items">
          {visibleItems.map(item => <div className="pantry-item" key={item.id}>
            <div className="pantry-item-main">
              <strong>{item.name}</strong>
              <small>{locations.find(x => x.value === item.location)?.label}{item.expiresAt ? <> · <DateLabel value={item.expiresAt} /></> : null}</small>
            </div>
            <div className="pantry-stepper">
              <button aria-label={`Riduci ${item.name}`} onClick={() => adjustQuantity(item.id, item.unit === "g" || item.unit === "ml" ? -50 : -1)}>−</button>
              <span>{Number(item.quantity.toFixed(2))} {item.unit}</span>
              <button aria-label={`Aumenta ${item.name}`} onClick={() => adjustQuantity(item.id, item.unit === "g" || item.unit === "ml" ? 50 : 1)}>+</button>
            </div>
            <button className="pantry-remove" aria-label={`Rimuovi ${item.name}`} onClick={() => removeItem(item.id)}>×</button>
          </div>)}
        </div> : <p className="pantry-empty">Non ci sono ancora prodotti in questa sezione. Aggiungine uno qui sopra.</p>}
        <div className="pantry-sync-footer">
          <span>{lastSync ? `Ultimo aggiornamento: ${new Date(lastSync).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}` : "Le modifiche si salvano automaticamente."}</span>
          <button className="btn btn-ghost" onClick={() => void syncNow()}>↻ Sincronizza</button>
        </div>
      </section>
      {toast && <div className="pantry-toast" role="status" onClick={() => setToast("")}>{toast}</div>}
    </div>
  );
}
