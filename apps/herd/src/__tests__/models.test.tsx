import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { AgentList } from "../agents";
import type { Model } from "../models";
import { agentList, herdState, menuLine, openApp, openLine, openMenu, project } from "./openApp";

type Args = Record<string, unknown>;

const state = () => herdState({ projects: [project("acme-web"), project("acme-api")] });

/** 真的會記住选择的後端。 */
function remembering(initial: AgentList = agentList()) {
  let list = initial;
  return {
    list_agents: () => list,
    set_agent_model: ({ agent, model, effort }: Args) => {
      const changed = { model: model || null, effort } as { model: string | null; effort: string | null };
      list = { ...list, agents: list.agents.map((one) => (one.id === agent ? { ...one, ...changed } : one)) };
      return list;
    },
  };
}

const CODEX: Model[] = [
  { id: "gpt-6-luna", name: "GPT-6-Luna", efforts: ["low", "high"] },
  { id: "gpt-6-sol", name: "GPT-6-Sol", efforts: ["low", "high", "ultra"] },
];

const openSettings = async () => {
  const categories = () => screen.queryByRole("navigation", { name: "设置分类" });
  if (!categories()) await userEvent.click(await screen.findByRole("button", { name: "设置" }));
  await userEvent.click(within(categories()!).getByRole("button", { name: "Agent" }));
};

/** 设置裡每種 agent 的那一個按鈕，寫著目前的选择。菜单開著時，後面的按鈕對螢幕閱讀器是隱藏的。 */
const trigger = (name: string) =>
  screen.findByRole("button", { name: new RegExp(`^选 ${name} 的模型与思考程度`), hidden: true });

/** 在设置打开選模型的菜单，回傳它的內容。 */
const openPicker = async (name: string) => {
  await openSettings();
  await userEvent.click(await trigger(name));
  return within(await screen.findByRole("menu", { name: new RegExp(`^选 ${name} 的模型`) }));
};

/** 「＋」的菜单寫著的模型与思考程度；沒有這兩列時是 undefined。 */
const lines = () => [menuLine("模型")?.textContent, menuLine("思考程度")?.textContent];

type Menu = ReturnType<typeof within>;
const group = (menu: Menu, name: "模型" | "思考程度") => within(menu.getByRole("group", { name }));
const names = (menu: Menu, name: "模型" | "思考程度") =>
  group(menu, name).getAllByRole("menuitemradio").map((item) => item.textContent);
const checked = (menu: Menu, name: "模型" | "思考程度") =>
  group(menu, name).getByRole("menuitemradio", { checked: true }).textContent;
const pick = (menu: Menu, name: "模型" | "思考程度", item: string) =>
  userEvent.click(group(menu, name).getByRole("menuitemradio", { name: item }));

describe("從设置選模型与思考程度", () => {
  it("兩項可以接著選，選了立刻保存；「＋」的菜单也是這兩個值，別種 agent 不變", async () => {
    const app = openApp(state(), remembering());
    const menu = await openPicker("Claude Code");
    expect([checked(menu, "模型"), checked(menu, "思考程度")]).toEqual(["按 agent 的默认", "按 agent 的默认"]);
    expect(names(menu, "思考程度")).toEqual(["按 agent 的默认", "低", "中", "高", "很高", "最高"]);
    await pick(menu, "模型", "opus");
    await pick(menu, "思考程度", "高");
    expect([checked(menu, "模型"), checked(menu, "思考程度")]).toEqual(["opus", "高"]);
    expect(app.calls("set_agent_model")).toEqual([
      { agent: "claude", model: "opus", effort: null },
      { agent: "claude", model: "opus", effort: "high" },
    ]);
    const codex = await trigger("Codex");
    expect(codex.getAttribute("aria-label")).toBe("选 Codex 的模型与思考程度，当前是“按 agent 的默认”");
    await userEvent.keyboard("{Escape}{Escape}");
    await openMenu("acme-web");
    expect(lines()).toEqual(["模型 opus", "思考程度 高"]);
  });

  it("可以用螢幕閱讀器操作", async () => {
    const app = openApp(state(), remembering(agentList({ claude: { model: "claude-next-preview", effort: "high" } })));
    await openPicker("Claude Code");
    await app.expectAccessible({ menuOpen: true });
  });
});

