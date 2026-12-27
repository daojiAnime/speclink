// 面板的純邏輯：CLI 輸出怎麼變成面板的列、每一列有哪些技能鈕、技能要送給誰。
// 不碰 Herdr API，scripts/herdr/panel-model.test.mjs 直接測。
//
// 階段、波次、依賴、尚未轉出的刀都取自 CLI 的 --json，這裡不重算。

import { tr } from "./i18n.js";

// 有 speclink 技能的 agent（program.key）与叫用技能的前缀。Pi 有 .pi/skills，oh-my-pi 有 .omp/skills，Cursor 有 .cursor/skills，Antigravity 与 Codex 共用 .agents/skills。
const SKILL_PREFIX = { claude: "/", copilot: "/", codex: "$", pi: "/skill:", cursor: "/", antigravity: "/", omp: "/skill:" };
const PREFIX = Object.fromEntries(Object.entries(SKILL_PREFIX).map(([key, prefix]) => [key, `${prefix}speclink-`]));
// speclink init --tools 的名称。
const SPECLINK_TOOL = { claude: "claude", copilot: "copilot", codex: "codex", pi: "pi", cursor: "cursor", antigravity: "agy", omp: "omp" };
// sending：hc send 要等 agent 开工才返回（约两秒），这段时间再点一次会重复发送。
const BUSY = { working: "正在处理", error: "出错了", sending: "正在接收指令" };
// agent 在等什么，是它自己回报的：Claude Code 要你允许指令时报 permission，问你问题时报 question。
// 没报原因的 agent 只说等待你回答。
const WAITING_FOR = { permission: "等待你允许", question: "正在向你提问", auth: "等待你登录" };
export const waitingText = (agent) => WAITING_FOR[agent.waiting] ?? "等待你回答";
const busyText = (agent) => (agent.status === "blocked" ? waitingText(agent) : (BUSY[agent.status] ?? agent.status));

// 这些技能要在主文件夹运行；其余技能跟着变更走，有 worktree 就在 worktree 中运行。
const MAIN_FOLDER = new Set(["archive", "archive+commit", "worktree-merge"]);
const ANALYZE_TOOLS = new Set(["claude", "antigravity", "omp"]);
const ANALYZE_UNSUPPORTED_MSG = "{0} 仅支持 Claude Code、Antigravity 和 oh-my-pi";
export const skillUnsupported = (skill, key) => skill === "analyze" && !ANALYZE_TOOLS.has(key);
export const onlyClaude = skillUnsupported;

// 第一个是建议的下一步。这里只放合理的选项，技能本身没有阶段限制的（ingest、drift、commit）每个阶段都有。
const STAGE_SKILLS = {
  proposed: ["apply", "analyze", "ingest", "drift", "commit"],
  "in-progress": ["apply", "ingest", "drift", "verify", "quality", "review", "analyze", "commit"],
  ready: ["quality", "review", "verify", "archive", "archive+commit", "ingest", "drift", "commit"],
};
// 这些技能要等代码任务都做完才能运行，手动任务（[M]）不算。没做完时技能也会自己停下来。
const NEEDS_CODE_DONE = new Set(["quality", "review"]);
// 技能弹窗的技能。前四组按工作流，pair 是可以搭配的对象；「项目」用于整个项目，不搭配。
export const PICKER_SKILLS = [
  { skill: "discuss", group: "规划", pair: "讨论", about: "把模糊的需求谈清楚" },
  { skill: "propose", group: "规划", pair: "讨论", about: "创建变更与文档" },
  { skill: "ingest", group: "规划", pair: "变更", about: "将新需求合入变更" },
  { skill: "apply", group: "实现", pair: "变更", about: "按任务清单实现" },
  { skill: "apply-with-worktree", group: "实现", pair: "变更", about: "在独立的 worktree 中实现" },
  { skill: "analyze", group: "实现", pair: "变更", about: "实现前交叉检查文档" },
  { skill: "drift", group: "实现", pair: "变更", about: "检查代码偏离变更假设的程度" },
  { skill: "quality", group: "质量", pair: "变更", about: "运行 review 和 verify 两站" },
  { skill: "review", group: "质量", pair: "变更", about: "检查实现的质量" },
  { skill: "verify", group: "质量", pair: "变更", about: "对照文档检查实现" },
  { skill: "archive", group: "收尾", pair: "变更", about: "将变更合入规范并归档" },
  { skill: "archive+commit", group: "收尾", pair: "变更", about: "归档后接着提交此变更" },
  { skill: "worktree-merge", group: "收尾", pair: "变更", about: "将 worktree 合并回主分支" },
  { skill: "commit", group: "收尾", pair: "变更", about: "仅提交此变更的文件" },
  { skill: "improve", group: "项目", pair: null, about: "扫描代码寻找改进点" },
  { skill: "audit", group: "项目", pair: null, about: "找出代码中的安全问题" },
  { skill: "trace", group: "项目", pair: null, about: "追溯某项能力的来龙去脉" },
  { skill: "lookup", group: "项目", pair: null, about: "查规格现在怎么写" },
  { skill: "manual", group: "项目", pair: null, about: "从规范生成操作手册" },
  { skill: "baseline", group: "项目", pair: null, about: "从现有代码生成初始规范" },
  { skill: "config", group: "项目", pair: null, about: "整理项目说明与产出规则" },
];

// 真正存在的技能。叠加的 archive+commit 是两个技能。
export const ALL_SKILLS = new Set(PICKER_SKILLS.map((w) => w.skill).filter((skill) => !skill.includes("+")));

// 弹窗列表里合成一行的技能：同一件事的不同方式，选中后在右边挑。第一个是默认，也是那一行的名字。
export const PICKER_VARIANTS = {
  apply: [
    { label: "主文件夹", skill: "apply" },
    { label: "worktree", skill: "apply-with-worktree" },
  ],
  quality: [
    { label: "两站都跑", skill: "quality" },
    { label: "只 review", skill: "review" },
    { label: "只 verify", skill: "verify" },
  ],
  archive: [
    { label: "只归档", skill: "archive" },
    { label: "归档后提交", skill: "archive+commit" },
  ],
};
const MERGED = new Set(Object.values(PICKER_VARIANTS).flatMap((list) => list.slice(1).map((v) => v.skill)));
export const PICKER_ROWS = PICKER_SKILLS.filter((w) => !MERGED.has(w.skill));
const PICKER_GROUPS = [...new Set(PICKER_ROWS.map((w) => w.group))];

// 左边列表每一组怎么显示：closed 收起，open 只列现在能做的，all 全列。choices 是用户点过的。
// 没有变更可以搭配的技能现在做不了，所以隐藏起来；discuss、propose 没有讨论也能打字开工；「项目」不常用，默认收起。
export function pickerGroups(countOf, choices = {}) {
  const canDo = (w) => w.pair === "讨论" || (w.pair === "变更" && countOf(w.skill) > 0);
  return PICKER_GROUPS.map((group) => {
    const items = PICKER_ROWS.filter((w) => w.group === group);
    const state = choices[group] ?? (items.some(canDo) ? "open" : "closed");
    return { group, items, state, rows: state === "closed" ? [] : state === "all" ? items : items.filter(canDo) };
  });
}

// ↑↓ 的下一列。收合的組也走得到，走進去就展開（open 是要展開的組），這樣用鍵盤也摸得到每個技能。
export function pickerStep(groups, skill, step) {
  const path = groups.flatMap((g) => {
    if (g.state !== "closed") return g.rows.map((w) => ({ skill: w.skill, open: null }));
    return [{ skill: g.items[step > 0 ? 0 : g.items.length - 1].skill, open: g.group }];
  });
  const at = path.findIndex((x) => x.skill === skill);
  const from = at === -1 && step < 0 ? 0 : at;
  return path[(from + step + path.length) % path.length];
}

// 品質關卡的兩站，值是 .meta.yaml 裡欄位的開頭。
const STATIONS = { review: "reviewed", verify: "verified" };

