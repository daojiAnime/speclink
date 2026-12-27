// 技能檔提示卡與確認框（desktop-app spec「指令檔過期提示」；desktop-notice-relocation
// design D1）：卡在專案欄底部、三態文案帶檔案數、整張可點開框；框內三列資訊、按鈕依
// 狀態（過期／缺失：稍後、保留現狀、更新／安裝；較新：保留現狀、更新 Speclink）；更新
// 失敗的錯誤留在內容卡下方可重試。原 assetUpdatePrompt.test.tsx 的案例逐條搬到這裡。
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render as rtlRender, screen, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { I18nProvider, SEMANTIC_TONE } from "@speclink/ui";

import type { AssetPromptState } from "../assetPrompt";
import { AssetNoticeCard } from "../components/AssetNoticeCard";
import { AssetNoticeDialog, type AssetNoticeDialogProps } from "../components/AssetNoticeDialog";
import { APP_MESSAGES } from "../i18n/messages";

const zhWrapper = ({ children }: { children: ReactNode }) => (
  <I18nProvider locale="zh-TW" messages={APP_MESSAGES}>
    {children}
  </I18nProvider>
);

function render(ui: ReactElement) {
  return rtlRender(ui, { wrapper: zhWrapper });
}

const NONE = { state: "none" } as const;
const STALE: AssetPromptState = { kind: "stale", fileCount: 3, version: "v1.3.0", projectVersion: "v0.9.0", migration: NONE };
const MISSING: AssetPromptState = { kind: "missing", fileCount: 12, version: "v1.3.0", projectVersion: null, migration: NONE };
const NEWER: AssetPromptState = { kind: "newer", fileCount: 2, version: "v1.3.0", projectVersion: "v1.4.0", migration: NONE };

