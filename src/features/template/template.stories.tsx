// テンプレート適用のストーリー
//
// 計画テンプレートは「対象と詳細ノートを紐付けるインデックステーブル付き比較プラン」
// （template.plan.desc / マニュアル）なので、挿入された「対象と条件」の表は
// インデックステーブル（行からノートを作れる表）になっていなければならない。
//   - 行頭にノート作成ボタン（「S-01 のノートを作成」）が出る
//   - 1 列目の列ハンドル（⋮⋮）に「ノートへのリンク」（オン）が出る（= 登録済み）
// を目視確認する。適用はアプリと同じ insertTemplateDef（features/template/insert.ts）で行う
// （挿入前に id を振る → columnTypes の path を id に解決 → insertBlocks →
//   先頭列名をキーに tableMeta へ note-link を付ける）。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { SandboxEditor } from "../../base/editor";
import "../../app.css";
import { t } from "../../i18n";
import {
  LabelStoreProvider,
  ProvLabelsEnabledProvider,
} from "../context-label/store";
import { LinkStoreProvider } from "../block-link/store";
import { TableMetaStoreProvider, useTableMetaStore } from "../table-meta/store";
import { MediaInlineLabelProvider } from "../inline-label/media-store";
import { MediaOcrProvider } from "../media-ocr/store";
import { BlockAlignmentProvider } from "../block-alignment/store";
import { AiAssistantProvider } from "../ai-assistant/store";
import { IndexTableIconLayer } from "../index-table/icon-layer";
import { NoteSideMenu } from "../../components/side-menu";
import { getAllTemplates } from "./templates";
import { insertTemplateDef } from "./insert";
import { TemplatePickerModal } from "./TemplatePickerModal";
import type { GraphiumPage } from "../../lib/document-types";
import {
  __setUserTemplateProviderForTest,
  saveUserTemplate,
  type UserTemplateProvider,
} from "./user-template-store";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 16, color: "#c26356", fontSize: 13 }}>
          <strong>描画エラー:</strong> {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

function EditorProviders({ children }: { children: ReactNode }) {
  return (
    <ProvLabelsEnabledProvider enabled={false}>
      <LabelStoreProvider>
        <LinkStoreProvider>
          <TableMetaStoreProvider>
            <MediaInlineLabelProvider>
              <MediaOcrProvider>
                <BlockAlignmentProvider>
                  <AiAssistantProvider aiAvailable={false}>{children}</AiAssistantProvider>
                </BlockAlignmentProvider>
              </MediaOcrProvider>
            </MediaInlineLabelProvider>
          </TableMetaStoreProvider>
        </LinkStoreProvider>
      </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
  );
}

/**
 * テンプレートをエディタに適用するデモ本体。
 * applyColumnTypes=false は修正前の見え方（表が素の table のまま）を比較用に再現する。
 */
function TemplateDemoInner({
  templateId,
  applyColumnTypes,
}: {
  templateId: string;
  applyColumnTypes: boolean;
}) {
  const editorRef = useRef<any>(null);
  const store = useTableMetaStore();
  const storeRef = useRef(store);
  storeRef.current = store;
  const appliedRef = useRef(false);

  const handleEditorReady = useCallback(
    (editor: any) => {
      editorRef.current = editor;
      if (appliedRef.current) return;
      appliedRef.current = true;

      const tmpl = getAllTemplates().find((x) => x.id === templateId);
      if (!tmpl) return;
      // 先頭の空段落をスラッシュのブロックに見立てて挿す（挿入後に消える）
      const trigger = (editor.document as any[])[0];
      insertTemplateDef(
        editor,
        trigger,
        tmpl,
        {
          setLabel: () => {},
          setAttributes: () => {},
          addLink: () => {},
          setColumnChoices: () => {},
          setCaption: () => {},
          setSource: () => {},
          setMediaLabel: () => {},
          // 比較用（applyColumnTypes=false）は列のふるまいを付けない
          addColumnType: (blockId, columnName, type) => {
            if (applyColumnTypes) storeRef.current.addColumnType(blockId, columnName, type);
          },
        },
        t,
      );
    },
    [templateId, applyColumnTypes],
  );

  return (
    // 行頭アイコンは表の左 76px に fixed で出るので、左に余白を取る
    <div
      data-label-wrapper
      style={{
        position: "relative",
        maxWidth: 760,
        border: "1px solid #e5e7eb",
        borderRadius: 12,
        padding: "20px 16px 16px 100px",
      }}
    >
      <SandboxEditor
        initialContent={[{ type: "paragraph", content: [] }]}
        sideMenu={NoteSideMenu}
        onEditorReady={handleEditorReady}
      />
      <IndexTableIconLayer editorRef={editorRef} />
    </div>
  );
}

const meta: Meta = {
  title: "Features/Template",
  parameters: { layout: "padded" },
};
export default meta;

export const PlanTemplate: StoryObj = {
  name: "計画テンプレート（表が行ごとのノートを持つ表になる）",
  render: () => (
    <ErrorBoundary>
      <EditorProviders>
        <TemplateDemoInner templateId="plan" applyColumnTypes />
      </EditorProviders>
    </ErrorBoundary>
  ),
};

export const PlanTemplateWithoutColumnTypes: StoryObj = {
  name: "（比較）columnTypes を適用しない場合 — 素の table のまま",
  render: () => (
    <ErrorBoundary>
      <EditorProviders>
        <TemplateDemoInner templateId="plan" applyColumnTypes={false} />
      </EditorProviders>
    </ErrorBoundary>
  ),
};

// ── 自分のテンプレートが並ぶピッカー ──
// 偽の保存先（Map の appData）を差し込み、公式 → 自分 の順で並ぶ様子を確認する。
// ホバーで右端に「名前を変更」「削除」が出る。

function UserTemplatePickerDemo() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const store = new Map<string, unknown>();
    const provider: UserTemplateProvider = {
      readAppData: async (k) => (store.has(k) ? store.get(k)! : null),
      writeAppData: async (k, v) => {
        store.set(k, structuredClone(v));
      },
      listAppDataKeys: async (p) => [...store.keys()].filter((k) => k.startsWith(p)),
      deleteAppData: async (k) => {
        store.delete(k);
      },
    };
    __setUserTemplateProviderForTest(provider);
    const page = (title: string) =>
      ({ id: "p", title, blocks: [{ id: "b", type: "paragraph" }], labels: {} }) as unknown as GraphiumPage;
    void (async () => {
      await saveUserTemplate({ title: "焼結の実験手順", description: "電気炉での焼結", page: page("a"), provider });
      await saveUserTemplate({ title: "週次の振り返り", page: page("b"), provider });
      setReady(true);
    })();
    return () => __setUserTemplateProviderForTest(null);
  }, []);
  if (!ready) return null;
  return <TemplatePickerModal onSelect={() => {}} onSelectUser={() => {}} onClose={() => {}} />;
}

export const PickerWithUserTemplates: StoryObj = {
  name: "ピッカー（自分のテンプレートが並ぶ）",
  parameters: { layout: "fullscreen" },
  render: () => <UserTemplatePickerDemo />,
};
