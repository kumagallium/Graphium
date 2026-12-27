// @vitest-environment jsdom
// 設定「入れた画像を AI でも文字にする」: オンで AI がつながっているときだけ、端末が読み終えた画像を積む
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, cleanup } from "@testing-library/react";

const enabled = vi.hoisted(() => ({ value: false }));
const enqueueAiRead = vi.hoisted(() => vi.fn());
vi.mock("../settings/store", () => ({ isAiImageReadEnabled: () => enabled.value }));
vi.mock("./ai-read-entry", () => ({ queueAiReadAuto: enqueueAiRead }));
vi.mock("../asset-browser/media-index", () => ({ MATERIAL_DEVICE_READ_EVENT: "graphium:material-device-read" }));

import { useAutoAiRead } from "./use-auto-ai-read";

const fire = (detail: unknown) =>
  window.dispatchEvent(new CustomEvent("graphium:material-device-read", { detail }));

beforeEach(() => {
  vi.clearAllMocks();
  enabled.value = false;
});
afterEach(cleanup);

describe("useAutoAiRead", () => {
  it("既定（オフ）では積まない", () => {
    renderHook(() => useAutoAiRead(true));
    fire({ fileId: "img-1", mimeType: "image/jpeg" });
    expect(enqueueAiRead).not.toHaveBeenCalled();
  });

  it("オンでも AI がつながっていなければ積まない", () => {
    enabled.value = true;
    renderHook(() => useAutoAiRead(false));
    fire({ fileId: "img-1" });
    expect(enqueueAiRead).not.toHaveBeenCalled();
  });

  it("オンで AI がつながっていれば、読み終えた画像を積む", () => {
    enabled.value = true;
    renderHook(() => useAutoAiRead(true));
    fire({ fileId: "img-1", mimeType: "image/png" });
    expect(enqueueAiRead).toHaveBeenCalledTimes(1);
    expect(enqueueAiRead.mock.calls[0][0]).toEqual([{ fileId: "img-1", mimeType: "image/png" }]);
  });

  it("fileId の無い合図は無視する", () => {
    enabled.value = true;
    renderHook(() => useAutoAiRead(true));
    fire({ fileId: 42 });
    fire(null);
    expect(enqueueAiRead).not.toHaveBeenCalled();
  });
});