// remote 專案：基準是 Server 提供的技能（version＝Server 的版本）。
const REMOTE_STALE: AssetPromptState = {
  kind: "stale",
  fileCount: 1,
  version: "v1.58.0",
  projectVersion: "v1.56.0",
  migration: NONE,
  server: { appVersion: "v1.57.0", appOlder: false },
};
const REMOTE_MISSING: AssetPromptState = { ...REMOTE_STALE, kind: "missing", fileCount: 19, projectVersion: null };
const REMOTE_OLD_APP: AssetPromptState = { ...REMOTE_STALE, server: { appVersion: "v1.57.0", appOlder: true } };

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("AssetNoticeCard", () => {
  it.each([
    ["过期", STALE, "技能文件是旧版", "更新会改写 3 个文件"],
    ["缺失", MISSING, "尚未安装技能文件", "安装会新建 12 个文件"],
    ["較新", NEWER, "技能文件比 Speclink 新", "更新 Speclink 才能安全改写"],
  ])("%s態：一句標題、一句說明（代入文件數）", (_label, prompt, title, desc) => {
    render(<AssetNoticeCard prompt={prompt} onOpen={vi.fn()} />);
    const card = screen.getByTestId("asset-notice-card");
    expect(card.getAttribute("aria-label")).toBe(title);
    expect(card.textContent).toContain(title);
    expect(card.textContent).toContain(desc);
  });

  it("整張可點：呼叫 onOpen；琥珀淡底、琥珀圖示、非 dialog 語意", () => {
    const onOpen = vi.fn();
    render(<AssetNoticeCard prompt={STALE} onOpen={onOpen} />);
    const card = screen.getByRole("button", { name: "技能文件是旧版" });
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(card.className).toContain("bg-status-warning/10");
    expect(card.className).toContain("border-status-warning/40");
    expect(card.querySelector("svg")?.getAttribute("class")).toContain(SEMANTIC_TONE.warning);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("remote 專案的過期態：說的是和 Server 不同，不說舊版", () => {
    render(<AssetNoticeCard prompt={REMOTE_STALE} onOpen={vi.fn()} />);
    const card = screen.getByTestId("asset-notice-card");
    expect(card.getAttribute("aria-label")).toBe("技能文件与 Server 不同");
    expect(card.textContent).toContain("更新会改写 1 个文件");
    expect(card.textContent).not.toContain("舊版");
  });

  it("remote 專案的缺失態：和本機專案同一句", () => {
    render(<AssetNoticeCard prompt={REMOTE_MISSING} onOpen={vi.fn()} />);
    expect(screen.getByTestId("asset-notice-card").textContent).toContain("尚未安装技能文件");
  });

  it("無提示時不渲染任何內容", () => {
    render(<AssetNoticeCard prompt={null} onOpen={vi.fn()} />);
    expect(screen.queryByTestId("asset-notice-card")).toBeNull();
  });
});

function dialogProps(over: Partial<AssetNoticeDialogProps> = {}): AssetNoticeDialogProps {
  return {
    open: true,
    onOpenChange: vi.fn(),
    prompt: STALE,
    busy: false,
    error: null,
    onApply: vi.fn(),
    onDismiss: vi.fn(),
    onOpenSettingsUpdate: vi.fn(),
    migrated: null,
    onDone: vi.fn(),
    ...over,
  };
}

const rowValues = () =>
  within(screen.getByTestId("asset-notice-rows"))
    .getAllByTestId("asset-notice-value")
    .map((el) => el.textContent);

describe("AssetNoticeDialog", () => {
  it("框內三列：這個專案的技能檔版本、你的 Speclink 版本、會改寫的檔案數——前兩列同一套技能檔版號", () => {
    render(<AssetNoticeDialog {...dialogProps()} />);
    const rows = screen.getByTestId("asset-notice-rows");
    for (const label of ["此项目的技能文件版本", "你的 Speclink 版本", "将改写的文件数"]) {
      expect(rows.textContent).toContain(label);
    }
    // 第二列是 Speclink 這版帶的技能檔版號（探測的 currentVersion），不是 app 發版號：兩列比得出新舊。
    expect(rowValues()).toEqual(["v0.9.0", "v1.3.0", "3"]);
  });

  it("從未安裝：專案技能檔版本顯示「—」", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: MISSING })} />);
    expect(rowValues()).toEqual(["—", "v1.3.0", "12"]);
  });

  it("較新態：第三列改為會被換回舊內容的檔案數", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: NEWER })} />);
    const rows = screen.getByTestId("asset-notice-rows");
    expect(rows.textContent).toContain("将被换回旧内容的文件数");
    expect(rows.textContent).not.toContain("将改写的文件数");
    expect(rowValues()).toEqual(["v1.4.0", "v1.3.0", "2"]);
  });

  it.each([
    ["过期", STALE, ["稍后", "保留现状", "更新技能文件"]],
    ["缺失", MISSING, ["稍后", "保留现状", "安装技能文件"]],
    ["較新", NEWER, ["保留现状", "更新 Speclink"]],
  ])("%s態的按鈕依序", (_label, prompt, labels) => {
    render(<AssetNoticeDialog {...dialogProps({ prompt })} />);
    const footer = screen.getByTestId("asset-notice-actions");
    expect(within(footer).getAllByRole("button").map((b) => b.textContent)).toEqual(labels);
  });

  it("較新態：標題與說明以「app 本體是舊版」語意呈現，無任何改寫動作", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: NEWER })} />);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("比你的 Speclink 新");
    expect(dialog.textContent).toContain("你的 Speclink 是旧版");
    expect(dialog.querySelector("svg")?.getAttribute("class")).toContain(SEMANTIC_TONE.warning);
    expect(screen.queryByRole("button", { name: "更新技能文件" })).toBeNull();
    expect(screen.queryByRole("button", { name: "安装技能文件" })).toBeNull();
  });

  it("「稍後」只關框：呼叫 onOpenChange(false)，不 dismiss、不 apply", () => {
    const p = dialogProps();
    render(<AssetNoticeDialog {...p} />);
    fireEvent.click(button("稍后"));
    expect(p.onOpenChange).toHaveBeenCalledWith(false);
    expect(p.onDismiss).not.toHaveBeenCalled();
    expect(p.onApply).not.toHaveBeenCalled();
  });

  it("「保留現狀」呼叫 onDismiss 並關框，不觸發再生", () => {
    const p = dialogProps();
    render(<AssetNoticeDialog {...p} />);
    fireEvent.click(button("保留现状"));
    expect(p.onDismiss).toHaveBeenCalledTimes(1);
    expect(p.onOpenChange).toHaveBeenLastCalledWith(false);
    expect(p.onApply).not.toHaveBeenCalled();
  });

  it("「更新技能檔」呼叫 onApply；框不自行關閉（成功由提示消失收合、失敗留在框內）", () => {
    const p = dialogProps();
    render(<AssetNoticeDialog {...p} />);
    fireEvent.click(button("更新技能文件"));
    expect(p.onApply).toHaveBeenCalledTimes(1);
    expect(p.onOpenChange).not.toHaveBeenCalled();
    expect(p.onDismiss).not.toHaveBeenCalled();
  });

  it("缺失態「安裝技能檔」同樣走 onApply（從未安裝的專案不以更新稱之）", () => {
    const p = dialogProps({ prompt: MISSING });
    render(<AssetNoticeDialog {...p} />);
    expect(screen.queryByRole("button", { name: "更新技能文件" })).toBeNull();
    fireEvent.click(button("安装技能文件"));
    expect(p.onApply).toHaveBeenCalledTimes(1);
  });

  it("較新態「更新 Speclink」呼叫 onOpenSettingsUpdate 並關框，不觸發再生", () => {
    const p = dialogProps({ prompt: NEWER });
    render(<AssetNoticeDialog {...p} />);
    fireEvent.click(button("更新 Speclink"));
    expect(p.onOpenSettingsUpdate).toHaveBeenCalledTimes(1);
    expect(p.onOpenChange).toHaveBeenLastCalledWith(false);
    expect(p.onApply).not.toHaveBeenCalled();
    expect(p.onDismiss).not.toHaveBeenCalled();
  });

  it("busy：全部動作鍵 disabled，避免重複觸發", () => {
    const p = dialogProps({ busy: true });
    render(<AssetNoticeDialog {...p} />);
    for (const name of ["稍后", "保留现状", "更新技能文件"]) expect(button(name).disabled).toBe(true);
    fireEvent.click(button("更新技能文件"));
    expect(p.onApply).not.toHaveBeenCalled();
  });

  it("error：錯誤顯示於內容卡下方、紅字；主動作仍可重試", () => {
    const p = dialogProps({ error: "CLAUDE.md: permission denied" });
    render(<AssetNoticeDialog {...p} />);
    const rows = screen.getByTestId("asset-notice-rows");
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("permission denied");
    expect(alert.className).toContain("destructive");
    expect(rows.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const actions = screen.getByTestId("asset-notice-actions");
    expect(alert.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button("更新技能文件"));
    expect(p.onApply).toHaveBeenCalledTimes(1);
  });

  it("無提示時不渲染框", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: null })} />);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

