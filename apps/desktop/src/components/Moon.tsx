import { cx } from "@yume/ui";

/**
 * Le logo : la lune peinte sur son morceau de ciel, découpée en disque.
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
      style={{
        width: size,
        height: size,
        ...(floating
          ? {
              // Le fond bleu du logo se fond dans le ciel : seule la lune reste.
              maskImage: "radial-gradient(circle closest-side, #000 62%, transparent 78%)",
              WebkitMaskImage: "radial-gradient(circle closest-side, #000 62%, transparent 78%)",
            }
          : { boxShadow: "0 0 0 1px rgb(255 255 255 / 0.22)" }),
      }}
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
