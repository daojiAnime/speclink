import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Row } from "../herdState";
import { fakeTerminals, listed, main, openCard } from "./fakeTerminals";
import { onMac, press } from "./onMac";
import { answering, group, herdState, NEEDS_CONFIRM, openApp, openMenu, project, row } from "./openApp";

const opened = (project: string, agent?: string) => ({
  start: { project: `/work/${project}`, ...(agent && { agent }), display: expect.anything() },
});
const two = (rows: Row[] = [row()], others: Row[] = []) =>
  herdState({ projects: [project("acme-web", rows), project("acme-api", others)] });
const never = () => new Promise(() => {});

beforeEach(onMac);
afterEach(() => vi.unstubAllGlobals());

describe("⌘T 与 ⌘⇧T", () => {
  it("在终端裡按 ⌘T：在它的项目開默认的 agent，终端沒有收到按鍵", async () => {
    const terminals = fakeTerminals();
    const app = openApp(two([], [row()]), { ...terminals.commands, start_agent: () => "t18k" });
    await userEvent.click(within(await group("acme-api")).getByRole("button", { name: / t17p / }));
    await terminals.ready("t17p");
    await waitFor(() => expect(terminals.region("t17p").contains(document.activeElement)).toBe(true));
    let handled = false;
    await act(async () => void (handled = press("t")));
    expect(handled).toBe(true);
    expect(app.calls("start_agent")).toEqual([opened("acme-api")]);
    expect(app.calls("terminal_input")).toEqual([]);

    await app.send(two([], [row(), row({ address: "t18k" })]));
    await terminals.ready("t18k");
    expect(document.querySelector("[aria-current]")!.textContent).toContain("t18k");
  });

  it("在看板按 ⌘T：開在看板的项目，不是清單上的第一個", async () => {
    const app = openApp(two(), { start_agent: never });
    await userEvent.click(within(await group("acme-api")).getByRole("button", { name: "acme-api" }));
    expect(await main().findByRole("heading", { name: "提案中" })).toBeTruthy();
    await act(async () => void press("t"));
    expect(app.calls("start_agent")).toEqual([opened("acme-api")]);
  });

  it("⌘⇧T：開通用终端", async () => {
    const app = openApp(two(), { start_agent: never });
    await group("acme-web");
    await act(async () => void press("t", { key: "T", shiftKey: true }));
    expect(app.calls("start_agent")).toEqual([opened("acme-web", "terminal")]);
  });

  it("注音輸入法把字母換掉時，一樣認得", async () => {
    const app = openApp(two(), { start_agent: never });
    await group("acme-web");
    await act(async () => void press("t", { key: "ㄔ" }));
    expect(app.calls("start_agent")).toHaveLength(1);
  });

  it("目前的项目：项目頁所屬的项目；都沒有時是清單上的第一個", async () => {
    const app = openApp(two(), { start_agent: () => Promise.reject({ kind: "failed", reason: "no" }) });
    await group("acme-web");
    await act(async () => void press("t"));
    await userEvent.click(within(await group("acme-api")).getByRole("button", { name: "acme-api" }));
    await act(async () => void press("t"));
    expect(app.calls("start_agent")).toEqual([opened("acme-web"), opened("acme-api")]);
  });

  it("主區說它已經結束，项目又移出列表：在清單上的第一個開", async () => {
    const { app } = await openCard([row()], { start_agent: never });
    await app.send(listed([]));
    expect(main().getByText("t17p 已经结束")).toBeTruthy();
    await app.send(herdState({ projects: [project("acme-api")] }));
    expect(main().queryByText("t17p 已经结束")).toBeNull();
    await act(async () => void press("t"));
    expect(app.calls("start_agent")).toEqual([opened("acme-api")]);
  });

  it("按住不放只開一個；正在開的時候再按也不會多開", async () => {
    const app = openApp(two(), { start_agent: never });
    await group("acme-web");
    await act(async () => void press("t"));
    expect(press("t", { repeat: true })).toBe(true);
    expect(press("t")).toBe(true);
    expect(app.calls("start_agent")).toHaveLength(1);
  });

  it("還沒有任何项目，或没有连上 hc：不攔截", async () => {
    const app = openApp(herdState());
    await screen.findByRole("main");
    expect(press("t")).toBe(false);
    await app.send({ ...two(), connection: { state: "notRunning", version: null } });
    expect(press("t")).toBe(false);
    expect(app.calls("start_agent")).toEqual([]);
  });

  it.each([
    ["多按了 Ctrl", { ctrlKey: true }],
    ["多按了 Option", { altKey: true }],
    ["沒有按 ⌘", { metaKey: false }],
  ])("%s：不是快捷键", async (_, extra) => {
    const app = openApp(two());
    await group("acme-web");
    expect(press("t", extra)).toBe(false);
    expect(app.calls("start_agent")).toEqual([]);
  });
});

