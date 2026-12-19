import { cx } from "@yume/ui";

/**
 * Le logo : la lune peinte sur son morceau de ciel bleu, découpée en disque. Identique dans tous les thèmes.
 * `floating` ajoute l'ombre encre au sol, comme les objets en suspension des affiches.
 */
export function Moon({ size = 32, floating = false, className }: { size?: number; floating?: boolean; className?: string }) {
  const img = (
    <img
      src="/yume-moon.png"
      alt=""
      width={size}
      height={size}
      draggable={false}
      className={cx("block rounded-full select-none", floating && "yume-float")}
      // Le logo garde toujours son disque bleu d'origine, quel que soit le ciel : jamais masqué ni recoloré.
      style={{ width: size, height: size, boxShadow: floating ? "0 0 0 1.5px rgb(255 255 255 / 0.28)" : "0 0 0 1px rgb(255 255 255 / 0.22)" }}
    />
  );
  if (!floating) return <span className={className}>{img}</span>;
  return (
    <span className={cx("relative inline-flex flex-col items-center", className)}>
      {img}
      <span
        aria-hidden="true"
        className="yume-float-shadow mt-1 block rounded-[50%]"
        style={{
          width: size * 0.62,
          height: Math.max(8, size * 0.09),
          background: "radial-gradient(closest-side, rgb(9 24 61 / 0.55), rgb(9 24 61 / 0))",
        }}
      />
    </span>
  );
}
