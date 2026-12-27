// 關於頁（desktop-about-page design D2；spec「關於頁」）。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render as rtlRender, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { I18nProvider } from "@speclink/ui";
import { openUrl } from "@tauri-apps/plugin-opener";

import { AboutPage, type AboutPageProps } from "../views/settings/AboutPage";
import type { UpdaterState } from "../core/updater";
import { APP_MESSAGES } from "../i18n/messages";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: toastError }) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn().mockResolvedValue(undefined) }));

const zhWrapper = ({ children }: { children: ReactNode }) => (
  <I18nProvider locale="zh-TW" messages={APP_MESSAGES}>
    {children}
  </I18nProvider>
);
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: zhWrapper });

const INFO = {
  appVersion: "0.8.0",
  engineVersion: "v1.44.0",
  platform: "macOS",
  arch: "arm64",
};
const THREE_LINES = "Speclink 0.8.0\nEngine v1.44.0\nPlatform macOS arm64";

function aboutProps(over: Partial<AboutPageProps> = {}): AboutPageProps {
  return {
    appInfo: INFO,
    onLoadAppInfo: vi.fn(),
    updaterState: { phase: "idle" },
    onOpenUpdates: vi.fn(),
    thirdPartyLicenses: null,
    ...over,
  };
}

const row = (label: string) => screen.getByRole("group", { name: label });
const brandCard = () => screen.getByTestId("about-brand");

beforeEach(() => {
  vi.mocked(openUrl).mockClear().mockResolvedValue(undefined);
  toastError.mockClear();
});