// spec「指令檔過期提示」的 remote 情境：確認框多一列「Server 提供的技能版本」；app 比 Server
// 舊時多一句說明與「更新 Speclink」，安裝或更新仍然可用。
describe("AssetNoticeDialog：remote 專案", () => {
  it("四列：專案的技能檔版本、Server 提供的技能版本、你的 Speclink 版本、會改寫的檔案數", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: REMOTE_STALE })} />);
    const rows = screen.getByTestId("asset-notice-rows");
    const labels = ["此项目的技能文件版本", "Server 提供的技能版本", "你的 Speclink 版本", "将改写的文件数"];
    for (const label of labels) expect(rows.textContent).toContain(label);
    expect(rowValues()).toEqual(["v1.56.0", "v1.58.0", "v1.57.0", "1"]);
  });

  it("本機專案沒有「Server 提供的技能版本」一列", () => {
    render(<AssetNoticeDialog {...dialogProps()} />);
    expect(screen.getByTestId("asset-notice-rows").textContent).not.toContain("Server 提供的技能版本");
  });

  it("標題與說明講的是 Server 提供的內容，不講「你的 Speclink 這一版」", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: REMOTE_STALE })} />);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("此项目的技能文件与 Server 提供的不同");
    expect(dialog.textContent).toContain("替换为 Server 提供的版本");
    expect(dialog.textContent).not.toContain("你的 Speclink 這一版");
  });

  it.each([
    ["和 Server 不同", REMOTE_STALE, ["稍后", "保留现状", "更新技能文件"]],
    ["沒有技能檔", REMOTE_MISSING, ["稍后", "保留现状", "安装技能文件"]],
    ["app 比 Server 舊", REMOTE_OLD_APP, ["稍后", "保留现状", "更新 Speclink", "更新技能文件"]],
  ])("%s的按鈕依序", (_label, prompt, labels) => {
    render(<AssetNoticeDialog {...dialogProps({ prompt })} />);
    const footer = screen.getByTestId("asset-notice-actions");
    expect(within(footer).getAllByRole("button").map((b) => b.textContent)).toEqual(labels);
  });

  it("沒有技能檔：專案版本顯示「—」，說明講安裝 Server 提供的技能檔", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: REMOTE_MISSING })} />);
    expect(rowValues()).toEqual(["—", "v1.58.0", "v1.57.0", "19"]);
    expect(screen.getByRole("alertdialog").textContent).toContain("Server 提供的技能文件");
  });

  it("app 比 Server 舊：多一句說明；「更新 Speclink」開設定的更新頁，「更新技能檔」照常可用", () => {
    const p = dialogProps({ prompt: REMOTE_OLD_APP });
    render(<AssetNoticeDialog {...p} />);
    expect(screen.getByTestId("asset-notice-app-older").textContent).toContain("你的 Speclink 比这台 Server 旧");
    fireEvent.click(button("更新 Speclink"));
    expect(p.onOpenSettingsUpdate).toHaveBeenCalledTimes(1);
    expect(p.onOpenChange).toHaveBeenLastCalledWith(false);
    expect(p.onApply).not.toHaveBeenCalled();
    fireEvent.click(button("更新技能文件"));
    expect(p.onApply).toHaveBeenCalledTimes(1);
  });

  it("app 不比 Server 舊：沒有那句說明，也沒有「更新 Speclink」", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: REMOTE_STALE })} />);
    expect(screen.queryByTestId("asset-notice-app-older")).toBeNull();
    expect(screen.queryByRole("button", { name: "更新 Speclink" })).toBeNull();
  });

  it("英文介面也有這一列與這句說明", () => {
    rtlRender(
      <I18nProvider locale="en" messages={APP_MESSAGES}>
        <AssetNoticeDialog {...dialogProps({ prompt: REMOTE_OLD_APP })} />
      </I18nProvider>,
    );
    expect(screen.getByTestId("asset-notice-rows").textContent).toContain("Skill version the server provides");
    expect(screen.getByTestId("asset-notice-app-older").textContent).toContain("older than this server");
  });
});

