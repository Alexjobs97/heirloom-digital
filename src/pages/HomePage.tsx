import { useState, useCallback, useRef, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import type { SearchFilters } from "../types";
import { useRecipes } from "../hooks/useRecipes";
import { importBook, exportBook } from "../lib/io";
import RecipeCard from "../components/RecipeCard";
import SearchBar from "../components/SearchBar";

const DEFAULT_FILTERS: SearchFilters = { query: "" };

function Toast({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onDone, 2600);
    return () => window.clearTimeout(timer);
  }, [onDone]);
  return <div className="toast" role="status">{message}</div>;
}

function EmptyLibrary({ onAdd }: { onAdd: () => void }) {
  return (
    <section className="library-empty">
      <div className="library-empty-mark">✳</div>
      <span className="section-index">IL TUO LIBRO COMINCIA QUI</span>
      <h2>Le ricette migliori<br/>meritano un posto tutto loro.</h2>
      <p>Salva quello che ami cucinare, annota le tue varianti e costruisci un ricettario che cresce con te.</p>
      <button className="btn btn-primary" onClick={onAdd}>＋ Aggiungi la prima ricetta</button>
    </section>
  );
}

export default function HomePage() {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [filters, setFilters] = useState<SearchFilters>(DEFAULT_FILTERS);
  const [toast, setToast] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const { recipes, allTags, allRecipes, loading, toggleStar, reload } = useRecipes(filters);
  const handleFilterChange = useCallback((partial: Partial<SearchFilters>) => {
    setFilters(previous => ({ ...previous, ...partial }));
  }, []);

  const hasActiveFilters = !!filters.query || !!filters.starred || !!filters.recentOnly ||
    filters.maxTime !== undefined || (filters.tags?.length ?? 0) > 0;

  const handleImport = useCallback(async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".json") && file.type !== "application/json") {
      setToast("Seleziona un backup JSON di Heirloom.");
      return;
    }
    setImporting(true);
    try {
      const result = await importBook(file, "merge");
      if (result.success) {
        reload();
        setToast(`${result.count} ${result.count === 1 ? "ricetta importata" : "ricette importate"}`);
      } else setToast("Il file non contiene un ricettario valido.");
    } catch {
      setToast("Non sono riuscito a importare il backup.");
    } finally {
      setImporting(false);
    }
  }, [reload]);

  const handleExport = useCallback(async () => {
    try {
      await exportBook();
      setToast("Backup del ricettario esportato.");
    } catch {
      setToast("Esportazione non riuscita.");
    }
  }, []);

  const sortedLatest = [...allRecipes].sort((a,b) =>
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  ).slice(0, 3);

  return (
    <div
      className="library-page"
      onDragOver={event => { event.preventDefault(); setIsDragging(true); }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setIsDragging(false); }}
      onDrop={event => { event.preventDefault(); setIsDragging(false); const file = event.dataTransfer.files?.[0]; if (file) void handleImport(file); }}
    >
      {isDragging && <div className="drop-overlay"><div><span>↥</span><strong>Rilascia qui il backup</strong><small>Importazione del tuo ricettario JSON</small></div></div>}

      <section className="library-hero">
        <div className="library-hero-copy">
          <span className="eyebrow">IL TUO ARCHIVIO DI CUCINA</span>
          <h1>Ogni ricetta<br/><em>ha una storia.</em></h1>
          <p>Le cose che cucini, quelle che vuoi ricordare e quelle da rifare ancora.</p>
          <div className="library-hero-actions">
            <button type="button" className="btn btn-primary" onClick={() => navigate("/aggiungi")}>＋ Nuova ricetta</button>
            <button type="button" className="library-text-button" onClick={() => fileInputRef.current?.click()} disabled={importing}>
              {importing ? "Importazione…" : "Importa backup ↗"}
            </button>
            <input ref={fileInputRef} type="file" accept=".json,application/json" hidden onChange={event => { const file=event.target.files?.[0]; event.target.value=""; if(file) void handleImport(file); }}/>
          </div>
        </div>
        <div className="library-hero-art" aria-hidden="true">
          <div className="hero-art-circle"></div>
          <div className="hero-art-card hero-art-card-back"><span>RICETTE</span><strong>di casa</strong><small>fatte con cura</small></div>
          <div className="hero-art-card hero-art-card-front"><span>✳</span><strong>Buono<br/>da ricordare.</strong><small>HEIRLOOM · VOL. 01</small></div>
          <div className="hero-art-leaf">✳</div>
        </div>
      </section>

      <section className="library-stats">
        <div><strong>{allRecipes.length}</strong><span>ricette raccolte</span></div>
        <i></i>
        <div><strong>{allRecipes.filter(recipe => recipe.starred).length}</strong><span>preferite</span></div>
        <i></i>
        <div><strong>{allRecipes.filter(recipe => recipe.totalTime > 0 && recipe.totalTime <= 30).length}</strong><span>pronte in 30 min</span></div>
        <div className="library-backup-action">
          <button type="button" className="btn btn-ghost" onClick={handleExport}>↓ Esporta backup</button>
        </div>
      </section>

      {allRecipes.length > 0 && (
        <section className="library-recent">
          <div className="section-heading-row">
            <div><span className="section-index">APPENA AGGIUNTE</span><h2>Le ultime dal ricettario</h2></div>
            <button type="button" className="text-action" onClick={() => { setFilters(DEFAULT_FILTERS); window.scrollTo({top:500,behavior:"smooth"}); }}>Vedi tutto ↓</button>
          </div>
          <div className="library-recent-strip">
            {sortedLatest.map((recipe,index) => <button key={recipe.id} type="button" className="recent-recipe" onClick={() => navigate(`/ricette/${recipe.id}`)}>
              <span className="recent-index">0{index+1}</span><strong>{recipe.title}</strong><small>{recipe.cuisine || recipe.dishType || "Nel tuo ricettario"}</small><span className="recent-arrow">↗</span>
            </button>)}
          </div>
        </section>
      )}

      <section className="library-browser" id="ricette">
        <div className="section-heading-row library-browser-heading">
          <div><span className="section-index">LA TUA COLLEZIONE</span><h2>Tutte le ricette</h2><p>{allRecipes.length ? `${allRecipes.length} idee da portare in tavola` : "Comincia a creare il tuo archivio personale"}</p></div>
          <span className="library-result-count">{recipes.length} / {allRecipes.length}</span>
        </div>

        {allRecipes.length > 0 && (
          <div className="library-search-shell">
            <SearchBar filters={filters} onChange={handleFilterChange} allTags={allTags} totalCount={recipes.length}/>
          </div>
        )}

        {loading ? (
          <div className="library-loading-grid">{Array.from({length:6}).map((_,i)=><div className="library-loading-card skeleton" key={i}/>)}</div>
        ) : recipes.length === 0 ? (
          allRecipes.length === 0 ? <EmptyLibrary onAdd={() => navigate("/aggiungi")}/> : (
            <div className="library-no-results"><span>⌕</span><strong>Nessuna ricetta trovata</strong><p>Prova a cambiare termini o filtri di ricerca.</p><button className="btn btn-secondary" onClick={() => setFilters(DEFAULT_FILTERS)}>Azzera filtri</button></div>
          )
        ) : (
          <div className="recipe-grid library-recipe-grid">
            {recipes.map(recipe => <RecipeCard key={recipe.id} recipe={recipe} onToggleStar={toggleStar}/>)}
          </div>
        )}
      </section>
      <footer className="library-footer"><span>HEIRLOOM DIGITAL</span><span>Un posto per le ricette che contano.</span><button type="button" onClick={handleExport}>Backup ↓</button></footer>
      {toast && <Toast message={toast} onDone={() => setToast(null)}/>}
    </div>
  );
}