describe("從「＋」的菜单替默认的 agent 選", () => {
  it("一開始都是按 agent 的默认；選了立刻保存、菜单不關，设置也是這兩個值", async () => {
    const app = openApp(state(), remembering());
    await openMenu("acme-web");
    expect(lines()).toEqual(["模型 按 agent 的默认", "思考程度 按 agent 的默认"]);
    await pick(await openLine("模型"), "模型", "opus");
    const efforts = await openLine("思考程度");
    expect(names(efforts, "思考程度")).toEqual(["按 agent 的默认", "低", "中", "高", "很高", "最高"]);
    await pick(efforts, "思考程度", "高");
    expect(lines()).toEqual(["模型 opus", "思考程度 高"]);
    expect(app.calls("set_agent_model")).toEqual([
      { agent: "claude", model: "opus", effort: null },
      { agent: "claude", model: "opus", effort: "high" },
    ]);
    expect(app.calls("start_agent")).toEqual([]);
    await app.expectAccessible({ menuOpen: true });
    await userEvent.keyboard("{Escape}{Escape}");
    const menu = await openPicker("Claude Code");
    expect([checked(menu, "模型"), checked(menu, "思考程度")]).toEqual(["opus", "高"]);
    expect((await trigger("Claude Code")).textContent).toBe("opus・高");
  });

  it("換了默认：同一個菜单换成新的那一種的选择，原本的仍記著", async () => {
    const backend = remembering(agentList({ claude: { model: "opus" } }));
    openApp(state(), {
      ...backend,
      set_default_agent: ({ agent }) => ({ ...backend.list_agents(), default: agent }),
    });
    const use = async (name: string) =>
      userEvent.click((await openLine("＋ 默认打开")).getByRole("menuitemradio", { name }));
    await openMenu("acme-web");
    expect(lines()).toEqual(["模型 opus", "思考程度 按 agent 的默认"]);
    await use("Codex");
    expect(lines()).toEqual(["模型 按 agent 的默认", "思考程度 按 agent 的默认"]);
    await use("Claude Code");
    expect(lines()).toEqual(["模型 opus", "思考程度 按 agent 的默认"]);
  });

  it("存不起來：恢復成原本的值，说明原因", async () => {
    openApp(state(), {
      list_agents: () => agentList({ claude: { effort: "low" } }),
      set_agent_model: () => Promise.reject("error.settingsUnreadable"),
    });
    await openMenu("acme-web");
    await pick(await openLine("模型"), "模型", "opus");
    expect(await screen.findByText("配置文件读不出来，这次没有改动它")).toBeTruthy();
    expect(lines()).toEqual(["模型 按 agent 的默认", "思考程度 低"]);
  });

  it("默认的是自己加的 agent：沒有模型与思考程度", async () => {
    const reviewer = { id: "custom-1", name: "审查員", command: "claude --model opus" };
    openApp(state(), { list_agents: () => agentList({}, { custom: [reviewer], default: "custom-1" }) });
    await openMenu("acme-web");
    expect(menuLine("＋ 默认打开")!.textContent).toBe("＋ 默认打开 审查員");
    expect(lines()).toEqual([undefined, undefined]);
  });
});

it.each([
  ["只選了模型", { model: "opus" }, "opus"],
  ["只選了思考程度", { effort: "high" }, "按 agent 的默认・高"],
])("%s：寫出目前的选择", async (_, chosen, text) => {
  openApp(state(), { list_agents: () => agentList({ claude: chosen }) });
  await openSettings();
  const item = await trigger("Claude Code");
  expect(item.textContent).toBe(text);
  expect(item.getAttribute("aria-label")).toBe(`选 Claude Code 的模型与思考程度，当前是“${text}”`);
});