// --- 技能檔提示承載規格資料夾遷移（desktop-app spec「技能檔提示承載規格資料夾遷移」；
// desktop-spec-dir-migration design D2） ---

const PENDING = { state: "pending", folder: "openspec", metaFiles: 4 } as const;
const DEFERRED = {
  state: "deferred",
  folder: "openspec",
  reason: "otherWorktrees",
  worktrees: ["/work/side"],
} as const;
const MIGRATE: AssetPromptState = {
  kind: "migrate",
  fileCount: 0,
  version: "v1.3.0",
  projectVersion: "v1.3.0",
  migration: PENDING,
};

describe("AssetNoticeCard：規格資料夾遷移", () => {
  it("技能檔不過期但待遷移：卡片照樣出現，寫明資料夾會改名", () => {
    render(<AssetNoticeCard prompt={MIGRATE} onOpen={vi.fn()} />);
    const card = screen.getByTestId("asset-notice-card");
    expect(card.getAttribute("aria-label")).toBe("规范文件夹需要重命名");
    expect(card.textContent).toContain("openspec/ 将重命名为 speclink/");
  });

  it("只剩舊檔名的資料檔：卡片寫檔案數", () => {
    render(
      <AssetNoticeCard
        prompt={{ ...MIGRATE, migration: { state: "pending", folder: "speclink", metaFiles: 2 } }}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByTestId("asset-notice-card").textContent).toContain("2 个变更数据文件需要重命名");
  });

});

