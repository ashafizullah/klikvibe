<script lang="ts">
  import { hunkTexts, parseDiff, splitDiff, stats, type Half } from "../lib/diff";
  import { ipc, type HunkAction } from "../lib/ipc";
  import { persist, settings } from "../lib/settings.svelte";
  import { copyText, mod, openMenu, reveal, revealLabel, type MenuItem } from "../lib/ui.svelte";
  import { relative } from "../lib/paths";
  import { useProject, type Tab } from "../lib/project.svelte";
  import { t } from "../lib/i18n/index.svelte";
  import Icon from "./Icon.svelte";
  import Segmented from "./Segmented.svelte";

  let { tab }: { tab: Tab } = $props();
  const project = useProject();

  const rows = $derived(parseDiff(tab.text));
  const count = $derived(stats(rows));
  /** Git has no lines to show for an image or other binary file, only that it changed. */
  const binary = $derived(/^Binary files /m.test(tab.text));
  const split = $derived(settings.diffView === "split");
  const pairs = $derived(split ? splitDiff(rows) : []);

  function setView(view: "split" | "unified") {
    settings.diffView = view;
    persist();
  }

  // ---- one hunk at a time (a working-tree diff of a tracked file) ----

  const hunks = $derived(tab.kind === "diff" && !tab.loading ? hunkTexts(tab.text) : null);
  /** Which hunks are staged, as Git says after each load. */
  let staged = $state<boolean[]>([]);
  let busy = $state(false);
  $effect(() => {
    const list = hunks;
    void tab.revision;
    const rel = relative(project.root, tab.path);
    if (!list?.length || rel === null) return void (staged = []);
    let current = true;
    ipc.gitStagedHunks(project.root, rel).then(
      (s) => current && (staged = s),
      () => current && (staged = []),
    );
    return () => (current = false);
  });

  async function act(i: number, action: HunkAction) {
    if (!hunks?.[i] || busy) return;
    busy = true;
    try {
      await project.hunk(tab, hunks[i], action);
    } finally {
      busy = false;
    }
  }

  const SIGN = { add: "+", del: "−", ctx: " " } as const;
  let rowsEl = $state<HTMLDivElement>();

  /** The diff's right-click menu: the selected text, the layout, then the file. */
  function menu(e: MouseEvent) {
    const selected = window.getSelection()?.toString() ?? "";
    const rel = `@${relative(project.root, tab.path) ?? tab.path}`;
    const about =
      tab.kind === "commit"
        ? t("ask.commit", { hash: tab.title })
        : tab.kind === "commitFile"
          ? t("ask.inCommit", { path: rel, hash: tab.id.split(":")[1].slice(0, 7) })
          : t("ask.uncommitted", { path: rel });
    const items: MenuItem[] = [
      { label: t("ask.changes"), icon: "sparkles", color: "var(--accent)", run: () => project.askAgent?.(`${about} `) },
      "sep",
      { label: t("edit.copy"), hint: `${mod}C`, disabled: !selected, run: () => copyText(selected, true) },
      {
        label: t("edit.selectAll"),
        hint: `${mod}A`,
        run: () => {
          if (!rowsEl) return;
          const range = document.createRange();
          range.selectNodeContents(rowsEl);
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(range);
        },
      },
      "sep",
      { label: split ? t("diff.unified") : t("diff.split"), run: () => setView(split ? "unified" : "split") },
    ];
    if (tab.kind === "commit") {
      items.push("sep", { label: t("menu.copyHash"), run: () => copyText(tab.id.slice("commit:".length)) });
    } else {
      items.push(
        "sep",
        { label: t("diff.openFile"), run: () => project.openFile(tab.path) },
        { label: t("menu.copyPath"), run: () => copyText(tab.path) },
        { label: t("menu.copyRelative"), run: () => copyText(relative(project.root, tab.path) ?? tab.path) },
        { label: revealLabel(), run: () => reveal(tab.path) },
      );
    }
    openMenu(e, items);
  }