function readStamp(meta, prefix) {
  const field = (name) => meta.match(new RegExp(`^${prefix}_${name}:[ \\t]*(\\S.*)$`, "m"))?.[1];
  const block = meta.match(new RegExp(`^${prefix}_scope:\\n((?:[ \\t-].*\\n?)*)`, "m"))?.[1] ?? "";
  const scope = [...block.matchAll(/path:[ \t]*(.+)\n\s*hash:[ \t]*(\S+)/g)].map(([, path, hash]) => ({
    path: path.replace(/^["']|["']$/g, ""),
    hash,
  }));
  const total = Number(field("tasks_total"));
  // 欄位不全不算章，和引擎的 is_stamped 相同。
  return field("at") && Number.isInteger(total) && scope.length > 0 ? { total, scope } : null;
}

// 讀 shared.js 的 stationFacts 拿到的文字：.meta.yaml 加上 open_ticket: 列。CLI 的 list --json 刻意不帶章，所以要自己讀。
export function parseStations(text) {
  return Object.fromEntries(
    Object.entries(STATIONS).map(([station, prefix]) => [
      station,
      { ticket: new RegExp(`^open_ticket: ${station}$`, "m").test(text), stamp: readStamp(text, prefix) },
    ]),
  );
}

export const stampedPaths = (stations) => [
  ...new Set(Object.keys(STATIONS).flatMap((station) => stations[station].stamp?.scope.map((f) => f.path) ?? [])),
];

// 讀取單個變更的 .meta.yaml 與開放工單；依序嘗試 .speclink.yaml 自訂的 spec_dir、speclink 與 openspec。
export const READ_STATIONS_SCRIPT = `custom=$(sed -n 's/^spec_dir:[[:space:]]*//p' .speclink.yaml 2>/dev/null | head -n 1 | sed "s/^[\\"']//;s/[\\"']$//")
for d in "$custom" speclink openspec; do
  [ -n "$d" ] || continue
  c="$d/changes/$1"
  [ -d "$c" ] || continue
  cat "$c/.meta.yaml" 2>/dev/null; echo
  for s in review verify; do [ -e "$c/$s.md" ] && echo "open_ticket: $s"; done
  exit 0
done`;

// 檔案／160000 gitlink 子模組的指紋腳本（須配合 perl -MDigest::SHA=sha256_hex -0777 -e ... -- <paths>）。
// 規則與引擎 read_scope_bytes + content_fingerprint_bytes 位元組級同構：
//   - 一般檔案：UTF-8 先把 CRLF 換成 LF 再算 SHA-256，非 UTF-8 看原始位元組。
//   - 160000 gitlink 目錄：未初始化取索引 SHA、乾淨取 HEAD SHA（Subproject commit <sha>\n），
//     髒工作區加上 status/diff/untracked 的 dirty-worktree 摘要；一般目錄或損壞 .git 略過不輸出（視為缺失／stale）。
export const FINGERPRINT_SCRIPT = String.raw`
use Cwd qw(abs_path);
use File::Basename qw(dirname);

sub norm_rel {
  my ($p) = @_;
  return undef if !defined($p) || $p =~ /\0/;
  $p =~ s{\\}{/}g;
  return undef if $p =~ m{^/};
  my @parts;
  for my $seg (split m{/}, $p, -1) {
    next if $seg eq "" || $seg eq ".";
    return undef if $seg eq ".." || $seg =~ /:/;
    push @parts, $seg;
  }
  return @parts ? join("/", @parts) : undef;
}

sub run_git {
  my ($dir, $ceiling, @args) = @_;
  local $ENV{GIT_CEILING_DIRECTORIES} = $ceiling if defined $ceiling;
  my $pid = open(my $fh, "-|");
  return undef unless defined $pid;
  if ($pid == 0) {
    open(STDERR, ">", "/dev/null");
    exec("git", (defined($dir) ? ("-C", $dir) : ()), @args) or exit 127;
  }
  local $/;
  my $out = <$fh>;
  close($fh);
  return $? == 0 ? ($out // "") : undef;
}

sub u64be {
  my ($n) = @_;
  return pack("NN", int($n / 4294967296), $n % 4294967296);
}

sub gitlink_bytes {
  my ($f) = @_;
  my $norm = norm_rel($f);
  return undef unless defined $norm;
  my $ls = run_git(undef, undef, "-c", "core.quotepath=false", "ls-files", "--stage", "-z", "--", $norm);
  return undef unless defined $ls;
  my ($idx_sha, $fallback);
  for my $entry (split /\0/, $ls) {
    next unless length($entry);
    my ($meta, $path) = split /\t/, $entry, 2;
    next unless defined($path) && $path eq $norm;
    my ($mode, $sha, $stage) = split /\s+/, $meta;
    next unless defined($mode) && $mode eq "160000" && defined($sha) && $sha =~ /^[0-9a-fA-F]{40,}$/;
    if (defined($stage) && $stage eq "0") { $idx_sha = $sha; last; }
    $fallback //= $sha;
  }
  $idx_sha //= $fallback;
  return undef unless defined $idx_sha;
  return "Subproject commit $idx_sha\n" unless (-e "$f/.git" || -l "$f/.git");
  my $root_abs = abs_path(".");
  my $sub_abs = abs_path($f);
  return undef unless defined($root_abs) && defined($sub_abs);
  my $ceiling = dirname("$root_abs/$norm");
  my $top = run_git($f, $ceiling, "rev-parse", "--show-toplevel");
  return undef unless defined $top;
  $top =~ s/[\r\n]+$//;
  my $top_abs = abs_path($top);
  return undef unless defined($top_abs) && $top_abs eq $sub_abs;
  my $head = run_git($f, undef, "rev-parse", "--verify", "HEAD");
  my $has_head = defined($head);
  my $head_sha = $idx_sha;
  if ($has_head) {
    $head =~ s/[\r\n]+$//;
    $head_sha = $head if length($head);
  }
  my $status = run_git($f, undef, "-c", "core.quotepath=false", "status", "--porcelain", "-uall", "-z");
  return undef unless defined $status;
  return "Subproject commit $head_sha\n" unless length($status);
  my $sha = Digest::SHA->new(256);
  $sha->add("status\0", u64be(length($status)), "\0", $status);
  $sha->add("diff\0");
  if ($has_head) {
    my $diff = run_git($f, undef, "-c", "core.quotepath=false", "diff", "--no-color", "--no-ext-diff", "--full-index", "HEAD", "--");
    return undef unless defined $diff;
    $sha->add(u64be(length($diff)), "\0", $diff);
  } else {
    my $cached = run_git($f, undef, "-c", "core.quotepath=false", "diff", "--no-color", "--no-ext-diff", "--full-index", "--cached");
    my $unstaged = run_git($f, undef, "-c", "core.quotepath=false", "diff", "--no-color", "--no-ext-diff", "--full-index");
    return undef unless defined($cached) && defined($unstaged);
    $sha->add(u64be(length($cached)), "\0", $cached, u64be(length($unstaged)), "\0", $unstaged);
  }
  my @parts = split /\0/, $status, -1;
  my %seen;
  my @untracked;
  for (my $i = 0; $i < @parts; $i++) {
    my $e = $parts[$i];
    next if length($e) < 4;
    if (substr($e, 0, 3) eq "?? ") {
      my $p = substr($e, 3);
      $p =~ s{\\}{/}g;
      push @untracked, $p if length($p) && !$seen{$p}++;
    } elsif (substr($e, 0, 1) =~ /[RC]/ || substr($e, 1, 1) =~ /[RC]/) {
      $i++;
    }
  }
  $sha->add("untracked\0");
  for my $rel (sort @untracked) {
    if (open(my $uh, "<:raw", "$f/$rel")) {
      my $ub = do { local $/; <$uh> } // "";
      $sha->add($rel, "\0", u64be(length($ub)), "\0", $ub, "\0");
    }
  }
  return "Subproject commit $head_sha-dirty\ndirty-worktree: sha256:" . $sha->hexdigest . "\n";
}

for my $f (@ARGV) {
  my $b;
  if (-d $f) {
    $b = gitlink_bytes($f);
    next unless defined $b;
  } else {
    open(my $h, "<:raw", $f) or next;
    $b = <$h> // "";
    my $u = $b;
    $b =~ s/\r\n/\n/g if utf8::decode($u);
  }
  print sha256_hex($b), "  $f\n";
}
`;

// 每一站的狀態：none、open（工單開著）、stamped（章有效）或 stale（章過期）。判斷和引擎的封存守門相同：
// 工單開著的站不看章；章要任務數沒變、程式任務都做完、範圍內的檔案內容沒變。hashes 查不到時只看任務。
export function stationStates(facts, row) {
  const state = (station) => {
    const { ticket, stamp } = facts?.[station] ?? {};
    if (ticket) return "open";
    if (!stamp) return "none";
    if (stamp.total !== row.total || row.codeRemaining > 0) return "stale";
    return facts.hashes && stamp.scope.some((f) => facts.hashes[f.path] !== f.hash) ? "stale" : "stamped";
  };
  return Object.fromEntries(Object.keys(STATIONS).map((station) => [station, state(station)]));
}

// remaining 是每個變更還剩幾個程式任務（見 shared.js 的 codeRemaining），facts 是章和工單（見 stationFacts），
// 查不到的不放。
export function buildBoard(list, plan, discussions, remaining = {}, facts = {}) {
  const listed = new Map(list.changes.map((c) => [c.name, c]));
  const stages = { proposed: [], "in-progress": [], ready: [] };
  for (const c of plan.changes) {
    const l = listed.get(c.name);
    const row = {
      name: c.name,
      stage: c.stage,
      wave: c.wave,
      blockedBy: c.blockedBy,
      completed: l?.completedTasks ?? 0,
      total: l?.totalTasks ?? 0,
      codeRemaining: c.stage === "ready" ? 0 : remaining[c.name] ?? null,
      worktree: l?.worktree ?? null,
      restale: (l?.restaleFrom ?? []).length > 0,
      summary: l?.summary ?? "",
      created: l?.created ?? null,
      modifiedAt: l?.modifiedAt ?? null,
    };
    stages[c.stage].push({ ...row, stations: stationStates(facts[c.name], row) });
  }
  const cuts = new Map();
  for (const cut of plan.unpromotedCuts ?? []) {
    cuts.set(cut.discussion, [...(cuts.get(cut.discussion) ?? []), ...cut.unpromoted]);
  }
  const rows = discussions.discussions.map((d) => ({
    slug: d.slug,
    topic: d.topic,
    status: d.status,
    cuts: cuts.get(d.slug) ?? [],
  }));
  // 已轉出但還有刀沒轉出的討論留在討論卡，下一步的 propose 才不會收在預設收合的卡裡。
  const finished = (d) => d.status === "promoted" && d.cuts.length === 0;
  return {
    stages,
    discussions: rows.filter((d) => !finished(d)),
    promoted: rows.filter(finished),
    skipped: plan.skipped ?? [],
  };
}

// 路线图视图数据：按 wave 升序分波次汇总活跃变更、反向计算下游解锁列表，并收集尚有未转出切片的讨论。
export function buildRoadmap(board) {
  if (!board) return { waves: [], unpromotedCuts: [] };
  const allRows = Object.values(board.stages ?? {}).flat();
  const unlocksMap = new Map();
  for (const r of allRows) {
    for (const dep of r.blockedBy ?? []) {
      unlocksMap.set(dep, [...(unlocksMap.get(dep) ?? []), r.name]);
    }
  }
  const byWave = new Map();
  for (const r of allRows) {
    const wave = Number.isFinite(Number(r.wave)) ? Number(r.wave) : 1;
    const item = { ...r, unlocks: unlocksMap.get(r.name) ?? [] };
    byWave.set(wave, [...(byWave.get(wave) ?? []), item]);
  }
  const waves = [...byWave.entries()]
    .sort(([a], [b]) => a - b)
    .map(([wave, changes]) => ({ wave, changes }));
  const unpromotedCuts = (board.discussions ?? [])
    .filter((d) => Array.isArray(d.cuts) && d.cuts.length > 0)
    .flatMap((d) => d.cuts.map((label) => ({ slug: d.slug, topic: d.topic, label })));
  return { waves, unpromotedCuts };
}

// 資料夾沒有 Speclink 專案時，CLI 所有動詞都回這句，而且不是 JSON。設定檔壞掉是另一句，要照常當錯誤。
export const isUninitialized = (message) => message.includes("Not initialized");

// speclink 網址（正式規格 desktop-app「以 speclink 網址開啟詳情頁」）。kind 是 change、
// discussion、roadmap 或 project；roadmap 與 project 不帶名稱。
export function speclinkUrl(kind, project, name) {
  const path = name ? `/${encodeURIComponent(name)}` : "";
  return `speclink://${kind}${path}?project=${encodeURIComponent(project)}`;
}

// 在終端機 Cmd+點的路徑：變更資料夾裡的東西，或還沒封存的討論記錄。dir 是規格資料夾所在的資料夾。
// 其他路徑回 null，由 Herdr 照原本的方式開。
export function linkTarget(path) {
  const m = /^(.*)\/(?:speclink|openspec)\/(?:changes\/([^/]+)(?:\/|$)|discussions\/([^/]+)\.md$)/.exec(path);
  if (!m || m[2] === "archive") return null;
  return m[2] ? { kind: "change", name: m[2], dir: m[1] } : { kind: "discussion", name: m[3], dir: m[1] };
}

// 桌面 app 的 bundle id。
export const APP_ID = "app.speclink.desktop";

// 這個 space 的專案能不能用網址在桌面 app 開：讀得到專案，而且專案在這台機器上。
// Logo 和「路線圖」鈕用同一個門檻。
export const canOpenProject = ({ hasBoard, on }) => hasBoard && !on;

// Logo 依序嘗試的 open 參數。能用網址開時先送網址切過去；沒有註冊 speclink 網址的舊版 app 會讓
// 網址送不出去，這時退回只叫出 app。
export function logoOpenAttempts({ root, hasBoard, on }) {
  const bringUp = ["-b", APP_ID];
  return canOpenProject({ hasBoard, on }) ? [[speclinkUrl("project", root)], bringUp] : [bringUp];
}

// 依序跑 open，成功就停並回傳 null；全部失敗回傳最後一次有內容的錯誤。exec 由呼叫端傳入。
export async function lastOpenError(attempts, exec) {
  let error = "";
  for (const args of attempts) {
    const r = await exec("open", args).catch((e) => ({ code: 1, stderr: String(e.message ?? e) }));
    if (r.code === 0) return null;
    error = r.stderr || error;
  }
  return error;
}

// 疊加的技能（archive+commit）依序跑，標籤和 hook 一樣算第一個。
const skillLabel = (skill) => `speclink.skill=speclink-${skill.split("+")[0]}`;

const pairOf = (skill) => PICKER_SKILLS.find((w) => w.skill === skill)?.pair;

// 這個 agent 接下來在做什麼。name 是技能搭配的變更或討論。變更的技能沒指定時不動 speclink.change，
// 那通常是同一個變更的下一步；其他情況清掉用不到的標籤（hc label k= 是移除）。
export function skillLabels(skill, name) {
  const pair = pairOf(skill);
  const labels = [skillLabel(skill)];
  if (pair === "变更") return [...labels, ...(name ? [`speclink.change=${name}`] : []), "speclink.discussion="];
  return [...labels, "speclink.change=", `speclink.discussion=${pair === "讨论" && name ? name : ""}`];
}

// speclink 建立变更与讨论时接收的写法：小写字母与数字，以单个连字符分隔。
const KEBAB = "[a-z0-9]+(?:-[a-z0-9]+)*";
const isKebab = (word) => new RegExp(`^${KEBAB}$`).test(word);

// 送出的消息是 speclink 技能指令时，读出技能和它搭配的变更或讨论，其他消息返回 null。名称只认第一个参数，
// 不像名称的不算。叠加的指令（/speclink-archive + /speclink-commit x）算第一个技能。
function readPrompt(prompt, hasDiscussion = () => false) {
  const text = prompt.trimStart().replace(/(\s--from-discussion)=/, "$1 ");
  const match = text.match(/^(?:\/skill:|\/|\$)speclink-([a-z-]+)(?:\s+\+\s+(?:\/skill:|\/|\$)speclink-[a-z-]+)?(\s+--from-discussion)?(?:\s+(\S+)(\s+\S)?)?/);
  if (!match || !ALL_SKILLS.has(match[1])) return null;
  const [, skill, fromDiscussion, word = "", more] = match;
  const isName =
    pairOf(skill) === "变更"
      ? isKebab(word)
      : (skill === "discuss" || fromDiscussion) && isDiscussionName(word, more, hasDiscussion);
  return { skill, name: isName ? word : undefined };
}

// 后面还有别的字（more），或有中文的，多半是一句题目，要项目里真的有这场讨论才算。以题目建立的讨论名称可以有中文。
function isDiscussionName(word, more, hasDiscussion) {
  if (isKebab(word)) return !more || hasDiscussion(word);
  return /[^\x00-\x7F]/.test(word) && !word.includes("/") && hasDiscussion(word);
}

// hook 用：送出的消息要贴的标签，不是 speclink 技能指令时是 null。hasDiscussion 查项目里有没有这场尚未归档的讨论，
// 没给时当成没有。
export function promptLabels(prompt, hasDiscussion) {
  const read = readPrompt(prompt, hasDiscussion);
  return read && skillLabels(read.skill, read.name);
}

// 從 speclink 指令看出 agent 在做哪個變更或討論。只認會動到它的指令，show、status 這類可能只是查一下。
// 指令要在開頭，或接在 ; & | ( 後面，所以 commit 訊息裡提到的不算；heredoc 的內文也不看。
// 名稱和包住它的引號後面要接空白或 shell 的符號：$(speclink new change x) 的 ) 不是名稱，接著變數或網址的不是完整的名稱。
const whole = (name) => String.raw`"?(${name})(?=["']*(?:[\s;&|()<>]|$))`;
const CHANGE = whole(KEBAB);
// 討論的名稱可以有中文，但開頭是英數的才認：commit 訊息裡以「speclink archive 之後」開頭的一行不是指令。
const DISCUSSION = whole(String.raw`[a-z0-9](?:[a-z0-9-]|[^\x00-\x7F])*`);
// speclink 可能帶路徑（~/.local/bin/speclink）。
const BIN = String.raw`["']?(?:[^\s;&|()"']*/)?speclink["']?`;
const speclinkAt = (name) => (verb) => new RegExp(String.raw`(?:^|[;&|(]\s*)(?:\w+=\S*\s+)*${BIN}\s+${verb}\s+${name}`, "m");
const CHANGE_COMMANDS = [
  "new\\s+change",
  "instructions\\s+apply\\s+--change",
  "task\\s+done\\s+--change",
  "in-progress\\s+add",
  "(?:review|verify)\\s+prepare",
  "archive",
].map(speclinkAt(CHANGE));
const DISCUSSION_COMMANDS = ["discuss\\s+new\\s+.*--slug", "discuss\\s+(?:context|add-round|conclude)"].map(speclinkAt(DISCUSSION));

// 也可能先存進變數：S=~/.local/bin/speclink; $S discuss …
function expandAlias(text) {
  const alias = text.match(new RegExp(String.raw`(?:^|[;&|(\s])(\w+)=${BIN}(?=[\s;&|)]|$)`, "m"))?.[1];
  return alias ? text.replace(new RegExp(String.raw`["']?\$\{?${alias}\}?["']?(?=\s)`, "g"), "speclink") : text;
}

// 從討論建立變更：寫提案的 agent 還屬於那場討論，討論標籤要留著。同一段指令（到 ; & | 為止）裡的才算。
const FROM_DISCUSSION = new RegExp(String.raw`${BIN}\s+new\s+change\s+[^;&|\n]*--from-discussion(?:[\s=]+${DISCUSSION})?`);

export function commandLabels(command) {
  // 反斜線加換行是同一段指令。
  const text = expandAlias(command.split("<<")[0].replace(/\\\r?\n/g, " "));
  const change = CHANGE_COMMANDS.map((pattern) => text.match(pattern)?.[1]).find(Boolean);
  if (change) {
    const from = text.match(FROM_DISCUSSION);
    // 讀不出是哪一場討論時不動它：speclink 自己回報的先貼好了，清掉的話會蓋掉對的。
    if (from && !from[1]) return [`speclink.change=${change}`];
    return [`speclink.change=${change}`, `speclink.discussion=${from?.[1] ?? ""}`];
  }
  const discussion = DISCUSSION_COMMANDS.map((pattern) => text.match(pattern)?.[1]).find(Boolean);
  return discussion ? ["speclink.change=", `speclink.discussion=${discussion}`] : null;
}

// agent 自己写的一句在做什么，Speclink Herd 拿来当名称。用户换了工作或对话就不算数。
const NO_TASK = "speclink-herd.task=";

// Claude Code / Pi (snake_case) 与 Antigravity (camelCase) hook 收到的事件要贴哪些标签，不用贴时是 null。
// hasDiscussion 和 promptLabels 的相同；isReopened 查这个终端是不是刚开启就接回原本的对话。
export function hookLabels(
  payload,
  { hasDiscussion, isReopened = () => false } = {},
) {
  if (!payload || typeof payload !== "object") return null;
  const {
    hook_event_name: snakeEvent,
    hookEventName: camelEvent,
    source,
    session_id: session,
    prompt,
    lastUserInput,
    tool_name: snakeTool,
    tool_input: snakeInput,
    toolCall,
  } = payload;
  const event = snakeEvent ?? camelEvent;
  if (event === "SessionStart") {
    const isNewTalk = source === "clear" || (source === "resume" && !isReopened(session));
    return isNewTalk ? ["speclink.change=", "speclink.discussion=", "speclink.skill=", NO_TASK] : null;
  }
  const tool = snakeTool ?? toolCall?.name;
  const input = snakeInput ?? toolCall?.args;
  if (tool === "Skill") {
    const read = readPrompt(`/${input?.skill} ${input?.args ?? ""}`, hasDiscussion);
    if (!read) return null;
    // agent 可能刚标好讨论的名称才调用技能；参数没写出名称时不动它。
    return pairOf(read.skill) === "讨论" && !read.name ? [skillLabel(read.skill)] : skillLabels(read.skill, read.name);
  }
  if (tool === "Bash") return commandLabels(input?.command ?? "");
  if (tool === "run_command") return commandLabels(input?.CommandLine ?? input?.commandLine ?? "");
  if (event === "UserPromptSubmit" || (!tool && event === "PreInvocation")) {
    const labels = promptLabels(prompt ?? lastUserInput ?? "", hasDiscussion);
    return labels && [...labels, NO_TASK];
  }
  return null;
}

// 建議的下一步。有 worktree 時，程式任務做完就先合併，回主資料夾再跑品質關卡。
// 沒有 worktree 時，兩站都蓋章就是收尾；手動任務還沒做完時還不能封存，交給 apply 處理。
// 沒蓋章時，只剩手動任務的下一步是品質關卡，不是 apply。
function suggestedSkill(row, skills) {
  if (row.restale) return "ingest";
  if (row.worktree && (row.stage === "ready" || row.codeRemaining === 0)) return "worktree-merge";
  const stamped = row.stations?.review === "stamped" && row.stations?.verify === "stamped";
  if (stamped && row.stage === "ready") return "archive+commit";
  if (!stamped && row.stage === "in-progress" && row.codeRemaining === 0) return "quality";
  return skills[0];
}

// 沒被擋、還有程式任務、討論也沒有重新定案，才能開始做。
const canStart = (row) => row.stage !== "ready" && row.codeRemaining !== 0 && row.blockedBy.length === 0 && !row.restale;

// 還沒開始做的變更，可以選在主資料夾或 worktree 做。已有 worktree 時，apply 鈕會接續它。
const choosesWorktree = (row, worktreePolicy) => worktreePolicy && row.stage === "proposed" && !row.worktree && canStart(row);

export function changeSkills(row, worktreePolicy = false) {
  // 有 worktree 就要先合併才能封存。合併不看任務做到哪裡，所以每個階段都能選。
  const stageSkills = row.worktree
    ? [...STAGE_SKILLS[row.stage].filter((skill) => !skill.startsWith("archive")), "worktree-merge"]
    : STAGE_SKILLS[row.stage];
  const skills = choosesWorktree(row, worktreePolicy) ? [stageSkills[0], "apply-with-worktree", ...stageSkills.slice(1)] : stageSkills;
  const suggested = suggestedSkill(row, skills);
  return skills.map((skill) => {
    const waiting = skill === "apply" && row.blockedBy.length > 0;
    return {
      skill,
      args: row.name,
      primary: skill === suggested && !waiting,
      ...(waiting ? { waitingFor: row.blockedBy } : {}),
    };
  });
}

// 列上放建議的那一顆，其他的按 ⋯ 才展開。apply 被擋時沒有建議，放第一顆。
// apply-with-worktree 是 apply 的另一種做法，也放列上。有開工鈕時不放，因為開工已經能選 worktree。
export function rowChoices(actions, start = null) {
  const next = actions.find((a) => a.primary) ?? actions[0];
  const beside = start ? [] : actions.filter((a) => a.skill === "apply-with-worktree");
  return { next, beside, others: actions.filter((a) => a !== next && !beside.includes(a)) };
}

export function discussionSkills(d) {
  const discuss = (primary) => ({ skill: "discuss", args: d.slug, primary });
  const propose = { skill: "propose", args: `--from-discussion ${d.slug}`, primary: true };
  if (d.status === "open") return [discuss(true)];
  if (d.status === "concluded" || d.cuts.length > 0) return [propose, discuss(false)];
  return [discuss(false)];
}

// 疊加的技能和 Claude Code mod 的寫法相同：/speclink-archive + /speclink-commit x。
// agent 只把第一個當指令，後面的是它的參數，模型做完第一個會接著做。
export const commandText = (key, skill, args) => {
  const command = skill.split("+").map((part) => `${PREFIX[key]}${part}`).join(" + ");
  return `${command}${args ? ` ${args}` : ""}`;
};

// `--if idle` 只認 idle：agent 做完一輪後 core 的狀態是 done（Herdr 看過後才顯示 idle），
// 所以 done 改用不帶旗標的 send。不帶旗標時 hc 仍會拒絕 blocked，但 working 會照送，所以
// working 在這裡就要擋下來。
export function sendArgs(agent, text) {
  if (agent.status === "idle") return ["send", "--if", "idle", agent.address, text];
  if (agent.status === "done") return ["send", agent.address, text];
  return null;
}


export const inside = (path, folder) => Boolean(path) && (path === folder || path.startsWith(`${folder}/`));

// worktree 預設分支與鄰近目錄路徑（與 speclink CLI 的 `<parent>/<repo>.worktrees/<change>` 一致）。
export const speclinkWorktreeBranch = (changeName) => `speclink/${changeName}`;

export function speclinkWorktreePath(root, changeName) {
  const clean = String(root ?? "").replace(/\/+$/, "") || "/";
  const i = clean.lastIndexOf("/");
  if (i < 0) return `${clean}.worktrees/${changeName}`;
  const parent = clean.slice(0, i);
  const folder = clean.slice(i + 1);
  return `${parent}/${folder}.worktrees/${changeName}`;
}

export function buildWorktreeMeta(root, change) {
  return {
    path: change.worktree?.path ?? speclinkWorktreePath(root, change.name),
    branch: change.worktree?.branch ?? speclinkWorktreeBranch(change.name),
    root,
    change: change.name,
    exists: Boolean(change.worktree),
  };
}

// 把 git --git-common-dir 解析成主 checkout 目录：普通仓库与普通 worktree 以 /.git 结尾；
// submodule 的 common dir 为 <super>/.git/modules/<name>，需搭配 core.worktree 才能回到主目录。
export function resolveGitRoot(commonDir, coreWorktree = null) {
  const dir = (commonDir ?? "").trim().replace(/\/+$/, "");
  if (!dir) return null;
  if (dir.endsWith("/.git")) return dir.slice(0, -"/.git".length) || "/";
  const wt = (coreWorktree ?? "").trim();
  if (!wt) return null;
  const parts = (wt.startsWith("/") ? wt : `${dir}/${wt}`).split("/");
  const stack = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return `/${stack.join("/")}`;
}

// agents() 的 done 看過就變 idle，送達要看 core 的原始狀態（terminals()）。
// 這個 agent 在做 board 裡的哪個變更，比對規則和面板的 changeAgents 相同。查不到時是 null。
export function agentChange(agent, board) {
  return Object.values(board.stages).flat().find((row) => changeAgents(row, [agent]).length > 0) ?? null;
}

// 面板和 Agents 清單複製版各自重抓（面板 10 秒或資料夾一動，清單 30 秒），同一個變更的進度會差一拍。
// 面板抓完把它那個專案的進度放進 shared，清單的列遇到同一個專案就用這份，兩邊的數字才一致。
export function progressOf(root, on, board) {
  const changes = {};
  for (const row of Object.values(board.stages).flat()) {
    changes[row.name] = { stage: row.stage, completed: row.completed, total: row.total };
  }
  return { root, on, changes };
}

export function withProgress(row, root, on, progress) {
  const live = progress?.root === root && progress?.on === on ? progress.changes[row.name] : null;
  return live ? { ...row, ...live } : row;
}

// 內建 agents mod 的 RANK：等你回答的最急。
const NEEDS_YOU = 4;
const STATUS_ORDER = ["blocked", "done", "working", "idle"];

// Agents 清單的順序：等你回答的不分 space 放最前面，其他照 Spaces 清單的順序。
// 同一個 space 裡，急的在前面，再來是最近變動的。
// 清單的元素不是 agent 本身時（側欄的列是 { agent, state }），agentOf 取出 agent。
export function groupedOrder(list, spaces, rankOf, since, agentOf = (a) => a) {
  const at = new Map(spaces.map((s, i) => [s.id, i]));
  const key = (a) => (rankOf(a) === NEEDS_YOU ? -1 : at.get(agentOf(a).space) ?? spaces.length);
  return [...list].sort((x, y) => key(x) - key(y) || rankOf(y) - rankOf(x) || since(y) - since(x) || agentOf(y).seq - agentOf(x).seq);
}

// 一組 agent 裡各狀態有幾個，最急的在前面，沒有的不列。收起的 space 標題用它。
export function statusCounts(members) {
  return STATUS_ORDER.map((status) => [status, members.filter((a) => a.status === status).length]).filter(([, n]) => n > 0);
}

// 把一個 space 的 agent 依狀態分段。members 已經排好，狀態相同的會相鄰。
export function statusSections(members, rankOf) {
  const sections = [];
  for (const a of members) {
    const rank = rankOf(a);
    if (sections.at(-1)?.rank === rank) sections.at(-1).members.push(a);
    else sections.push({ rank, members: [a] });
  }
  return sections;
}

export function joinAgents(agents, terminals, panes) {
  const byAddress = new Map(terminals.map((t) => [t.address, t]));
  const byPane = new Map(panes.map((p) => [p.pane, p]));
  return agents.map((a) => {
    const t = byAddress.get(a.address);
    return {
      ...a,
      status: t?.status ?? a.status,
      view: a.status,
      waiting: t?.report?.kind ?? null,
      name: t?.name ?? null,
      key: a.program?.key,
      cwd: byPane.get(a.pane)?.cwd ?? t?.cwd ?? null,
      labels: t?.labels ?? {},
    };
  });
}

// 正在做這個變更的 agent，依標籤、worktree 路徑、外掛回報的焦點的順序。
// speclink.change 由開工、面板、技能跳窗和 hook 貼上。貼了標籤的 agent 專做那個變更，焦點提到別的變更不算。
// 正在做這場討論的 agent。討論沒有 worktree，只看標籤。
export const discussionAgents = (d, agents) => agents.filter((a) => a.labels["speclink.discussion"] === d.slug);

// 在討論、但討論還沒記錄的 agent：discuss 技能先查資料、問完問題才建立記錄，這段期間沒有那一列可以放它。
// 標籤上的名稱對不到任何一場討論就算，只看這個專案資料夾裡的 agent。討論封存後，標籤還留著它的名稱，
// 所以封存的也要比對，做完討論的 agent 才不會又出現在這裡。
export function unrecordedDiscussions(board, agents, root) {
  const slugs = new Set([...[...board.discussions, ...board.promoted].map((d) => d.slug), ...board.archived]);
  return agents.filter(
    (a) => a.labels["speclink.skill"] === "speclink-discuss" && inside(a.cwd, root) && !slugs.has(a.labels["speclink.discussion"]),
  );
}

// 寫完提案停下來的 agent 不算在做這個變更：它屬於提案來源的討論，實作要另外開工。
// 還在寫或在等回答時才算，文件寫到一半時才不會出現開工鈕。
const doneProposing = (a) => a.labels["speclink.skill"] === "speclink-propose" && sendable(a);

export function changeAgents(row, agents) {
  const byLabel = agents.filter((a) => a.labels["speclink.change"] === row.name && !doneProposing(a));
  const byPath = row.worktree ? agents.filter((a) => inside(a.cwd, row.worktree.path)) : [];
  const byFocus = agents.filter((a) => !a.labels["speclink.change"] && a.labels["speclink.focus"] === row.name);
  return [...new Set([...byLabel, ...byPath, ...byFocus])];
}

const STATION_SKILLS = {
  "speclink-quality": Object.keys(STATIONS),
  "speclink-review": ["review"],
  "speclink-verify": ["verify"],
};

// 列上要畫的站。agent 正在跑的站是 running（第一輪做完前還沒有工單），蓋好章的站不管 agent 還在不在跑都算蓋好了。
export function stationViews(row, agents) {
  const running = new Set(
    changeAgents(row, agents)
      .filter((a) => a.status === "working")
      .flatMap((a) => STATION_SKILLS[a.labels["speclink.skill"]] ?? []),
  );
  return Object.keys(STATIONS)
    .map((station) => {
      const state = row.stations?.[station] ?? "none";
      return { station, state: state !== "stamped" && running.has(station) ? "running" : state };
    })
    .filter((view) => view.state !== "none");
}

const sendable = (a) => a.status === "idle" || a.status === "done";

function pickAgent({ change, discussion, folder, root, agents, focus }) {
  const pool = agents.filter((a) => Object.hasOwn(PREFIX, a.key));
  if (discussion) {
    const mine = discussionAgents(discussion, pool);
    if (mine.length > 0) return { agent: mine.find(sendable) ?? mine[0], where: "discussion" };
  }
  if (change) {
    const mine = changeAgents(change, pool);
    const here = mine.filter((a) => inside(a.cwd, folder));
    // agent 用 cd 進 worktree 時，終端機回報的資料夾還是主資料夾；標籤已標明它在做這個變更。
    const moved = folder === root ? [] : mine.filter((a) => inside(a.cwd, root));
    const group = here.length > 0 ? here : moved;
    if (group.length > 0) return { agent: group.find(sendable) ?? group[0], where: "change" };
  }
  const tab = pool.filter((a) => a.tab === focus?.tab && inside(a.cwd, folder));
  const current = tab.find((a) => a.address === focus?.terminal) ?? tab[0];
  return current ? { agent: current, where: "tab" } : null;
}

export function planDelivery({ skill, change = null, discussion = null, args, root, agents, focus, known, preferred, projectTools = [] }) {
  // apply-with-worktree（或已有 worktree 的 apply）一律在對應的 worktree space 開工或續做，不送回主資料夾的閒置 agent。
  if ((skill === "apply-with-worktree" || (skill === "apply" && change?.worktree)) && change) {
    const wt = buildWorktreeMeta(root, change);
    const busy = changeAgents(change, agents).find((a) => !sendable(a));
    if (busy) {
      return {
        kind: "busy",
        where: "change",
        agent: busy,
        skill: skill === "apply" && !inside(busy.cwd, wt.path) ? "apply-with-worktree" : skill,
        reason: busyText(busy),
      };
    }
    const inTree = pickAgent({ change, discussion, folder: wt.path, root: wt.path, agents, focus });
    if (inTree && inside(inTree.agent.cwd, wt.path)) {
      if (!sendable(inTree.agent)) return { kind: "busy", where: inTree.where, agent: inTree.agent, skill, reason: busyText(inTree.agent) };
      const text = commandText(inTree.agent.key, skill, args);
      return { kind: "send", where: inTree.where, agent: inTree.agent, skill, text, hc: sendArgs(inTree.agent, text), labels: skillLabels(skill, change.name) };
    }
    const d = newAgent({ name: "apply-with-worktree", args, folder: wt.path, change, discussion, known, preferred, projectTools });
    if (d.kind === "none") return d;
    return { ...d, worktree: wt, spaceFolder: wt.path, needsWorktreePrep: !wt.exists, focus: true };
  }
  const folder = change?.worktree && !MAIN_FOLDER.has(skill) ? change.worktree.path : root;
  const target = pickAgent({ change, discussion, folder, root, agents, focus });
  if (target) {
    const { agent, where } = target;
    if (!sendable(agent)) return { kind: "busy", where, agent, skill, reason: busyText(agent) };
    const text = commandText(agent.key, skill, args);
    return { kind: "send", where, agent, skill, text, hc: sendArgs(agent, text), labels: skillLabels(skill, change?.name ?? discussion?.slug) };
  }
  return newAgent({ name: skill, args, folder, change, discussion, known, preferred, projectTools });
}

// .speclink.yaml 中内置工具名映射到 Herdr 的 agent key。
const TOOL_TO_AGENT = {
  claude: "claude",
  codex: "codex",
  agents: "codex",
  copilot: "copilot",
  pi: "pi",
  cursor: "cursor",
  agy: "antigravity",
  antigravity: "antigravity",
  omp: "omp",
  "oh-my-pi": "omp",
};

// 从 .speclink.yaml 原文解析已配置的内置工具并转为去重后的 Herdr agent key 列表。
export function parseConfigTools(yamlText) {
  if (!yamlText) return [];
  const names = [];
  const lines = yamlText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].replace(/#.*$/, "");
    const flow = line.match(/^\s*tools:\s*\[([^\]]*)\]\s*$/);
    if (flow) {
      for (const item of flow[1].split(",")) {
        const clean = item.trim().replace(/^["']|["']$/g, "").toLowerCase();
        if (clean) names.push(clean);
      }
      break;
    }
    if (/^\s*tools:\s*$/.test(line)) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const sub = lines[j].replace(/#.*$/, "");
        if (!sub.trim()) continue;
        if (!/^\s+/.test(sub)) break;
        const item = sub.match(/^\s+-\s+([A-Za-z0-9_-]+)\s*$/);
        if (item) names.push(item[1].toLowerCase());
      }
      break;
    }
  }
  const seen = new Set();
  const keys = [];
  for (const name of names) {
    const key = TOOL_TO_AGENT[name];
    if (key && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

// 已安装、有 speclink 技能的 agent，Herdr 依最常用排序。
export const usableAgents = (known) => (known ?? []).filter((a) => a.installed && Object.hasOwn(PREFIX, a.key));

// 选出默认启动的 agent：显式设置的默认 agent 优先，其次项目 .speclink.yaml 已配置的第一个已安装 agent，最后回退到最常用。
export function pickPreferredAgent({ known, preferred = null, projectTools = [] }) {
  const usable = usableAgents(known);
  if (preferred) {
    const chosen = usable.find((a) => a.key === preferred);
    if (chosen) return chosen;
  }
  for (const key of projectTools ?? []) {
    const match = usable.find((a) => a.key === key);
    if (match) return match;
  }
  return usable[0] ?? null;
}

// 弹窗一开启要给哪个 agent：当前标签页的 agent，其次持久默认 agent，再其次项目已配置的，最后是最常用的。
export function defaultAgent({ known, agents, focus, preferred, projectTools = [] }) {
  const keys = usableAgents(known).map((a) => a.key);
  const current = inputAgent(agents, focus)?.key;
  if (current && keys.includes(current)) return current;
  return pickPreferredAgent({ known, preferred, projectTools })?.key ?? null;
}

// hc --skill：Codex 要带 --no-daemon，否则它的指令跑在 hc 之外；Antigravity CLI 需要 -i 传入初始互动提示词。
const agentArgv = (pick) =>
  pick.key === "codex" ? [...pick.run, "--no-daemon"] : pick.key === "antigravity" ? [...pick.run, "-i"] : pick.run;

// 新开一个 agent：优先用户默认设置，其次项目 .speclink.yaml 已配置工具，最后回退到最常用。
function newAgent({ name, args, folder, change, discussion, known, preferred, projectTools = [] }) {
  if (!known) return { kind: "none", where: "none", reason: tr("正在确认可用的 agent") };
  const pick = pickPreferredAgent({ known, preferred, projectTools });
  if (!pick) return { kind: "none", where: "none", reason: tr("找不到带有 speclink 技能的 agent") };
  return {
    kind: "new",
    where: "new",
    key: pick.key,
    folder,
    argv: agentArgv(pick),
    text: commandText(pick.key, name, args),
    tabName: change || discussion ? `${name} · ${change?.name ?? discussion.slug}` : name,
    change: change?.name ?? null,
    skill: name,
    labels: skillLabels(name, change?.name ?? discussion?.slug),
  };
}

// 紧凑日期显示（2026-11-27 或 RFC3339 -> 11-27），用于列表行快速辨识提案时间。
export function formatShortDate(value) {
  const m = String(value ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[2]}-${m[3]}` : "";
}

// 轻量把 Markdown 产物切成可渲染的预览行（标题、任务勾选、列表、代码、正文），跳过 HTML 注释。
export function parseArtifactPreview(text) {
  if (!text) return [];
  const cleaned = text.replace(/<!--[\s\S]*?-->/g, "");
  const out = [];
  let inFence = false;
  for (const raw of cleaned.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (!trimmed) {
      if (out.length > 0 && out.at(-1).kind !== "blank") out.push({ kind: "blank", text: "" });
      continue;
    }
    if (inFence) {
      out.push({ kind: "code", text: raw });
      continue;
    }
    if (trimmed.startsWith("### ")) out.push({ kind: "h3", text: trimmed.slice(4).trim() });
    else if (trimmed.startsWith("## ")) out.push({ kind: "h2", text: trimmed.slice(3).trim() });
    else if (trimmed.startsWith("# ")) out.push({ kind: "h1", text: trimmed.slice(2).trim() });
    else if (/^-\s+\[[xX]\]\s+/.test(trimmed)) out.push({ kind: "task-done", text: trimmed.replace(/^-\s+\[[xX]\]\s+/, "") });
    else if (/^-\s+\[\s\]\s+\[M\]\s+/.test(trimmed)) out.push({ kind: "task-manual", text: trimmed.replace(/^-\s+\[\s\]\s+\[M\]\s+/, "") });
    else if (/^-\s+\[\s\]\s+/.test(trimmed)) out.push({ kind: "task-todo", text: trimmed.replace(/^-\s+\[\s\]\s+/, "") });
    else if (/^[-*]\s+/.test(trimmed)) out.push({ kind: "bullet", text: trimmed.replace(/^[-*]\s+/, "") });
    else out.push({ kind: "text", text: trimmed });
  }
  while (out.at(-1)?.kind === "blank") out.pop();
  return out;
}

// 剥离围栏代码块与行内反引号之外的 HTML 注释，供原生 TextView.markdown 渲染，同时保留代码样例里的注释原样。
export function prepareMarkdownPreview(text) {
  if (!text) return "";
  const out = [];
  let fenceChar = "";
  let fenceLen = 0;
  let inComment = false;

  const stripLineOutsideInlineCode = (line) => {
    let res = "";
    let i = 0;
    while (i < line.length) {
      if (inComment) {
        const end = line.indexOf("-->", i);
        if (end < 0) return res;
        inComment = false;
        i = end + 3;
        continue;
      }
      if (line[i] === "`") {
        let ticks = 1;
        while (line[i + ticks] === "`") ticks += 1;
        const marker = line.slice(i, i + ticks);
        const close = line.indexOf(marker, i + ticks);
        if (close >= 0) {
          res += line.slice(i, close + ticks);
          i = close + ticks;
          continue;
        }
        res += marker;
        i += ticks;
        continue;
      }
      if (line.startsWith("<!--", i)) {
        const end = line.indexOf("-->", i + 4);
        if (end >= 0) {
          i = end + 3;
        } else {
          inComment = true;
          return res;
        }
        continue;
      }
      res += line[i];
      i += 1;
    }
    return res;
  };

  for (const raw of String(text).split(/\r?\n/)) {
    if (!fenceChar) {
      const open = /^\s{0,3}(`{3,}|~{3,})/.exec(raw);
      if (open && (open[1][0] === "~" || !raw.slice(open[0].length).includes("`"))) {
        fenceChar = open[1][0];
        fenceLen = open[1].length;
        inComment = false;
        out.push(raw);
        continue;
      }
      const hadComment = inComment || raw.includes("<!--");
      const cleaned = stripLineOutsideInlineCode(raw);
      if (hadComment && !cleaned.trim()) continue;
      if (!cleaned.trim()) {
        if (out.length > 0 && out.at(-1) !== "") out.push("");
        continue;
      }
      out.push(cleaned);
    } else {
      out.push(raw);
      const close = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (close.test(raw)) {
        fenceChar = "";
        fenceLen = 0;
      }
    }
  }

  while (out.length > 0 && out[0] === "") out.shift();
  while (out.length > 0 && out.at(-1) === "") out.pop();
  return out.join("\n");
}

// 开工：开一个专门做这个变更的新 agent，开在当前工作区。没被挡、任务还没做完、没有 agent 在做才有这个按钮；
// 讨论重新定案的变更要先 ingest，不直接开工。返回可以选的方式，没有按钮时是 null。
// 已有 worktree 就接续，没开 worktree 流程就只能直接 apply，这两种不用问；其他情况要问用 worktree 还是直接 apply。
export function startChoices(row, ctx) {
  if (!canStart(row) || ctx.starting?.has(row.name) || changeAgents(row, ctx.agents).length > 0) return null;
  const target = { kind: "change", name: row.name, args: row.name, row };
  const choice = (label, skill) => ({ label, plan: newTabPlan({ ...ctx, skill, target, note: "" }) });
  if (row.worktree) return [choice("开工", "apply-with-worktree")];
  if (!ctx.worktreePolicy) return [choice("开工", "apply")];
  return [choice("使用 worktree", "apply-with-worktree"), choice("直接 apply", "apply")];
}

// 整波開工：最前面那一波能開工的變更。一律用 worktree，因為主資料夾一次只能跑一個 apply。
export function waveToStart(stages, ctx) {
  if (!ctx.worktreePolicy) return null;
  const startable = Object.values(stages)
    .flat()
    .map((row) => ({ wave: row.wave, plan: startChoices(row, ctx)?.[0].plan }))
    .filter((s) => s.plan?.kind === "tab");
  const wave = Math.min(...startable.map((s) => s.wave));
  const plans = startable.filter((s) => s.wave === wave).map((s) => ({ ...s.plan, focus: false }));
  return plans.length >= 2 ? { wave, plans } : null;
}

const deliveryKey = (d) => d?.agent?.key ?? d?.key;

export function changeActions(row, ctx) {
  return changeSkills(row, ctx.worktreePolicy)
    .map((s) => ({
      ...s,
      delivery: s.waitingFor ? null : planDelivery({ ...ctx, skill: s.skill, change: row, args: s.args }),
    }))
    .filter((a) => !deliveryKey(a.delivery) || !skillUnsupported(a.skill, deliveryKey(a.delivery)));
}

export function discussionActions(d, ctx) {
  return discussionSkills(d).map((s) => ({ ...s, delivery: planDelivery({ ...ctx, skill: s.skill, discussion: d, args: s.args }) }));
}

const WHERE = { change: "这个变更", discussion: "这场讨论" };
const SEND_TO = { change: "发送给此变更的 agent", discussion: "发送给此讨论的 agent" };

// 技能按钮旁边的说明：会发去哪里，或为什么不能发。
export function deliveryHint(delivery) {
  if (delivery.kind === "busy") {
    const where = WHERE[delivery.where];
    return where ? tr("{0}的 agent {1}", tr(where), tr(delivery.reason)) : tr("当前标签页的 agent {0}", tr(delivery.reason));
  }
  if (delivery.kind === "none") return delivery.reason;
  if (delivery.kind === "new") return delivery.worktree ? tr("在侧边栏打开 worktree 工作区") : tr("新建标签页");
  return tr(SEND_TO[delivery.where] ?? "发送给当前标签页的 agent");
}

// 技能弹窗可以搭配的变更与讨论。哪个阶段能用哪个技能，规则和面板的技能按钮相同。
export function skillTargets(skill, board) {
  const name = skill === "apply-with-worktree" ? "apply" : skill;
  const changes = Object.values(board.stages)
    .flat()
    .filter((row) => changeSkills(row).some((s) => s.skill === name))
    .map((row) => ({ kind: "change", name: row.name, args: row.name, row }));
  const discussions = board.discussions.flatMap((d) =>
    discussionSkills(d)
      .filter((s) => s.skill === skill)
      .map((s) => ({ kind: "discussion", name: d.slug, args: s.args, topic: d.topic })),
  );
  return [...changes, ...discussions];
}

const none = (reason, ...args) => ({ kind: "none", reason: tr(reason, ...args) });
const joinArgs = (target, note) => [target?.args, note].filter(Boolean).join(" ");
// 控制字符会被终端当成按键（换行就发送了），一律换成空格。
const pasteable = (text) => text.replace(/[\u0000-\u001f\u007f]/g, " ");
const codeLeft = (skill, change) => (NEEDS_CODE_DONE.has(skill) && change?.codeRemaining > 0 ? change.codeRemaining : 0);

// 放进输入框的对象：当前标签页的 agent，焦点所在的优先。
function inputAgent(agents, focus) {
  const here = agents.filter((a) => a.tab === focus?.tab && Object.hasOwn(PREFIX, a.key));
  return here.find((a) => a.address === focus?.terminal) ?? here[0] ?? null;
}

// agent 在等回答时不放，粘贴可能误确认对话框。在做事可以放，因为不会发送。
const waitingHere = (agent) => none("当前标签页的 agent {0}", tr(waitingText(agent)));

// 技能弹窗：把指令放到输入框。
export function placePlan({ skill, target, note, agents, focus, agentKey }) {
  const left = codeLeft(skill, target?.row);
  if (left) return none("还有 {0} 个代码任务未完成", left);
  const agent = placeTarget(agents, focus, agentKey);
  if (agent.kind === "none") return agent;
  if (skillUnsupported(skill, agent.key)) return none(ANALYZE_UNSUPPORTED_MSG, skill);
  return {
    kind: "place",
    agent,
    text: pasteable(`${commandText(agent.key, skill, joinArgs(target, note))} `),
    labels: skillLabels(skill, target?.name),
  };
}

// 能放进输入框的 agent。弹窗选了别的 agent 时不放：指令的写法和技能都对不上。
function placeTarget(agents, focus, agentKey) {
  const agent = inputAgent(agents, focus);
  if (!agent) return none("当前标签页没有 agent，可改用新建标签页");
  if (agent.status === "blocked") return waitingHere(agent);
  if (agentKey && agent.key !== agentKey) return none("当前标签页是 {0}，要放入输入框请选它", agent.program?.name ?? agent.key);
  return agent;
}

// 面板的附加按钮：把变更或讨论的名称接在输入框现有的文字后面。读不到输入框，所以前后都留空格。
export function attachPlan({ name, agents, focus }) {
  const agent = inputAgent(agents, focus);
  if (!agent) return none("当前标签页没有 agent");
  if (agent.status === "blocked") return waitingHere(agent);
  return { kind: "place", agent, text: pasteable(` ${name} `) };
}

// 主文件夹哪个变更的 apply 还没做完。标签在标签页关闭前都留着，所以要看变更本身：
// 任务做完或已经归档就不算，不管那个标签页还开着。查不到时是 null。
function unfinishedApply(agents, board) {
  const open = Object.values(board?.stages ?? {}).flat().filter((row) => row.stage !== "ready").map((row) => row.name);
  const applying = agents.filter((a) => a.labels["speclink.skill"] === "speclink-apply").map((a) => a.labels["speclink.change"]);
  return applying.find((name) => open.includes(name)) ?? null;
}

// 新建标签页：做法和检查都跟 herdr-dispatch 技能相同。标签页开在当前的 space，画面留在原地。
export function newTabPlan({ skill, target, note, root, agents, known, preferred, projectTools = [], worktreePolicy, space, on, board }) {
  const change = target?.kind === "change" ? target.row : null;
  const applying = skill === "apply" || skill === "apply-with-worktree";
  // 只挡正在忙的 agent。标签在标签页关闭前都留着，做完停着的不算，例如 apply 做完后新建标签页 merge。
  if (change && changeAgents(change, agents).some((a) => !sendable(a))) return none("已有 agent 在处理");
  if (change && applying && change.blockedBy.length > 0) return none("需等待 {0} 落地", change.blockedBy.join(tr("、")));
  const left = codeLeft(skill, change);
  if (left) return none("还有 {0} 个代码任务未完成", left);
  // 有 worktree 的变更，apply 要从主文件夹接续 worktree。
  const name = skill === "apply" && change?.worktree ? "apply-with-worktree" : skill;
  // 政策没开时这个技能会自己停下来。
  if (name === "apply-with-worktree" && !worktreePolicy) return none("此项目未开启 worktree 流程");
  // 主文件夹一次只能跑一个 apply，两个一起跑会互相踩到文件。
  const unfinished = name === "apply" ? unfinishedApply(agents, board) : null;
  if (unfinished) return none("{0} 的 apply 尚未完成", unfinished);
  const wt = name === "apply-with-worktree" && change ? buildWorktreeMeta(root, change) : null;
  const folder = wt ? wt.path : change?.worktree && !MAIN_FOLDER.has(name) ? change.worktree.path : root;
  const discussion = target?.kind === "discussion" ? { slug: target.name } : null;
  const d = newAgent({ name, args: joinArgs(target, note), folder, change, discussion, known, preferred, projectTools });
  if (d.kind === "none") return d;
  if (skillUnsupported(skill, d.key)) return none(ANALYZE_UNSUPPORTED_MSG, skill);
  const labels = change
    ? [`speclink.change=${change.name}`, skillLabel(name)]
    : discussion
      ? [`speclink.discussion=${discussion.slug}`, `speclink.skill=speclink-${name}`]
      : [];
  const hc = tabRun({ on, folder, space, name: terminalName(change?.name, agents), labels, argv: d.argv, text: d.text });
  if (wt) {
    return {
      ...d,
      kind: "tab",
      worktree: wt,
      spaceFolder: wt.path,
      needsWorktreePrep: !wt.exists,
      focus: true,
      on: on ?? null,
      labels,
      hc,
    };
  }
  return { ...d, kind: "tab", hc };
}

// 只有变更才取名。hc 的名称不能重复（name_taken），已经被占用时就不取名。
const terminalName = (change, agents) => (change && !agents.some((a) => a.name === change.slice(0, 32)) ? change.slice(0, 32) : null);

// hc run 的参数：标签页开在 space 里，不接在谁底下。标签在建立时就贴好，面板马上认得这个 agent。
const tabRun = ({ on, folder, space, name, labels, argv, text }) => [
  "run",
  "--bg",
  "--json",
  "--no-parent",
  ...(on ? ["--on", on] : []),
  "--cwd",
  folder,
  "--label",
  `herdr.space=${space}`,
  ...(name ? ["--name", name] : []),
  ...labels.flatMap((label) => ["--label", label]),
  ...argv,
  text,
];

// 技能钮找不到 agent 可以送时（planDelivery 的 new）也用 hc run 开标签页。delivery.labels 里「k=」是清掉标签，新终端机用不到。
export const newTabRun = (delivery, { space, on, agents }) =>
  tabRun({
    on,
    folder: delivery.folder,
    space,
    name: terminalName(delivery.change, agents),
    labels: delivery.labels.filter((label) => !label.endsWith("=")),
    argv: delivery.argv,
    text: delivery.text,
  });

// 在已建好的 worktree space 中启动 agent 分页，沿用既有 worktree 路径与精简标签。
export const tabRunForSpace = (plan, { space, on, agents = [] }) =>
  tabRun({
    on: on ?? plan.on ?? null,
    folder: plan.worktree?.path ?? plan.folder,
    space,
    name: terminalName(plan.change, agents),
    labels: (plan.labels ?? []).filter((l) => !l.endsWith("=")),
    argv: plan.argv,
    text: plan.text,
  });

// 一次开多个标签页，一个变更一个标签页。不能开的变更略过，两个都要在主文件夹跑的 apply 整批挡下。
export function batchPlan({ skill, targets, ...context }) {
  const plans = targets.map((target) => newTabPlan({ ...context, skill, target, note: "" })).filter((p) => p.kind === "tab");
  if (plans.length === 0) return none("请勾选要开工的变更");
  if (plans.filter((p) => p.skill === "apply").length > 1) {
    return none("主文件夹一次只能运行一个 apply，可改选 apply-with-worktree");
  }
  if (plans.filter((p) => p.skill === "archive+commit").length > 1) {
    return none("一次只能运行一个 archive+commit，同时提交会互相影响");
  }
  const finalPlans = plans.length > 1 ? plans.map((p) => ({ ...p, focus: false })) : plans;
  return { kind: "tabs", plans: finalPlans, text: finalPlans.map((p) => p.text).join("　") };
}

// 这个项目没有这个 agent 用的 Speclink 技能时，技能按钮发出去也没有用。
export const missingSkillsPlan = (agentName, key) =>
  none("此项目没有 {0} 的 Speclink 技能。请先运行 speclink init --tools {1}", agentName, SPECLINK_TOOL[key]);

// 我的技能：使用者自己裝的技能。Speclink 的在另一頁；內建的不是檔案，也不會掃到。

// 每個 agent 讀哪些資料夾，取自各自的文件。外掛另外算，見 pluginFolders。
const SKILL_FOLDERS = {
  claude: [
    ["project", ".claude/skills"],
    ["personal", "~/.claude/skills"],
  ],
  copilot: [["project", ".github/skills"]],
  codex: [
    ["project", ".agents/skills"],
    ["personal", "~/.agents/skills"],
    ["personal", "~/.codex/skills"],
  ],
  pi: [
    ["project", ".pi/skills"],
    ["project", ".agents/skills"],
    ["personal", "~/.pi/agent/skills"],
    ["personal", "~/.agents/skills"],
  ],
  cursor: [
    ["project", ".cursor/skills"],
    ["project", ".agents/skills"],
    ["project", ".claude/skills"],
    ["project", ".codex/skills"],
    ["personal", "~/.cursor/skills"],
    ["personal", "~/.agents/skills"],
    ["personal", "~/.claude/skills"],
    ["personal", "~/.codex/skills"],
  ],
  antigravity: [
    ["project", ".agents/skills"],
    ["project", ".agent/skills"],
    ["personal", "~/.gemini/config/skills"],
    ["personal", "~/.agents/skills"],
    ["personal", "~/.gemini/antigravity-cli/skills"],
    ["personal", "~/.gemini/skills"],
  ],
  omp: [
    ["project", ".omp/skills"],
    ["project", ".agents/skills"],
    ["project", ".claude/skills"],
    ["project", ".codex/skills"],
    ["personal", "~/.omp/agent/skills"],
    ["personal", "~/.agents/skills"],
    ["personal", "~/.claude/skills"],
  ],
};
export const skillFolders = (key) => (SKILL_FOLDERS[key] ?? []).map(([source, dir]) => ({ source, prefix: "", dir }));

// Claude Code 外掛的技能資料夾。快取裡有舊版本，所以照安裝紀錄和啟用設定找，不能掃快取。
// settings 由低到高：使用者、專案、本機。專案範圍的外掛只算這個專案。
export function pluginFolders(installed, settings, root) {
  const enabled = Object.assign({}, ...settings.map((s) => s?.enabledPlugins ?? {}));
  return Object.entries(installed?.plugins ?? {}).flatMap(([key, entries]) => {
    if (!enabled[key]) return [];
    const entry = entries.find((e) => e.scope === "user" || e.projectPath === root);
    return entry ? [{ source: "plugin", prefix: `${key.split("@")[0]}:`, dir: `${entry.installPath}/skills` }] : [];
  });
}

// Antigravity (`agy plugin list --json`) 与工作区 `.agents/plugins/*` 已启用插件的技能目录。
export function agyPluginFolders(plugins, workspacePlugins = []) {
  const seen = new Set();
  const dirs = [];
  for (const entry of [...(Array.isArray(plugins) ? plugins : []), ...(Array.isArray(workspacePlugins) ? workspacePlugins : [])]) {
    if (!entry || entry.enabled === false || !entry.name || !entry.path) continue;
    const hasSkills = Array.isArray(entry.skills) ? entry.skills.length > 0 : Boolean(entry.workspace);
    if (!hasSkills) continue;
    const dir = `${String(entry.path).replace(/\/+$/, "")}/skills`;
    if (seen.has(dir)) continue;
    seen.add(dir);
    dirs.push({ source: "plugin", prefix: `${entry.name}:`, dir });
  }
  return dirs;
}

// 依名稱猜用途，畫面用來分組。比對順序照這張表（remotion 含 motion，影片要排在動畫前面），對不到的是「其他」。
const SKILL_USES = [
  ["3d", /three|webgl/],
  ["video", /remotion|video|film|youtube|shotcraft/],
  ["anim", /gsap|motion|cinematic|cinetic|anim/],
  ["content", /social|publish|writing|article|blog/],
  ["design", /design|\bui\b|\bux\b|theme|style|shadcn|image/],
  ["ship", /commit|release|changelog/],
  ["dev", /tdd|test|debug|refactor|lint/],
  ["tool", /skill-creator|dispatch|mcp|automation/],
];
export const skillUse = (name) => SKILL_USES.find(([, pattern]) => pattern.test(name))?.[0] ?? "other";
export const SKILL_GROUPS = [
  { id: "dev", label: "开发", tone: "ansi4" },
  { id: "design", label: "设计", tone: "ansi5" },
  { id: "ship", label: "提交与发布", tone: "ansi2" },
  { id: "video", label: "视频", tone: "ansi1" },
  { id: "anim", label: "动画", tone: "ansi3" },
  { id: "3d", label: "3D", tone: "ansi6" },
  { id: "content", label: "内容", tone: "foreground" },
  { id: "tool", label: "工具", tone: "dim" },
  { id: "other", label: "其他", tone: "dim" },
];

const SKILL_ABOUT_LIMIT = 200;
const isSpeclinkSkill = (name) => name.startsWith("speclink-");

// 掃到的 SKILL.md 變成清單。不列 Speclink 的和不能手動叫用的，同名的只留第一個。
export function skillEntries(found) {
  const seen = new Set();
  const skills = [];
  for (const x of found) {
    if (isSpeclinkSkill(x.name) || x.invocable === "false" || seen.has(x.name)) continue;
    seen.add(x.name);
    const about = (x.description ?? "").replace(/^[>|][-+]?\s*/, "").replace(/^["']|["']$/g, "").trim();
    skills.push({
      name: x.name,
      source: x.source,
      path: x.source === "plugin" ? x.name.split(":")[0] : x.path,
      about: about.length > SKILL_ABOUT_LIMIT ? `${about.slice(0, SKILL_ABOUT_LIMIT).trimEnd()}…` : about,
      use: skillUse(x.name),
    });
  }
  return skills.sort((a, b) => (a.name < b.name ? -1 : 1));
}

export const hasSpeclinkSkills = (found) => found.some((x) => isSpeclinkSkill(x.name));

// 同一組裡三個以上開頭相同的技能收成一列（系列）。整組都同一系列時不用多一層，但整組太長就預設收合。
const FAMILY_MIN = 3;
const GROUP_OPEN_LIMIT = 12;

function skillStem(name) {
  let end = name.length;
  const dash = name.indexOf("-");
  if (dash !== -1 && dash < end) end = dash;
  const colon = name.indexOf(":");
  if (colon !== -1 && colon < end) end = colon;
  return end === name.length ? name : name.slice(0, end);
}

// 我的技能頁的列。有搜尋字時全部攤開，不分系列。
// 單次線性掃描分組與分系列（避免在 QuickJS 單幀預算內 O(N²) 重複正則切割觸發 interrupted）。
export function skillRows({ skills, query = "", groupOpen = {}, familyOpen = {} }) {
  const words = query.trim().toLowerCase();
  const byGroup = new Map();
  for (const x of skills) {
    if (words && !x.name.toLowerCase().includes(words) && !x.about.toLowerCase().includes(words)) continue;
    let list = byGroup.get(x.use);
    if (!list) {
      list = [];
      byGroup.set(x.use, list);
    }
    list.push(x);
  }
  const rows = [];
  const skillRow = (skill, nested) => ({ kind: "skill", key: `s:${skill.name}`, skill, nested });
  for (const group of SKILL_GROUPS) {
    const items = byGroup.get(group.id);
    if (!items || items.length === 0) continue;
    const byStem = new Map();
    const stems = words ? null : items.map((x) => skillStem(x.name));
    if (stems) {
      for (let i = 0; i < items.length; i += 1) {
        const stem = stems[i];
        let list = byStem.get(stem);
        if (!list) {
          list = [];
          byStem.set(stem, list);
        }
        list.push(items[i]);
      }
    }
    const isFamily = (members) => Boolean(stems) && members.length >= FAMILY_MIN && members.length < items.length;
    let lines = items.length;
    if (stems) {
      lines = 0;
      for (const members of byStem.values()) lines += isFamily(members) ? 1 : members.length;
    }
    const open = words ? true : groupOpen[group.id] ?? lines <= GROUP_OPEN_LIMIT;
    rows.push({ kind: "group", key: `g:${group.id}`, id: group.id, group, count: items.length, open });
    if (!open) continue;
    const done = new Set();
    for (let i = 0; i < items.length; i += 1) {
      const x = items[i];
      if (!stems) {
        rows.push(skillRow(x, false));
        continue;
      }
      const stem = stems[i];
      const members = byStem.get(stem);
      if (!isFamily(members)) {
        rows.push(skillRow(x, false));
        continue;
      }
      if (done.has(stem)) continue;
      done.add(stem);
      const id = `${group.id}/${stem}`;
      const hint = members
        .slice(0, 4)
        .map((y) => y.name.slice(stem.length + 1))
        .join(tr("、"));
      rows.push({
        kind: "family",
        key: `f:${id}`,
        id,
        name: stem,
        count: members.length,
        open: Boolean(familyOpen[id]),
        hint: members.length > 4 ? `${hint}…` : hint,
      });
      if (familyOpen[id]) {
        for (const y of members) rows.push(skillRow(y, true));
      }
    }
  }
  return rows;
}

const customCommand = (key, name, note) => `${SKILL_PREFIX[key]}${name}${note ? ` ${note}` : ""}`;

export function customPlacePlan({ name, note, agents, focus, agentKey }) {
  const agent = placeTarget(agents, focus, agentKey);
  if (agent.kind === "none") return agent;
  return { kind: "place", agent, text: pasteable(`${customCommand(agent.key, name, note)} `) };
}

export function customTabPlan({ name, note, root, known, agentKey, space, on }) {
  if (!known || !root) return none("正在确认可用的 agent");
  const usable = usableAgents(known);
  const pick = usable.find((a) => a.key === agentKey) ?? usable[0];
  if (!pick) return none("找不到带有 speclink 技能的 agent");
  const text = customCommand(pick.key, name, note);
  return {
    kind: "tab",
    key: pick.key,
    text,
    tabName: name,
    hc: ["run", "--bg", "--json", "--no-parent", ...(on ? ["--on", on] : []), "--cwd", root, "--label", `herdr.space=${space}`, ...agentArgv(pick), text],
  };
}
