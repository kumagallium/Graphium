// 手書きを書く画面（試作）のストーリー
// ペン・指・マウスで書き、「ノートに入れる」で切り出した画像を下に出す

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { Button } from "../../ui";
import { InkPad, type InkPadResult } from "./InkPad";

const meta: Meta = {
  title: "Features/Ink/InkPad",
  parameters: { layout: "padded" },
};
export default meta;

function Demo({ failOnce = false }: { failOnce?: boolean }) {
  const [open, setOpen] = useState(true);
  const [failed, setFailed] = useState(false);
  const [image, setImage] = useState<{ url: string; result: InkPadResult } | null>(null);
  useEffect(() => () => {
    if (image) URL.revokeObjectURL(image.url);
  }, [image]);
  return (
    <div className="flex flex-col items-start gap-3 text-sm text-foreground">
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        書く画面を開く
      </Button>
      {image && (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">
            入れた画像（{image.result.width} × {image.result.height} 画素・表示幅 {image.result.cssWidth}px）
          </span>
          <img src={image.url} alt="" style={{ width: image.result.cssWidth, border: "1px solid var(--color-border)" }} />
        </div>
      )}
      <InkPad
        open={open}
        onClose={() => setOpen(false)}
        onDone={async (result) => {
          if (failOnce && !failed) {
            setFailed(true);
            throw new Error("upload failed");
          }
          setImage({ url: URL.createObjectURL(result.blob), result });
          setOpen(false);
        }}
      />
    </div>
  );
}

export const Default: StoryObj = {
  name: "書く画面",
  render: () => <Demo />,
};

export const SaveFails: StoryObj = {
  name: "保存に失敗（1 回目だけ）",
  render: () => <Demo failOnce />,
};
