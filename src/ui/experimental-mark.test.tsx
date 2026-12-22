// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "../i18n";
import { ExperimentalMark } from "./experimental-mark";

const backend = vi.hoisted(() => ({ value: null as object | null }));
vi.mock("../lib/in-process-backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/in-process-backend")>()),
  getInProcessBackend: () => backend.value,
}));

afterEach(cleanup);

describe("試作の印", () => {
  const show = () => render(<LocaleProvider><ExperimentalMark /></LocaleProvider>).container.textContent;

  it("パソコンでは出す", () => {
    backend.value = null;
    expect(show()).not.toBe("");
  });

  it("iPad では出さない（App Store の審査ガイドライン 2.2）", () => {
    backend.value = {};
    expect(show()).toBe("");
  });
});