describe("AboutPage", () => {
  it("頁標題與說明；進頁即要求載入版本資訊", () => {
    const onLoadAppInfo = vi.fn();
    render(<AboutPage {...aboutProps({ onLoadAppInfo })} />);
    expect(screen.getByRole("heading", { level: 2, name: "关于 Speclink" })).toBeTruthy();
    expect(screen.getByText("版本、许可与链接。")).toBeTruthy();
    expect(onLoadAppInfo).toHaveBeenCalledTimes(1);
  });

  it("品牌卡：鎖版、版本列「0.8.0 · 引擎 v1.44.0 · macOS arm64」與狀態籤、產品描述，無裸標記", () => {
    render(<AboutPage {...aboutProps({ updaterState: { phase: "upToDate" } })} />);
    const card = brandCard();
    expect(within(card).getAllByRole("img", { name: "Speclink" })[0].className).toContain("h-10");
    expect(within(card).getByText("0.8.0 · 引擎 v1.44.0 · macOS arm64")).toBeTruthy();
    expect(within(card).getByText("已是最新")).toBeTruthy();
    expect(within(card).getByText("让 AI 写的每个变更，都对得上规范、查得到证据")).toBeTruthy();
    expect(card.querySelector("[role=img] svg")).toBeNull();
  });

  it.each<[string, UpdaterState, string]>([
    ["未檢查", { phase: "idle" }, "尚未检查"],
    ["检查中", { phase: "checking", manual: true }, "检查中"],
    ["有新版本", { phase: "available", version: "0.9.0" }, "有新版本"],
    ["无法检查", { phase: "checkFailed" }, "无法检查"],
  ])("版本列狀態籤：%s", (_name, state, pill) => {
    render(<AboutPage {...aboutProps({ updaterState: state })} />);
    expect(within(brandCard()).getByText(pill)).toBeTruthy();
  });

  it("狀態籤是按鈕：點擊進更新頁（呼叫 onOpenUpdates 一次）；未注入更新狀態時不顯示", () => {
    const onOpenUpdates = vi.fn();
    const { rerender } = render(<AboutPage {...aboutProps({ updaterState: { phase: "upToDate" }, onOpenUpdates })} />);
    fireEvent.click(within(brandCard()).getByRole("button", { name: "更新状态：已是最新" }));
    expect(onOpenUpdates).toHaveBeenCalledTimes(1);
    rerender(<AboutPage {...aboutProps({ updaterState: undefined })} />);
    expect(within(brandCard()).queryByRole("button", { name: /更新狀態/ })).toBeNull();
  });

  it("頁內沒有版本卡、檢查更新列與更新日誌列", () => {
    render(<AboutPage {...aboutProps()} />);
    expect(screen.queryByRole("region", { name: "版本" })).toBeNull();
    expect(screen.queryByRole("group", { name: "检查更新" })).toBeNull();
    expect(screen.queryByRole("group", { name: "更新日志" })).toBeNull();
    expect(screen.queryByRole("button", { name: "检查更新" })).toBeNull();
  });

  it("版本資訊尚未取得時版本列為「—」、複製鈕缺席", () => {
    render(<AboutPage {...aboutProps({ appInfo: null })} />);
    expect(within(brandCard()).getByText("—")).toBeTruthy();
    expect(within(brandCard()).queryByRole("button", { name: "复制版本信息" })).toBeNull();
  });

  it("Scenario「複製版本資訊」：品牌卡版本列旁的鈕寫入三行到剪貼簿並短暫顯示已複製", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<AboutPage {...aboutProps()} />);
    const copy = within(brandCard()).getByRole("button", { name: "复制版本信息" });
    expect(copy.textContent).toBe("复制");
    fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith(THREE_LINES);
    await waitFor(() => expect(copy.textContent).toBe("已复制"));
  });

  it("連結卡三列整列可點：原始碼、說明文件、回報問題（網址含版本三行）", () => {
    render(<AboutPage {...aboutProps()} />);
    const links = screen.getByRole("region", { name: "链接" });
    const source = within(links).getByRole("button", { name: /源代码/ });
    expect(within(source).getByText("github.com/MomoChenisMe/speclink").className).toContain("font-mono");
    fireEvent.click(source);
    fireEvent.click(within(links).getByRole("button", { name: /说明文档/ }));
    fireEvent.click(within(links).getByRole("button", { name: /反馈问题/ }));
    expect(vi.mocked(openUrl).mock.calls).toEqual([
      ["https://github.com/MomoChenisMe/speclink"],
      ["https://github.com/MomoChenisMe/speclink/tree/main/docs"],
      [`https://github.com/MomoChenisMe/speclink/issues/new?body=${encodeURIComponent(THREE_LINES)}`],
    ]);
  });

  it("Scenario「連結外開」：開啟失敗以失敗 toast 呈現錯誤", async () => {
    vi.mocked(openUrl).mockRejectedValueOnce("not allowed by scope");
    render(<AboutPage {...aboutProps()} />);
    fireEvent.click(screen.getByRole("button", { name: /反馈问题/ }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("not allowed by scope"));
  });

  it("Scenario「授權對話框」：授權條款顯示 LICENSE 全文；關閉後第三方授權分 npm 與 cargo 兩節", async () => {
    const thirdPartyLicenses = {
      npm: [
        { name: "react", version: "19.2.7", license: "MIT" },
        { name: "zustand", version: "5.0.14", license: null },
      ],
      cargo: [
        { name: "anyhow", version: "1.0.80", license: "MIT OR Apache-2.0" },
        { name: "serde", version: "1.0.200", license: "MIT OR Apache-2.0" },
      ],
    };
    render(<AboutPage {...aboutProps({ thirdPartyLicenses })} />);
    expect(within(row("许可协议")).getByText("MIT License · © 2026 MomoChen")).toBeTruthy();
    fireEvent.click(within(row("许可协议")).getByRole("button", { name: "查看" }));
    const license = await screen.findByRole("alertdialog", { name: "许可协议" });
    expect(license.textContent).toContain("Permission is hereby granted, free of charge");
    fireEvent.click(within(license).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    fireEvent.click(within(row("第三方许可")).getByRole("button", { name: "查看" }));
    const dialog = await screen.findByRole("alertdialog", { name: "第三方许可" });
    const sections = within(dialog).getAllByRole("region");
    expect(sections.map((section) => section.getAttribute("aria-label"))).toEqual(["npm", "cargo"]);
    expect(within(sections[0]).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "react 19.2.7 · MIT",
      "zustand 5.0.14 · 未标明",
    ]);
    expect(within(sections[1]).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "anyhow 1.0.80 · MIT OR Apache-2.0",
      "serde 1.0.200 · MIT OR Apache-2.0",
    ]);
  });

  it("第三方清單檔缺席時對話框顯示「清單尚未產生」而非錯誤；cargo 節為空時該節同樣標示", async () => {
    const { unmount } = render(<AboutPage {...aboutProps({ thirdPartyLicenses: null })} />);
    fireEvent.click(within(row("第三方许可")).getByRole("button", { name: "查看" }));
    const dialog = await screen.findByRole("alertdialog", { name: "第三方许可" });
    expect(within(dialog).getByText("清单尚未生成")).toBeTruthy();
    expect(within(dialog).queryAllByRole("listitem")).toHaveLength(0);
    unmount();

    render(
      <AboutPage
        {...aboutProps({ thirdPartyLicenses: { npm: [{ name: "react", version: "19.2.7", license: "MIT" }], cargo: [] } })}
      />,
    );
    fireEvent.click(within(row("第三方许可")).getByRole("button", { name: "查看" }));
    const partial = await screen.findByRole("alertdialog", { name: "第三方许可" });
    const cargo = within(partial).getByRole("region", { name: "cargo" });
    expect(within(cargo).getByText("清单尚未生成")).toBeTruthy();
  });
});