</script>

{#snippet hunkRow(text: string, i: number | undefined)}
  <div class="hunk">
    <span class="hunk-text">{text}</span>
    {#if hunks && i !== undefined && hunks[i]}
      <span class="hunk-actions">
        {#if staged[i]}<span class="staged" title={t("diff.hunkStagedHint")}>{t("diff.hunkStaged")}</span>{/if}
        <button class="hunk-btn" disabled={busy} onclick={() => act(i, staged[i] ? "unstage" : "stage")} title={staged[i] ? t("diff.unstageHunkHint") : t("diff.stageHunkHint")}>
          <Icon name={staged[i] ? "minus" : "plus"} size={11} />{staged[i] ? t("diff.unstageHunk") : t("diff.stageHunk")}
        </button>
        <button class="hunk-btn discard" disabled={busy} onclick={() => act(i, "discard")} title={t("diff.discardHunkHint")}>
          <Icon name="rotate-ccw" size={11} />{t("diff.discardHunk")}
        </button>
      </span>
    {/if}
  </div>
{/snippet}

{#snippet half(h: Half | undefined)}
  {#if h}
    <div class="half {h.kind}">
      <span class="no">{h.no}</span>
      <span class="sign">{SIGN[h.kind]}</span>
      {#if h.changed && h.changed[1] > h.changed[0]}
        <span class="text">{h.text.slice(0, h.changed[0])}<mark>{h.text.slice(h.changed[0], h.changed[1])}</mark>{h.text.slice(h.changed[1])}</span>
      {:else}
        <span class="text">{h.text}</span>
      {/if}
    </div>
  {:else}
    <div class="half empty"></div>
  {/if}
{/snippet}

<div class="diff">
  <div class="head">
    <Icon name={tab.kind === "commit" ? "commit" : "diff"} size={14} />
    <span class="title">{tab.kind === "commit" ? t("diff.commit", { hash: tab.title }) : t("diff.changes", { name: tab.title })}</span>
    <span class="stat add">+{count.added}</span>
    <span class="stat del">−{count.removed}</span>
    <div class="spacer"></div>
    <Segmented
      label={t("diff.view")}
      value={settings.diffView}
      onchange={setView}
      options={[
        { value: "split", icon: "columns", title: t("diff.split") },
        { value: "unified", icon: "rows", title: t("diff.unified") },
      ]}
    />
    {#if tab.kind === "diff"}
      <button class="btn ghost small" onclick={() => project.openFile(tab.path)}><Icon name="code" size={13} />{t("diff.openFile")}</button>
    {/if}
  </div>
  <div class="rows" bind:this={rowsEl} oncontextmenu={menu} role="presentation">
    {#if tab.loading}
      <p class="empty-note">{t("common.loading")}</p>
    {:else if binary}
      <p class="empty-note">{t("diff.binary")}</p>
    {:else if !rows.length}
      <p class="empty-note">{t("diff.none")}</p>
    {/if}
    {#if split}
      {#each pairs as row, i (i)}
        {#if row.kind === "file"}
          <div class="file"><Icon name="code" size={13} />{row.text}</div>
        {:else if row.kind === "meta"}
          <div class="meta">{row.text}</div>
        {:else if row.kind === "hunk"}
          {@render hunkRow(row.text, row.hunk)}
        {:else if row.kind === "pair"}
          <div class="pair">
            {@render half(row.left)}
            {@render half(row.right)}
          </div>
        {/if}
      {/each}
    {:else}
    {#each rows as row, i (i)}
      {#if row.kind === "file"}
        <div class="file"><Icon name="code" size={13} />{row.text}</div>
      {:else if row.kind === "meta"}
        <div class="meta">{row.text}</div>
      {:else if row.kind === "hunk"}
        {@render hunkRow(row.text, row.hunk)}
      {:else}
        <div class="line {row.kind}">
          <span class="no">{row.old ?? ""}</span>
          <span class="no">{row.new ?? ""}</span>
          <span class="sign">{row.kind === "add" ? "+" : row.kind === "del" ? "−" : " "}</span>
          <span class="text">{row.text}</span>
        </div>
      {/if}
    {/each}
    {/if}
  </div>
</div>

<style>
  .diff {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--canvas);
  }
  .head {
    height: 36px;
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px 0 14px;
    border-bottom: 1px solid var(--line);
    font-size: 12px;
  }
  .head :global(svg) {
    color: var(--muted);
  }
  .title {
    font-weight: 500;
  }
  .stat {
    font: 11px var(--mono);
  }
  .stat.add {
    color: var(--ok);
  }
  .stat.del {
    color: var(--danger);
  }
  .spacer {
    flex: 1;
  }
  .small {
    height: 24px;
  }
  .rows {
    flex: 1;
    overflow: auto;
    font: 12.5px/1.6 var(--mono);
    padding-bottom: 24px;
    -webkit-user-select: text;
    user-select: text;
  }
  .file {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 10px 14px 4px;
    color: var(--accent);
    font-weight: 500;
    position: sticky;
    top: 0;
    background: var(--canvas);
  }
  .meta {
    padding: 0 14px;
    color: var(--muted);
    white-space: pre-wrap;
  }
  .hunk {
    position: sticky;
    left: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 22px;
    padding: 2px 8px 2px 14px;
    margin-top: 6px;
    color: var(--hunk);
    background: var(--hunk-bg);
    white-space: pre;
  }
  .hunk-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .hunk-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
    font-family: var(--sans);
  }
  .staged {
    padding: 0 6px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--ok) 15%, transparent);
    color: var(--ok);
    font-size: 10.5px;
  }
  .hunk-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 20px;
    padding: 0 7px;
    border: 1px solid var(--line);
    border-radius: 5px;
    background: var(--panel);
    color: var(--text);
    font-size: 11px;
  }
  .hunk-btn:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--accent) 50%, transparent);
  }
  .hunk-btn.discard:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--danger) 60%, transparent);
    color: var(--danger);
  }
  .hunk-btn:disabled {
    opacity: 0.5;
  }
  .line {
    display: flex;
    white-space: pre;
    min-width: max-content;
  }
  .line.add {
    background: color-mix(in srgb, var(--ok) 13%, transparent);
  }
  .line.del {
    background: color-mix(in srgb, var(--danger) 13%, transparent);
  }
  .no {
    width: 44px;
    flex: none;
    padding-right: 8px;
    text-align: right;
    color: var(--gutter);
  }
  .sign {
    width: 16px;
    flex: none;
    color: var(--muted);
  }
  .line.add .sign {
    color: var(--ok);
  }
  .line.del .sign {
    color: var(--danger);
  }
  .text {
    padding-right: 24px;
  }
  /* Side by side: two equal halves; long lines wrap so both sides stay level. */
  .pair {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .half {
    display: flex;
    min-width: 0;
  }
  .half + .half {
    border-left: 1px solid var(--line);
  }
  .half .text {
    flex: 1;
    min-width: 0;
    padding-right: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .half.add {
    background: color-mix(in srgb, var(--ok) 13%, transparent);
  }
  .half.del {
    background: color-mix(in srgb, var(--danger) 13%, transparent);
  }
  .half.add .sign {
    color: var(--ok);
  }
  .half.del .sign {
    color: var(--danger);
  }
  .half.empty {
    background: repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, var(--line) 45%, transparent) 6px 7px);
  }
  mark {
    color: inherit;
    border-radius: 2px;
  }
  .half.add mark {
    background: color-mix(in srgb, var(--ok) 38%, transparent);
  }
  .half.del mark {
    background: color-mix(in srgb, var(--danger) 38%, transparent);
  }
</style>
