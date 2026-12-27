import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HerdState, Row } from "../herdState";
import { fakeTerminals, listed, main } from "./fakeTerminals";
import { agentList, answering, group, herdState, openApp, project, row, rowsIn, speclinkStatus } from "./openApp";

type Commands = Parameters<typeof openApp>[1];

/** 打开 app 並點项目名称。沒有指定時规范在團隊的伺服器上：主區是 agent 的格子，沒有看板。 */
async function openPage(state: HerdState, commands: Commands = {}) {
  const terminals = fakeTerminals();
  const remote = () => speclinkStatus({ state: "remote" });
  const app = openApp(state, { ...terminals.commands, project_speclink: remote, ...commands });
  const { name } = state.projects[0];
  // 找不到文件夹的项目，名称後面還有说明。
  await userEvent.click(within(await group(name)).getByRole("button", { name: new RegExp(`^${name}(?! 的菜单)`) }));
  await main().findByRole("tablist", { name: "项目的页面" });
  return { app, terminals };
}
const docs = (rows: Row[] = []) => herdState({ projects: [project("docs-site", rows)] });
const without = (extra = {}) => ({ project_speclink: () => speclinkStatus({ state: "none", ...extra } as never) });
const card = (address: string) => within(main().getByRole("group", { name: new RegExp(` ${address} `) }));
/** 名称後面還有數量，或「还没启用」。 */
const tab = (name: string) => main().getByRole("tab", { name: new RegExp(`^${name}`) });
const tabs = () => main().queryAllByRole("tab").map((one) => one.textContent);
const button = (name: string | RegExp) => main().getByRole<HTMLButtonElement>("button", { name });
const setHidden = (hidden: boolean) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(hidden ? "hidden" : "visible");
  fireEvent(document, new Event("visibilitychange"));
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("项目頁列出每個 agent", () => {
  const three = [
    row({ name: { kind: "speclink", text: "bulk-export" }, step: { kind: "skill", skill: "speclink-apply" } }),
    row({ address: "t18k", agent: "codex", state: "blocked", waiting: "permission" }),
    row({ address: "t19m", agent: "terminal", program: "zsh", state: null, name: { kind: "text", text: "dev-server" } }),
  ];

  it("一格一個，名称、編號、状态與正在做的事和左欄相同，並有最後幾行", async () => {
    const lines = ["讀了 3 个文件", "  測試通过"];
    const { app } = await openPage(listed(three), {
      read_cards: ({ addresses }) => (addresses as string[]).map((address) => ({ address, lines: address === "t19m" ? null : lines })),
    });
    const cards = main().getAllByRole("group");
    const left = rowsIn(await group("acme-web"));
    expect(cards).toHaveLength(3);
    // 左欄在正在做的事與状态之間有一個「·」。
    const words = (text: string | null) => text!.split(/[\s·]+/).filter(Boolean).sort();
    cards.forEach((one, index) => {
      const named = one.getAttribute("aria-labelledby")!.split(" ").map((id) => document.getElementById(id)!.textContent);
      expect(words(named.join(" "))).toEqual(words(left[index].textContent));
    });
    expect(card("t17p").getByText("bulk-export").classList).toContain("font-mono");
    expect(card("t17p").getByText("測試通过").textContent).toBe("  測試通过");
    // 左欄平常只有圓點，這裡仍然寫出状态文字。
    expect(card("t17p").getByText("工作中").classList).not.toContain("sr-only");
    expect(card("t19m").getByText("读不到它的画面")).toBeTruthy();
    expect(app.calls("read_cards")[0]).toEqual({ addresses: ["t17p", "t18k", "t19m"] });
    expect(document.querySelector("[aria-current]")!.textContent).toContain("acme-web");
    await app.expectAccessible();
  });

  // 规范是 3 秒內要看到新的輸出，留一點時間给讀取。
  it("每 2.5 秒重讀一次；視窗看不到時停止，回來時立刻重讀；離開项目頁後不再讀", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let count = 0;
    const { app } = await openPage(listed(), {
      read_cards: () => [{ address: "t17p", lines: [`第 ${++count} 次`] }],
    });
    expect(await main().findByText("第 1 次")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(main().getByText("第 2 次")).toBeTruthy();

    act(() => setHidden(true));
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(app.calls("read_cards")).toHaveLength(2);
    await act(async () => setHidden(false));
    expect(main().getByText("第 3 次")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "设置" }));
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(app.calls("read_cards")).toHaveLength(3);
  });

  it("上一次還沒讀完就不再送一次", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { app } = await openPage(listed(), { read_cards: () => new Promise(() => {}) });
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(app.calls("read_cards")).toHaveLength(1);
    expect(card("t17p").getByText("读取中…")).toBeTruthy();
  });

  it("點一格進入它的终端", async () => {
    const { terminals } = await openPage(listed(three));
    await userEvent.click(card("t18k").getByRole("button", { name: / t18k / }));
    await terminals.ready("t18k");
    expect(rowsIn(await group("acme-web"))[1].getAttribute("aria-current")).toBe("page");
  });

  it("整格都可以按，焦點框畫在裡面，不會被卡片裁掉", async () => {
    await openPage(listed(three));
    const enter = card("t19m").getByRole("button", { name: / t19m / });
    expect(enter.className.split(" ")).toEqual(expect.arrayContaining(["after:absolute", "after:inset-0", "focus-visible:after:ring-inset"]));
    // 撐滿的是卡片：同一排有比較高的一格時，下面多出來的地方也按得到。
    const cell = enter.closest(".relative")!;
    expect(cell.className).toContain("rounded-xl");
    expect(cell.className).toContain("hover:border-foreground/20");
    // 关闭與傳話疊在它上面。
    for (const one of [card("t17p").getByRole("button", { name: "关闭 t17p" }), card("t17p").getByRole("textbox")]) {
      expect(one.closest(".z-10")).not.toBeNull();
    }
  });

  it("可以從格子关闭；正在工作的要再按一次，仍停在项目頁", async () => {
    const { app } = await openPage(listed(), answering({ outcome: "needsConfirm", children: 2 }));
    await userEvent.click(card("t17p").getByRole("button", { name: "关闭 t17p" }));
    expect(card("t17p").getByText("会一起结束 2 个")).toBeTruthy();
    await app.expectAccessible();
    await userEvent.click(card("t17p").getByRole("button", { name: "关闭？" }));
    expect(app.calls("close_agents").map(({ confirmed }) => confirmed)).toEqual([false, true]);
    expect(tab("Agent")).toBeTruthy();
    expect(await screen.findByText("已关闭 t17p")).toBeTruthy();
  });

  it("沒有任何 agent：说明，並有按鈕開默认的", async () => {
    const { app } = await openPage(listed([]), { start_agent: () => "t18k" });
    expect(main().getByRole("heading", { name: "还没有 agent" })).toBeTruthy();
    await app.expectAccessible();
    const empty = within(main().getByRole("tabpanel", { name: /^Agent/ }));
    await userEvent.click(await empty.findByRole("button", { name: "打开 Claude Code" }));
    expect(app.calls("start_agent")).toEqual([{ start: { project: "/work/acme-web", display: expect.anything() } }]);
    expect(app.calls("read_cards")).toEqual([]);
  });

  it("移出列表後離開它的项目頁", async () => {
    const { app } = await openPage(herdState({ projects: [project("acme-web"), project("acme-api")] }));
    await app.send(herdState({ projects: [project("acme-api")] }));
    expect(main().getByRole("heading", { name: "从左栏选一个 agent" })).toBeTruthy();
  });
});

