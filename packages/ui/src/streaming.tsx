import { cx } from "./cx.ts";

/**
 * Indicateur « en train d'écrire » : trois touches de peinture qui respirent.
 * Seule animation permanente de l'app ; désactivée si l'utilisateur réduit les animations.
 */
export function StreamingMark({ className, label = "En cours" }: { className?: string; label?: string }) {
  return (
    <span role="status" aria-label={label} className={cx("yume-streaming inline-flex items-center gap-[3px]", className)}>
      <i />
      <i />
      <i />
    </span>
  );
}
