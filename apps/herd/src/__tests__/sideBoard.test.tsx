// 右欄的看板清單：旁邊的 agent 還沒有標記時，看得到有哪些工作，也可以直接交给它。交给誰的規則見 panelRules.test.ts。
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { boardGroups, readGroups, writeGroups } from "../sideBoard";
import { KNOWS_PASTE, main, pasted, received } from "./fakeTerminals";
import { board, herdState, project, row, select, work } from "./openApp";
import { beside, goTo, inSide, isOn, openBeside, showing, side } from "./openBeside";
import { cardOf, change, coded, COPY, flow, openProject, ROOT, started, talk } from "./openBoard";

/** 剛開好、還沒標記的 agent；看板清單在它旁邊。 */
const t21c = row({ address: "t21c", created: 5, state: "idle" });
const applying = (name: string) => work({ change: name, skill: "speclink-apply" });
const t17p = row({ work: applying("bulk-export") });

beforeEach(() => localStorage.clear());

const talks = (...active: ReturnType<typeof talk>[]) => ({ discussions: { active, archived: [] } });
const heading = (name: string) => within(inSide().getByRole("region", { name })).getAllByRole("button")[0];
const isOpen = (name: string) => heading(name).getAttribute("aria-expanded") === "true";
/** 每一組的名称與數量，由上到下。 */
const groups = () =>
  inSide()
    .getAllByRole("region")
    .map((one) => [one.getAttribute("aria-label"), Number(within(one).getByTestId("section-count").textContent)]);
/** 一組裡看得到的卡片。 */
const cardsIn = (name: string) =>
  [...inSide().getByRole("region", { name }).querySelectorAll<HTMLElement>("[data-change], [data-discussion]")].map(
    (one) => one.dataset.change ?? one.dataset.discussion,
  );
const card = (name: string) => within(cardOf(name));
const button = (name: string, label: string) =>
  card(name).getByRole<HTMLButtonElement>("button", { name: new RegExp(`(^| )${label}$`) });
const scroller = () => side()!.querySelector<HTMLElement>("[data-side-board]")!;

describe("看板清單依阶段分組", () => {
  it("由上到下是提案中、进行中、已就绪與讨论，各寫出數量；沒有已转出的就不出現那一組", async () => {
    const changes = [change("add-export-queue"), started("bulk-export"), change("add-sso-login")];
    const { app } = await openBeside([t21c, t17p], board(changes, talks(talk("export-format"))));
    await showing("看板");
    expect(groups()).toEqual([["提案中", 2], ["进行中", 1], ["已就绪", 0], ["讨论", 1]]);
    expect(cardsIn("提案中")).toEqual(["add-export-queue", "add-sso-login"]);
    expect(cardsIn("讨论")).toEqual(["export-format"]);
    await app.expectAccessible();
  });

  it("只有看板會自己收走的讨论算「已转出」，一開始收起；打开之後沒有开工或下一步", async () => {
    const promoted = (slug: string, extra = {}) => talk(slug, { status: "promoted", promotedTo: ["bulk-export"], concluded: true, ...extra });
    await openBeside([t21c], board([], talks(promoted("export-format"), promoted("export-plan", { hold: true }))));
    await showing("看板");
    expect(groups().slice(-2)).toEqual([["讨论", 1], ["已转出", 1]]);
    expect([isOpen("讨论"), isOpen("已转出"), cardsIn("已转出").length]).toEqual([true, false, 0]);
    await userEvent.click(heading("已转出"));
    expect(cardsIn("已转出")).toEqual(["export-format"]);
    // 卡片上寫的是「已转出」，不是還沒有结论。
    expect(card("export-format").getByText("已转出")).toBeTruthy();
    expect(cardOf("export-format").querySelector("[data-card-footer]")).toBeNull();
  });

  it("別的 agent 完成任务：數字跟著變，捲動位置不變", async () => {
    const at = (done: number) => board([started("bulk-export", done, { totalTasks: 12 })]);
    const { change: update } = await openBeside([t21c, t17p], at(4));
    await showing("看板");
    scroller().scrollTop = 40;
    expect(card("bulk-export").getByText("4/12")).toBeTruthy();
    const before = cardOf("bulk-export");
    await update({ board: at(5) });
    expect(await inSide().findByText("5/12")).toBeTruthy();
    expect([scroller().scrollTop, cardOf("bulk-export") === before]).toEqual([40, true]);
  });

  it("讀過之後才讀不到：內容還在，上方寫出原因", async () => {
    const { change: update, app } = await openBeside([t21c], board([change("add-export-queue")]));
    await showing("看板");
    await update({ problem: "error.noSpecs" });
    expect(await inSide().findByText("读不到这个项目的规范")).toBeTruthy();
    expect(cardsIn("提案中")).toEqual(["add-export-queue"]);
    await app.expectAccessible();
  });

  it("從來沒有讀到過：只有原因，沒有分組", async () => {
    await openBeside([t21c], board(), {}, { read_board: () => Promise.reject("error.noSpecs") });
    await showing("看板");
    expect(await inSide().findByText("读不到这个项目的规范")).toBeTruthy();
    expect(inSide().queryAllByRole("region")).toEqual([]);
  });

  it("前置依赖互相等待：和看板一樣寫出排不出順序", async () => {
    await openBeside([t21c], board([change("a", { wave: undefined, blockedBy: undefined })], { planError: "a → b → a" }));
    await showing("看板");
    expect(inSide().getByRole("note").textContent).toContain("a → b → a");
  });
});