describe("不进入终端就傳一句話", () => {
  const input = (address: string) => card(address).getByRole<HTMLInputElement>("textbox", { name: `发给 ${address}` });

  it("发送後交给 agent，輸入框清空，主區仍停在项目頁", async () => {
    let answer = (_: unknown) => {};
    const { app } = await openPage(listed([row({ address: "t18k", state: "done" })]), {
      send_text: () => new Promise((resolve) => (answer = resolve)),
    });
    await userEvent.type(input("t18k"), "補上空資料的測試{Enter}");
    expect(app.calls("send_text")).toEqual([{ address: "t18k", text: "補上空資料的測試" }]);
    // hc 會等用户打完草稿，最久一分鐘。
    expect(card("t18k").getByRole<HTMLButtonElement>("button", { name: "发送中" }).disabled).toBe(true);
    expect([input("t18k").disabled, input("t18k").value]).toEqual([true, "補上空資料的測試"]);
    await app.expectAccessible();
    await act(async () => answer(null));
    expect([input("t18k").disabled, input("t18k").value]).toEqual([false, ""]);
    expect(tab("Agent")).toBeTruthy();
    expect(app.calls("terminal_open")).toEqual([]);
  });

  it("agent 在等用户回答：不能輸入，说明要进入终端回答", async () => {
    const { app } = await openPage(listed([row({ address: "t18k", state: "blocked", waiting: "question" })]));
    expect(input("t18k").disabled).toBe(true);
    const note = document.getElementById(input("t18k").getAttribute("aria-describedby")!)!;
    expect(note.textContent).toBe("t18k 在等你回答，请进入终端回答。");
    await app.expectAccessible();
  });

  it("发送的瞬間開始等用户：沒有送進去，保留文字並说明，不再试一次", async () => {
    const { app } = await openPage(listed([row({ address: "t18k", state: "done" })]), {
      send_text: () => Promise.reject({ kind: "blocked" }),
    });
    await userEvent.type(input("t18k"), "補上空資料的測試{Enter}");
    expect(input("t18k").value).toBe("補上空資料的測試");
    expect(card("t18k").getByRole("alert").textContent).toBe("t18k 在等你回答，请进入终端回答。");
    expect(app.calls("send_text")).toHaveLength(1);
  });

  it("送不出去：说明原因並保留文字；再打字時收起说明", async () => {
    await openPage(listed([row({ address: "t18k", state: "done" })]), {
      send_text: () => Promise.reject({ kind: "failed", reason: "error.hcDisconnected" }),
    });
    await userEvent.type(input("t18k"), "補測試{Enter}");
    expect(card("t18k").getByRole("alert").textContent).toBe("hc 中断了连接");
    await userEvent.type(input("t18k"), "吧");
    expect(input("t18k").value).toBe("補測試吧");
    expect(card("t18k").queryByRole("alert")).toBeNull();
  });

  it("发送中離開项目頁：沒有送成功時通知；回來時文字與说明都在", async () => {
    let fail = (_: unknown) => {};
    const { app } = await openPage(listed([row({ address: "t18k", state: "done" })]), {
      send_text: () => new Promise((_, reject) => (fail = reject)),
    });
    const back = () => userEvent.click(screen.getByRole("button", { name: "离开设置" }));
    await userEvent.type(input("t18k"), "補測試{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "设置" }));
    await back();
    // 還在送：不能再送一次。
    expect([input("t18k").disabled, input("t18k").value]).toEqual([true, "補測試"]);
    await userEvent.click(screen.getByRole("button", { name: "设置" }));
    await act(async () => fail({ kind: "blocked" }));
    expect(await screen.findByText("t18k 没有收到你发的话")).toBeTruthy();
    expect(screen.getByText("t18k 在等你回答，请进入终端回答。")).toBeTruthy();
    await back();
    expect([input("t18k").disabled, input("t18k").value]).toEqual([false, "補測試"]);
    expect(card("t18k").getByRole("alert").textContent).toBe("t18k 在等你回答，请进入终端回答。");
    expect(app.calls("send_text")).toHaveLength(1);
  });

  it("沒有內容時不能发送；通用终端沒有輸入框", async () => {
    const { app } = await openPage(listed([row(), row({ address: "t19m", agent: "terminal", state: null })]));
    expect(card("t17p").getByRole<HTMLButtonElement>("button", { name: "发送" }).disabled).toBe(true);
    await userEvent.type(input("t17p"), "  {Enter}");
    expect(app.calls("send_text")).toEqual([]);
    expect(card("t19m").queryByRole("textbox")).toBeNull();
  });
});

describe("沒有 Speclink 的项目可以先只打开 agent", () => {
  it("第一次停在「Speclink」；選「先不用，只打开 agent」後停在「Agent」，從右上角開一個，仍可以回來", async () => {
    const two = [row(), row({ address: "t19m", agent: "terminal", state: null })];
    const { app } = await openPage(docs(two), { ...without(), start_agent: () => "t18k" });
    await waitFor(() => expect(tab("Speclink").getAttribute("aria-selected")).toBe("true"));
    expect(tabs()).toEqual(["Agent2", "Speclink还没启用"]);
    expect(tab("Speclink").querySelector(".lucide-sparkles")).toBeTruthy();
    await app.expectAccessible();
    await userEvent.click(button("先不用，只打开 agent"));
    expect(app.calls("speclink_later")).toEqual([{ project: "/work/docs-site" }]);
    expect(tab("Agent").getAttribute("aria-selected")).toBe("true");
    expect(card("t17p")).toBeTruthy();
    await userEvent.click(button("打开 Claude Code"));
    expect(app.calls("start_agent")).toHaveLength(1);
    await userEvent.click(tab("Speclink"));
    expect(button("启用")).toBeTruthy();
    expect(main().queryByRole("button", { name: /^先不用/ })).toBeNull();
    expect(app.calls("enable_speclink")).toEqual([]);
  });

  it("沒有 agent 時「Agent」寫 0；還在讀取、不知道有幾個時不寫", async () => {
    const { app } = await openPage({ ...docs(), reading: true }, without());
    await waitFor(() => expect(tabs()).toEqual(["Agent", "Speclink还没启用"]));
    await app.send(docs());
    expect(tabs()).toEqual(["Agent0", "Speclink还没启用"]);
  });

  it("以前選過「先不用」：停在「Agent」，按「Speclink」仍然可以启用", async () => {
    await openPage(docs([row()]), without({ later: true }));
    await waitFor(() => expect(tab("Agent").getAttribute("aria-selected")).toBe("true"));
    await userEvent.click(tab("Speclink"));
    expect(button("启用").disabled).toBe(false);
  });

  it("切到「Agent」之後再點一次项目：留在「Agent」", async () => {
    const { app } = await openPage(docs([row()]), without());
    await waitFor(() => expect(tab("Speclink").getAttribute("aria-selected")).toBe("true"));
    await userEvent.click(tab("Agent"));
    const before = app.calls("project_speclink").length;
    await userEvent.click(within(await group("docs-site")).getByRole("button", { name: "docs-site" }));
    await waitFor(() => expect(app.calls("project_speclink")).toHaveLength(before + 1));
    expect(tab("Agent").getAttribute("aria-selected")).toBe("true");
  });

  it("规范在團隊的伺服器上：沒有這一頁，说明還不能顯示看板，agent 照常列出", async () => {
    const { app } = await openPage(docs([row()]));
    expect(await main().findByText("这个项目的规范在团队的服务器上")).toBeTruthy();
    // 用不到的事不問：要執行登入 shell，可能要等好幾秒。
    expect(app.calls("speclink_command")).toEqual([]);
    expect(card("t17p")).toBeTruthy();
    expect(tabs()).toEqual(["Agent1"]);
    expect(app.calls("read_board")).toEqual([]);
    await app.expectAccessible();
  });

  it("设置檔讀不懂：说明原因，agent 照常列出", async () => {
    const broken = { state: "broken", reason: "schema: missing" };
    const { app } = await openPage(docs([row()]), { project_speclink: () => speclinkStatus(broken as never) });
    expect(await main().findByText("读不懂这个项目的 Speclink 配置")).toBeTruthy();
    expect(main().getByText("schema: missing")).toBeTruthy();
    expect(card("t17p")).toBeTruthy();
    expect(tabs()).toEqual(["Agent1"]);
    await app.expectAccessible();
  });

  it("資料夾不見了：不去看它有沒有 Speclink", async () => {
    const { app } = await openPage(herdState({ projects: [project("docs-site", [], { missing: true })] }));
    expect(app.calls("project_speclink")).toEqual([]);
    expect(tabs()).toEqual(["Agent0"]);
  });
});

describe("在项目裡启用 Speclink", () => {
  const check = (name: string) => main().getByRole("checkbox", { name });
  const checked = () => main().getAllByRole("checkbox", { checked: true }).map((one) => one.getAttribute("aria-label"));
  /** 寫出會创建什麼的那一行。 */
  const creates = () => main().getByText((_, one) => one!.tagName === "P" && one!.textContent!.includes(".speclink.yaml")).textContent;
  const enable = async () => {
    await waitFor(() => expect(button("启用").disabled).toBe(false));
    await userEvent.click(button("启用"));
  };

  it("先寫出会创建什麼；默认勾選已安裝而且支援的，改勾選時跟著變", async () => {
    await openPage(docs(), { ...without(), list_agents: () => agentList({ codex: { installed: false } }) });
    await waitFor(() => expect(checked()).toEqual(["Claude Code", "Antigravity", "oh-my-pi", "Pi"]));
    expect(main().getByRole("heading", { name: "docs-site 还没有用 Speclink" })).toBeTruthy();
    const files = "会创建 speclink/、.speclink.yaml，并在 .gitignore 加一行";
    expect(creates()).toBe(`${files}，再装上 Claude Code、Antigravity、oh-my-pi、Pi 的技能。`);
    // 没有安装的也可以勾，名称後面寫出來。
    const labels = within(main().getByRole("group", { name: "技能要装给哪些 agent" }));
    expect(labels.getAllByText("没有安装").map((one) => one.closest("label")!.textContent)).toEqual(["Codex没有安装"]);
    await userEvent.click(check("Pi"));
    await userEvent.click(check("Codex"));
    expect(creates()).toBe(`${files}，再装上 Claude Code、Codex、Antigravity、oh-my-pi 的技能。`);
    await userEvent.click(check("Claude Code"));
    await userEvent.click(check("Codex"));
    await userEvent.click(check("Antigravity"));
    await userEvent.click(check("oh-my-pi"));
    expect(creates()).toBe(`${files}。`);
    expect(button("启用").disabled).toBe(true);
  });

  it("启用並发起讨论：先写入，再問從哪裡開始，用默认的 agent 執行讨论的技能", async () => {
    const { app, terminals } = await openPage(docs(), { ...without(), start_agent: () => "t18k" });
    await waitFor(() => expect(checked()).toHaveLength(5));
    await userEvent.click(check("Codex"));
    await userEvent.click(check("Antigravity"));
    await userEvent.click(check("oh-my-pi"));
    await userEvent.click(check("Pi"));
    await enable();
    expect(app.calls("enable_speclink")).toEqual([{ project: "/work/docs-site", tools: ["claude"] }]);
    expect(await main().findByRole("heading", { name: "已经启用，从哪里开始？" })).toBeTruthy();
    await app.expectAccessible();
    await userEvent.click(button(/^开一个讨论/));
    expect(app.calls("start_agent")).toEqual([
      { start: { project: "/work/docs-site", agent: "claude", prompt: "/speclink-discuss", display: expect.anything() } },
    ]);
    await app.send(docs([row({ address: "t18k" })]));
    await terminals.ready("t18k");
  });

  it.each(["写入完成後", "還在写入時"])("%s切到「Agent」再切回來：仍然問從哪裡開始", async (when) => {
    let written = (_: null) => {};
    const { app } = await openPage(docs([row()]), {
      ...without(),
      enable_speclink: () => (when === "写入完成後" ? null : new Promise((done) => (written = done))),
    });
    await waitFor(() => expect(checked()).toHaveLength(5));
    await enable();
    await userEvent.click(tab("Agent"));
    expect(card("t17p")).toBeTruthy();
    expect(main().queryByRole("tabpanel", { name: /^Speclink/ })).toBeNull();
    await app.expectAccessible();
    await act(async () => written(null));
    await userEvent.click(tab("Speclink"));
    expect(main().getByRole("heading", { name: "已经启用，从哪里开始？" })).toBeTruthy();
    expect(main().queryByRole("button", { name: "启用" })).toBeNull();
    expect(app.calls("enable_speclink")).toHaveLength(1);
  });

  it("正在開別的 agent 時還不能選從哪裡開始，等它開好", async () => {
    const { app } = await openPage(docs(), { ...without(), start_agent: () => "t18k" });
    await waitFor(() => expect(checked()).toHaveLength(5));
    await enable();
    await main().findByRole("heading", { name: "已经启用，从哪里开始？" });
    await userEvent.click(within(await group("docs-site")).getByRole("button", { name: "在 docs-site 打开新的 agent" }));
    expect(button(/^开一个讨论/).disabled).toBe(true);
    await userEvent.click(button(/^开一个讨论/));
    expect(app.calls("start_agent")).toHaveLength(1);
    expect(main().getByRole("heading", { name: "已经启用，从哪里开始？" })).toBeTruthy();
  });

  it("從現有的程式寫出规范；默认的 agent 沒有技能時，用第一個已勾選的", async () => {
    const { app } = await openPage(docs(), {
      project_speclink: () =>
        speclinkStatus({
          state: "none",
          tools: [
            { id: "claude", folder: ".claude/skills" },
            { id: "codex", folder: ".agents/skills" },
            { id: "pi", folder: ".pi/skills" },
          ],
        } as never),
      list_agents: () => agentList({ claude: { installed: false }, omp: { installed: false }, antigravity: { skills: null } }, { default: "antigravity" }),
      start_agent: () => "t18k",
    });
    await waitFor(() => expect(checked()).toEqual(["Codex", "Pi"]));
    await enable();
    await userEvent.click(await main().findByRole("button", { name: /^请 agent 从现有的代码写出规范/ }));
    expect(app.calls("start_agent")).toEqual([
      { start: { project: "/work/docs-site", agent: "codex", prompt: "$speclink-baseline", display: expect.anything() } },
    ]);
  });

  it("之后再说：換成看板", async () => {
    let state = "none";
    await openPage(docs([row()]), {
      project_speclink: () => speclinkStatus({ state } as never),
      enable_speclink: () => void (state = "ready"),
    });
    await waitFor(() => expect(tab("Speclink")).toBeTruthy());
    await enable();
    await userEvent.click(await main().findByRole("button", { name: "之后再说" }));
    expect(await main().findByRole("heading", { name: "提案中" })).toBeTruthy();
    expect(main().queryByRole("tab", { name: /^Speclink/ })).toBeNull();
    expect(button("项目设置")).toBeTruthy();
  });

  it("還沒安裝 speclink 命令：说明並提供安裝命令，重新检查找到之前不能启用", async () => {
    let command = false;
    const { app } = await openPage(docs(), { ...without(), speclink_command: () => command });
    expect(await main().findByText("找不到 speclink 命令")).toBeTruthy();
    expect(main().getByText("npm i -g @speclink/cli")).toBeTruthy();
    expect(button("复制安装命令")).toBeTruthy();
    expect(button("启用").disabled).toBe(true);
    await app.expectAccessible();
    command = true;
    await userEvent.click(button("重新检查"));
    expect(app.calls("speclink_command")).toEqual([{ recheck: false }, { recheck: true }]);
    await waitFor(() => expect(main().queryByText("找不到 speclink 命令")).toBeNull());
    expect(button("启用").disabled).toBe(false);
  });

  it("重新检查時项目已经有 Speclink 了：直接換成看板", async () => {
    let state = "none";
    await openPage(docs(), {
      project_speclink: () => speclinkStatus({ state } as never),
      speclink_command: ({ recheck }) => recheck,
    });
    expect(await main().findByText("找不到 speclink 命令")).toBeTruthy();
    state = "ready";
    await userEvent.click(button("重新检查"));
    expect(await main().findByRole("heading", { name: "提案中" })).toBeTruthy();
  });

  it("還在找 speclink 命令：先看得到 agent 與這一頁，找到之後才能启用", async () => {
    let found = (_: boolean) => {};
    await openPage(docs([row()]), { ...without(), speclink_command: () => new Promise((done) => (found = done)) });
    await waitFor(() => expect(tab("Speclink").getAttribute("aria-selected")).toBe("true"));
    expect(main().queryByText("找不到 speclink 命令")).toBeNull();
    expect(button("启用").disabled).toBe(true);
    await userEvent.click(tab("Agent"));
    expect(card("t17p")).toBeTruthy();
    await userEvent.click(tab("Speclink"));
    await act(async () => found(true));
    expect(button("启用").disabled).toBe(false);
  });

  it("启用失敗：顯示原因，可以再试一次，仍有「Agent」", async () => {
    let fail = true;
    const { app } = await openPage(docs(), {
      ...without(),
      enable_speclink: () => (fail ? Promise.reject("Permission denied (os error 13)") : null),
    });
    await waitFor(() => expect(checked()).toHaveLength(5));
    await enable();
    const alert = await main().findByRole("alert");
    expect(alert.textContent).toContain("没有启用");
    expect(alert.textContent).toContain("Permission denied (os error 13)");
    expect(tab("Agent")).toBeTruthy();
    await app.expectAccessible();
    fail = false;
    await enable();
    expect(await main().findByRole("heading", { name: "已经启用，从哪里开始？" })).toBeTruthy();
  });

  it("電腦上只有不支援技能的 agent：说明還不能安裝技能，沒有把它列為可以勾選", async () => {
    const none = { installed: false };
    await openPage(docs(), {
      project_speclink: () =>
        speclinkStatus({
          state: "none",
          tools: [
            { id: "claude", folder: ".claude/skills" },
            { id: "codex", folder: ".agents/skills" },
            { id: "pi", folder: ".pi/skills" },
          ],
        } as never),
      list_agents: () => agentList({ claude: none, codex: none, pi: none, omp: none, antigravity: { skills: null } }, { default: "antigravity" }),
    });
    expect(await main().findByText("Speclink 还不能替 Antigravity 安装技能。")).toBeTruthy();
    expect(main().getAllByRole("checkbox").map((one) => one.getAttribute("aria-label"))).toEqual(["Claude Code", "Codex", "Pi"]);
    expect(main().queryAllByRole("checkbox", { checked: true })).toEqual([]);
    expect(button("启用").disabled).toBe(true);
  });

  it.each([
    ["沿用", false, "沿用原有的 speclink/，创建 .speclink.yaml，"],
    ["舊的資料夾會改名", true, "把 openspec/ 改名为 speclink/，内容不变；创建 .speclink.yaml，"],
  ])("已經有规范資料夾：%s", async (_, renames, text) => {
    await openPage(docs(), { project_speclink: () => speclinkStatus({ state: "needsAdopt", renames } as never) });
    await waitFor(() => expect(checked()).toHaveLength(5));
    expect(creates()).toContain(text);
  });
});