describe("模型的清單", () => {
  it("打开那一種 agent 的菜单才問，讀取期間可以選別的；問到的在兩個地方共用，不再問第二次", async () => {
    let answer = (_: unknown) => {};
    const app = openApp(state(), {
      ...remembering(agentList({}, { default: "codex" })),
      list_models: () => new Promise((resolve) => (answer = resolve)),
    });
    await openMenu("acme-web");
    expect(app.calls("list_models")).toEqual([]);
    await userEvent.keyboard("{Escape}");

    const menu = await openPicker("Codex");
    expect(app.calls("list_models")).toEqual([{ agent: "codex" }]);
    expect(names(menu, "模型")).toEqual(["按 agent 的默认"]);
    expect(menu.getByRole("group", { name: "模型", description: "读取中…" })).toBeTruthy();
    expect(menu.getByRole("menuitem", { name: "自己填…" }).getAttribute("aria-disabled")).toBeNull();
    await pick(menu, "思考程度", "最高");
    expect(checked(menu, "思考程度")).toBe("最高");

    await act(async () => answer({ models: CODEX }));
    expect(names(menu, "模型")).toEqual(["按 agent 的默认", "GPT-6-Luna", "GPT-6-Sol"]);
    expect(menu.queryByText("读取中…")).toBeNull();
    await userEvent.keyboard("{Escape}{Escape}");
    await openMenu("acme-web");
    expect(names(await openLine("模型"), "模型")).toHaveLength(3);
    expect(app.calls("list_models")).toHaveLength(1);
  });

  it("只打开「思考程度」：清單還在讀或取不到時也说明，取得之後只留模型支援的", async () => {
    const chosen = agentList({ codex: { model: "gpt-6-luna" } }, { default: "codex" });
    let answer = (_: unknown) => {};
    const app = openApp(state(), { ...remembering(chosen), list_models: () => new Promise((resolve) => (answer = resolve)) });
    await openMenu("acme-web");
    const efforts = await openLine("思考程度");
    const described = (description: string) => efforts.queryByRole("group", { name: "思考程度", description });
    expect(described("读取中…")).toBeTruthy();
    await app.expectAccessible({ menuOpen: true });
    await act(async () => answer({ models: null }));
    expect(described("没有取得列表，不知道这个模型支持哪些")).toBeTruthy();
    expect(names(efforts, "思考程度")).toEqual(["按 agent 的默认", "低", "高", "最高", "ultra"]);

    await userEvent.keyboard("{Escape}{Escape}");
    await openMenu("acme-web");
    const again = await openLine("思考程度");
    await act(async () => answer({ models: CODEX }));
    expect(names(again, "思考程度")).toEqual(["按 agent 的默认", "低", "高"]);
    expect(again.queryByText(/讀取中|沒有取得清單/)).toBeNull();
  });

  it.each([
    ["沒有清單", () => ({ models: null })],
    ["後端失敗", () => Promise.reject("no")],
  ])("取不到（%s）：说明，仍然可以自己填；下次打开再试一次", async (_, list_models) => {
    let answer: () => unknown = list_models;
    const app = openApp(state(), { ...remembering(agentList({ pi: { model: "openai/o9" } })), list_models: () => answer() });
    const menu = await openPicker("Pi");
    expect(await menu.findByRole("group", { name: "模型", description: "没有取得列表，可以自己填" })).toBeTruthy();
    // 不知道有哪些，就不說它不在列表里。
    expect(names(menu, "模型")).toEqual(["按 agent 的默认", "openai/o9"]);
    expect(names(menu, "思考程度")).toEqual(["按 agent 的默认", "无", "最少", "高"]);
    await app.expectAccessible({ menuOpen: true });
    await userEvent.keyboard("{Escape}{Escape}");
    answer = () => ({ models: [{ id: "openai/o9", name: "openai/o9", efforts: [] }] });
    const again = await openPicker("Pi");
    await waitFor(() => expect(again.queryByText("没有取得列表，可以自己填")).toBeNull());
    expect(checked(again, "模型")).toBe("openai/o9");
    // 這個模型不會思考。
    expect(names(again, "思考程度")).toEqual(["按 agent 的默认"]);
  });

  it("選過的模型不在列表里：仍是目前的选择，並標示出來", async () => {
    openApp(state(), { ...remembering(agentList({ claude: { model: "claude-next-preview" } })) });
    const menu = await openPicker("Claude Code");
    expect(names(menu, "模型")).toEqual(["按 agent 的默认", "claude-next-preview不在列表里", "opus"]);
    expect(checked(menu, "模型")).toBe("claude-next-preview不在列表里");
  });

  it("只列出模型支援的思考程度；換成不支援目前這個的模型時，回到按 agent 的默认", async () => {
    const app = openApp(state(), { ...remembering(), list_models: () => ({ models: CODEX }) });
    const menu = await openPicker("Codex");
    // 還沒選模型時，是 Codex 接受的全部；沒有中文名称的原樣顯示。
    expect(names(menu, "思考程度")).toEqual(["按 agent 的默认", "低", "高", "最高", "ultra"]);
    await pick(menu, "模型", "GPT-6-Sol");
    expect(names(menu, "思考程度")).toEqual(["按 agent 的默认", "低", "高", "ultra"]);
    await pick(menu, "思考程度", "ultra");
    await pick(menu, "模型", "GPT-6-Luna");
    expect(names(menu, "思考程度")).toEqual(["按 agent 的默认", "低", "高"]);
    expect(checked(menu, "思考程度")).toBe("按 agent 的默认");
    expect(app.calls("set_agent_model").pop()).toEqual({ agent: "codex", model: "gpt-6-luna", effort: null });
  });
});

