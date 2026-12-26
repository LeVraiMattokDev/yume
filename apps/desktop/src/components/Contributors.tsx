import { useT } from "../i18n/index.ts";
import { CONTRIBUTORS } from "../lib/contributors.ts";
import { openExternal } from "../lib/open-external.ts";
import { openScreen } from "../state/store.ts";
import { Modal } from "./Modal.tsx";

/** The contributors of Yume (Settings). */
export function Contributors() {
  const t = useT();
  return (
    <Modal
      title={t.contributors.title}
      onClose={() => openScreen(null)}
      width={460}
    >
      <div>
        <ul className="space-y-1.5">
          {CONTRIBUTORS.map(({ login, role }) => (
            <li
              className="flex items-center gap-2 text-sm text-ink"
              key={login}
            >
              <img
                className="size-8 rounded-full"
                src={`/contributors/${login}.png`}
                alt=""
              />
              <a
                href={`https://github.com/${login}`}
                onClick={(e) => {
                  e.preventDefault();
                  void openExternal(e.currentTarget.href).catch(() => {});
                }}
              >
                {login}
              </a>
              <span className="ml-auto text-ink-mute">
                {t.contributors[role]}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