describe("AssetNoticeDialog：規格資料夾遷移", () => {
  const migration = () => screen.getByTestId("asset-notice-migration").textContent ?? "";

  it("待遷移：按下前寫明 openspec/ 會改名為 speclink/、資料檔數與不會 commit", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: { ...STALE, migration: PENDING } })} />);
    expect(migration()).toContain("openspec/ 将重命名为 speclink/");
    expect(migration()).toContain("4 个变更数据文件将从 .openspec.yaml 重命名为 .meta.yaml");
    expect(migration()).toContain("不会帮你 commit");
  });

  it("暫緩：列出原因與 worktree 路徑，說明按更新只更新技能檔", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: { ...STALE, migration: DEFERRED } })} />);
    expect(migration()).toContain("/work/side");
    expect(migration()).toContain("仅更新技能文件，文件夹保持不变");
    expect(migration()).not.toContain("會重命名为 speclink/");
  });

  it.each([
    ["linkedWorktree", "请在主目录打开此项目"],
    ["uncommitted", "openspec/ 有未提交的修改"],
    ["symlinkedFolder", "符号链接"],
    ["specFolderTaken", "名称已被其他文件或文件夹占用"],
  ] as const)("暫緩原因 %s 有自己的說明", (reason, text) => {
    render(
      <AssetNoticeDialog
        {...dialogProps({ prompt: { ...STALE, migration: { ...DEFERRED, reason, worktrees: [] } } })}
      />,
    );
    expect(migration()).toContain(text);
  });

  it("沒有遷移時不顯示遷移段落", () => {
    render(<AssetNoticeDialog {...dialogProps()} />);
    expect(screen.queryByTestId("asset-notice-migration")).toBeNull();
  });

  it("技能檔不過期但待遷移：不顯示版本列，按鈕為稍後、保留現狀、更新規格資料夾", () => {
    const p = dialogProps({ prompt: MIGRATE });
    render(<AssetNoticeDialog {...p} />);
    expect(screen.getByRole("alertdialog").textContent).toContain("此项目的规范文件夹需要重命名");
    expect(screen.queryByTestId("asset-notice-rows")).toBeNull();
    const footer = screen.getByTestId("asset-notice-actions");
    expect(within(footer).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "稍后",
      "保留现状",
      "更新规范文件夹",
    ]);
    fireEvent.click(button("更新规范文件夹"));
    expect(p.onApply).toHaveBeenCalledTimes(1);
  });

  it("更新進行中按 Esc 不關框：完成態與錯誤都要留在框內", () => {
    const p = dialogProps({ prompt: { ...STALE, migration: PENDING }, busy: true });
    render(<AssetNoticeDialog {...p} />);
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(p.onOpenChange).not.toHaveBeenCalled();
  });

  it("完成：顯示要 commit 的路徑與兩則提醒；提示已消失也照樣顯示", () => {
    const p = dialogProps({ prompt: null, migrated: { movedFolder: true, renamed: 4 } });
    render(<AssetNoticeDialog {...p} />);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("规范文件夹已重命名");
    expect(dialog.textContent).toContain("4 个变更数据文件已重命名为 .meta.yaml");
    expect(dialog.textContent).toContain("speclink/（新增）与 openspec/（删除）");
    expect(dialog.textContent).toContain("团队成员须先升级 Speclink 再 pull");
    expect(dialog.textContent).toContain("脚本、CI 配置与 .gitignore");
    fireEvent.click(button("知道了"));
    expect(p.onDone).toHaveBeenCalledTimes(1);
  });

  it("完成（只改名舊檔名的資料檔）：只提醒 commit 改名的資料檔", () => {
    render(<AssetNoticeDialog {...dialogProps({ prompt: null, migrated: { movedFolder: false, renamed: 2 } })} />);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("speclink/ 中 2 个变更数据文件已重命名为 .meta.yaml");
    expect(dialog.textContent).not.toContain("openspec/（删除）");
    expect(dialog.textContent).not.toContain("團隊成員");
  });
});
