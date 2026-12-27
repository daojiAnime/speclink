import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeTerminals, main } from "./fakeTerminals";
import { onMac } from "./onMac";
import { agentList, group, herdState, menuButton, menuLine, openApp, openLine, openMenu, project, row, rowsIn, select } from "./openApp";

const DISPLAY = { bg: "#ffffff", fg: "#1f2328", cursor: "#1f2328", cell: [1, 1] };
const two = (rows = [row()]) => herdState({ projects: [project("acme-web", rows), project("acme-api")] });
const plus = (name: string) => screen.findByRole<HTMLButtonElement>("button", { name: `在 ${name} 打开新的 agent` });
/** 菜单每一項的文字，依順序；不含最下面會打开子菜单的（`openLine`，模型与思考程度見 models.test.tsx）。 */
const items = () => [...document.querySelectorAll("[role^=menuitem]:not([aria-haspopup])")].map((item) => item.textContent);

/** 打开好 3 秒之後，後端回答每一個有沒有一開就以錯誤結束。 */
const opened = {
  answers: new Map<unknown, (failed: boolean) => void>(),
  wait: ({ address }: Record<string, unknown>) => new Promise((resolve) => opened.answers.set(address, resolve)),
  after3s: (address: string, failed: boolean) => act(async () => opened.answers.get(address)!(failed)),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("按「＋」開默认的 agent", () => {
  it("開好之後選取它，並取得鍵盤焦點；等的時候不能重複按", async () => {
    const terminals = fakeTerminals();
    const app = openApp(two(), { ...terminals.commands, start_agent: () => "t18k" });
    await userEvent.click(await plus("acme-web"));
    // 沒有寫哪一種：由後端决定默认的是誰。
    expect(app.calls("start_agent")).toEqual([{ start: { project: "/work/acme-web", display: DISPLAY } }]);
    expect((await plus("acme-web")).disabled).toBe(true);
    expect((await plus("acme-web")).getAttribute("aria-busy")).toBe("true");
    expect((await plus("acme-api")).disabled).toBe(true);
    await app.expectAccessible();

    await app.send(two([row(), row({ address: "t18k", state: null })]));
    await terminals.ready("t18k");
    expect(rowsIn(await group("acme-web"))[1].getAttribute("aria-current")).toBe("page");
    await waitFor(() => expect(terminals.region("t18k").contains(document.activeElement)).toBe(true));
    expect((await plus("acme-web")).disabled).toBe(false);
  });

  it.each([
    ["留在原本的畫面", []],
    ["去了別的地方", ["acme-api", "设置", "离开设置"]],
  ])("開了 3 秒還沒出現在清單上，用户%s：说明没有打开成功，也不會之後突然切過去", async (_, places) => {
    const app = openApp(two(), { start_agent: () => "t18k", failed_to_start: opened.wait });
    await userEvent.click(await plus("acme-web"));
    for (const name of places) await userEvent.click(screen.getByRole("button", { name }));
    // 打开好之前不能再開別的。
    expect((await plus("acme-web")).disabled).toBe(true);
    expect(app.calls("failed_to_start")).toEqual([{ address: "t18k" }]);
    await opened.after3s("t18k", false);
    expect((await plus("acme-web")).disabled).toBe(false);
    expect(await screen.findByText("没有打开成功")).toBeTruthy();
    expect(screen.getByText("它可能一打开就结束了。可以打开一个终端自己运行看看，原因会印在上面。")).toBeTruthy();
    await app.send(two([row(), row({ address: "t18k" })]));
    expect(rowsIn(await group("acme-web")).filter((one) => one.hasAttribute("aria-current"))).toEqual([]);
  });

  // 命令打錯字時要等 shell 讀完设置檔才會結束，左欄可能先看到它。
  it.each([
    ["以錯誤結束", true],
    ["是用户關掉、自己離開或移出项目的", false],
  ])("先出現在清單上，3 秒內又不見了，%s：失敗時才說没有打开成功", async (_, failed) => {
    const app = openApp(two(), { ...fakeTerminals().commands, start_agent: () => "t18k", failed_to_start: opened.wait });
    await userEvent.click(await plus("acme-web"));
    await app.send(two([row(), row({ address: "t18k", state: null })]));
    // 出現之後就可以再開別的。
    expect((await plus("acme-web")).disabled).toBe(false);
    await app.send(two());
    await opened.after3s("t18k", failed);
    if (failed) expect(await screen.findByText("没有打开成功")).toBeTruthy();
    else expect(screen.queryByText("没有打开成功")).toBeNull();
  });

  it("3 秒內又開了另一個：前一個没有打开成功時照樣说明，後一個照樣切換過去", async () => {
    const addresses = ["t18k", "t18m"];
    const app = openApp(two(), {
      ...fakeTerminals().commands,
      start_agent: () => addresses.shift(),
      failed_to_start: opened.wait,
    });
    await userEvent.click(await plus("acme-web"));
    await app.send(two([row(), row({ address: "t18k" })]));
    await userEvent.click(await plus("acme-web"));
    await app.send(two());
    await opened.after3s("t18k", true);
    expect(await screen.findByText("没有打开成功")).toBeTruthy();
    expect((await plus("acme-web")).disabled).toBe(true);
    await app.send(two([row(), row({ address: "t18m" })]));
    expect(rowsIn(await group("acme-web"))[1].getAttribute("aria-current")).toBe("page");
  });

  it("等的時候點了別的 agent 的網址：從沒出現過的照樣说明没有打开成功", async () => {
    const terminals = fakeTerminals();
    const app = openApp(two(), { ...terminals.commands, start_agent: () => "t18k", failed_to_start: opened.wait });
    await userEvent.click(await plus("acme-web"));
    await app.openAgent("t17p");
    await terminals.ready("t17p");
    // 正常結束，但左欄來不及看到它。
    await opened.after3s("t18k", false);
    expect(await screen.findByText("没有打开成功")).toBeTruthy();
    expect(rowsIn(await group("acme-web"))[0].getAttribute("aria-current")).toBe("page");
  });

  it("等的時候 hc 停了：不說没有打开成功，接回來之後可以再開", async () => {
    const app = openApp(two(), { start_agent: () => "t18k", failed_to_start: opened.wait });
    await userEvent.click(await plus("acme-web"));
    await app.send(herdState({ connection: { state: "notRunning", version: null }, projects: [project("acme-web")] }));
    await opened.after3s("t18k", false);
    await app.send(two());
    expect(screen.queryByText("没有打开成功")).toBeNull();
    expect((await plus("acme-web")).disabled).toBe(false);
  });

  it.each(["還在開", "開好了，還沒出現在清單上"])("%s的時候用户自己點了別的：不搶走畫面", async (when) => {
    const terminals = fakeTerminals();
    let answer = (_: string) => {};
    const start_agent = () => new Promise((resolve) => (answer = resolve));
    const app = openApp(two(), { ...terminals.commands, start_agent });
    await userEvent.click(await plus("acme-web"));
    if (when !== "還在開") await act(async () => answer("t18k"));
    await userEvent.click(rowsIn(await group("acme-web"))[0]);
    await act(async () => answer("t18k"));
    await app.send(two([row(), row({ address: "t18k" })]));
    expect(rowsIn(await group("acme-web"))[0].getAttribute("aria-current")).toBe("page");
  });

  it("没有安装任何 agent：列出五种与安装说明，仍可以打开普通终端", async () => {
    const none = { installed: false };
    const app = openApp(two(), {
      list_agents: () => agentList({ claude: none, codex: none, pi: none, antigravity: none, omp: none }, { default: null }),
      start_agent: ({ start }) => ((start as { agent?: string }).agent ? "t18k" : Promise.reject({ kind: "notInstalled" })),
    });
    await userEvent.click(await plus("acme-web"));
    const dialog = within(await screen.findByRole("alertdialog", { name: "还没安装可以打开的 agent" }));
    await app.expectAccessible();
    for (const [name, url] of [
      ["Claude Code", "https://code.claude.com/docs/en/setup"],
      ["Codex", "https://developers.openai.com/codex/cli"],
      ["Antigravity", "https://antigravity.google/docs/cli"],
      ["oh-my-pi", "https://github.com/can1357/oh-my-pi"],
      ["Pi", "https://pi.dev/docs/latest/quickstart"],
    ]) {
      await userEvent.click(dialog.getByRole("button", { name: `${name} 的安装说明` }));
      expect(app.calls("open_url").pop()).toEqual({ url });
    }
    await userEvent.click(dialog.getByRole("button", { name: "打开终端" }));
    expect(app.calls("start_agent").pop()).toEqual({
      start: { project: "/work/acme-web", agent: "terminal", display: DISPLAY },
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it.each([
    [{ kind: "folderMissing" }, "找不到这个文件夹"],
    [{ kind: "notConnected" }, "没有连上 hc，没有打开"],
    [{ kind: "failed", reason: "too many terminals" }, "too many terminals"],
  ])("開不起來時说明原因：%j", async (reason, text) => {
    openApp(two(), { start_agent: () => Promise.reject(reason) });
    await userEvent.click(await plus("acme-web"));
    expect(await screen.findByText(text)).toBeTruthy();
    expect((await plus("acme-web")).disabled).toBe(false);
    expect(rowsIn(await group("acme-web"))).toHaveLength(1);
  });

  it("没有连上 hc 時不能按", async () => {
    openApp(herdState({ connection: { state: "notRunning", version: null }, projects: [project("acme-web")] }));
    expect((await plus("acme-web")).disabled).toBe(true);
  });
});

describe("选择要開哪一種", () => {
  it("列出已安装、没有隐藏的，加上自己加的与终端，并标示默认", async () => {
    onMac();
    const reviewer = { id: "custom-1", name: "审查員", command: "claude --model opus" };
    const app = openApp(two(), {
      list_agents: () => agentList({ pi: { hidden: true }, antigravity: { installed: false } }, { custom: [reviewer] }),
    });
    const menu = await openMenu("acme-web");
    expect(items()).toEqual([
      "Claude Code 默认 ⌘T",
      "Codex",
      "oh-my-pi",
      "审查員",
      "终端 ⌘⇧T",
      "在 Finder 打开 /work/acme-web",
      "项目设置…",
      "移出列表 不删文件",
    ]);
    expect(menuLine("＋ 默认打开")!.textContent).toBe("＋ 默认打开 Claude Code");
    await app.expectAccessible({ menuOpen: true });
    const usual = await openLine("＋ 默认打开");
    expect(usual.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["Claude Code", "Codex", "oh-my-pi", "审查員"]);
    expect(usual.getByRole("menuitemradio", { checked: true }).textContent).toBe("Claude Code");
    // 说明不算在名称裡，念完名称才念。
    expect(menu.getByRole("menuitem", { name: "Claude Code", description: "默认 ⌘T", hidden: true })).toBeTruthy();
    // 按鍵和旁邊的「默认」、左欄底部的 ⌘, 同字型。
    const keys = menu.getByText("⌘T");
    expect(keys.tagName).toBe("KBD");
    expect(keys.classList).not.toContain("font-mono");
    // 菜单開著時，小箭頭留著底色。
    expect(menuButton().classList).toContain("data-[state=open]:bg-foreground/5");
    await app.expectAccessible({ menuOpen: true });
  });

  it.each([
    ["Codex", "codex"],
    ["审查員", "custom-1"],
    ["终端", "terminal"],
  ])("選「%s」：在那個项目開它，默认不變", async (name, id) => {
    const custom = [{ id: "custom-1", name: "审查員", command: "claude --model opus" }];
    const app = openApp(two(), { list_agents: () => agentList({}, { custom }), start_agent: () => "t18k" });
    await userEvent.click((await openMenu("acme-api")).getByRole("menuitem", { name }));
    expect(app.calls("start_agent")).toEqual([{ start: { project: "/work/acme-api", agent: id, display: DISPLAY } }]);
    expect(app.calls("set_default_agent")).toEqual([]);
  });

  /** 在项目的菜单把默认改成 Codex；改完之後菜单還開著。 */
  const useCodex = async () => {
    await openMenu("acme-web");
    await userEvent.click((await openLine("＋ 默认打开")).getByRole("menuitemradio", { name: "Codex" }));
  };
  /** 另一個项目的菜单寫的默认。 */
  const usualIn = async (name: string) => {
    await userEvent.keyboard("{Escape}{Escape}");
    await openMenu(name);
    return menuLine("＋ 默认打开")!.textContent;
  };

  it("改默认：保存起來，每個项目的菜单都换成新的", async () => {
    const app = openApp(two(), { set_default_agent: () => agentList({}, { default: "codex" }) });
    await useCodex();
    expect(app.calls("set_default_agent")).toEqual([{ agent: "codex" }]);
    expect(app.calls("start_agent")).toEqual([]);
    expect(items().slice(0, 2)).toEqual(["Claude Code", "Codex 默认"]);
    expect(await usualIn("acme-api")).toBe("＋ 默认打开 Codex");
  });

  it("终端與自己加的 agent 的圖示和菜单其他項目同色", async () => {
    onMac();
    openApp(two(), { list_agents: () => agentList({}, { custom: [{ id: "custom-1", name: "审查員", command: "claude" }] }) });
    const menu = await openMenu("acme-web");
    /** 圖示到菜单項之間，改變字色的樣式類別。 */
    const colors = (name: string) => {
      const item = menu.getByRole("menuitem", { name });
      const found: string[] = [];
      for (let one: Element = item.querySelector("svg")!; one !== item; one = one.parentElement!) {
        found.push(...[...one.classList].filter((name) => /text-(\w+-)?foreground/.test(name)));
      }
      return found;
    };
    for (const name of ["终端", "审查員", "在 Finder 打开"]) expect([name, colors(name)]).toEqual([name, []]);
  });

  it("還沒存好就接著選另一個：先寫出新的选择，一次存一個，留下最後選的", async () => {
    let list = agentList();
    const saves: (() => void)[] = [];
    const set_default_agent = ({ agent }: Record<string, unknown>) =>
      new Promise((done) => saves.push(() => done((list = agentList({}, { default: agent as string })))));
    const app = openApp(two(), { list_agents: () => list, set_default_agent, start_agent: () => "t18k" });
    await openMenu("acme-web");
    const usual = await openLine("＋ 默认打开");
    await userEvent.click(usual.getByRole("menuitemradio", { name: "Codex" }));
    expect(usual.getByRole("menuitemradio", { checked: true }).textContent).toBe("Codex");
    await userEvent.click(usual.getByRole("menuitemradio", { name: "Pi" }));
    expect(menuLine("＋ 默认打开")!.textContent).toBe("＋ 默认打开 Pi");
    expect(app.calls("set_default_agent")).toEqual([{ agent: "codex" }]);

    // 按「＋」由後端决定默认的是誰，要等它存好。
    await userEvent.keyboard("{Escape}{Escape}");
    await userEvent.click(await plus("acme-web"));
    await act(async () => saves[0]());
    expect(app.calls("set_default_agent")).toEqual([{ agent: "codex" }, { agent: "pi" }]);
    expect(app.calls("start_agent")).toEqual([]);
    await act(async () => saves[1]());
    expect(app.calls("start_agent")).toHaveLength(1);
    await openMenu("acme-web");
    expect(menuLine("＋ 默认打开")!.textContent).toBe("＋ 默认打开 Pi");
  });

  it("後來才裝好的：打开菜单時換成後端現在知道的清單，不必重打开 app", async () => {
    let codex = false;
    const app = openApp(two(), { list_agents: () => agentList({ codex: { installed: codex } }) });
    expect((await openMenu("acme-web")).queryByRole("menuitem", { name: "Codex" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    codex = true;
    expect(await (await openMenu("acme-web")).findByRole("menuitem", { name: "Codex" })).toBeTruthy();
    // 不為了打开菜单重跑一次用户的 shell。
    expect(app.calls("list_agents").every(({ recheck }) => recheck === false)).toBe(true);
  });

  it("重讀清單比改设置晚回來：留著剛改的", async () => {
    let slow = false;
    let late = () => {};
    openApp(two(), {
      list_agents: () => (slow ? new Promise((done) => (late = () => done(agentList()))) : agentList()),
      set_default_agent: () => agentList({}, { default: "codex" }),
    });
    await group("acme-web");
    slow = true;
    await useCodex();
    await act(async () => late());
    expect(menuLine("＋ 默认打开")!.textContent).toBe("＋ 默认打开 Codex");
  });

  it("设置寫不進去：说明原因，默认不變", async () => {
    openApp(two(), { set_default_agent: () => Promise.reject("error.settingsUnreadable") });
    await useCodex();
    expect(await screen.findByText("配置文件读不出来，这次没有改动它")).toBeTruthy();
    expect(menuLine("＋ 默认打开")!.textContent).toBe("＋ 默认打开 Claude Code");
  });
});

describe("每個项目只有一個菜单", () => {
  it("標題列依序是分支、「＋」與小箭頭；兩個做完的 agent 寫出數量", async () => {
    onMac();
    const done = [row({ address: "t1", state: "done" }), row({ address: "t2", state: "done" }), row({ address: "t3" })];
    openApp(herdState({ projects: [project("acme-web", done, { branch: { name: "main", ahead: 0 } })] }));
    const title = within((await group("acme-web")).firstElementChild as HTMLElement);
    const [, add, arrow] = title.getAllByRole("button");
    expect(title.getAllByRole("button")).toHaveLength(3);
    expect(add).toBe(await plus("acme-web"));
    expect(arrow.getAttribute("aria-haspopup")).toBe("menu");
    expect(title.getByText("main").compareDocumentPosition(add)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // 一直看得到，不是滑鼠移上去才出現。
    for (const one of [add, arrow]) expect(one.className).not.toContain("opacity-0");

    await openMenu("acme-web");
    expect(items()).toEqual([
      "Claude Code 默认 ⌘T",
      "Codex",
      "Antigravity",
      "oh-my-pi",
      "Pi",
      "终端 ⌘⇧T",
      "关闭做完的 agent 2 个",
      "在 Finder 打开 /work/acme-web",
      "项目设置…",
      "移出列表 不删文件",
    ]);
  });

  it("最上面寫出在哪個项目開；項目的说明看得到，也念得出來", async () => {
    onMac();
    const app = openApp(herdState({ projects: [project("acme-web", [row({ state: "done" })])] }));
    const menu = await openMenu("acme-web");
    const title = menu.getByText("在 acme-web 打开");
    expect(title.compareDocumentPosition(menu.getAllByRole("menuitem")[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    for (const [name, description] of [
      ["Claude Code", "默认 ⌘T"],
      ["终端", "⌘⇧T"],
      ["关闭做完的 agent", "1 个"],
      ["在 Finder 打开", "/work/acme-web"],
      ["移出列表", "不删文件"],
    ]) {
      expect(menu.getByRole("menuitem", { name, description })).toBeTruthy();
    }
    // 不刪任何東西，還可以放回来：不用警告的顏色。
    expect(menu.getByRole("menuitem", { name: "移出列表" }).classList).not.toContain("text-destructive");
    await app.expectAccessible({ menuOpen: true });
  });

  it("项目在家目錄裡：打开文件夹的那一項寫短的路徑，停住滑鼠才寫完整的", async () => {
    const path = "/Users/me/work/acme-web";
    const app = openApp(herdState({ projects: [project("acme-web", [], { path, shortPath: "~/work/acme-web" })] }));
    const item = (await openMenu("acme-web")).getByRole("menuitem", { description: "~/work/acme-web" });
    const shown = within(item).getByText("~/work/acme-web");
    expect([shown.classList.contains("truncate"), shown.title]).toEqual([true, path]);
    await userEvent.click(item);
    expect(app.calls("open_folder")).toEqual([{ path }]);
  });

  it("沒有快捷键的平台：不寫按鍵，默认的那一個仍寫著「默认」", async () => {
    openApp(herdState({ projects: [project("acme-web")] }));
    const menu = await openMenu("acme-web");
    expect(items().filter((text) => text!.includes("⌘"))).toEqual([]);
    expect(menu.getByRole("menuitem", { name: "Claude Code" }).textContent).toBe("Claude Code 默认");
    expect(menu.getByRole("menuitem", { name: "终端" }).textContent).toBe("终端");
  });

  it("项目的資料夾不見了：不能開任何東西，仍可以移出", async () => {
    onMac();
    openApp(herdState({ projects: [project("acme-web", [], { missing: true })] }));
    const menu = await openMenu("acme-web");
    const disabled = (name: RegExp) => menu.getByRole("menuitem", { name }).getAttribute("aria-disabled") === "true";
    expect([/^Claude Code/, /^Codex/, /^Pi/, /^Antigravity/, /^oh-my-pi/, /^终端/, /^在 Finder 打开/].every(disabled)).toBe(true);
    expect(disabled(/^移出列表/)).toBe(false);
  });
});

const openAgentPage = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "设置" }));
  await userEvent.click(within(screen.getByRole("navigation", { name: "设置分类" })).getByRole("button", { name: "Agent" }));
};

describe("设置的「Agent」", () => {
  it("列出找到的 agent 與默认值；打开這一頁時重新找一次", async () => {
    const app = openApp(two(), { list_agents: () => agentList({ codex: { installed: false } }) });
    await openAgentPage();
    expect(app.calls("list_agents").pop()).toEqual({ recheck: true });
    expect(screen.getAllByRole("switch").map((one) => one.getAttribute("aria-label"))).toEqual([
      "Claude Code",
      "Antigravity",
      "oh-my-pi",
      "Pi",
    ]);
    expect(screen.getByRole("combobox", { name: "按“＋”时打开" }).textContent).toBe("Claude Code");
    await app.expectAccessible();
  });

  it("改默认", async () => {
    const app = openApp(two(), { set_default_agent: () => agentList({}, { default: "pi" }) });
    await openAgentPage();
    await userEvent.click(screen.getByRole("combobox", { name: "按“＋”时打开" }));
    await userEvent.click(await screen.findByRole("option", { name: "Pi" }));
    expect(app.calls("set_default_agent")).toEqual([{ agent: "pi" }]);
    expect(screen.getByRole("combobox", { name: "按“＋”时打开" }).textContent).toBe("Pi");
  });

  it("没有安装任何 agent：说明没有找到，不显示空的下拉菜单", async () => {
    const none = { installed: false };
    const app = openApp(two(), {
      list_agents: () => agentList({ claude: none, codex: none, pi: none, antigravity: none, omp: none }, { default: null }),
    });
    await openAgentPage();
    expect(await screen.findByText("没有找到已安装的 agent")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "按“＋”时打开" })).toBeNull();
    await app.expectAccessible();
  });
});

describe("自己加一種 agent", () => {
  const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name });
  const reviewer = { id: "custom-1", name: "审查員", command: "claude --model opus" };

  it("添加之後列在這一頁與每個项目的菜单，輸入框清空", async () => {
    const app = openApp(two(), { add_custom_agent: () => agentList({}, { custom: [reviewer] }) });
    await openAgentPage();
    await userEvent.type(field("名称"), "审查員");
    await userEvent.type(field("命令"), "claude --model opus{Enter}");
    expect(app.calls("add_custom_agent")).toEqual([{ name: "审查員", command: "claude --model opus" }]);
    expect(await screen.findByText("claude --model opus")).toBeTruthy();
    expect([field("名称").value, field("命令").value]).toEqual(["", ""]);
    await app.expectAccessible();
    await userEvent.click(screen.getByRole("button", { name: "离开设置" }));
    expect((await openMenu("acme-api")).getByRole("menuitem", { name: "审查員" })).toBeTruthy();
  });

  it.each([
    ["命令", "名称", "审查員", "要填命令"],
    ["名称", "命令", "claude --model opus", "要填名称"],
  ])("沒有填%s：没有添加，指出要填什麼", async (missing, filled, text, message) => {
    const app = openApp(two());
    await openAgentPage();
    await userEvent.type(field(filled), text);
    await userEvent.click(screen.getByRole("button", { name: "添加" }));
    expect(app.calls("add_custom_agent")).toEqual([]);
    expect(field(missing).getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field(missing).getAttribute("aria-describedby")!)!.textContent).toBe(message);
    expect(document.activeElement).toBe(field(missing));
    expect(field(filled).value).toBe(text);
    await app.expectAccessible();
    // 補上之後不再說它沒填。
    await userEvent.type(field(missing), "x");
    expect(field(missing).getAttribute("aria-invalid")).toBeNull();
  });

  it("移除", async () => {
    const app = openApp(two(), {
      list_agents: () => agentList({}, { custom: [reviewer] }),
      remove_custom_agent: () => agentList(),
    });
    await openAgentPage();
    await userEvent.click(await screen.findByRole("button", { name: "移除 审查員" }));
    expect(app.calls("remove_custom_agent")).toEqual([{ agent: "custom-1" }]);
    expect(screen.queryByText("claude --model opus")).toBeNull();
  });
});

describe("把某種 agent 從菜单拿掉", () => {
  it("關掉 Pi：菜单沒有它，正在執行的照常列出", async () => {
    const app = openApp(two([row({ agent: "pi" })]), { set_agent_hidden: () => agentList({ pi: { hidden: true } }) });
    await openAgentPage();
    await userEvent.click(await screen.findByRole("switch", { name: "Pi" }));
    expect(app.calls("set_agent_hidden")).toEqual([{ agent: "pi", hidden: true }]);
    expect(screen.getByRole("switch", { name: "Pi" }).getAttribute("aria-checked")).toBe("false");
    await userEvent.click(screen.getByRole("button", { name: "离开设置" }));
    expect(rowsIn(await group("acme-web"))).toHaveLength(1);
    expect((await openMenu("acme-web")).queryByText("Pi")).toBeNull();
  });

  it("剛換掉的默认，還沒存好就關掉它：等新的默认存好才发送", async () => {
    let saved = () => {};
    const app = openApp(two(), {
      set_default_agent: () => new Promise((done) => (saved = () => done(agentList({}, { default: "codex" })))),
      set_agent_hidden: () => agentList({ claude: { hidden: true } }, { default: "codex" }),
    });
    await openAgentPage();
    await userEvent.click(await screen.findByRole("combobox", { name: "按“＋”时打开" }));
    await userEvent.click(await screen.findByRole("option", { name: "Codex" }));
    await userEvent.click(screen.getByRole("switch", { name: "Claude Code" }));
    expect(app.calls("set_agent_hidden")).toEqual([]);
    await act(async () => saved());
    expect(app.calls("set_agent_hidden")).toEqual([{ agent: "claude", hidden: true }]);
    expect(screen.getByRole("switch", { name: "Claude Code" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole<HTMLButtonElement>("switch", { name: "Codex" }).disabled).toBe(true);
  });

  it("目前的默认不能關，旁邊说明要先換默认", async () => {
    openApp(two());
    await openAgentPage();
    const claude = await screen.findByRole<HTMLButtonElement>("switch", { name: "Claude Code" });
    expect([claude.disabled, claude.getAttribute("aria-checked")]).toEqual([true, "true"]);
    expect(screen.getByText("这是当前的默认。要先把默认换成别的，才能关掉。").closest("[role=group]")!.contains(claude)).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("switch", { name: "Codex" }).disabled).toBe(false);
  });
});

describe("從網址回到一個 agent", () => {
  it("app 打开著時：切換到它，不打开或关闭任何東西", async () => {
    const terminals = fakeTerminals();
    const app = openApp(two(), terminals.commands);
    await plus("acme-web");
    await app.openAgent("t17p");
    await terminals.ready("t17p");
    expect(rowsIn(await group("acme-web"))[0].getAttribute("aria-current")).toBe("page");
    expect(app.calls("start_agent")).toEqual([]);
    expect(app.calls("close_agents")).toEqual([]);
  });

  it("app 是被網址打开的：等清單讀完再切換", async () => {
    const terminals = fakeTerminals();
    const app = openApp(herdState({ projects: [project("acme-web")], reading: true }), {
      ...terminals.commands,
      asked_agent: () => "t17p",
    });
    await group("acme-web");
    expect(screen.queryByText("t17p 已经结束")).toBeNull();
    await app.send(two());
    await terminals.ready("t17p");
  });

  it("那個 agent 已經關掉：说明它已經結束，主區不變", async () => {
    const app = openApp(two());
    await plus("acme-web");
    await app.openAgent("t99z");
    expect(await screen.findByText("t99z 已经结束")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "从左栏选一个 agent" })).toBeTruthy();
    expect(app.calls("close_agents")).toEqual([]);
  });
});

describe("只有真的結束才說已經結束", () => {
  const elsewhere = [{ address: "t17p", folder: "~/work/acme-web" }];
  const [title, description] = ["t17p 的项目不在列表上", "它还在 ~/work/acme-web 运行。把那个项目加入列表，就能在这里看到它。"];
  const isListedAt = (name: string) => herdState({ projects: [project("acme-api"), project(name, [row()])] });

  it("项目已經移出列表，再從 flockbell 点它：說项目不在清單上與它在哪裡，不開也不關任何東西", async () => {
    const app = openApp(herdState({ projects: [project("acme-api")], unlisted: elsewhere }));
    await plus("acme-api");
    await app.openAgent("t17p");
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.getByText(description)).toBeTruthy();
    expect(screen.queryByText(/已經結束/)).toBeNull();
    for (const command of ["start_agent", "close_agents", "add_project"]) expect(app.calls(command)).toEqual([]);
  });

  it("真的結束了：只說它已經結束", async () => {
    const app = openApp(herdState({ projects: [project("acme-api")], unlisted: elsewhere }));
    await plus("acme-api");
    await app.openAgent("t99z");
    const toast = (await screen.findByText("t99z 已经结束")).closest("li")!;
    expect(toast.textContent).toBe("t99z 已经结束");
  });

  it("正在看的時候移出它的项目：主區離開它，兩種说明都沒有", async () => {
    const terminals = fakeTerminals();
    const app = openApp(isListedAt("acme-web"), terminals.commands);
    await select("t17p");
    await app.send(herdState({ projects: [project("acme-api")], unlisted: elsewhere }));
    expect(screen.getByRole("heading", { name: "从左栏选一个 agent" })).toBeTruthy();
    expect(screen.queryByText(/已經結束|不在清單上/)).toBeNull();
  });

  it("正在看的那一個不再屬於任何项目：主區說它在哪裡；添加那個项目後接回來，真的結束才說已經結束", async () => {
    const terminals = fakeTerminals();
    const app = openApp(isListedAt("acme-web"), terminals.commands);
    await select("t17p");
    await terminals.ready("t17p");
    await app.send(herdState({ projects: [project("acme-api"), project("acme-web")], unlisted: elsewhere }));
    expect(main().getByRole("heading", { name: title })).toBeTruthy();
    expect(main().getByText(description)).toBeTruthy();
    expect(document.querySelector("[aria-current]")).toBeNull();
    await app.expectAccessible();

    await app.send(herdState({ projects: [project("acme-web"), project("playground", [row()])] }));
    expect(main().getByRole("region", { name: "t17p 的画面" })).toBeTruthy();
    expect(rowsIn(await group("playground"))[0].getAttribute("aria-current")).toBe("page");

    await app.send(herdState({ projects: [project("acme-web"), project("playground")] }));
    expect(main().getByRole("heading", { name: "t17p 已经结束" })).toBeTruthy();
    expect(main().queryByText(/清單/)).toBeNull();
  });

  it("說它的项目不在清單上時 hc 停了：说明連線的狀況，不留下空的终端；接回來之後照樣說它在哪裡", async () => {
    const terminals = fakeTerminals();
    const app = openApp(isListedAt("acme-web"), terminals.commands);
    await select("t17p");
    await terminals.ready("t17p");
    const away = herdState({ projects: [project("acme-api"), project("acme-web")], unlisted: elsewhere });
    await app.send(away);
    await app.send(herdState({ connection: { state: "notRunning", version: null }, projects: [project("acme-web")] }));
    expect(main().getByRole("heading", { name: "hc 没在运行" })).toBeTruthy();
    expect(main().queryByRole("region", { name: "t17p 的画面" })).toBeNull();
    expect(main().queryByText(title)).toBeNull();

    await app.send(away);
    expect(main().getByRole("heading", { name: title })).toBeTruthy();
    await app.send(isListedAt("acme-web"));
    expect(main().getByRole("region", { name: "t17p 的画面" })).toBeTruthy();
  });
});
