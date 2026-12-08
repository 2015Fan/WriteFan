import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  complete,
  creativeDir,
  deleteConnection,
  hasKey,
  listDocs,
  listModels,
  loadStore,
  pickFolder,
  readDoc,
  saveConnection,
  saveNewText,
  saveText,
  setActive,
  testConnection,
  type Connection,
  type ConnectionInput,
  type DocEntry,
  type StoreView,
  type TestStep,
} from "./api";
import { InspireMode, type OpenedDoc } from "./inspire-mode";
import { countWords, selectionMessages, toPlainText, type EditAction } from "./inspire";
import {
  GlyphClose,
  GlyphFolder,
  GlyphPlus,
  GlyphSliders,
  GlyphMoon,
  GlyphSun,
  InkPage,
} from "./glyphs";

type Mode = "inspire" | "studio";
type Theme = "warm" | "night";
type Toast = { text: string; kind: "ok" | "error" };
type StudioDoc = { title: string; text: string; nonce: number; path?: string; fresh?: boolean };

export function App() {
  const [mode, setMode] = useState<Mode>("inspire");
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return localStorage.getItem("jianfan.theme") === "night" ? "night" : "warm";
    } catch {
      return "warm";
    }
  });
  const [store, setStore] = useState<StoreView>({
    connections: [],
    activeId: "",
    promptTokens: 0,
    completionTokens: 0,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [docs, setDocs] = useState<DocEntry[]>([]);
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [openedDoc, setOpenedDoc] = useState<OpenedDoc | null>(null);
  const [inspirePath, setInspirePath] = useState("");
  const [newSession, setNewSession] = useState(0);
  const [studioDoc, setStudioDoc] = useState<StudioDoc | null>(null);
  const [writing, setWriting] = useState(false);
  const [softGuard, setSoftGuard] = useState(false);
  const [pendingAction, setPendingAction] = useState<{ message: string; run: () => void } | null>(null);

  useEffect(() => {
    if (!pendingAction) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPendingAction(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingAction]);

  useEffect(() => {
    void loadStore().then(setStore).catch(() => undefined);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.jfTheme = theme;
    try {
      localStorage.setItem("jianfan.theme", theme);
    } catch {
      /* 存不了偏好也不影响写作 */
    }
  }, [theme]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  const active = useMemo(
    () => store.connections.find((c) => c.id === store.activeId) ?? null,
    [store],
  );

  const refreshDocs = useCallback(() => {
    void (async () => {
      try {
        const dir = mode === "studio" ? await creativeDir() : workspace;
        setDocs(await listDocs(dir));
      } catch {
        /* 列表刷不出来不影响写作 */
      }
    })();
  }, [mode, workspace]);

  useEffect(() => {
    refreshDocs();
  }, [refreshDocs]);

  const guarded = (message: string, run: () => void) => {
    if (mode === "inspire" && softGuard) {
      setPendingAction({ message, run });
      return;
    }
    run();
  };

  const chooseWorkspace = () => {
    guarded("工作区切换后，当前的问答与大纲不会保留。", () => {
      void (async () => {
        try {
          const dir = await pickFolder();
          if (!dir) return;
          setWorkspace(dir);
          setOpenedDoc(null);
          setNewSession((value) => value + 1);
          setToast({ text: `工作区已切到 ${dir}`, kind: "ok" });
        } catch (error) {
          setToast({ text: `选不了文件夹：${String(error)}`, kind: "error" });
        }
      })();
    });
  };

  const openDoc = (doc: DocEntry) => {
    if (mode === "studio" ? studioDoc?.path === doc.path : openedDoc?.path === doc.path) return;
    guarded("打开文稿后，当前的问答与大纲不会保留。", () => {
      void (async () => {
        try {
          const text = await readDoc(doc.path);
          if (mode === "studio") {
            setStudioDoc({ title: doc.name, text, nonce: Date.now(), path: doc.path });
          } else {
            setOpenedDoc({ path: doc.path, text, nonce: Date.now() });
          }
        } catch (error) {
          setToast({ text: `打不开：${String(error)}`, kind: "error" });
        }
      })();
    });
  };

  const newDoc = () => {
    guarded("新建会丢掉当前的问答与大纲。", () => {
      setNewSession((value) => value + 1);
      setOpenedDoc(null);
      setMode("inspire");
    });
  };

  const dateOf = (seconds: number) =>
    seconds > 0
      ? new Date(seconds * 1000).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" })
      : "";

  const workspaceName = workspace ? workspace.split(/[\\/]/).filter(Boolean).pop() : "";

  return (
    <div className="jf-app">
      <header className="jf-top">
        <div className="jf-brand">
          <span className="jf-brand-seal" aria-hidden="true">
            笺
          </span>
          <span className="jf-brand-name">笺帆</span>
          <span className="jf-brand-en">Verse Wind</span>
        </div>
        <ModeSwitch mode={mode} onChange={setMode} />
        <div className="jf-top-right">
          <button
            className="jf-status"
            type="button"
            onClick={() => setSettingsOpen(true)}
            title={active ? `${active.name} · ${active.model}` : "未配置连接"}
          >
            <span className={`jf-dot ${active ? "jf-dot-on" : ""}`} />
            <span className="jf-status-text">{active ? active.model : "未连接"}</span>
          </button>
          <button
            className="jf-icon-btn jf-theme-toggle"
            type="button"
            onClick={() => setTheme(theme === "warm" ? "night" : "warm")}
            title={theme === "warm" ? "晨光纸页 · 切换夜航" : "夜航 · 切换暖色"}
          >
            {theme === "warm" ? <GlyphSun size={17} /> : <GlyphMoon size={17} />}
          </button>
          <button className="jf-icon-btn" type="button" onClick={() => setSettingsOpen(true)} title="设置">
            <GlyphSliders size={20} />
          </button>
        </div>
      </header>

      <div className={`jf-body jf-body-${mode}${mode === "studio" && !studioDoc ? " jf-body-studio-empty" : ""}`}>
        <aside className="jf-side">
          <div className="jf-side-head">
            <span>{mode === "inspire" ? "文稿" : "文件"}</span>
            <div className="jf-side-actions">
              <button
                className="jf-icon-btn"
                type="button"
                title={
                  mode === "inspire" && writing
                    ? "正在写作，先停止再新建"
                    : mode === "inspire" && softGuard
                      ? "当前问答或大纲还没落定，新建会先确认"
                      : "新建"
                }
                disabled={mode === "inspire" && writing}
                onClick={newDoc}
              >
                <GlyphPlus size={16} />
              </button>
              <button
                className="jf-icon-btn"
                type="button"
                title={
                  mode === "inspire" && writing
                    ? "正在写作，先停止再切换工作区"
                    : mode === "inspire" && softGuard
                      ? "当前问答或大纲还没落定，切换工作区会先确认"
                      : workspace
                        ? `工作区：${workspace}`
                        : "选择工作区"
                }
                disabled={mode === "inspire" && writing}
                onClick={() => void chooseWorkspace()}
              >
                <GlyphFolder size={16} />
              </button>
            </div>
          </div>
          <div className="jf-side-list">
            {docs.length === 0 ? (
              <p className="jf-side-empty">
                {mode === "studio" ? "还没有稿子。从灵感模式「转入创作」过来的会出现在这里。" : "写下第一篇，文稿会出现在这里。"}
              </p>
            ) : (
              docs.map((doc) => {
                const activeRow =
                  mode === "studio"
                    ? studioDoc?.path
                      ? studioDoc.path === doc.path
                      : studioDoc?.title === doc.name
                    : inspirePath === doc.path;
                return (
                  <button
                    key={doc.path}
                    type="button"
                    className={activeRow ? "jf-side-item jf-side-item-active" : "jf-side-item"}
                    disabled={mode === "inspire" && writing}
                    onClick={() => void openDoc(doc)}
                    title={
                      mode === "inspire" && writing
                        ? "正在写作，先停止再切换文稿"
                        : mode === "inspire" && softGuard
                          ? "当前问答或大纲还没落定，切换前会确认"
                          : doc.path
                    }
                  >
                    <span className="jf-side-item-title">{doc.name}</span>
                    <span className="jf-side-item-meta">
                      {dateOf(doc.updated)} · {doc.words} 字
                    </span>
                  </button>
                );
              })
            )}
          </div>
          <div className="jf-side-foot" title={workspace ?? "默认目录"}>
            {workspaceName ? `工作区 · ${workspaceName}` : "本地 · 默认文稿库"}
          </div>
        </aside>

        <div className={`jf-inspire-shell${mode === "inspire" ? "" : " jf-mode-hidden"}`}>
          <InspireMode
            conn={active}
            workspace={workspace}
            styleText=""
            openedDoc={openedDoc}
            newSession={newSession}
            onNeedConnection={() => setSettingsOpen(true)}
            onDocsChanged={refreshDocs}
            onSavedPathChange={(path) => {
              setInspirePath(path);
              if (!path) setOpenedDoc(null);
            }}
            onTransfer={(markdown, title) => {
              const plain = toPlainText(markdown);
              const lines = plain.split(/\r?\n/);
              if (lines[0]?.trim() === title.trim()) lines.shift();
              setStudioDoc({
                title,
                text: lines.join("\n").replace(/^\n+/, ""),
                nonce: Date.now(),
                fresh: true,
              });
              setMode("studio");
            }}
            onWritingChange={setWriting}
            onDraftGuardChange={setSoftGuard}
            notify={setToast}
          />
        </div>

        <main className={`jf-main${mode === "studio" ? "" : " jf-mode-hidden"}`}>
              <div className="jf-pane" key="studio">
                <StudioPane
                  doc={studioDoc}
                  conn={active}
                  onNeedConnection={() => setSettingsOpen(true)}
                  onSaved={(savedPath, nonce) => {
                    setStudioDoc((current) => {
                      if (!current || current.nonce !== nonce) return current;
                      const savedName =
                        savedPath.split(/[\\/]/).pop()?.replace(/\.txt$/, "") || current.title;
                      return { ...current, title: savedName, path: savedPath, fresh: false };
                    });
                    refreshDocs();
                  }}
                  onGoInspire={() => setMode("inspire")}
                />
              </div>
        </main>
        {mode === "studio" && studioDoc ? (
              <aside className="jf-right">
                <div className="jf-panel">
                  <div className="jf-panel-head">
                    <span>AI 改写</span>
                  </div>
                  <div className="jf-panel-note">
                    <p className="jf-panel-kicker">改写方式</p>
                    <p>选中正文里的一段，浮层会给出扩写、缩写、润色、重写，或者按你的要求改。</p>
                    <p className="jf-muted">替换后可以撤销一次，回到动手前。</p>
                  </div>
                  <div className="jf-panel-art" aria-hidden="true">
                    <span className="jf-panel-rule" />
                    <span>选中一段 · 保留你的语气</span>
                  </div>
                </div>
              </aside>
        ) : null}
      </div>

      {pendingAction ? (
        <div
          className="jf-confirm-mask"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPendingAction(null);
          }}
        >
          <div className="jf-confirm-card" role="dialog" aria-modal="true" aria-label="确认离开">
            <span className="jf-confirm-kicker">问答还没落定</span>
            <p className="jf-confirm-title">要离开这段问答吗？</p>
            <p className="jf-confirm-text">{pendingAction.message}</p>
            <div className="jf-confirm-actions">
              <button className="jf-ghost" type="button" onClick={() => setPendingAction(null)}>
                留在这里
              </button>
              <button
                className="jf-primary"
                type="button"
                onClick={() => {
                  const action = pendingAction;
                  setPendingAction(null);
                  action.run();
                }}
              >
                放弃并继续
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {settingsOpen ? (
        <SettingsDialog
          store={store}
          theme={theme}
          onThemeChange={setTheme}
          onClose={() => setSettingsOpen(false)}
          onChanged={(next) => {
            setStore(next);
          }}
          notify={setToast}
        />
      ) : null}

      {toast ? <div className={`jf-toast jf-toast-${toast.kind}`}>{toast.text}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ 创作 */

function StudioPane({
  doc,
  conn,
  onNeedConnection,
  onSaved,
  onGoInspire,
}: {
  doc: StudioDoc | null;
  conn: Connection | null;
  onNeedConnection: () => void;
  onSaved: (path: string, nonce: number) => void;
  onGoInspire: () => void;
}) {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [path, setPath] = useState("");
  const latest = useRef("");
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef("");
  const viewRef = useRef(0);
  const seq = useRef(0);

  type Spot = { x: number; y: number; start: number; end: number };
  const [bar, setBar] = useState<(Spot & { custom: boolean; customText: string }) | null>(null);
  const [job, setJob] = useState<
    (Spot & {
      action: EditAction;
      original: string;
      result: string;
      phase: "running" | "ready" | "error";
      message?: string;
    }) | null
  >(null);
  const [undo, setUndo] = useState<{ text: string; start: number; end: number; label: string } | null>(
    null,
  );
  const versionRef = useRef(0);
  const docNonceRef = useRef(0);

  useEffect(() => {
    if (!doc) return;
    docNonceRef.current = doc.nonce;
    seq.current += 1;
    versionRef.current += 1;
    setText(doc.text);
    latest.current = doc.text;
    fileRef.current = doc.path ?? "";
    setStatus(doc.fresh ? "dirty" : "saved");
    setPath(doc.path ?? "");
    setBar(null);
    setJob(null);
    setUndo(null);
    areaRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.nonce]);

  const save = useCallback(async () => {
    if (!doc) return;
    const nonce = doc.nonce;
    const version = versionRef.current;
    const snapshotPath = fileRef.current;
    const snapshotText = latest.current;
    setStatus("saving");
    try {
      const dir = await creativeDir();
      const safe = doc.title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 40) || "未命名";
      const target = snapshotPath || `${dir}\\${safe}.txt`;
      const saved = snapshotPath
        ? await saveText(target, snapshotText)
        : await saveNewText(target, snapshotText);
      if (docNonceRef.current === nonce) {
        fileRef.current = saved;
        setPath(saved);
        setStatus(versionRef.current === version ? "saved" : "dirty");
      }
      onSaved(saved, nonce);
    } catch {
      if (docNonceRef.current === nonce) setStatus("error");
    }
  }, [doc, onSaved]);

  useEffect(() => {
    if (!doc || status !== "dirty") return;
    const timer = setTimeout(() => void save(), doc.fresh ? 0 : 1800);
    return () => clearTimeout(timer);
  }, [text, status, doc, save]);

  /** 选中文字后在鼠标旁弹出小条；键盘选择就落在编辑区上方。 */
  const detect = (event?: { clientX?: number; clientY?: number }) => {
    const area = areaRef.current;
    const box = boxRef.current;
    if (!area || !box) return;
    const start = area.selectionStart;
    const end = area.selectionEnd;
    if (end - start < 2) {
      setBar(null);
      return;
    }
    const rect = box.getBoundingClientRect();
    const px = event && typeof event.clientX === "number" ? event.clientX : 0;
    const style = window.getComputedStyle(area);
    const lineHeight = Number.parseFloat(style.lineHeight) || 32;
    const fontSize = Number.parseFloat(style.fontSize) || 17;
    const padTop = Number.parseFloat(style.paddingTop) || 0;
    const padX =
      (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
    const perLine = Math.max(8, Math.floor((area.clientWidth - padX) / fontSize));
    const before = area.value.slice(0, start);
    const lineCount = before
      .split("\n")
      .reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / perLine)), 0);
    const areaRect = area.getBoundingClientRect();
    const caretTop = areaRect.top + padTop + lineCount * lineHeight - area.scrollTop;
    const x = Math.max(12, Math.min(px > 0 ? px - rect.left : rect.width / 2, rect.width - 340));
    const y = Math.max(12, Math.min(caretTop - rect.top - 50, rect.height - 300));
    setBar({ x, y, start, end, custom: false, customText: "" });
  };

  const runEdit = async (action: EditAction, custom = "") => {
    if (!doc || !bar) return;
    if (!conn) {
      onNeedConnection();
      return;
    }
    if (bar.end <= bar.start) return;
    const width = boxRef.current?.getBoundingClientRect().width ?? 430;
    const height = boxRef.current?.getBoundingClientRect().height ?? 600;
    const spot = {
      x: Math.max(8, Math.min(bar.x, width - 446)),
      y: Math.max(8, Math.min(bar.y, height - 430)),
      start: bar.start,
      end: bar.end,
    };
    const original = text.slice(spot.start, spot.end);
    const token = ++seq.current;
    setBar(null);
    setJob({ ...spot, action, original, result: "", phase: "running" });
    try {
      const out = await complete(
        conn.id,
        selectionMessages({
          action,
          custom,
          title: doc.title,
          before: text.slice(0, spot.start),
          selected: original,
          after: text.slice(spot.end),
        }),
        2000,
      );
      if (token !== seq.current) return;
      const clean = out.text.trim().replace(/^"""|"""$/g, "").trim();
      if (!clean) throw new Error("模型没有返回内容");
      setJob({ ...spot, action, original, result: clean, phase: "ready" });
    } catch (error) {
      if (token !== seq.current) return;
      setJob({
        ...spot,
        action,
        original,
        result: "",
        phase: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const applyEdit = () => {
    if (!job || job.phase !== "ready") return;
    const before = text;
    const keep = areaRef.current?.scrollTop ?? viewRef.current;
    const next = before.slice(0, job.start) + job.result + before.slice(job.end);
    const spot = { start: job.start, end: job.start + job.result.length };
    setUndo({ text: before, start: job.start, end: job.end, label: actionName(job.action) });
    latest.current = next;
    versionRef.current += 1;
    setText(next);
    setStatus("dirty");
    setJob(null);
    requestAnimationFrame(() => {
      const area = areaRef.current;
      if (!area) return;
      area.focus();
      area.setSelectionRange(spot.start, spot.end);
      area.scrollTop = keep;
    });
  };

  const undoEdit = () => {
    if (!undo) return;
    const keep = areaRef.current?.scrollTop ?? viewRef.current;
    const spot = { start: undo.start, end: undo.end };
    latest.current = undo.text;
    versionRef.current += 1;
    setText(undo.text);
    setStatus("dirty");
    setUndo(null);
    requestAnimationFrame(() => {
      const area = areaRef.current;
      if (!area) return;
      area.focus();
      area.setSelectionRange(spot.start, spot.end);
      area.scrollTop = keep;
    });
  };

  const footName = path.split(/[\\/]/).pop() || path;

  if (!doc) {
    return (
      <div className="jf-studio-empty">
        <div className="jf-studio-card">
          <div className="jf-studio-art" aria-hidden="true">
            <InkPage width={176} />
          </div>
          <h2>创作区还没有稿子</h2>
          <p>在灵感模式写完一篇，点「转入创作」，稿子会变成 txt 出现在这里，可以直接改、选中改写。</p>
          <button className="jf-primary" type="button" onClick={onGoInspire}>
            去灵感模式写一篇
          </button>
          <span className="jf-muted">稿子会存到本地「创作」目录</span>
        </div>
      </div>
    );
  }

  return (
    <div className="jf-editor" ref={boxRef}>
      <div className="jf-editor-head">
        <div className="jf-editor-title">
          <span>{doc.title}</span>
          <span className="jf-muted">{countWords(text.replace(/^#+\s.*$/gm, ""))} 字</span>
        </div>
        <div className="jf-editor-actions">
          <span className="jf-editor-status">
            {status === "saved" ? "已保存" : status === "saving" ? "保存中…" : status === "error" ? "保存失败" : "未保存"}
          </span>
          <button className="jf-ghost" type="button" onClick={() => void save()}>
            保存
          </button>
        </div>
      </div>
      <textarea
        ref={areaRef}
        className="jf-editor-area"
        value={text}
        spellCheck={false}
        onChange={(event) => {
          latest.current = event.target.value;
          versionRef.current += 1;
          setText(event.target.value);
          setStatus("dirty");
          setUndo(null);
        }}
        onMouseDown={() => setBar(null)}
        onBlur={() => {
          if (status === "dirty") void save();
        }}
        onScroll={(event) => {
          viewRef.current = event.currentTarget.scrollTop;
        }}
        onMouseUp={(event) => detect(event)}
        onKeyUp={(event) => {
          if (event.shiftKey) detect();
        }}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            void save();
          }
          if (event.key === "Escape") {
            seq.current += 1;
            setBar(null);
            setJob(null);
          }
        }}
      />

      {bar ? (
        <div
          className="jf-selbar"
          style={{ left: bar.x, top: bar.y }}
          onMouseDown={(event) => event.preventDefault()}
        >
          {bar.custom ? (
            <>
              <input
                autoFocus
                className="jf-selbar-input"
                placeholder="想怎么改？回车发送"
                value={bar.customText}
                onChange={(event) => setBar({ ...bar, customText: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void runEdit("custom", bar.customText);
                  if (event.key === "Escape") setBar(null);
                }}
              />
              <button className="jf-selbar-go" type="button" onClick={() => void runEdit("custom", bar.customText)}>
                改
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => void runEdit("expand")}>扩写</button>
              <button type="button" onClick={() => void runEdit("shorten")}>缩写</button>
              <button type="button" onClick={() => void runEdit("polish")}>润色</button>
              <button type="button" onClick={() => void runEdit("rewrite")}>重写</button>
              <span className="jf-selbar-sep" />
              <button type="button" onClick={() => setBar({ ...bar, custom: true })}>自定义</button>
            </>
          )}
        </div>
      ) : null}

      {job ? (
        <div className="jf-ai-card" style={{ left: job.x, top: job.y }}>
          <div className="jf-ai-card-head">
            <span>AI 改写 · {actionName(job.action)}</span>
            <button
              className="jf-ai-close"
              type="button"
              title="关掉"
              onClick={() => {
                seq.current += 1;
                setJob(null);
              }}
            >
              ×
            </button>
          </div>
          {job.phase === "running" ? (
            <div className="jf-ai-running">
              <span className="jf-ai-dots" />
              正在改写这一段…
            </div>
          ) : job.phase === "error" ? (
            <div className="jf-ai-error">{job.message}</div>
          ) : (
            <>
              <div className="jf-ai-preview">{job.result}</div>
              <div className="jf-ai-card-foot">
                <span className="jf-muted">原文 {job.original.replace(/\s/g, "").length} 字 → 新 {job.result.replace(/\s/g, "").length} 字</span>
                <div className="jf-ai-card-btns">
                  <button className="jf-ghost" type="button" onClick={() => setJob(null)}>
                    取消
                  </button>
                  <button className="jf-primary jf-small" type="button" onClick={applyEdit}>
                    替换原文
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      ) : null}

      {undo ? (
        <div className="jf-undo-chip">
          <span>已{undo.label}这一段</span>
          <button type="button" onClick={undoEdit}>
            撤销
          </button>
        </div>
      ) : null}

      <div className="jf-editor-foot">
        <span title={path || undefined}>{path ? `本地文件 · ${footName}` : "会自动保存到本地文稿库"}</span>
        <span>{conn ? "选中文字可改写" : "未连接模型"} · Ctrl + S</span>
      </div>
    </div>
  );
}

function actionName(action: EditAction): string {
  return { expand: "扩写", shorten: "缩写", polish: "润色", rewrite: "重写", custom: "改写" }[action];
}

/* ------------------------------------------------------------------ 设置 */

function SettingsDialog(props: {
  store: StoreView;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  onClose: () => void;
  onChanged: (store: StoreView) => void;
  notify: (toast: { text: string; kind: "ok" | "error" }) => void;
}) {
  const { store, theme, onThemeChange, onClose, onChanged, notify } = props;
  const [tab, setTab] = useState<"connections" | "appearance" | "about">("connections");
  const [selected, setSelected] = useState<string | null>(store.activeId || store.connections[0]?.id || null);
  const [form, setForm] = useState<ConnectionInput>(() => blank());
  const [keyFilled, setKeyFilled] = useState(false);
  const [steps, setSteps] = useState<TestStep[] | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function blank(): ConnectionInput {
    return { name: "", protocol: "openai", baseUrl: "", model: "", proxy: "", apiKey: "" };
  }

  const pick = (conn: Connection) => {
    setSelected(conn.id);
    setForm({ ...conn, apiKey: "" });
    setSteps(null);
    setModels([]);
    setConfirmDelete(false);
    void hasKey(conn.id).then(setKeyFilled);
  };

  useEffect(() => {
    const first = store.connections.find((c) => c.id === selected);
    if (first) pick(first);
    else setSelected(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (confirmDelete) {
        setConfirmDelete(false);
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmDelete, onClose]);

  const save = async () => {
    if (!form.name.trim() || !form.baseUrl.trim() || !form.model.trim()) {
      notify({ text: "名称、地址、模型都要填", kind: "error" });
      return;
    }
    setBusy(true);
    try {
      const next = await saveConnection({ ...form, id: selected ?? undefined });
      onChanged(next);
      const saved = next.connections.find((c) => c.name === form.name && c.baseUrl === form.baseUrl);
      if (saved) setSelected(saved.id);
      setKeyFilled(Boolean(form.apiKey) || keyFilled);
      setConfirmDelete(false);
      notify({ text: "已保存", kind: "ok" });
    } catch (error) {
      notify({ text: String(error), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const next = await deleteConnection(selected);
      onChanged(next);
      setForm(blank());
      setSelected(null);
      setConfirmDelete(false);
      notify({ text: "已删除", kind: "ok" });
    } catch (error) {
      notify({ text: String(error), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    if (!selected) {
      notify({ text: "先保存这条连接", kind: "error" });
      return;
    }
    setBusy(true);
    setSteps(null);
    try {
      setSteps(await testConnection(selected));
    } catch (error) {
      notify({ text: String(error), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const fetchModels = async () => {
    if (!selected) {
      notify({ text: "先保存这条连接", kind: "error" });
      return;
    }
    setBusy(true);
    try {
      setModels(await listModels(selected));
    } catch (error) {
      notify({ text: String(error), kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="jf-modal-mask" onMouseDown={onClose}>
      <div className="jf-modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="jf-modal-head">
          <span>设置</span>
          <button className="jf-icon-btn" type="button" onClick={onClose} title="关闭">
            <GlyphClose size={17} />
          </button>
        </div>
        <div className="jf-settings">
          <nav className="jf-settings-nav">
            {[
              ["connections", "连接"],
              ["appearance", "外观"],
              ["about", "关于"],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={tab === key ? "jf-nav-item jf-nav-item-on" : "jf-nav-item"}
                onClick={() => setTab(key as typeof tab)}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="jf-settings-body">
            {tab === "connections" ? (
              <div className="jf-conn">
                <div className="jf-conn-list">
                  {store.connections.map((conn) => (
                    <button
                      key={conn.id}
                      type="button"
                      className={
                        selected === conn.id ? "jf-conn-item jf-conn-item-on" : "jf-conn-item"
                      }
                      onClick={() => pick(conn)}
                    >
                      <span className="jf-conn-name">{conn.name || "未命名"}</span>
                      <span className="jf-conn-model">{conn.model}</span>
                      {store.activeId === conn.id ? <span className="jf-badge">当前</span> : null}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="jf-conn-item jf-conn-new"
                    onClick={() => {
                      setSelected(null);
                      setForm(blank());
                      setSteps(null);
                      setModels([]);
                      setKeyFilled(false);
                    }}
                  >
                    + 新建连接
                  </button>
                </div>

                <div className="jf-form">
                  <label>
                    <span>显示名称</span>
                    <input
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="例如：DeepSeek"
                    />
                  </label>
                  <label>
                    <span>协议</span>
                    <select
                      value={form.protocol}
                      onChange={(e) =>
                        setForm({ ...form, protocol: e.target.value as "openai" | "anthropic" })
                      }
                    >
                      <option value="openai">OpenAI 兼容</option>
                      <option value="anthropic">Anthropic</option>
                    </select>
                  </label>
                  <label>
                    <span>API 地址</span>
                    <input
                      value={form.baseUrl}
                      onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                      placeholder="https://api.deepseek.com/v1"
                    />
                  </label>
                  <label>
                    <span>API Key</span>
                    <input
                      type="password"
                      value={form.apiKey ?? ""}
                      onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                      placeholder={keyFilled ? "已保存，留空则不修改" : "sk-…"}
                    />
                  </label>
                  <label>
                    <span>模型</span>
                    <div className="jf-row">
                      <input
                        value={form.model}
                        onChange={(e) => setForm({ ...form, model: e.target.value })}
                        placeholder="deepseek-chat"
                        list="jf-models"
                      />
                      <datalist id="jf-models">
                        {models.map((model) => (
                          <option key={model} value={model} />
                        ))}
                      </datalist>
                      <button className="jf-ghost" type="button" onClick={fetchModels} disabled={busy}>
                        获取模型
                      </button>
                    </div>
                  </label>
                  <label>
                    <span>代理（可选）</span>
                    <input
                      value={form.proxy}
                      onChange={(e) => setForm({ ...form, proxy: e.target.value })}
                      placeholder="http://127.0.0.1:7890"
                    />
                  </label>

                  {steps ? (
                    <div className="jf-steps">
                      {steps.map((step) => (
                        <div key={step.name} className={step.ok ? "jf-step jf-step-ok" : "jf-step jf-step-bad"}>
                          <span className="jf-step-name">{step.name}</span>
                          <span className="jf-step-detail">{step.detail}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {confirmDelete ? (
                    <div className="jf-form-actions jf-form-actions-confirm">
                      <span className="jf-delete-warning">删除这条连接？保存的 API Key 也会一起删掉，不能恢复。</span>
                      <button className="jf-ghost" type="button" onClick={() => setConfirmDelete(false)}>
                        取消
                      </button>
                      <button className="jf-danger jf-danger-solid" type="button" onClick={() => void remove()} disabled={busy}>
                        确认删除
                      </button>
                    </div>
                  ) : (
                    <div className="jf-form-actions">
                      <button className="jf-primary" type="button" onClick={save} disabled={busy}>
                        保存
                      </button>
                      <button className="jf-ghost" type="button" onClick={test} disabled={busy || !selected}>
                        测试连接
                      </button>
                      <button
                        className="jf-ghost"
                        type="button"
                        disabled={!selected}
                        onClick={() => selected && void setActive(selected).then(async () => {
                          onChanged(await loadStore());
                          notify({ text: "已设为当前连接", kind: "ok" });
                        })}
                      >
                        设为当前
                      </button>
                      <button className="jf-danger" type="button" onClick={() => setConfirmDelete(true)} disabled={!selected}>
                        删除
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            {tab === "appearance" ? (
              <div className="jf-theme-picker">
                <p className="jf-theme-title">写作时的光线</p>
                <p className="jf-theme-sub">暖色模式偏纸页与晨光；夜航模式适合暗环境。切换只影响界面，不会改动文稿。</p>
                <div className="jf-theme-grid">
                  {([
                    ["warm", "晨光纸页", "暖白纸面 · 底部浅蓝", "适合白天和长时间写作，字迹更柔和。"],
                    ["night", "夜航", "深冷底色 · 蓝青微光", "适合低亮环境，保留一点橙色暖光。"],
                  ] as const).map(([key, name, short, desc]) => (
                    <button
                      key={key}
                      type="button"
                      className={theme === key ? "jf-theme-card jf-theme-card-on" : "jf-theme-card"}
                      onClick={() => onThemeChange(key)}
                    >
                      <span className={`jf-theme-preview jf-theme-preview-${key}`}>
                        <span className="jf-theme-preview-paper" />
                      </span>
                      <span className="jf-theme-card-head">
                        <strong>{name}</strong>
                        {theme === key ? <em>当前</em> : null}
                      </span>
                      <span className="jf-theme-card-short">{short}</span>
                      <span className="jf-theme-card-desc">{desc}</span>
                    </button>
                  ))}
                </div>
                <p className="jf-theme-hint">也可以点顶栏右上角的太阳 / 月亮随时切换。</p>
              </div>
            ) : null}

            {tab === "about" ? (
              <div className="jf-about">
                <p className="jf-about-name">笺帆 / Verse Wind</p>
                <span>本地 AI 写作工具。文字只留在你的电脑里，不经过云端。</span>
                <span className="jf-about-fine">基于 Textus（MIT）与 Writing Agent 的方法。</span>
                <span className="jf-about-fine">灵感里 Ctrl + Enter 起稿；创作里 Ctrl + S 保存。</span>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 小件 */

function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  return (
    <div className="jf-switch" role="tablist">
      <span className={`jf-switch-thumb jf-switch-thumb-${mode}`} />
      <button
        type="button"
        role="tab"
        aria-selected={mode === "inspire"}
        className={mode === "inspire" ? "jf-switch-btn jf-switch-btn-on" : "jf-switch-btn"}
        onClick={() => onChange("inspire")}
      >
        <span>灵感</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === "studio"}
        className={mode === "studio" ? "jf-switch-btn jf-switch-btn-on" : "jf-switch-btn"}
        onClick={() => onChange("studio")}
      >
        <span>创作</span>
      </button>
    </div>
  );
}





