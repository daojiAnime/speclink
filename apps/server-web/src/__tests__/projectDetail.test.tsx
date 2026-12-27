import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WebApiError } from "../api/client";
import { REGISTRY, currentLocation, makeAdminClient, renderAt, renderWithLocation, setViewport } from "./helpers/adminHarness";

// 專案詳情頁（server-web-console「管理列表以詳情頁與對話框承載檢視與建立」「不可變識別欄位唯讀且
// 更名為顯式動作」；server-web-detail-pages design D1、D6、D7）：代號是身分、建立後不可變更，只以
// 唯讀文字呈現；名稱預設唯讀，按「更名」才在對話框裡出現預填目前名稱的輸入框。分頁為儲存庫與成員，
// 儲存庫每列可更名、末列新增儲存庫；成員唯讀。

beforeEach(() => setViewport(false));

const tab = (name: RegExp) => screen.getByRole("tab", { name });
const tabCount = (name: RegExp) => tab(name).querySelector("[data-tab-count]")?.textContent;
const crumbs = () => screen.getByRole("navigation", { name: "页面路径" });

async function openDemo(client = makeAdminClient()) {
  renderAt("/admin/registry/demo", client);
  const heading = await screen.findByRole("heading", { level: 1, name: "Demo" });
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  return { user, header: heading.closest("[data-page-header]") as HTMLElement };
}

