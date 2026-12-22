import type { Baku, BakuState } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { deleteBaku, openBaku } from "../../state/bakus.ts";
import { attempt, call } from "../../state/store.ts";
import type { MenuEntry } from "../ContextMenu.tsx";
import { IconCrescent, IconPencil, IconRefresh, IconTrash } from "../icons.tsx";

const icon = { width: 16, height: 16 };

/** What can be done to a Baku from anywhere: its card, its face, its room. */
export function useBakuMenu() {
  const t = useT();
  return (baku: Baku, state: BakuState | undefined): MenuEntry[] => [
    { id: "edit", label: t.baku.menu.edit, icon: <IconPencil {...icon} />, onSelect: () => openBaku(baku, "settings") },
    {
      id: "sleep",
      label: t.baku.menu.sleep,
      icon: <IconCrescent {...icon} />,
      disabled: state?.browser !== "on",
      onSelect: () => attempt(call("bakus.sleep", { bakuId: baku.id }, 60_000)),
    },
    {
      id: "clear",
      label: t.baku.menu.clear,
      icon: <IconRefresh {...icon} />,
      ask: { title: t.baku.menu.clearTitle(baku.name), note: t.baku.menu.clearNote, action: t.baku.menu.clearAction },
      onSelect: () => attempt(call("bakus.clear", { bakuId: baku.id }, 60_000)),
    },
    { id: "sep-delete", separator: true },
    {
      id: "delete",
      label: t.common.delete,
      icon: <IconTrash {...icon} />,
      danger: true,
      ask: { title: t.baku.menu.deleteTitle(baku.name), note: t.baku.menu.deleteNote, action: t.common.delete },
      onSelect: () => attempt(deleteBaku(baku)),
    },
  ];
}
