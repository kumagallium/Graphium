// リンクに重ねて出るツールバー。BlockNote 既定の「開く」は window.open を noopener なしで
// 呼ぶ（開いた先のページがこちらのタブを差し替えられる）ので、そのボタンだけを差し替える。
// ほかのボタン（編集・削除）は BlockNote のまま。

import {
  DeleteLinkButton,
  EditLinkButton,
  LinkToolbar,
  useComponentsContext,
  useDictionary,
  type LinkToolbarProps,
} from "@blocknote/react";
import { ExternalLink } from "lucide-react";
import { openEditorLink } from "./open-link-in-side-peek";

export function SafeOpenLinkButton({ url }: Pick<LinkToolbarProps, "url">) {
  const Components = useComponentsContext()!;
  const dict = useDictionary();
  return (
    <Components.LinkToolbar.Button
      className="bn-button"
      mainTooltip={dict.link_toolbar.open.tooltip}
      label={dict.link_toolbar.open.tooltip}
      isSelected={false}
      onClick={() => openEditorLink(url)}
      // 標準ボタンのアイコンは 1em（文字サイズ）で描かれる
      icon={<ExternalLink size="1em" />}
    />
  );
}

export function SafeLinkToolbar(props: LinkToolbarProps) {
  return (
    <LinkToolbar {...props}>
      <EditLinkButton
        url={props.url}
        text={props.text}
        range={props.range}
        setToolbarOpen={props.setToolbarOpen}
        setToolbarPositionFrozen={props.setToolbarPositionFrozen}
      />
      <SafeOpenLinkButton url={props.url} />
      <DeleteLinkButton range={props.range} setToolbarOpen={props.setToolbarOpen} />
    </LinkToolbar>
  );
}
