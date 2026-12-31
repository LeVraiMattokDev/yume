import { memo, type ComponentProps } from "react";
import { optionalModule } from "../lib/use-optional-module.ts";

type Renderers = typeof import("./Markdown.tsx");
type Props = ComponentProps<Renderers["Markdown"]> | ComponentProps<Renderers["ReplyText"]>;
const useRenderers = optionalModule(() => import("./Markdown.tsx"));

/** Keep the reply selectable during the first download and when a phone loses its connection. */
export const RichText = memo(function RichText(props: Props) {
  const render = useRenderers();
  if (!render) return <div data-select-root className="yume-prose whitespace-pre-wrap">{props.text}</div>;
  return "messageId" in props ? <render.ReplyText {...props} /> : <render.Markdown {...props} />;
});
