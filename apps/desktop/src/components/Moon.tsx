import { cx } from "@yume/ui";

/**
 * The logo: the painted moon on its disc of blue sky. Identical in every theme.
 * `floating` adds the ink shadow underneath, like the floating objects of the posters.
 */
export function Moon({ size = 32, floating = false, className }: { size?: number; floating?: boolean; className?: string }) {
  const img = (
    <img
      src="/icons/moon.webp"
      alt=""
      width={size}
      height={size}
      draggable={false}
      className={cx("block rounded-full select-none", floating && "yume-float")}
      // The logo always keeps its original blue disc, whatever the sky: never masked or recolored.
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
