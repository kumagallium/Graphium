// 資料の「AI の扱い」の印のカタログ（2026-12-22 の議論用）。
//
// 決まっていること:
//   - 状態は 3 つ。信頼できる／印なし（既定）／参照しない。選ぶのは 2 つだけ
//   - 「参照しない」は AI に渡さない。資料は消えず、一覧と検索には出る
//   - 印はフォルダに付け、配下に効く
// ここで見てほしいこと:
//   - 印の形と色（参照しないを警告色にしていない）
//   - フォルダの行に入った姿と、右クリックのメニューの 2 行
//   - 回答の出典に入った姿と、「外した件数」の 1 行
// まだ本物につないでいないもの: 印の保存と、AI の各経路で外す処理。
// 回答の吹き出しはこのストーリーだけの枠で、出典のボタンと下の 1 行が本物の部品。

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { FolderTree } from "../note-context/FolderTree";
import { FolderMenu } from "../note-context/FolderMenu";
import { CitationMark, CitationReferences } from "../ai-assistant/citation-marks";
import { ExcludedSourcesNote } from "./ExcludedSourcesNote";
import { Archive, BadgeCheck, Bot, Download, Folder, Share2 } from "lucide-react";
import { BulkActionBar, type BulkAction } from "@/ui/bulk-action-bar";
import type { Rect } from "@/ui/floating-position";
import { useT } from "../../i18n";
import { TrustBulkMenu } from "./TrustBulkMenu";
import { TrustMark } from "./TrustMark";
import { commonTrust, trustKey, type SourceTrust } from "./trust";

const meta: Meta = {
  title: "Molecules/SourceTrust",
  parameters: { layout: "padded" },
};
export default meta;

type Story = StoryObj;

// デモ用: パン作りの研究室。過去の記録は共有ストレージからまとめて取り込んだ想定
const DEMO_FOLDERS = [
  { value: "文献", count: 42 },
  { value: "過去の記録", count: 0 },
  { value: "過去の記録/2022_天然酵母", count: 118 },
  { value: "過去の記録/2023_高加水", count: 96 },
  { value: "過去の記録/オーブン不調の期間", count: 31 },
  { value: "自分の試作", count: 27 },
];

const DEMO_MARKS: [string, SourceTrust][] = [
  ["文献", "trusted"],
  ["過去の記録/オーブン不調の期間", "excluded"],
];

// ── 印そのもの ──────────────────────────────────────────
export const Marks: Story = {
  name: "印（2 種類と、親から効いているとき）",
  render: () => (
    <div className="p-4 bg-background max-w-[420px] space-y-2 text-sm">
      <div className="flex items-center gap-2">
        <TrustMark trust="trusted" size={14} />
        <span>信頼できる</span>
      </div>
      <div className="flex items-center gap-2">
        <TrustMark trust="excluded" size={14} />
        <span>参照しない</span>
      </div>
      <div className="flex items-center gap-2">
        <TrustMark trust="trusted" inherited size={14} />
        <span className="text-muted-foreground">信頼できる（親フォルダの印が効いている）</span>
      </div>
      <div className="flex items-center gap-2">
        <TrustMark trust="excluded" inherited size={14} />
        <span className="text-muted-foreground">参照しない（親フォルダの印が効いている）</span>
      </div>
      <p className="text-[11px] text-muted-foreground pt-2 leading-relaxed">
        「参照しない」は警告色にしていません。資料の良し悪しではなく、扱いを決める印だからです。
        印なし（まだ判断していない）は何も出しません。
      </p>
    </div>
  ),
};

