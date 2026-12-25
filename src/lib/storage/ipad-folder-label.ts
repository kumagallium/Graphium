// iPad で選んだフォルダのパスを、人が読める形にする。
//
// iPad のパスはアプリの外の仕組み（iCloud・「このiPad内」・ファイルサーバー）の内側の長い名前になり、
// そのまま見せても読めない。例:
//   /private/var/mobile/Library/Mobile Documents/com~apple~CloudDocs/Graphium     → iCloud Drive › Graphium
//   /private/var/mobile/Containers/Shared/AppGroup/<ID>/File Provider Storage/Lab  → このiPad内 › Lab
//   /private/var/mobile/Library/LiveFiles/com.apple.filesystems.smbclientd/<ID>/share/Lab → サーバー › share › Lab
// 見分けられないものは、最後の 2 段だけを見せる。

export type IpadFolderPlace = "icloud" | "onDevice" | "server" | "appDefault" | "other";

export type IpadFolderLabel = {
  place: IpadFolderPlace;
  /** 場所の下の名前（段ごと）。appDefault では空 */
  parts: string[];
};

function splitAfter(path: string, marker: string): string[] | null {
  const i = path.indexOf(marker);
  if (i < 0) return null;
  return path
    .slice(i + marker.length)
    .split("/")
    .filter((s) => s.length > 0);
}

/**
 * パスを場所と名前に分ける。
 * defaultRoot: アプリの中の既定の保存先（同じなら appDefault）
 */
export function ipadFolderLabel(path: string, defaultRoot?: string): IpadFolderLabel {
  const p = path.replace(/(?<!\/)\/+$/, "");
  if (defaultRoot && p === defaultRoot.replace(/(?<!\/)\/+$/, "")) return { place: "appDefault", parts: [] };

  const icloud = splitAfter(p, "/Mobile Documents/com~apple~CloudDocs");
  if (icloud) return { place: "icloud", parts: icloud };
  // ほかのアプリの iCloud の置き場（Mobile Documents/iCloud~com~example~app/Documents/...）
  const appIcloud = splitAfter(p, "/Mobile Documents/");
  if (appIcloud) {
    const [, ...rest] = appIcloud;
    return { place: "icloud", parts: rest[0] === "Documents" ? rest.slice(1) : rest };
  }
  const onDevice = splitAfter(p, "/File Provider Storage");
  if (onDevice) return { place: "onDevice", parts: onDevice };
  // ファイルサーバー（SMB）: smbclientd/<ID>/<共有名>/...。<ID> は見せない
  const server = splitAfter(p, "/com.apple.filesystems.smbclientd/");
  if (server) return { place: "server", parts: server.slice(1) };

  const all = p.split("/").filter((s) => s.length > 0);
  return { place: "other", parts: all.slice(-2) };
}
