import { useEffect, useState } from "react";
import { skyImage, themeBackground, type Theme } from "../lib/themes.ts";

type Layer = { theme: Theme; id: number };
let nextId = 0;

/**
 * The painted sky behind the whole window: one matte gouache painting per theme, scaled to cover,
 * clouds kept along the bottom and the open sky above. The theme's color fills the window until
 * its painting is decoded; a new painting then fades in over the one before, which is dropped.
 */
export function Sky({ theme }: { theme: Theme }) {
  const [layers, setLayers] = useState<Layer[]>([]);

  useEffect(() => {
    let live = true;
    const image = new Image();
    image.src = skyImage(theme);
    // A painting that fails to load leaves the theme's color in place, never an empty window.
    void image
      .decode()
      .then(() => live && setLayers((prev) => [...prev.filter((l) => l.theme !== theme), { theme, id: nextId++ }]))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [theme]);

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 transition-colors duration-700" style={{ backgroundColor: themeBackground(theme) }}>
      {layers.map((layer) => (
        <div
          key={layer.id}
          className="yume-sky-in absolute inset-0 bg-cover bg-bottom bg-no-repeat"
          style={{ backgroundImage: `url("${skyImage(layer.theme)}")` }}
          onAnimationEnd={() =>
            setLayers((prev) => {
              const at = prev.findIndex((l) => l.id === layer.id);
              return at > 0 ? prev.slice(at) : prev;
            })
          }
        />
      ))}
    </div>
  );
}