describe("⌘W", () => {
  it("正在工作的：第一次變成「关闭？」，再按一次才关闭", async () => {
    const { app } = await openCard([row()], answering(NEEDS_CONFIRM));
    await act(async () => void press("w"));
    expect(main().getByRole("button", { name: "关闭？" })).toBeTruthy();
    await act(async () => void press("w"));
    expect(app.calls("close_agents").map(({ confirmed }) => confirmed)).toEqual([false, true]);
  });

  it("按住不放：只算一次；關掉之後的重複事件也不會關掉視窗", async () => {
    const { app } = await openCard([row({ state: "done" })], answering());
    await act(async () => void press("w"));
    await app.send(listed([]));
    expect(press("w", { repeat: true }, document.body)).toBe(true);
    expect(app.calls("close_agents")).toHaveLength(1);
  });

  it("主區是设置頁或项目頁：不攔截，由系統关闭視窗，沒有任何 agent 被关闭", async () => {
    const { app } = await openCard();
    await userEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(press("w")).toBe(false);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(await group("acme-web")).getByRole("button", { name: "acme-web" }));
    expect(press("w")).toBe(false);
    expect(app.calls("close_agents")).toEqual([]);
  });
});

it.each([
  {
    what: "對話框",
    role: "alertdialog",
    open: () => userEvent.click(screen.getByRole("button", { name: "添加项目" })),
  },
  { what: "菜单", role: "menu", open: () => openMenu("acme-web") },
  {
    what: "下拉菜单",
    role: "listbox",
    open: async () => {
      await userEvent.click(screen.getByRole("button", { name: "设置" }));
      await userEvent.click(screen.getByRole("combobox", { name: "外观" }));
    },
  },
])("$what 打开著時：都沒有作用，⌘W 也不會关闭視窗", async ({ role, open }) => {
  const { app } = await openCard([row(), row({ address: "t11", state: "blocked", waiting: "question" })]);
  await open();
  await screen.findByRole(role);
  /** 左欄選取的那一列，與主區是不是设置頁。 */
  const shown = () => [
    document.querySelector("aside [aria-current]")?.textContent,
    document.querySelector("main")!.textContent!.includes("跟随系统"),
  ];
  const before = shown();
  const shift = { shiftKey: true };
  const handled = [press("t"), press("t", shift), press("w"), press("j"), press("n", shift), press(",")];
  expect(handled).toEqual([true, true, true, true, true, true]);
  // 真的有動作的話，打开 agent 會晚一拍才发送。
  await act(() => new Promise((done) => setTimeout(done)));
  expect(screen.getByRole(role)).toBeTruthy();
  // 主區沒有換成在等的 `t11`，也沒有換成设置頁，技能跳窗也沒有打开。
  expect(shown()).toEqual(before);
  expect(screen.queryByRole("alertdialog", { name: "技能" })).toBeNull();
  expect([app.calls("start_agent"), app.calls("close_agents")]).toEqual([[], []]);
});

it("macOS 以外：不攔截，畫面也不寫按鍵", async () => {
  vi.restoreAllMocks();
  const app = openApp(two());
  await group("acme-web");
  expect(press("t")).toBe(false);
  expect(app.calls("start_agent")).toEqual([]);
  expect(document.body.innerHTML).not.toContain("⌘");
});

it("按鈕的说明寫出按鍵", async () => {
  await openCard();
  expect(screen.getByRole("button", { name: "在 acme-web 打开新的 agent" }).title).toBe("在 acme-web 打开新的 agent ⌘T");
  expect(main().getByRole("button", { name: "关闭 t17p" }).title).toBe("关闭 t17p ⌘W");
});