describe("看板清單的分組可以收起", () => {
  it("收起之後，重新打开 app 仍是收起的，標題上看得到數量", async () => {
    const data = board([], talks(talk("export-format")));
    await openBeside([t21c], data);
    await showing("看板");
    await userEvent.click(heading("讨论"));
    expect([isOpen("讨论"), cardsIn("讨论")]).toEqual([false, []]);
    // 只記用户動過的。
    expect(JSON.parse(localStorage.getItem("speclink-herd.side-board")!)).toEqual({ discussions: false });
    cleanup();
    await openBeside([t21c], data);
    await showing("看板");
    expect([isOpen("讨论"), isOpen("提案中")]).toEqual([false, true]);
    expect(groups()[3]).toEqual(["讨论", 1]);
  });

  it("在一個项目收起之後，進入另一個项目裡沒有標記的 agent 也是收起的", async () => {
    const { app } = await openBeside([t21c], board([], talks(talk("export-format"))));
    await showing("看板");
    await userEvent.click(heading("讨论"));
    const other = row({ address: "t30a", created: 7, state: "idle", folder: "/work/acme-api" });
    await app.send(herdState({ projects: [project("acme-web", [t21c]), project("acme-api", [other])] }));
    await select("t30a");
    await waitFor(() => expect(main().getByRole("region", { name: "t30a 的画面" })).toBeTruthy());
    await showing("看板");
    await waitFor(() => expect(groups()[3]).toEqual(["讨论", 1]));
    expect([isOpen("讨论"), isOpen("提案中")]).toEqual([false, true]);
  });

  it("超過 5 项：先列 5 项；可以列出全部，再收回 5 项", async () => {
    const names = Array.from({ length: 8 }, (_, at) => `change-${at + 1}`);
    await openBeside([t21c], board(names.map((name) => change(name))));
    await showing("看板");
    expect(cardsIn("提案中")).toEqual(names.slice(0, 5));
    const more = inSide().getByRole("button", { name: "还有 3 个…" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(more);
    expect(cardsIn("提案中")).toEqual(names);
    const fewer = inSide().getByRole("button", { name: "只列前 5 个" });
    expect(fewer.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(fewer);
    expect(cardsIn("提案中")).toEqual(names.slice(0, 5));
  });

  it("剛好 5 项：全部列出，沒有「還有…」", async () => {
    await openBeside([t21c], board(["a", "b", "c", "d", "e"].map((name) => change(name))));
    await showing("看板");
    expect(cardsIn("提案中")).toHaveLength(5);
    expect(inSide().queryByRole("button", { name: /還有|只列前/ })).toBeNull();
  });

  it("只用鍵盤：按 Enter 收起，焦點仍在標題", async () => {
    await openBeside([t21c], board([], talks(talk("export-format"))));
    await showing("看板");
    heading("讨论").focus();
    await userEvent.keyboard("{Enter}");
    expect(isOpen("讨论")).toBe(false);
    expect(document.activeElement).toBe(heading("讨论"));
  });

  it("保存區寫不進去：這次照常，換到別的 agent 再回來仍是收起的", async () => {
    await openBeside([t21c, t17p], board([started("bulk-export")], talks(talk("export-format"))));
    await showing("看板");
    vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
      throw new Error("滿了");
    });
    await userEvent.click(heading("讨论"));
    await select("t17p");
    await showing("bulk-export");
    await select("t21c");
    await showing("看板");
    expect(isOpen("讨论")).toBe(false);
  });
});

describe("記住的收起状态", () => {
  const KEY = "speclink-herd.side-board";

  it("讀得回寫進去的", () => {
    expect(readGroups()).toEqual({});
    writeGroups({ discussions: false, promoted: true });
    expect(readGroups()).toEqual({ discussions: false, promoted: true });
  });

  it.each(["", "abc", "[]", "null", "3", '{"ready":"x"}', '{"gone":false}'])("保存的是「%s」：用一開始的状态", (stored) => {
    localStorage.setItem(KEY, stored);
    expect(readGroups()).toEqual({});
  });

  it("只有一個值被改壞：其他的照常", () => {
    localStorage.setItem(KEY, '{"ready":"x","discussions":false}');
    expect(readGroups()).toEqual({ discussions: false });
  });

  it("保存區不能用：讀的時候用一開始的状态，寫的時候不丟出錯誤", () => {
    const fail = () => {
      throw new Error("保存區停用");
    };
    const broken = { getItem: fail, setItem: fail } as unknown as Storage;
    expect(readGroups(broken)).toEqual({});
    expect(() => writeGroups({ ready: false }, broken)).not.toThrow();
  });

  it("沒有已转出的讨论時，沒有那一組", () => {
    expect(boardGroups(board([])).map(({ id }) => id)).toEqual(["proposed", "in-progress", "ready", "discussions"]);
  });
});

describe("看板清單的卡片寫出做到哪裡與誰在做", () => {
  it("进行中的：波次、進度、worktree，下方是在做它的 agent；點了進入它的终端", async () => {
    const doing = started("bulk-export", 4, { totalTasks: 12, wave: 2, worktree: COPY });
    await openBeside([t21c, t17p], board([doing]));
    await showing("看板");
    const one = card("bulk-export");
    expect(one.getByText("4/12")).toBeTruthy();
    expect(one.getByText("2")).toBeTruthy();
    expect(one.getByRole("img", { name: /worktree/ })).toBeTruthy();
    const agent = within(one.getByRole("group", { name: "t17p" }));
    await userEvent.click(agent.getByRole("button", { name: /t17p/ }));
    await showing("bulk-export");
    expect(main().getByRole("region", { name: "t17p 的画面" })).toBeTruthy();
  });

  it("agent 在忙：沒有另外一列放下一步，「⋯」在它旁邊；停下來才有下一步與卡片自己的「⋯」", async () => {
    const busy = { ...t17p, state: "working" as const };
    const { app, setRows } = await openBeside([t21c, busy], board([started("bulk-export", 7, coded)]));
    await showing("看板");
    const agent = () => within(card("bulk-export").getByRole("group", { name: "t17p" }));
    expect(card("bulk-export").queryByRole("button", { name: /质量关卡/ })).toBeNull();
    expect(card("bulk-export").getAllByRole("button", { name: "bulk-export 的菜单" })).toHaveLength(1);
    await userEvent.click(agent().getByRole("button", { name: "bulk-export 的菜单" }));
    const items = within(await screen.findByRole("menu")).getAllByRole("menuitem");
    expect(items.map((one) => one.textContent).slice(-2)).toEqual(["更多技能", "退回提案中"]);
    await userEvent.keyboard("{Escape}");
    await app.expectAccessible();
    await setRows([t21c, { ...t17p, state: "idle" }]);
    expect(await card("bulk-export").findByRole("button", { name: /质量关卡/ })).toBeTruthy();
    expect(agent().queryByRole("button", { name: "bulk-export 的菜单" })).toBeNull();
    expect(card("bulk-export").getAllByRole("button", { name: "bulk-export 的菜单" })).toHaveLength(1);
  });

  it("agent 在問问题：那一列寫出在等什麼，工作中的只有圓點", async () => {
    const asking = { ...t17p, state: "blocked" as const, waiting: "question" as const };
    const { setRows } = await openBeside([t21c, asking], board([started("bulk-export")]));
    await showing("看板");
    const agent = within(card("bulk-export").getByRole("group", { name: "t17p" }));
    expect(agent.getByText(/在问你问题/).classList).not.toContain("sr-only");
    await setRows([t21c, { ...t17p, state: "working" }]);
    // 只有螢幕閱讀器念得出來。
    expect((await agent.findByText("工作中")).classList).toContain("sr-only");
  });

  it("還不能開始的：卡片變淡，寫出在等哪一個，沒有「开工」", async () => {
    const waiting = change("add-export-page", { wave: 2, blockedBy: ["add-export-queue"] });
    await openBeside([t21c], board([change("add-export-queue"), waiting]));
    await showing("看板");
    expect(cardOf("add-export-page").dataset.blocked).toBe("true");
    expect(cardOf("add-export-page").textContent).toContain("add-export-queue");
    expect(card("add-export-page").queryByRole("button", { name: /开工/ })).toBeNull();
  });

  it("只剩手动任务的：寫出可以試了", async () => {
    await openBeside([t21c], board([started("bulk-export", 7, coded)]));
    await showing("看板");
    expect(card("bulk-export").getByText("1 个手动任务，可以试了")).toBeTruthy();
  });

  it("「⋯」和看板相同：可以退回提案中，更多技能先選好這一個", async () => {
    const { app } = await openBeside([t21c], board([started("bulk-export")]), {}, { revert_change: () => null });
    await showing("看板");
    const menu = async () => {
      await userEvent.click(button("bulk-export", "bulk-export 的菜单"));
      return within(await screen.findByRole("menu"));
    };
    await userEvent.click((await menu()).getByRole("menuitem", { name: "退回提案中" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "退回" }));
    expect(app.calls("revert_change")).toEqual([{ project: ROOT, change: "bulk-export" }]);
    await userEvent.click((await menu()).getByRole("menuitem", { name: "更多技能" }));
    const picker = within(await screen.findByRole("alertdialog"));
    await waitFor(() => expect(picker.getByRole("checkbox", { name: /^bulk-export/ }).getAttribute("aria-checked")).toBe("true"));
  });
});

const FILES = {
  "add-export-queue/proposal.md": "## Why\n\n匯出要排隊。\n",
  "add-export-queue/tasks.md": "## 1. 佇列\n\n- [ ] 1.1 创建佇列\n",
  "bulk-export/tasks.md": "## 1. 匯出\n\n- [x] 1.1 逐列寫出\n",
};
const queue = change("add-export-queue");
const DISCONNECTED = herdState({ connection: { state: "notRunning", version: null } });
/** 右欄打开一項之後，最下面那一列的文字。 */
const barText = () => side()!.querySelector("[data-work-bar]")!.textContent;
const name = (which: string) => cardOf(which).querySelector<HTMLElement>("[data-name]")!;
const goBack = () => userEvent.click(inSide().getByRole("button", { name: "返回看板列表" }));

describe("從看板清單打开一項", () => {
  it("先看內容再决定：终端不變；回去後停在原本的位置，焦點在那張卡片的名称", async () => {
    const { app, terminals } = await openBeside([t21c, t17p], board([queue, started("bulk-export")]), FILES);
    await showing("看板");
    scroller().scrollTop = 120;
    const list = scroller();
    // 清單只要在頁面上被移動過，瀏覽器就會忘記它捲到哪裡。
    const taken: Node[] = [];
    new MutationObserver((all) => taken.push(...all.flatMap(({ removedNodes }) => [...removedNodes]))).observe(
      document.querySelector("[data-side-column]")!,
      { childList: true },
    );
    await userEvent.click(name("add-export-queue"));
    await showing("add-export-queue");
    await goTo("提案");
    expect(main().getByRole("region", { name: "t21c 的画面" })).toBeTruthy();
    await app.expectAccessible();
    await goBack();
    await showing("看板");
    expect([scroller() === list, scroller().scrollTop]).toEqual([true, 120]);
    expect(taken.some((node) => node.contains(list))).toBe(false);
    expect(document.activeElement).toBe(name("add-export-queue"));
    expect(terminals.opened).toHaveLength(1);
    // 再打开時停在剛才那一份。
    await userEvent.click(name("add-export-queue"));
    await showing("add-export-queue");
    expect(isOn("提案")).toBe(true);
  });

  it("只用鍵盤：按 Enter 打开，焦點在返回的按鈕；再按一次回到清單", async () => {
    await openBeside([t21c], board([queue]), FILES);
    await showing("看板");
    name("add-export-queue").focus();
    await userEvent.keyboard("{Enter}");
    await showing("add-export-queue");
    await waitFor(() => expect(document.activeElement).toBe(inSide().getByRole("button", { name: "返回看板列表" })));
    await userEvent.keyboard("{Enter}");
    await showing("看板");
    expect(document.activeElement).toBe(name("add-export-queue"));
  });

  it("點讨论也一樣；寬度不變，终端不必重新排版", async () => {
    await openBeside([t21c], board([], talks(talk("export-format"))), { "export-format": "手寫的记录。\n" });
    await showing("看板");
    const width = () => document.querySelector<HTMLElement>("[data-side-column]")!.style.width;
    const before = width();
    await userEvent.click(cardOf("export-format"));
    await showing("export-format");
    expect(width()).toBe(before);
  });

  it("有人在做的也先看內容：最下面寫出那一個與它做完接什麼，主區沒有換過去", async () => {
    await openBeside([t21c, t17p], board([queue, started("bulk-export")]), FILES);
    await showing("看板");
    await userEvent.click(cardOf("bulk-export"));
    await showing("bulk-export");
    expect(barText()).toContain("t17p");
    expect(barText()).toContain("工作中");
    expect(barText()).toContain("做完接");
    expect(main().getByRole("region", { name: "t21c 的画面" })).toBeTruthy();
  });

  it("好幾個 agent 在做：寫下一步會送给的那一個，不是最早開的", async () => {
    const busy = row({ address: "t18k", created: 2, work: applying("bulk-export") });
    const free = row({ address: "t20b", created: 3, state: "idle", work: applying("bulk-export") });
    await openBeside([t21c, busy, free], board([started("bulk-export")]), FILES);
    await showing("看板");
    await userEvent.click(cardOf("bulk-export"));
    await showing("bulk-export");
    expect(barText()).toContain("t20b");
    expect(barText()).not.toContain("t18k");
  });

  it("沒有人在做：只有开工與會送给誰，不寫左邊的 agent 在做它，也不寫做完接什麼", async () => {
    await openBeside([t21c], board([queue]), FILES);
    await showing("看板");
    await userEvent.click(cardOf("add-export-queue"));
    await showing("add-export-queue");
    expect(barText()).toBe("开工发给 t21c");
  });

  it.each([
    ["归档了", [{ datedName: "2026-12-25-add-export-queue", date: "2026-12-25", name: "add-export-queue" }], "add-export-queue 已经归档"],
    ["删除了", [], "找不到 add-export-queue，它可能已经删除，或文件读不到"],
  ])("正在看的那一項%s：说明原因，可以回到清單", async (_, archivedChanges, why) => {
    const { change: update } = await openBeside([t21c], board([queue]), FILES);
    await showing("看板");
    await userEvent.click(cardOf("add-export-queue"));
    await showing("add-export-queue");
    await update({ board: board([], { archivedChanges } as never) });
    expect(await inSide().findByText(why)).toBeTruthy();
    expect(side()!.querySelector("[data-work-bar]")).toBeNull();
    await userEvent.click(inSide().getAllByRole("button", { name: "返回看板列表" })[1]);
    await showing("看板");
    // 那張卡片已經不在了，焦點接到清單上的第一個標題。
    expect(document.activeElement).toBe(heading("提案中"));
  });

  it("一開始看哪一份由真正在做的 agent 决定，不是左邊那一個", async () => {
    const wrote = { ...t21c, work: work({ skill: "speclink-propose" }) };
    await openBeside([wrote, t17p], board([started("bulk-export")]), { ...FILES, "bulk-export/proposal.md": "## Why\n\n要匯出。\n" });
    await showing("看板");
    await userEvent.click(cardOf("bulk-export"));
    await showing("bulk-export");
    expect([isOn("任务"), isOn("提案")]).toEqual([true, false]);
  });

  it("已转出、沒有人在做的讨论：沒有可以按的，也沒有空白的一列", async () => {
    const promoted = talk("export-format", { status: "promoted", promotedTo: ["bulk-export"], concluded: true });
    await openBeside([t21c], board([], talks(promoted)), { "export-format": "手寫的记录。\n" });
    await showing("看板");
    await userEvent.click(heading("已转出"));
    await userEvent.click(cardOf("export-format"));
    await showing("export-format");
    expect(side()!.querySelector("[data-work-bar]")).toBeNull();
  });

  it("左邊的 agent 有了標記：換成標記的那一項；清掉之後回到清單，不是之前打开的", async () => {
    const { setRows } = await openBeside([t21c], board([queue, started("bulk-export")]), FILES);
    await showing("看板");
    await userEvent.click(cardOf("add-export-queue"));
    await showing("add-export-queue");
    await setRows([{ ...t21c, work: applying("bulk-export") }]);
    await showing("bulk-export");
    expect(inSide().queryByRole("button", { name: "返回看板列表" })).toBeNull();
    await setRows([t21c]);
    await showing("看板");
  });

  it("每個终端各記自己打开了哪一項；放大再回來也還在", async () => {
    await openBeside([t21c, row({ address: "t22d", created: 6, state: "idle" })], board([queue]), FILES);
    await showing("看板");
    await userEvent.click(cardOf("add-export-queue"));
    await showing("add-export-queue");
    await select("t22d");
    await showing("看板");
    await select("t21c");
    await showing("add-export-queue");
    await userEvent.click(inSide().getByRole("button", { name: "放大" }));
    await waitFor(() => expect(document.querySelector("[data-change-detail] h1")?.textContent).toBe("add-export-queue"));
    await userEvent.click(main().getByRole("button", { name: "终端" }));
    await showing("add-export-queue");
  });
});

describe("把名称放進旁邊 agent 的输入框", () => {
  const give = () => userEvent.click(card("add-export-queue").getByRole("button", { name: "把 add-export-queue 放进 t21c 的输入框" }));

  it("放進名称與一個空格，不发送；焦點在终端，右欄仍是清單", async () => {
    const { app, terminals } = await openBeside([t21c], board([queue]));
    await showing("看板");
    await terminals.print("t21c", KNOWS_PASTE);
    await give();
    await waitFor(() => expect(received(app)).toBe(pasted("add-export-queue ")));
    expect(document.activeElement).toBe(terminals.region("t21c").querySelector("textarea"));
    expect([app.calls("send_work"), beside()]).toEqual([[], "看板"]);
    await userEvent.click(card("add-export-queue").getByRole("button", { name: "复制名称" }));
    expect(beside()).toBe("看板");
  });

  it("agent 在問问题：终端沒有收到，说明要先回答", async () => {
    const { app } = await openBeside([{ ...t21c, state: "blocked", waiting: "question" }], board([queue]));
    await showing("看板");
    await give();
    expect(await screen.findByText("t21c 在等你回答，请先在终端回答它。")).toBeTruthy();
    expect(received(app)).toBe("");
  });
});

describe("離開项目資料夾的 agent 不算在做项目的工作", () => {
  /** `t17p` 在清單以外的資料夾做同名的变更；後端已經清空它的工作。 */
  const away = row({ name: { kind: "speclink", text: "bulk-export" }, folder: "/work/playground", away: true, state: "idle" });

  it("它在旁邊時沒有右欄，也沒有打开右欄的按鈕；回到项目的資料夾才有", async () => {
    const { app, terminals, setRows } = await openBeside([away], board([started("bulk-export")]));
    await waitFor(() => expect(app.calls("project_speclink").length).toBeGreaterThan(0));
    expect(side()).toBeNull();
    expect(main().queryByRole("button", { name: /^(打开|收起)(看板| .+ 的详情)$/ })).toBeNull();
    await app.expectAccessible();
    await setRows([row({ state: "idle", work: applying("bulk-export") })]);
    await showing("bulk-export");
    expect(terminals.opened).toHaveLength(1);
  });

  it("卡片上沒有它，下一步也不送给它", async () => {
    const { app } = await openBeside([t21c, away], board([started("bulk-export", 7, coded)]));
    await showing("看板");
    expect(card("bulk-export").queryByRole("group", { name: "t17p" })).toBeNull();
    expect(cardOf("bulk-export").textContent).toContain("发给 t21c");
    await userEvent.click(card("bulk-export").getByRole("button", { name: /质量关卡/ }));
    await waitFor(() => expect(app.calls("send_work")).toMatchObject([{ address: "t21c" }]));
  });
});

describe("從看板清單把工作交给旁邊的 agent", () => {
  it("按「开工」选 worktree：送给它一次，沒有開新的；標籤出現後右欄換成那一項", async () => {
    const { app, setRows } = await openBeside([t21c, t17p], flow([queue, started("bulk-export")]), FILES);
    await showing("看板");
    expect(cardOf("add-export-queue").textContent).toContain("发给 t21c");
    await userEvent.click(button("add-export-queue", "开工"));
    // 選在哪里做的時候，也看得到會送给誰。
    expect(cardOf("add-export-queue").textContent).toContain("发给 t21c");
    await userEvent.click(button("add-export-queue", "用 worktree"));
    await waitFor(() => expect(app.calls("send_work")).toEqual([
      {
        project: ROOT,
        address: "t21c",
        text: "/speclink-apply-with-worktree add-export-queue",
        work: { change: "add-export-queue", skill: "apply-with-worktree" },
      },
    ]));
    expect(app.calls("start_agent")).toEqual([]);
    await waitFor(() => expect(cardOf("add-export-queue").textContent).toContain("刚发出，等 t21c 开始"));
    expect(button("add-export-queue", "开工").disabled).toBe(true);
    await setRows([{ ...t21c, state: "working", work: applying("add-export-queue") }, t17p]);
    await showing("add-export-queue");
  });

  it("发送途中：在別的 agent 旁邊與看板上都不能再交出同一個，也擋住主文件夹；沒有发送時恢復", async () => {
    let fail = (_: unknown) => {};
    const t22d = row({ address: "t22d", created: 6, state: "idle" });
    const { app } = await openBeside([t21c, t22d], flow([queue, change("add-sso-login")]), FILES, {
      send_work: () => new Promise((_, reject) => (fail = reject)),
    });
    await showing("看板");
    await userEvent.click(button("add-export-queue", "开工"));
    await userEvent.click(button("add-export-queue", "主文件夹"));
    await waitFor(() => expect(app.calls("send_work")).toHaveLength(1));
    const isTaken = () => {
      expect(button("add-export-queue", "开工").disabled).toBe(true);
      expect(cardOf("add-export-queue").textContent).toContain("刚发出，等 t21c 开始");
    };
    isTaken();
    await app.expectAccessible();

    await select("t22d");
    await waitFor(() => expect(cardOf("add-sso-login").textContent).toContain("发给 t22d"));
    isTaken();
    await userEvent.click(button("add-sso-login", "开工"));
    expect(button("add-sso-login", "主文件夹").disabled).toBe(true);
    expect(cardOf("add-sso-login").textContent).toContain("add-export-queue 还没做完");

    await openProject();
    await waitFor(() => expect(document.querySelector('[data-column="proposed"]')!.closest("[hidden]")).toBeNull());
    isTaken();

    fail({ kind: "failed", reason: "t21c is still starting" });
    await waitFor(() => expect(button("add-export-queue", "开工").disabled).toBe(false));
    expect(app.calls("send_work")).toHaveLength(1);
    expect(app.calls("start_agent")).toEqual([]);
  });

  it("发送途中它開始動了、標籤還沒出現：仍然不能再交出去", async () => {
    const { app, setRows } = await openBeside([t21c], board([queue]), FILES, { send_work: () => new Promise(() => {}) });
    await showing("看板");
    await userEvent.click(button("add-export-queue", "开工"));
    await waitFor(() => expect(app.calls("send_work")).toHaveLength(1));
    await setRows([{ ...t21c, state: "working" }]);
    expect(button("add-export-queue", "开工").disabled).toBe(true);
    expect(cardOf("add-export-queue").textContent).toContain("刚发出，等 t21c 开始");
  });

  it("已經有人在做：寫送给它，收到的也是它", async () => {
    const t18k = row({ address: "t18k", created: 2, state: "idle", work: applying("bulk-export") });
    const { app } = await openBeside([t21c, t18k], board([started("bulk-export", 7, coded)]));
    await showing("看板");
    expect(cardOf("bulk-export").textContent).toContain("发给 t18k");
    await userEvent.click(button("bulk-export", "质量关卡"));
    await waitFor(() => expect(app.calls("send_work")).toMatchObject([{ address: "t18k", text: "/speclink-quality bulk-export" }]));
    expect(app.calls("start_agent")).toEqual([]);
  });

  it("旁邊的 agent 在忙：寫打开新 agent；按下後開一個新的，它沒有收到，主區不變", async () => {
    const { app } = await openBeside([{ ...t21c, state: "working" }], board([queue]), {}, { start_agent: () => "t22d" });
    await showing("看板");
    expect(cardOf("add-export-queue").textContent).toContain("打开新 agent");
    await userEvent.click(button("add-export-queue", "开工"));
    await waitFor(() => expect(app.calls("start_agent")).toHaveLength(1));
    expect(app.calls("start_agent")[0].start).toMatchObject({ prompt: "/speclink-apply add-export-queue" });
    expect(app.calls("send_work")).toEqual([]);
    expect([main().getByRole("region", { name: "t21c 的画面" }).closest("[hidden]"), beside()]).toEqual([null, "看板"]);
  });

  it("按下的瞬間它開始工作：说明它在忙，沒有開新的；右欄仍是清單，可以再按", async () => {
    const { app } = await openBeside([t21c], board([queue]), {}, { send_work: () => Promise.reject({ kind: "busy" }) });
    await showing("看板");
    await userEvent.click(button("add-export-queue", "开工"));
    expect(await screen.findByText("t21c 没有收到“开工”")).toBeTruthy();
    expect(screen.getByText("它刚开始做别的事。等它做完再按一次。")).toBeTruthy();
    expect([app.calls("start_agent"), beside()]).toEqual([[], "看板"]);
    expect(button("add-export-queue", "开工").disabled).toBe(false);
  });

  it("從打开的一項也可以交", async () => {
    const { app } = await openBeside([t21c], board([queue]), FILES);
    await showing("看板");
    await userEvent.click(cardOf("add-export-queue"));
    await showing("add-export-queue");
    await userEvent.click(inSide().getByRole("button", { name: "开工" }));
    await waitFor(() => expect(app.calls("send_work")).toMatchObject([{ address: "t21c", text: "/speclink-apply add-export-queue" }]));
    expect(app.calls("start_agent")).toEqual([]);
  });

  it("剛開好、還看不出状态：停用並说明；3 秒後不必有別的改變，自己可以按", async () => {
    await openBeside([{ ...t21c, state: null, created: Date.now() - 1500 }], board([queue]));
    await showing("看板");
    expect(cardOf("add-export-queue").textContent).toContain("t21c 正在启动");
    expect(button("add-export-queue", "开工").disabled).toBe(true);
    await waitFor(() => expect(button("add-export-queue", "开工").disabled).toBe(false), { timeout: 3000 });
    expect(cardOf("add-export-queue").textContent).toContain("打开新 agent");
  });

  it("還在啟動時回報了閒置：馬上可以按，寫送给它", async () => {
    const { setRows } = await openBeside([{ ...t21c, state: null, created: Date.now() }], board([queue]));
    await showing("看板");
    expect(cardOf("add-export-queue").textContent).toContain("t21c 正在启动");
    await setRows([t21c]);
    expect(button("add-export-queue", "开工").disabled).toBe(false);
    expect(cardOf("add-export-queue").textContent).toContain("发给 t21c");
  });

  it("斷線時停用並寫出原因，也沒有「⋯」；接回來就能按", async () => {
    const data = board([queue, started("bulk-export", 7, coded), started("add-sso-login", 1, { worktree: COPY })], talks(talk("export-format")));
    const busy = row({ address: "t18k", state: "working", folder: COPY.path, work: applying("add-sso-login") });
    const { app, setRows } = await openBeside([t21c, busy], data);
    await showing("看板");
    await app.send(DISCONNECTED);
    for (const which of ["add-export-queue", "bulk-export", "export-format"]) {
      expect(cardOf(which).textContent).toContain("现在没有连接");
      expect(card(which).getAllByRole<HTMLButtonElement>("button").filter((one) => one.closest("[data-card-footer]") && !one.disabled)).toEqual([]);
    }
    // 在忙的 agent 旁邊也沒有；它的卡片和連著時一樣，沒有另外一列放下一步。
    expect(cardOf("add-sso-login").querySelector("[data-card-footer]")!.textContent).not.toContain("现在没有连接");
    expect(card("add-sso-login").queryByRole("button", { name: "add-sso-login 的菜单" })).toBeNull();
    await setRows([t21c, busy]);
    expect(button("add-export-queue", "开工").disabled).toBe(false);
  });
});