describe("讀取期間就選了或停在某一項，清單才回來", () => {
  const chosen = { model: "gpt-6-luna", effort: "high" };
  const reading = async () => {
    let answer = (_: unknown) => {};
    const app = openApp(state(), {
      ...remembering(agentList({ codex: chosen })),
      list_models: () => new Promise((resolve) => (answer = resolve)),
    });
    const menu = await openPicker("Codex");
    return { app, menu, answer: () => act(async () => answer({ models: CODEX })) };
  };
  const item = (menu: Menu, name: "模型" | "思考程度", text: string) =>
    group(menu, name).getByRole("menuitemradio", { name: text });

  it("選的思考程度模型不支援：仍是目前的选择，並標示出來；換成別的之後就不列了", async () => {
    const { app, menu, answer } = await reading();
    await pick(menu, "思考程度", "ultra");
    await answer();
    expect(names(menu, "思考程度")).toEqual(["按 agent 的默认", "低", "高", "ultra这个模型不支持"]);
    expect(checked(menu, "思考程度")).toBe("ultra这个模型不支持");
    expect(app.calls("set_agent_model")).toEqual([{ agent: "codex", model: "gpt-6-luna", effort: "ultra" }]);
    await app.expectAccessible({ menuOpen: true });
    await pick(menu, "思考程度", "低");
    expect(names(menu, "思考程度")).toEqual(["按 agent 的默认", "低", "高"]);
  });

  it.each([
    ["停在目前的模型：留在原處", "模型", "gpt-6-luna", "GPT-6-Luna"],
    ["停在支援的思考程度：留在原處", "思考程度", "低", "低"],
    ["停在不支援的思考程度：那一項不見了，回到目前的", "思考程度", "ultra", "高"],
  ] as const)("鍵盤%s", async (_, name, before, after) => {
    const { menu, answer } = await reading();
    act(() => item(menu, name, before).focus());
    await answer();
    expect(document.activeElement).toBe(item(menu, name, after));
  });
});

describe("打开新 agent", () => {
  it.each([
    ["存好", false],
    ["存不起來", true],
  ])("選了模型馬上按「＋」：等到%s才開，畫面寫的和開起來的才相同", async (_, fails) => {
    const backend = remembering();
    let settle = () => {};
    const app = openApp(state(), {
      ...backend,
      set_agent_model: (args) =>
        new Promise((resolve, reject) => {
          settle = () => (fails ? reject("error.settingsUnreadable") : resolve(backend.set_agent_model(args)));
        }),
      start_agent: () => "t18k",
    });
    await openMenu("acme-web");
    await pick(await openLine("模型"), "模型", "opus");
    await userEvent.keyboard("{Escape}{Escape}");
    const plus = await screen.findByRole<HTMLButtonElement>("button", { name: "在 acme-web 打开新的 agent" });
    await userEvent.click(plus);
    expect(plus.disabled).toBe(true);
    expect(app.calls("start_agent")).toEqual([]);
    await act(async () => settle());
    expect(app.calls("start_agent")).toHaveLength(1);
  });

  const HINT = /也可能是选的模型或思考程度不可用，可以改回“按 agent 的默认”再试/;
  it.each<[string, Parameters<typeof agentList>[0], string, boolean]>([
    ["選過模型", { pi: { model: "no-such-model" } }, "Pi", true],
    ["選過思考程度，按「＋」開默认的", { claude: { effort: "high" } }, "＋", true],
    ["選的是別種 agent 的", { claude: { model: "opus" } }, "Pi", false],
    ["通用终端", { claude: { model: "opus" } }, "终端", false],
  ])("一開就以錯誤結束，%s：说明有沒有提到选择；选择不變", async (_, changes, what, hinted) => {
    const app = openApp(state(), {
      list_agents: () => agentList(changes),
      start_agent: () => "t18k",
      failed_to_start: () => true,
    });
    if (what === "＋") await userEvent.click(await screen.findByRole("button", { name: "在 acme-web 打开新的 agent" }));
    else await userEvent.click((await openMenu("acme-web")).getByRole("menuitem", { name: what }));
    expect(await screen.findByText("没有打开成功")).toBeTruthy();
    expect(screen.queryByText(HINT) !== null).toBe(hinted);
    expect(app.calls("set_agent_model")).toEqual([]);
  });
});

