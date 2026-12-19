/**
 * In the Tauri window, links (e.g. map attribution) would otherwise navigate the app's own webview.
 * Route every external http(s) link to the system browser instead.
 */
import { openUrl } from "@tauri-apps/plugin-opener";

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function installExternalLinkHandler(): () => void {
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || !/^https?:/i.test(a.href)) return;
    if (a.origin === window.location.origin) return;
    e.preventDefault();
    if (isTauri()) void openUrl(a.href);
    else window.open(a.href, "_blank", "noopener");
  };
  document.addEventListener("click", onClick);
  return () => document.removeEventListener("click", onClick);
}
