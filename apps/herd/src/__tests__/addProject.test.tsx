import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { Found } from "../herdState";
import { herdState, openApp, project, row } from "./openApp";

const item = (name: string, extra: Partial<Found> = {}): Found => ({
  path: `/work/${name}`,
  shortPath: `~/work/${name}`,
  name,
  terminals: 0,
  agents: 0,
  speclink: false,
  desktop: false,
  ...extra,
});
const found = [item("acme-api", { terminals: 3, agents: 3 }), item("docs-site", { terminals: 1 })];

const box = (dialog: HTMLElement, name: string) => within(dialog).getByRole<HTMLInputElement>("checkbox", { name });
/** 一項的名称下面與右邊寫了什麼。 */
const about = (dialog: HTMLElement, name: string) =>
  box(dialog, name).getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent);

async function openDialog() {
  const column = await screen.findByRole("complementary");
  await userEvent.click(await within(column).findByRole("button", { name: "添加项目" }));
  return screen.findByRole("alertdialog", { name: "添加项目" });
}

const added = ({ path }: Record<string, unknown>) => ({ outcome: "added", path });

describe("添加项目", () => {
  it("選資料夾：添加選到的資料夾，关闭對話框", async () => {
    const app = openApp(herdState(), { pick_folder: () => "/work/acme-web", add_project: added });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "选文件夹…" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(app.calls("add_project")).toEqual([{ path: "/work/acme-web" }]);
    await app.send(herdState({ projects: [project("acme-web", [row()])] }));
    expect(screen.getByRole("region", { name: "acme-web" })).toBeTruthy();
  });

  it("選資料夾時取消：什麼都不添加，對話框留著", async () => {
    const app = openApp(herdState(), { pick_folder: () => null });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "选文件夹…" }));
    await waitFor(() => expect(app.calls("pick_folder")).toHaveLength(1));
    expect(app.calls("add_project")).toEqual([]);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  it.each([
    ["裡面有 agent", { terminals: 3, agents: 1, speclink: true, desktop: true }, ["~/work/infra · 已经有 Speclink", "有 1 个 agent 在运行"]],
    ["只有通用终端", { terminals: 2, desktop: true }, ["~/work/infra · 还没有 Speclink", "有 2 个终端在运行"]],
    ["現在沒有人在用", { speclink: true, desktop: true }, ["~/work/infra · 已经有 Speclink", "Speclink Desktop 打开过"]],
  ])("找到的项目%s：寫出路徑、有沒有 Speclink 與第一個成立的说明", async (_, extra, lines) => {
    openApp(herdState({ found: [item("infra", extra)] }));
    const dialog = await openDialog();
    expect(about(dialog, "infra")).toEqual(lines);
    expect(within(dialog).getByText("infra")).toBeTruthy();
  });

  it("按鈕寫出要添加幾個，沒有勾時停用；只添加勾選的", async () => {
    const more = [...found, item("infra", { desktop: true })];
    const app = openApp(herdState({ found: more }), { add_project: added });
    const dialog = await openDialog();
    const confirm = () => within(dialog).getByRole<HTMLButtonElement>("button", { name: /^添加/ });
    expect([confirm().textContent, confirm().disabled]).toEqual(["添加", true]);
    await app.expectAccessible();
    await userEvent.click(box(dialog, "acme-api"));
    // 整張卡都能點。
    await userEvent.click(within(dialog).getByText("Speclink Desktop 打开过"));
    expect([confirm().textContent, confirm().disabled]).toEqual(["添加 2 个", false]);
    await userEvent.click(box(dialog, "infra"));
    expect(confirm().textContent).toBe("添加 1 个");
    await userEvent.click(confirm());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(app.calls("add_project")).toEqual([{ path: "/work/acme-api" }]);
  });

  it("「选文件夹…」在找到的项目上面", async () => {
    openApp(herdState({ found }));
    const dialog = await openDialog();
    const pick = within(dialog).getByRole("button", { name: "选文件夹…" });
    const list = within(dialog).getByRole("list", { name: "找到的项目" });
    expect(pick.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("對話框開著時项目從清單消失：不算在要添加的裡面", async () => {
    const app = openApp(herdState({ found }), { add_project: added });
    const dialog = await openDialog();
    await userEvent.click(box(dialog, "acme-api"));
    await userEvent.click(box(dialog, "docs-site"));
    await app.send(herdState({ found: [found[1]] }));
    await userEvent.click(within(dialog).getByRole("button", { name: "添加 1 个" }));
    expect(app.calls("add_project")).toEqual([{ path: "/work/docs-site" }]);
  });

  it("選到 worktree：添加的是後端回傳的主文件夹", async () => {
    const app = openApp(herdState(), {
      pick_folder: () => "/work/wt/bulk-export",
      add_project: () => ({ outcome: "added", path: "/work/acme-web" }),
    });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "选文件夹…" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await app.send(herdState({ projects: [project("acme-web")] }));
    expect(screen.getByRole("region", { name: "acme-web" })).toBeTruthy();
  });

  it("選到已經在清單上的项目：告訴用户已經添加", async () => {
    openApp(herdState({ projects: [project("acme-web")] }), {
      pick_folder: () => "/work/wt/bulk-export",
      add_project: () => ({ outcome: "alreadyListed", path: "/work/acme-web" }),
    });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "选文件夹…" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("这个项目已经添加了/work/acme-web");
  });

  it("還沒讀完各项目的文件：不說没有找到其他项目", async () => {
    openApp(herdState({ reading: true }));
    const dialog = await openDialog();
    expect(within(dialog).getByText("读取中…")).toBeTruthy();
    expect(within(dialog).queryByText("没有找到其他项目")).toBeNull();
  });

  it("没有找到项目：只提供選資料夾", async () => {
    const app = openApp(herdState());
    const dialog = await openDialog();
    expect(within(dialog).getByText("没有找到其他项目")).toBeTruthy();
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /^添加/ })).toBeNull();
    await app.expectAccessible();
  });

  it("勾選好幾個、中間一個失敗：其他的照樣添加，只列出沒添加的那一個", async () => {
    const more = [...found, item("globex-web", { terminals: 1 })];
    const app = openApp(herdState({ found: more }), {
      add_project: ({ path }) =>
        path === "/work/docs-site" ? Promise.reject("error.notOffered") : { outcome: "added", path },
    });
    const dialog = await openDialog();
    for (const box of within(dialog).getAllByRole("checkbox")) await userEvent.click(box);
    await userEvent.click(within(dialog).getByRole("button", { name: "添加 3 个" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe("没有添加/work/docs-site只能用刚选到、刚拖进来，或列出来的");
    expect(app.calls("add_project").map(({ path }) => path)).toEqual(more.map(({ path }) => path));
    await app.expectAccessible();
  });

  it("添加失敗：說出原因，對話框留著", async () => {
    openApp(herdState(), {
      pick_folder: () => "/work/notes.txt",
      add_project: () => Promise.reject("error.notFolder"),
    });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "选文件夹…" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("找不到这个文件夹");
  });
});