// ── フォルダの行に入った姿 ──────────────────────────────
export const InFolderTree: Story = {
  name: "フォルダの行（右クリックで付ける・外す）",
  render: () => {
    const [marks, setMarks] = useState(() => new Map<string, SourceTrust>(DEMO_MARKS.map(([p, v]) => [trustKey(p), v])));
    const [selected, setSelected] = useState<string | null>("過去の記録/2022_天然酵母");
    const [menu, setMenu] = useState<{
      folder: { path: string; name: string; noteCount: number };
      position: { top: number; left: number };
    } | null>(null);
    return (
      <div className="p-4 bg-background" style={{ minHeight: 420 }}>
        <div className="max-w-[260px]">
          <FolderTree
            folders={DEMO_FOLDERS}
            selected={selected}
            onSelectFolder={setSelected}
            trustMarks={marks}
            onFolderContextMenu={(folder, position) => setMenu({ folder, position })}
          />
        </div>
        {menu && (
          <FolderMenu
            path={menu.folder.path}
            name={menu.folder.name}
            noteCount={menu.folder.noteCount}
            position={menu.position}
            onClose={() => setMenu(null)}
            onRename={() => {}}
            onDelete={() => {}}
            trust={marks.get(trustKey(menu.folder.path)) ?? null}
            onSetTrust={(path, next) =>
              setMarks((prev) => {
                const copy = new Map(prev);
                if (next) copy.set(trustKey(path), next);
                else copy.delete(trustKey(path));
                return copy;
              })
            }
          />
        )}
        <p className="text-[11px] text-muted-foreground mt-4 leading-relaxed max-w-[420px]">
          フォルダを右クリック →「AI の参照設定」の 2 行から選ぶ。付いている行をもう一度押すと印なしに戻る。
          確認の画面は出ない。「過去の記録」に印を付けると、中の 3 つに薄い印が出る（子に自分の印があれば、そちらが勝つ）。
        </p>
      </div>
    );
  },
};

// ── メニューを開いた姿 ──────────────────────────────────
export const MenuOpen: Story = {
  name: "メニュー（AI の参照設定の 2 行）",
  render: () => {
    const [trust, setTrust] = useState<SourceTrust | null>("excluded");
    const [open, setOpen] = useState(true);
    return (
      <div className="p-6 bg-background" style={{ minHeight: 340 }}>
        <p className="text-xs text-muted-foreground mb-3">
          「名前を変更」と「フォルダを削除」のあいだに 2 行。いまの印にチェックが付く。
          いまの印: <code>{trust ?? "印なし"}</code>
          {!open && (
            <button type="button" className="ml-2 underline" onClick={() => setOpen(true)}>
              もう一度開く
            </button>
          )}
        </p>
        {open && (
          <FolderMenu
            path="過去の記録/オーブン不調の期間"
            name="オーブン不調の期間"
            noteCount={31}
            position={{ top: 110, left: 40 }}
            onClose={() => setOpen(false)}
            onRename={() => {}}
            onDelete={() => {}}
            trust={trust}
            onSetTrust={(_path, next) => setTrust(next)}
          />
        )}
      </div>
    );
  },
};

// ── 一覧で複数選んで付ける ──────────────────────────────
const DEMO_FILES = [
  { id: "f1", name: "2023-06-14 高加水 85% 試作" },
  { id: "f2", name: "2023-06-21 高加水 85% 再試" },
  { id: "f3", name: "2023-07-02 高加水 90% 試作" },
  { id: "f4", name: "2023-07-09 オーブンの温度が上がらない日" },
];

