// 终端旁邊的「查规范和手册」：搜索、在右欄讀一份、一步一步回去，以及每個 agent 各記一份。
// 规范與手册一欄版面自己的內容見 packages/ui 的 specDetailPage 与 manualPage 測試。
import { act, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Row } from "../herdState";
import { KNOWS_PASTE, main, pasted, received } from "./fakeTerminals";
import { board, row, select, work } from "./openApp";
import { beside, goTo, inSide, isOn, layOutSelection, NARROW, openBeside, showing, side, WIDE } from "./openBeside";
import { started } from "./openBoard";
import { acme, archivedItem, manualIndex, reads, specItem, type Library } from "./openLibrary";

const LOOKUP = "查规范和手册";
const FILES = {
  "bulk-export/proposal.md": "## Why\n\n大量匯出會逾時。\n",
  "bulk-export/tasks.md": "## 1. 佇列\n\n- [ ] 1.1 创建佇列\n",
  "add-team-invites/tasks.md": "## 1. 邀請\n\n- [ ] 1.1 寄出邀請信\n",
};
const applying = (address: string, change: string, extra: Partial<Row> = {}) =>
  row({ address, work: work({ change, skill: "speclink-apply" }), ...extra });
const t17p = applying("t17p", "bulk-export", { state: "blocked", waiting: "question" });
const BOARD = board([started("bulk-export"), started("add-team-invites")], { archivedChanges: [archivedItem("add-rate-limit")] });

const open = async (library: Library = acme(), rows: Row[] = [t17p], commands = {}) => {
  const opened = await openBeside(rows, BOARD, FILES, { ...reads(library), ...commands });
  await showing("bulk-export");
  return { ...opened, library };
};
const button = () => inSide().getByRole("button", { name: LOOKUP });
const press = () => userEvent.click(button());
/** 打开「查规范和手册」，等到兩份清單都讀到。 */
const lookUp = async () => {
  await press();
  expect(beside()).toBe(LOOKUP);
  await waitFor(() => expect(inSide().queryAllByText("读取中…")).toEqual([]));
};
const search = () => inSide().getByRole<HTMLInputElement>("textbox", { name: "搜索规范和手册" });
const group = (name: string) => within(inSide().getByRole("region", { name }));
/** 一組裡的每一列；沒有這一組時是空的。 */
const listed = (name: string) => {
  const found = inSide().queryByRole("region", { name });
  return found ? within(found).queryAllByRole("button").map((one) => one.querySelector("[data-title-group]")?.textContent) : [];
};
const look = (name: string) => userEvent.click(inSide().getByRole("button", { name }));
const back = (to: string) => userEvent.click(inSide().getByRole("button", { name: `返回${to}` }));

afterEach(() => vi.unstubAllGlobals());