describe("存不起來", () => {
  it("恢復成原本的选择，说明原因", async () => {
    openApp(state(), {
      list_agents: () => agentList({ claude: { effort: "low" } }),
      set_agent_model: () => Promise.reject("error.settingsUnreadable"),
    });
    const menu = await openPicker("Claude Code");
    await pick(menu, "模型", "opus");
    expect(await screen.findByText("配置文件读不出来，这次没有改动它")).toBeTruthy();
    expect([checked(menu, "模型"), checked(menu, "思考程度")]).toEqual(["按 agent 的默认", "低"]);
  });

  it("前一次還沒存好又選了別的：依序保存，最後留下的是最後選的", async () => {
    const backend = remembering();
    const answers: (() => void)[] = [];
    const app = openApp(state(), {
      ...backend,
      set_agent_model: (args) => new Promise((resolve) => answers.push(() => resolve(backend.set_agent_model(args)))),
    });
    const menu = await openPicker("Claude Code");
    await pick(menu, "模型", "opus");
    await pick(menu, "思考程度", "高");
    // 還沒存好就看得到；第二次等第一次存好才发送。
    expect([checked(menu, "模型"), checked(menu, "思考程度")]).toEqual(["opus", "高"]);
    expect(app.calls("set_agent_model")).toHaveLength(1);
    await act(async () => answers[0]());
    expect([checked(menu, "模型"), checked(menu, "思考程度")]).toEqual(["opus", "高"]);
    expect(app.calls("set_agent_model").pop()).toEqual({ agent: "claude", model: "opus", effort: "high" });
    await act(async () => answers[1]());
    expect([checked(menu, "模型"), checked(menu, "思考程度")]).toEqual(["opus", "高"]);
  });
});