export const InBulkBar: Story = {
  name: "複数選択（一括操作バーの「その他」から付ける）",
  render: () => {
    const t = useT();
    const [marks, setMarks] = useState<Record<string, SourceTrust | null>>({ f4: "excluded" });
    const [selected, setSelected] = useState<Set<string>>(() => new Set(["f1", "f2", "f3"]));
    const [menu, setMenu] = useState<{ top: number; left: number; anchorRect: Rect } | null>(null);
    const ids = [...selected];
    const noop = () => {};
    const primary: BulkAction[] = [
      { id: "share", label: t("bulk.share"), icon: <Share2 size={12} />, onClick: noop },
      { id: "folders", label: t("bulk.folders"), icon: <Folder size={12} />, onClick: noop },
      { id: "knowledge", label: t("bulk.knowledge"), icon: <Bot size={12} />, onClick: noop },
    ];
    const more: BulkAction[] = [
      { id: "export", label: t("bulk.export"), icon: <Download size={12} />, onClick: noop },
      {
        id: "trust",
        label: t("trust.bulk"),
        icon: <BadgeCheck size={12} />,
        onClick: (e) => {
          // 「その他」のメニューは押すと閉じるので、押した時点の位置を覚えて小窓を出す
          const rect = e.currentTarget.getBoundingClientRect();
          setMenu({
            top: rect.bottom + 4,
            left: rect.left,
            anchorRect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
          });
        },
      },
      { id: "archive", label: t("bulk.archive"), icon: <Archive size={12} />, onClick: noop },
    ];
    return (
      <div className="p-4 bg-background max-w-[640px]" style={{ minHeight: 420 }}>
        {selected.size > 0 && (
          <BulkActionBar count={selected.size} onClear={() => setSelected(new Set())} primary={primary} more={more} onDelete={noop} />
        )}
        <ul className="mt-2 divide-y divide-border border-y border-border text-sm">
          {DEMO_FILES.map((f) => (
            <li key={f.id} className="flex items-center gap-2 py-1.5">
              <input
                type="checkbox"
                aria-label={f.name}
                checked={selected.has(f.id)}
                onChange={() =>
                  setSelected((prev) => {
                    const copy = new Set(prev);
                    if (copy.has(f.id)) copy.delete(f.id);
                    else copy.add(f.id);
                    return copy;
                  })
                }
              />
              <span className="flex-1 truncate">{f.name}</span>
              {marks[f.id] && <TrustMark trust={marks[f.id]!} />}
            </li>
          ))}
        </ul>
        {menu && (
          <TrustBulkMenu
            trust={commonTrust(ids.map((id) => marks[id]))}
            position={{ top: menu.top, left: menu.left }}
            anchorRect={menu.anchorRect}
            onClose={() => setMenu(null)}
            onChange={(next) => setMarks((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, next])) }))}
          />
        )}
        <p className="text-[11px] text-muted-foreground mt-4 leading-relaxed">
          「その他」→「AI の参照設定…」→ 2 行から選ぶ。選んだ全部に付く。選択は付けたあとも残る（続けて別の操作ができる）。
          選んだ全部が同じ印ならチェックが付き、もう一度押すと印なしに戻る。印が混ざっているときはチェックを出さず、押した印にそろえる。
          一覧の行はこのストーリーだけの枠（実物の一覧への印は、つなぎ込みのときに入れる）。
        </p>
      </div>
    );
  },
};

// ── 回答の出典に入った姿 ────────────────────────────────
export const InAnswer: Story = {
  name: "回答の出典（信頼できるの印と、外した件数）",
  render: () => (
    <div className="p-4 bg-background max-w-[520px]">
      <div className="rounded-xl border border-border bg-card px-3 py-2 text-sm leading-relaxed">
        <p>
          加水率を 80% より上げると、気泡は大きくなりますが、成形が難しくなります
          <CitationMark mark={{ number: 1, title: "高加水の生地の扱い（総説）", line: -1, raw: "" }} target={{ ref: "asset:demo-review", trusted: true, open: () => {} }} />
          。研究室の記録では、85% で側面が割れた例が 3 回あります
          <CitationMark mark={{ number: 2, title: "2023-06-14 高加水 85% 試作", line: -1, raw: "" }} target={{ ref: "note:demo-note", trusted: false, open: () => {} }} />
          。
        </p>
        <CitationReferences
          references={[
            { number: 1, title: "高加水の生地の扱い（総説）", ref: "asset:demo-review" },
            { number: 2, title: "2023-06-14 高加水 85% 試作", ref: "note:demo-note" },
          ]}
          targetOf={(r) => ({ ref: r.ref, trusted: r.number === 1, open: () => {} })}
        />
        <ExcludedSourcesNote count={31} />
      </div>
      <p className="text-[11px] text-muted-foreground mt-3 leading-relaxed">
        「信頼できる」のフォルダの資料は、題の右に印が出る。印なしの資料は今まで通り。
        「参照しない」の資料は AI に渡らないので出典には出ず、下の 1 行で外した件数だけを伝える。
        0 件のときは 1 行を出さない。
      </p>
    </div>
  ),
};