describe("在右欄查规范和手册", () => {
  it("回答问题前查规范：终端的內容與輸入到一半的文字不變，再按一次回到原本的文档", async () => {
    const { app, terminals } = await open();
    await terminals.print("t17p", "一分鐘最多幾次？\r\n> 每分鐘六");
    await goTo("提案");
    const [screen, proposal] = [terminals.region("t17p"), side()!];
    expect(button().getAttribute("aria-pressed")).toBe("false");

    await lookUp();
    expect(button().getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(search());
    expect(listed("规范")).toEqual(["api-rate-limit", "export-csv"]);
    expect(listed("手册")).toEqual(["手册首頁", "匯出"]);
    expect(inSide().getByText("export-csv 的说明")).toBeTruthy();
    // 同樣是貼齊的面板；下面不是文档清單，標題列有底線。
    expect(side()!.className).not.toMatch(/rounded|shadow/);
    expect(side()!.firstElementChild!.classList).toContain("border-b");
    await app.expectAccessible();

    await userEvent.type(search(), "rate");
    expect([listed("规范"), listed("手册")]).toEqual([["api-rate-limit"], []]);
    await look("api-rate-limit");
    expect(await inSide().findByText("第 61 次")).toBeTruthy();
    expect(inSide().getByRole("heading", { name: "api-rate-limit" })).toBeTruthy();
    await app.expectAccessible();

    await press();
    expect(side()).toBe(proposal);
    expect(isOn("提案")).toBe(true);
    expect(document.activeElement).toBe(button());
    expect(terminals.region("t17p")).toBe(screen);
    expect(terminals.text("t17p")).toBe("一分鐘最多幾次？\n> 每分鐘六");
    expect([terminals.opened.length, app.calls("terminal_close").length]).toEqual([1, 0]);
  });

  it("旁邊是看板清單：再按一次回到清單，停在原本的捲動位置", async () => {
    await openBeside([row({ address: "t21c", state: "idle" })], BOARD, FILES, reads(acme()));
    await showing("看板");
    const list = side()!.querySelector<HTMLElement>("[data-side-board]")!;
    list.scrollTop = 80;
    await lookUp();
    await look("api-rate-limit");
    await press();
    expect([beside(), side()!.contains(list), list.scrollTop]).toEqual(["看板", true, 80]);
  });

  it("沒有打开時不讀规范與手册", async () => {
    const { app } = await open();
    expect([app.calls("list_specs"), app.calls("list_manual_pages")]).toEqual([[], []]);
  });

  it.each([
    ["手册的標題", "首頁", [[], ["手册首頁"]]],
    ["手册的关键词", "CSV", [["export-csv"], ["匯出"]]],
    ["手册的分區", "日常操作", [[], ["手册首頁", "匯出"]]],
    ["规范的说明", "limit 的说明", [["api-rate-limit"], []]],
  ])("也找得到%s", async (_, text, expected) => {
    await open();
    await lookUp();
    await userEvent.type(search(), text);
    expect([listed("规范"), listed("手册")]).toEqual(expected);
  });

  it("還沒寫说明的规范：和规范頁一樣寫「Purpose 待补充」，不露出佔位的文字", async () => {
    const library = acme();
    library.specs[1] = specItem("export-csv", { purposeTbd: true, purposeExcerpt: "TBD - created by archiving change add-export" });
    await open(library);
    await lookUp();
    expect(inSide().getByText("Purpose 待补充")).toBeTruthy();
    expect(inSide().queryByText(/^TBD/)).toBeNull();
    await userEvent.type(search(), "archiving");
    expect(listed("规范")).toEqual([]);
    await userEvent.clear(search());
    await userEvent.type(search(), "待补");
    expect(listed("规范")).toEqual(["export-csv"]);
  });

  it("右欄收掉再出現時，不搶走终端的焦點", async () => {
    const { terminals, resize } = await open();
    await lookUp();
    await act(async () => terminals.termOf("t17p").focus());
    const typing = document.activeElement;
    expect(terminals.region("t17p").contains(typing)).toBe(true);
    await resize(NARROW);
    expect(side()).toBeNull();
    await resize(WIDE);
    await showing(LOOKUP);
    expect(document.activeElement).toBe(typing);
  });

  it("找不到：说明没有符合的，可以清掉文字", async () => {
    const { app } = await open();
    await lookUp();
    await userEvent.type(search(), "付款");
    expect(inSide().getByText("没有符合“付款”的规范或手册")).toBeTruthy();
    await app.expectAccessible();
    await userEvent.click(inSide().getByRole("button", { name: "清掉文字" }));
    expect(search().value).toBe("");
    expect(document.activeElement).toBe(search());
    expect(listed("规范")).toHaveLength(2);
  });

  it("從手册的出处看规范，一次回一步；清單的搜索與捲動位置都還在", async () => {
    await open();
    await lookUp();
    await userEvent.type(search(), "匯出");
    const list = search().closest<HTMLElement>("[data-lookup-list]")!;
    list.scrollTop = 30;
    await look("匯出");
    expect(await inSide().findByText("按「匯出」下載。")).toBeTruthy();
    await look("api-rate-limit");
    expect(await inSide().findByText("第 61 次")).toBeTruthy();
    await back(" 匯出");
    expect(await inSide().findByText("按「匯出」下載。")).toBeTruthy();
    await back("列表");
    expect(search().closest("[data-lookup-list]")).toBe(list);
    expect([search().value, list.scrollTop]).toEqual(["匯出", 30]);
  });

  it("手册裡的跨頁链接在右欄換過去，也回得來", async () => {
    await open();
    await lookUp();
    await look("手册首頁");
    await userEvent.click(await inSide().findByText("匯出", { selector: "a" }));
    expect(await inSide().findByText("按「匯出」下載。")).toBeTruthy();
    await back(" 手册首頁");
    expect(await inSide().findByText(/從這裡開始/)).toBeTruthy();
  });

  it("改過规范的已归档变更以整頁打开，回到终端時右欄仍是那份规范", async () => {
    await open();
    await lookUp();
    await look("api-rate-limit");
    await userEvent.click(await inSide().findByRole("tab", { name: /^溯源/ }));
    await look("add-rate-limit");
    expect(await main().findByText("有人一直重試。")).toBeTruthy();
    expect(side()).toBeNull();
    await userEvent.click(main().getByRole("button", { name: "终端" }));
    await showing(LOOKUP);
    expect(await inSide().findByText("第 61 次")).toBeTruthy();
  });

  it("每個 agent 各記自己查到哪裡", async () => {
    const { terminals } = await open(undefined, [t17p, applying("t18k", "add-team-invites", { created: 2 })]);
    await lookUp();
    await userEvent.type(search(), "rate");
    await look("api-rate-limit");
    await inSide().findByText("第 61 次");
    await select("t18k");
    await terminals.ready("t18k");
    await showing("add-team-invites");
    await lookUp();
    expect(search().value).toBe("");
    await userEvent.type(search(), "csv");

    await select("t17p");
    expect(await inSide().findByText("第 61 次")).toBeTruthy();
    await back("列表");
    expect(search().value).toBe("rate");
    await select("t18k");
    await waitFor(() => expect(search().value).toBe("csv"));
  });

  it("文件改變時，清單與正在看的那一份都换成新的", async () => {
    const { library, change } = await open();
    await lookUp();
    await look("匯出");
    await inSide().findByText("按「匯出」下載。");
    library.files["manual/export"] = "# 匯出\n\n改按「下載」。\n";
    library.specs = library.specs.slice(1);
    await change({});
    expect(await inSide().findByText("改按「下載」。")).toBeTruthy();
    await back("列表");
    await waitFor(() => expect(listed("规范")).toEqual(["export-csv"]));
  });

  it("正在看的那一頁手册不在了：说明找不到，不換成別的頁；可以回到清單", async () => {
    const { app, library, change } = await open();
    await lookUp();
    await look("匯出");
    await inSide().findByText("按「匯出」下載。");
    library.manual = manualIndex(library.manual.pages[0]);
    await change({});
    expect(await inSide().findByText("找不到这一页手册")).toBeTruthy();
    expect(inSide().queryByText(/從這裡開始/)).toBeNull();
    await app.expectAccessible();
    await back("列表");
    expect(listed("手册")).toEqual(["手册首頁"]);
  });

  it("规范的清單讀不到：说明原因，可以再试一次；手册照常", async () => {
    const library = acme();
    library.problems.specs = "Permission denied (os error 13)";
    const { app } = await open(library);
    await lookUp();
    const problem = within(await inSide().findByRole("alert"));
    expect(problem.getByText("Permission denied (os error 13)")).toBeTruthy();
    expect(listed("手册")).toHaveLength(2);
    await app.expectAccessible();
    library.problems = {};
    await userEvent.click(problem.getByRole("button", { name: "再试一次" }));
    await waitFor(() => expect(listed("规范")).toHaveLength(2));
    expect(inSide().queryByRole("alert")).toBeNull();
  });
});

describe("請 agent 寫手册", () => {
  it("过期的一頁在右欄也可以重生，终端仍然是原本的", async () => {
    const library = acme();
    library.manual.pages[1].stale = true;
    const { app, terminals } = await open(library, undefined, { start_agent: () => "t30" });
    await lookUp();
    await look("匯出");
    await userEvent.click(await inSide().findByRole("button", { name: /请 agent 重生这一页$/ }));
    expect(await inSide().findByText("t30 正在重生这一页")).toBeTruthy();
    expect(app.calls("start_agent")).toEqual([{ start: expect.objectContaining({ prompt: "/speclink-manual 只重生 export.md 这一页，其他页都不要改，包括 index.md 与 about.md" }) }]);
    expect(terminals.opened).toHaveLength(1);
  });

  it("沒有手册：规范照常可查，並可以請 agent 產生", async () => {
    const library = acme();
    library.manual = manualIndex();
    const { app } = await open(library);
    await lookUp();
    expect(listed("规范")).toHaveLength(2);
    expect(group("手册").getByText("暂无手册")).toBeTruthy();
    expect(group("手册").getByRole("button", { name: /请 agent 生成手册$/ })).toBeTruthy();
    await app.expectAccessible();
  });
});

describe("把其中一段交给 agent", () => {
  const document_location = ({ document }: Record<string, unknown>) => {
    const { kind, name } = document as { kind: string; name: string };
    const relative = kind === "spec" ? `speclink/specs/${name}/spec.md` : `speclink/manual/${name}.md`;
    return { path: `/work/acme-web/${relative}`, relative };
  };
  /** 選取寫著 `text` 的那一段，按「交给 agent」；回傳终端收到的。 */
  const give = async ({ app }: Awaited<ReturnType<typeof open>>, text: string) => {
    const found = await inSide().findByText(text);
    document.getSelection()!.selectAllChildren(found);
    await userEvent.click(await inSide().findByRole("button", { name: "交给 agent" }));
    await waitFor(() => expect(received(app)).not.toBe(""));
    return received(app);
  };
  let layout: ReturnType<typeof layOutSelection> | null = null;
  const ready = async () => {
    layout = layOutSelection();
    const opened = await open(undefined, [{ ...t17p, state: "idle", waiting: null }], { document_location });
    await opened.terminals.print("t17p", KNOWS_PASTE);
    await lookUp();
    return opened;
  };
  afterEach(() => layout?.restore());

  it("规范：出处是那份规范的文件", async () => {
    const opened = await ready();
    await look("api-rate-limit");
    expect(await give(opened, "api-rate-limit 的內文")).toBe(
      pasted("speclink/specs/api-rate-limit/spec.md「Purpose」\n> api-rate-limit 的內文\n\n"),
    );
    expect(opened.app.calls("send_work")).toEqual([]);
  });

  it("手册：出处是那一頁的文件", async () => {
    const opened = await ready();
    await look("匯出");
    expect(await give(opened, "按「匯出」下載。")).toBe(pasted("speclink/manual/export.md「匯出」\n> 按「匯出」下載。\n\n"));
  });

  it("规范的溯源不在任何文件裡：出处只寫规范的名称", async () => {
    const opened = await ready();
    await look("api-rate-limit");
    await userEvent.click(await inSide().findByRole("tab", { name: /^溯源/ }));
    expect(await give(opened, "2026-12-20")).toBe(pasted("api-rate-limit「溯源」\n> 2026-12-20\n\n"));
  });
});
