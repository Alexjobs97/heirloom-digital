import { memo, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import type { Recipe } from "../types";
import { formatTime } from "../lib/scaling";
import { useCardImageLoader } from "../hooks/useCoverImage";

const RecipeCard = memo(function RecipeCard({
  recipe,
  onToggleStar,
}: {
  recipe: Recipe;
  onToggleStar?: (id: string) => void;
}) {
  const navigate = useNavigate();
  const hasCoverImage = !!(recipe.coverImage || recipe._hasCoverImage);
  const { src: imgSrc, setRef } = useCardImageLoader(recipe.id, hasCoverImage);
  const isQuick = recipe.totalTime > 0 && recipe.totalTime <= 30;

  const handleOpen = useCallback(() => navigate(`/ricette/${recipe.id}`), [navigate, recipe.id]);
  const handleStar = useCallback((event: React.MouseEvent) => {
    event.stopPropagation();
    onToggleStar?.(recipe.id);
  }, [onToggleStar, recipe.id]);

  return (
    <article
      ref={setRef}
      className="recipe-card recipe-card-rework"
      role="button"
      tabIndex={0}
      aria-label={`Apri ${recipe.title}`}
      onClick={handleOpen}
      onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); handleOpen(); } }}
    >
      <div className="recipe-card-media">
        {imgSrc ? <img src={imgSrc} alt="" loading="lazy" decoding="async"/> : (
          <div className="recipe-card-placeholder"><span>✳</span><small>HEIRLOOM</small></div>
        )}
        <div className="recipe-card-media-badges">
          {isQuick && <span className="recipe-card-badge quick">30 MIN</span>}
          {recipe.starred && <span className="recipe-card-badge favorite">♥</span>}
        </div>
        {onToggleStar && <button type="button" className={`recipe-card-heart ${recipe.starred ? "active" : ""}`} onClick={handleStar} aria-label={recipe.starred ? "Rimuovi dai preferiti" : "Aggiungi ai preferiti"}>{recipe.starred ? "♥" : "♡"}</button>}
      </div>
      <div className="recipe-card-content">
        <div className="recipe-card-tags">
          {recipe.cuisine && <span>{recipe.cuisine}</span>}
          {recipe.dishType && <span>{recipe.dishType}</span>}
          {!recipe.cuisine && !recipe.dishType && recipe.tags.slice(0,1).map(tag => <span key={tag}>{tag}</span>)}
        </div>
        <h3>{recipe.title}</h3>
        <div className="recipe-card-bottom">
          <span>{recipe.totalTime > 0 ? formatTime(recipe.totalTime) : "Tempo n.d."}</span>
          <i/>
          <span>{recipe.yield === 1 ? "1 porzione" : `${recipe.yield} porzioni`}</span>
          {recipe.difficulty && <><i/><span>{recipe.difficulty}</span></>}
        </div>
      </div>
    </article>
  );
});

export default RecipeCard;