describe("專案詳情頁", () => {
  it("直接開 /admin/registry/demo：頁標題為名稱、說明標示代號建立後不可變更、儲存庫與成員兩個分頁，沒有可編輯代號的輸入框", async () => {
    const { header } = await openDemo();
    expect(header.textContent).toContain("代号 demo");
    expect(header.textContent).toContain("创建后不可更改");
    expect(tabCount(/^仓库/)).toBe("1");
    // 成員由使用者清單反查：a1 與 m1 都在 demo。
    await waitFor(() => expect(tabCount(/^成员/)).toBe("2"));
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  });

  it("儲存庫分頁每列以唯讀文字標示代號建立後不可變更", async () => {
    await openDemo();
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByText("Backend")).toBeTruthy();
    expect(within(panel).getByText("代号 backend · 创建后不可更改")).toBeTruthy();
  });

  it("頁標題區「更名」開出預填目前名稱的對話框；確認後頁標題與麵包屑換成新名稱", async () => {
    const renamed = { projects: [{ ...REGISTRY.projects[0], name: "Demo 2" }] };
    const client = makeAdminClient({
      getAdminRegistry: vi.fn().mockResolvedValueOnce(REGISTRY).mockResolvedValue(renamed),
    });
    const { user, header } = await openDemo(client);
    await user.click(within(header).getByRole("button", { name: "重命名" }));
    const dialog = await screen.findByRole("alertdialog", { name: "重命名项目" });
    expect(dialog.textContent).toContain("代号 demo 不会改变");
    const input = within(dialog).getByLabelText("项目名称") as HTMLInputElement;
    expect(input.value).toBe("Demo");
    await user.clear(input);
    await user.type(input, "Demo 2");
    await user.click(within(dialog).getByRole("button", { name: "确认" }));
    await waitFor(() => expect(client.adminRenameProject).toHaveBeenCalledWith("demo", "Demo 2"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(await screen.findByRole("heading", { level: 1, name: "Demo 2" })).toBeTruthy();
    expect(crumbs().textContent).toBe("后台/项目与仓库/Demo 2");
    expect(screen.getByRole("heading", { level: 1 }).closest("[data-page-header]")?.textContent).toContain("代号 demo");
  });

  it("更名失敗時對話框保持開啟、保留輸入，錯誤以 role=alert 宣告", async () => {
    const client = makeAdminClient({
      adminRenameProject: vi.fn(async () => {
        throw new WebApiError(400, "validation_error", "名稱太長");
      }),
    });
    const { user, header } = await openDemo(client);
    await user.click(within(header).getByRole("button", { name: "重命名" }));
    const dialog = await screen.findByRole("alertdialog", { name: "重命名项目" });
    const input = within(dialog).getByLabelText("项目名称") as HTMLInputElement;
    await user.clear(input);
    await user.type(input, "Demo 2");
    await user.click(within(dialog).getByRole("button", { name: "确认" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("名稱太長");
    expect(screen.getByRole("alertdialog", { name: "重命名项目" })).toBeTruthy();
    expect(input.value).toBe("Demo 2");
  });

  it("儲存庫列的「更名 Backend」開出「更名儲存庫」對話框並以 adminRenameRepo 送出", async () => {
    const client = makeAdminClient();
    const { user } = await openDemo(client);
    await user.click(screen.getByRole("button", { name: "重命名 Backend" }));
    const dialog = await screen.findByRole("alertdialog", { name: "重命名仓库" });
    expect(dialog.textContent).toContain("代号 backend 不会改变");
    const input = within(dialog).getByLabelText("仓库名称") as HTMLInputElement;
    expect(input.value).toBe("Backend");
    await user.clear(input);
    await user.type(input, "後端");
    await user.click(within(dialog).getByRole("button", { name: "确认" }));
    await waitFor(() =>
      expect(client.adminRenameRepo).toHaveBeenCalledWith({ projectKey: "demo", key: "backend", name: "後端" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("末列「新增儲存庫」開對話框；代號欄標示建立後不可變更，送出後關閉且儲存庫分頁多一列", async () => {
    const added = {
      projects: [{ ...REGISTRY.projects[0], repos: [...REGISTRY.projects[0].repos, { key: "web", name: "web" }] }],
    };
    const client = makeAdminClient({
      getAdminRegistry: vi.fn().mockResolvedValueOnce(REGISTRY).mockResolvedValue(added),
    });
    const { user } = await openDemo(client);
    expect(screen.queryByLabelText(/仓库代号/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "新增仓库" }));
    const dialog = await screen.findByRole("alertdialog", { name: "新增仓库" });
    const key = within(dialog).getByLabelText("仓库代号");
    expect(document.getElementById(key.getAttribute("aria-describedby") ?? "")?.textContent).toBe("创建后不可更改。");
    await user.type(key, "web");
    await user.click(within(dialog).getByRole("button", { name: "创建" }));
    await waitFor(() =>
      expect(client.adminCreateRepo).toHaveBeenCalledWith(expect.objectContaining({ projectKey: "demo", key: "web" })),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(tabCount(/^仓库/)).toBe("2"));
    expect(within(screen.getByRole("tabpanel")).getByText("代号 web · 创建后不可更改")).toBeTruthy();
  });

  it("成員分頁唯讀列出顯示名稱、電子郵件與角色籤，沒有按鈕", async () => {
    const { user } = await openDemo();
    await waitFor(() => expect(tabCount(/^成员/)).toBe("2"));
    await user.click(tab(/^成员/));
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByText("Member")).toBeTruthy();
    expect(within(panel).getByText("member@example.com")).toBeTruthy();
    expect(within(panel).getAllByText("editor")).toHaveLength(2);
    expect(within(panel).queryAllByRole("button")).toHaveLength(0);
  });

  it("代號含 / ? # 的專案：點列進得了詳情頁，‹ › 切換也對得到", async () => {
    const odd = { key: "a/b?c#d", name: "Odd", repos: [] };
    const client = makeAdminClient({
      getAdminRegistry: vi.fn(async () => ({ projects: [...REGISTRY.projects, odd] })),
    });
    renderWithLocation(["/admin/registry"], client);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Odd" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Odd" })).toBeTruthy();
    expect(screen.getByText("2 / 2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "上一个" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Demo" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "下一个" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Odd" })).toBeTruthy();
  });

  it("對不到資料時說明找不到並提供回到專案列表", async () => {
    renderWithLocation(["/admin/registry/nope"], makeAdminClient());
    expect(await screen.findByText("找不到此项目")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "上一个" })).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "返回项目列表" }));
    expect(await screen.findByRole("heading", { level: 1, name: "项目与仓库" })).toBeTruthy();
    expect(currentLocation()).toBe("/admin/registry");
  });
});
