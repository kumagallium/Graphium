// 共有物 1 件ぶんのエラー境界。
//
// 共有フォルダから来た値が原因で描画に失敗しても、その 1 件（引用カード・一覧の 1 行）だけを
// 「表示できません」にして、ノートとアプリ全体は動かし続ける。

import { Component, type ErrorInfo, type ReactNode } from "react";
import { t } from "../../i18n";

type Props = {
  children: ReactNode;
  /** 表の行のように、置ける要素が決まっている場所では差し替える */
  fallback?: ReactNode;
};

export class SharedItemBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.warn("[shared] 共有物を表示できません:", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      this.props.fallback ?? (
        <div role="alert" className="text-xs text-muted-foreground p-2">
          {t("library.itemBroken")}
        </div>
      )
    );
  }
}

/** 渡した関数の描画を子の側で行う（中で投げた例外を外の境界で受けられるようにする） */
export function RenderInChild({ render }: { render: () => ReactNode }) {
  return <>{render()}</>;
}