describe("自己填模型名称", () => {
  const field = () => screen.findByRole<HTMLInputElement>("textbox", { name: "模型名称" });

  it.each(["「＋」的菜单", "设置"])("從%s填剛推出的模型：之後就用它，思考程度不變", async (place) => {
    const app = openApp(state(), remembering(agentList({ claude: { effort: "high" } })));
    if (place !== "设置") await openMenu("acme-web");
    const menu = place === "设置" ? await openPicker("Claude Code") : await openLine("模型");
    await userEvent.click(menu.getByRole("menuitem", { name: "自己填…" }));
    const dialog = screen.getByRole("alertdialog", { name: "Claude Code 的模型" });
    await waitFor(async () => expect(document.activeElement).toBe(await field()));
    await app.expectAccessible();
    await userEvent.type(await field(), "claude-next-preview{Enter}");
    expect(app.calls("set_agent_model")).toEqual([{ agent: "claude", model: "claude-next-preview", effort: "high" }]);
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    // 焦點回到打开它的地方。
    const opener = place === "设置" ? trigger("Claude Code") : screen.findByRole("button", { name: "acme-web 的菜单" });
    expect(document.activeElement).toBe(await opener);
    expect(checked(await openPicker("Claude Code"), "模型")).toBe("claude-next-preview不在列表里");
  });

  it("填了參數：不接受，在原地说明；改好再送就可以", async () => {
    const backend = remembering();
    const app = openApp(state(), {
      ...backend,
      set_agent_model: (args) =>
        String(args.model).startsWith("-") ? Promise.reject("error.modelName") : backend.set_agent_model(args),
    });
    await userEvent.click((await openPicker("Claude Code")).getByRole("menuitem", { name: "自己填…" }));
    await userEvent.type(await field(), "--dangerously-skip-permissions{Enter}");
    const reason = "这里只能填模型名称：不能有空格、不能以 - 开头，最多 200 个字";
    expect((await screen.findByRole("alert")).textContent).toBe(reason);
    expect(screen.getByRole("textbox", { name: "模型名称", description: reason }).getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(await field());
    await app.expectAccessible();

    await userEvent.clear(await field());
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.type(await field(), "opus");
    await userEvent.click(screen.getByRole("button", { name: "使用" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(app.calls("set_agent_model").pop()).toEqual({ agent: "claude", model: "opus", effort: null });
  });

  /** 发送 `opus`，還沒存好的那一刻。 */
  const submitted = async () => {
    let settle = (_?: string) => {};
    const backend = remembering();
    const app = openApp(state(), {
      ...backend,
      set_agent_model: (args) =>
        new Promise((resolve, reject) => {
          settle = (reason) => (reason ? reject(reason) : resolve(backend.set_agent_model(args)));
        }),
    });
    await userEvent.click((await openPicker("Claude Code")).getByRole("menuitem", { name: "自己填…" }));
    await userEvent.type(await field(), "opus{Enter}");
    return { app, settle: (reason?: string) => act(async () => settle(reason)) };
  };

  it("輸入法選字時的 Esc 是取消選字，不关闭", async () => {
    openApp(state(), remembering());
    await userEvent.click((await openPicker("Claude Code")).getByRole("menuitem", { name: "自己填…" }));
    fireEvent.keyDown(await field(), { key: "Escape", keyCode: 229 });
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    fireEvent.keyDown(await field(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("還沒存好時不能改字，也不能再送一次", async () => {
    const { app, settle } = await submitted();
    await userEvent.type(await field(), "[[1m]{Enter}");
    expect((await field()).value).toBe("opus");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "使用" }).disabled).toBe(true);
    await app.expectAccessible();
    await settle("error.modelName");
    expect(document.activeElement).toBe(await field());
    await userEvent.type(await field(), "[[1m]{Enter}");
    await settle();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(app.calls("set_agent_model").map(({ model }) => model)).toEqual(["opus", "opus[1m]"]);
  });

  it.each([
    ["存不起來：仍然说明原因", "error.settingsUnreadable"],
    ["存好了：不關掉後來打开的對話框", undefined],
  ])("還沒存好就關掉對話框，之後%s", async (_, reason) => {
    const { settle } = await submitted();
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    await userEvent.click((await openPicker("Codex")).getByRole("menuitem", { name: "自己填…" }));
    await settle(reason);
    expect(screen.getByRole("alertdialog", { name: "Codex 的模型" })).toBeTruthy();
    expect(screen.queryByText("配置文件读不出来，这次没有改动它") !== null).toBe(reason !== undefined);
  });

  it("一開始填著目前的模型；清空就是按 agent 的默认，取消不改任何東西", async () => {
    const app = openApp(state(), remembering(agentList({ claude: { model: "sonnet" } })));
    const type = async () => (await openPicker("Claude Code")).getByRole("menuitem", { name: "自己填…" });
    await userEvent.click(await type());
    expect((await field()).value).toBe("sonnet");
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(app.calls("set_agent_model")).toEqual([]);

    await userEvent.click(await type());
    await userEvent.clear(await field());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(checked(await openPicker("Claude Code"), "模型")).toBe("按 agent 的默认");
  });
});

describe("哪些有這兩項", () => {
  const reviewer = { id: "custom-1", name: "审查員", command: "claude --model opus" };

  it("设置裡自己加的 agent 沒有", async () => {
    openApp(state(), { list_agents: () => agentList({ pi: { installed: false } }, { custom: [reviewer] }) });
    await openSettings();
    expect(await screen.findByText("claude --model opus")).toBeTruthy();
    const pickers = screen
      .queryAllByRole("button", { name: /的模型与思考程度/ })
      .map((one) => /^选 (.+) 的模型/.exec(one.getAttribute("aria-label")!)![1]);
    expect(pickers).toEqual(["Claude Code", "Codex", "Antigravity", "oh-my-pi"]);
  });
});

it("只用鍵盤：方向鍵進到子菜单選模型，再回到菜单", async () => {
  const app = openApp(state(), remembering());
  const arrow = within(await screen.findByRole("region", { name: "acme-web" })).getByRole("button", { name: "acme-web 的菜单" });
  act(() => arrow.focus());
  await userEvent.keyboard("{Enter}");
  expect(document.activeElement!.textContent).toContain("Claude Code");
  // 最後三列依序是默认、模型与思考程度。
  await userEvent.keyboard("{End}{ArrowUp}");
  expect(document.activeElement).toBe(menuLine("模型"));
  await userEvent.keyboard("{ArrowRight}");
  const menu = within(await screen.findByRole("menu", { name: /^模型/ }));
  await waitFor(() => expect(menu.getByRole("menuitemradio", { name: "opus" })).toBeTruthy());
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(app.calls("set_agent_model")).toEqual([{ agent: "claude", model: "opus", effort: null }]);
  expect(checked(menu, "模型")).toBe("opus");
  await userEvent.keyboard("{ArrowLeft}");
  expect(document.activeElement).toBe(menuLine("模型"));
  expect(document.activeElement!.textContent).toBe("模型 opus");
});
