import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  complete,
  createTextFile,
  creativeDir,
  deleteConnection,
  hasKey,
  listDocs,
  listModels,
  loadStore,
  pickFolder,
  pickNewTextPath,
  pickTextFile,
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
import { countWords, rewriteChatMessages, selectionMessages, toPlainText, type EditAction } from "./inspire";
import {
  GlyphClose,
  GlyphFolder,
  GlyphPalette,
  GlyphPlus,
  GlyphPen,
  GlyphSliders,
  InkPage,
} from "./glyphs";

type Mode = "inspire" | "studio";
type Theme = "night" | "star" | "ink";
type SettingsTab = "connections" | "appearance" | "about";
type EditorFont = "serif" | "sans" | "mono";
type Toast = { text: string; kind: "ok" | "error" };
type StudioDoc = { title: string; text: string; nonce: number; path?: string; fresh?: boolean };
type StudioSelection = { text: string; start: number; end: number };
type ChatScope = "selection" | "full";

const CHAT_MIN_WIDTH = 280;
const CHAT_DEFAULT_WIDTH = 320;
const CHAT_MAX_WIDTH = 520;

/** 右侧对话栏最大宽度：给正文留出至少约 424px 的编辑宽度。 */
function chatMaxWidth() {
  const viewport = typeof window === "undefined" ? 1440 : window.innerWidth;
  return Math.min(CHAT_MAX_WIDTH, Math.max(CHAT_MIN_WIDTH, viewport - 236 - 544));
}

function clampChatWidth(value: number) {
  return Math.min(chatMaxWidth(), Math.max(CHAT_MIN_WIDTH, Math.round(value)));
}

const EDITOR_FONT_STACKS: Record<EditorFont, string> = {
  serif: 'Georgia, "Source Han Serif SC", "Songti SC", "STSong", "SimSun", serif',
  sans: '"Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  mono: '"Cascadia Mono", Consolas, "SFMono-Regular", "Microsoft YaHei UI", monospace',
};
const EDITOR_FONT_LABELS: Record<EditorFont, string> = {
  serif: "宋体",
  sans: "黑体",
  mono: "等宽",
};
const DEFAULT_EDITOR_SIZE = 16;
const DEFAULT_EDITOR_LEADING = 1.9;

/** 正文排版偏好存 localStorage，不碰文稿；风格库只给提示，不读取正文。 */
const STYLE_PROMPTS = [
  {
    title: "短句留白",
    text: "写得短一点：多用短句，少用形容词，删掉解释性的句子。",
  },
  {
    title: "口语自然",
    text: "像说话一样写：少用书面词，句子放松一点，别端着。",
  },
  {
    title: "古典雅致",
    text: "用一点古文的节奏：句子短，少虚词，意象干净，不要堆辞藻。",
  },
  {
    title: "冷峻克制",
    text: "语气冷一点：不抒情，不解释，只写动作和事实。",
  },
  {
    title: "感官细写",
    text: "多写看得见、听得见、摸得到的东西，少写判断和总结。",
  },
  {
    title: "轻一点",
    text: "别写太满：留白，允许一句话只说一半，让读者自己接。",
  },
] as const;
type StudioRewrite = {
  result: string;
  scope: ChatScope;
  start: number;
  end: number;
  original: string;
};
type StudioHandle = {
  getText: () => string;
  applyRewrite: (input: StudioRewrite) => boolean;
  clearSelection: () => void;
};
type StudioChatTurn = {
  id: number;
  instruction: string;
  scope: ChatScope;
  excerpt: string;
  target: { start: number; end: number; original: string };
  phase: "running" | "ready" | "error";
  result?: string;
  error?: string;
  applied?: boolean;
};

export function App() {
  const [mode, setMode] = useState<Mode>("inspire");
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem("jianfan.theme");
      if (saved === "star" || saved === "ink" || saved === "night") return saved;
      return saved === "warm" ? "ink" : "night";
    } catch {
      return "night";
    }
  });
  const [store, setStore] = useState<StoreView>({
    connections: [],
    activeId: "",
    promptTokens: 0,
    completionTokens: 0,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("connections");
  const [styleLibraryOpen, setStyleLibraryOpen] = useState(false);
  const [editorFont, setEditorFont] = useState<EditorFont>(() => {
    try {
      const saved = localStorage.getItem("jianfan.editorFont");
      return saved === "sans" || saved === "mono" ? saved : "serif";
    } catch {
      return "serif";
    }
  });
  const [editorSize, setEditorSize] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("jianfan.editorSize"));
      if (Number.isFinite(saved) && saved >= 13 && saved <= 24) return Math.round(saved);
    } catch {
      /* 存不了偏好也不影响写作 */
    }
    return DEFAULT_EDITOR_SIZE;
  });
  const [editorLeading, setEditorLeading] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("jianfan.editorLeading"));
      if (Number.isFinite(saved) && saved >= 1.4 && saved <= 2.3) return saved;
    } catch {
      /* 存不了偏好也不影响写作 */
    }
    return DEFAULT_EDITOR_LEADING;
  });
  const [typeHud, setTypeHud] = useState(false);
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
  const [studioSelection, setStudioSelection] = useState<StudioSelection | null>(null);
  const [studioText, setStudioText] = useState("");
  const [chatTurns, setChatTurns] = useState<StudioChatTurn[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatWidth, setChatWidth] = useState(() => {
    try {
      const stored = Number(localStorage.getItem("jianfan.chatWidth"));
      if (Number.isFinite(stored) && stored > 0) return clampChatWidth(stored);
    } catch {
      /* 存不了偏好也不影响写作 */
    }
    return CHAT_DEFAULT_WIDTH;
  });
  const [chatResizing, setChatResizing] = useState(false);
  const studioRef = useRef<StudioHandle>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const chatThreadRef = useRef<HTMLDivElement>(null);
  const chatResizeRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const chatSeq = useRef(0);
  const editorSizeRef = useRef(editorSize);

  useEffect(() => {
    editorSizeRef.current = editorSize;
  }, [editorSize]);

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
    try {
      localStorage.setItem("jianfan.chatWidth", String(chatWidth));
    } catch {
      /* 存不了偏好也不影响写作 */
    }
  }, [chatWidth]);

  useEffect(() => {
    try {
      localStorage.setItem("jianfan.editorFont", editorFont);
      localStorage.setItem("jianfan.editorSize", String(editorSize));
      localStorage.setItem("jianfan.editorLeading", String(editorLeading));
    } catch {
      /* 存不了偏好也不影响写作 */
    }
  }, [editorFont, editorSize, editorLeading]);

  useEffect(() => {
    if (!typeHud) return;
    const timer = setTimeout(() => setTypeHud(false), 1300);
    return () => clearTimeout(timer);
  }, [typeHud, editorSize]);

  useEffect(() => {
    if (mode !== "studio" || settingsOpen) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const direction = event.deltaY < 0 ? 1 : -1;
      const next = Math.min(24, Math.max(13, editorSizeRef.current + direction));
      if (next === editorSizeRef.current) return;
      editorSizeRef.current = next;
      setEditorSize(next);
      setTypeHud(true);
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, [mode, settingsOpen]);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth <= 1180) return;
      setChatWidth((value) => clampChatWidth(value));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!chatResizing) return;
    const stop = () => {
      chatResizeRef.current = null;
      setChatResizing(false);
      document.body.classList.remove("jf-col-resizing");
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("blur", stop);
    };
  }, [chatResizing]);

  useEffect(() => {
    return () => document.body.classList.remove("jf-col-resizing");
  }, []);

  useEffect(() => {
    chatSeq.current += 1;
    setStudioSelection(null);
    setStudioText(studioDoc?.text ?? "");
    setChatTurns([]);
    setChatInput("");
    setChatBusy(false);
  }, [studioDoc?.nonce]);

  useEffect(() => {
    const thread = chatThreadRef.current;
    if (!thread) return;
    thread.scrollTop = thread.scrollHeight;
  }, [chatTurns.length, chatBusy]);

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
    if (mode === "studio") {
      void newStudioFile();
      return;
    }
    guarded("新建会丢掉当前的问答与大纲。", () => {
      setNewSession((value) => value + 1);
      setOpenedDoc(null);
      setMode("inspire");
    });
  };

  /** 创作模式的新建：先选保存位置，再建一个空的 txt，而不是跳回灵感模式。 */
  const newStudioFile = async () => {
    try {
      const dir = await creativeDir();
      const now = new Date();
      const pad = (value: number) => String(value).padStart(2, "0");
      const defaultName = `未命名文稿 ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}.txt`;
      const path = await pickNewTextPath(defaultName, dir);
      if (!path) return;
      await createTextFile(path);
      const title = path.split(/[\\/]/).pop() || "未命名文稿.txt";
      setStudioDoc({ title, text: "", nonce: Date.now(), path, fresh: true });
      setToast({ text: `新建文稿：${title}`, kind: "ok" });
      refreshDocs();
    } catch (error) {
      const message = String(error);
      setToast({
        text: message.includes("exists") || message.includes("已存在") ? "这个文件已经存在，换一个名字再建。" : `新建不了：${message}`,
        kind: "error",
      });
    }
  };

  /** 创作模式也能直接打开电脑里的 txt / md，不局限在创作目录。 */
  const openLocalText = async () => {
    try {
      const path = await pickTextFile();
      if (!path) return;
      const text = await readDoc(path);
      const title = path.split(/[\\/]/).pop() || "未命名文稿";
      setStudioDoc({ title, text, nonce: Date.now(), path });
      setToast({ text: `已打开：${title}`, kind: "ok" });
    } catch (error) {
      setToast({ text: `打不开：${String(error)}`, kind: "error" });
    }
  };

  const openSettings = (tab: SettingsTab = "connections") => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  const focusChat = (prefill?: string) => {
    if (prefill !== undefined) setChatInput(prefill);
    requestAnimationFrame(() => chatInputRef.current?.focus());
  };

  const pickStylePrompt = (text: string) => {
    setStyleLibraryOpen(false);
    setChatInput(text);
    setToast({ text: "风格提示已放进改写框，可以接着改。", kind: "ok" });
    requestAnimationFrame(() => focusChat(text));
  };

  const beginChatResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.focus();
    handle.setPointerCapture(event.pointerId);
    chatResizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: chatWidth,
    };
    setChatResizing(true);
    document.body.classList.add("jf-col-resizing");
  };

  const moveChatResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = chatResizeRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    setChatWidth(clampChatWidth(current.startWidth + current.startX - event.clientX));
  };

  const stopChatResize = (event?: ReactPointerEvent<HTMLDivElement>) => {
    const current = chatResizeRef.current;
    if (event && current && event.pointerId !== current.pointerId) return;
    chatResizeRef.current = null;
    setChatResizing(false);
    document.body.classList.remove("jf-col-resizing");
    if (event) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        /* 指针已经释放 */
      }
    }
  };

  const resizeChatByKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 48 : 24;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setChatWidth((value) => clampChatWidth(value + step));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setChatWidth((value) => clampChatWidth(value - step));
    } else if (event.key === "Home") {
      event.preventDefault();
      setChatWidth(clampChatWidth(CHAT_DEFAULT_WIDTH));
    } else if (event.key === "End") {
      event.preventDefault();
      setChatWidth(chatMaxWidth());
    }
  };

  const clearStudioSelection = () => {
    setStudioSelection(null);
    studioRef.current?.clearSelection();
  };

  const sendStudioChat = async () => {
    if (!studioDoc) return;
    if (!active) {
      openSettings("connections");
      return;
    }
    const instruction = chatInput.trim();
    if (!instruction) {
      focusChat();
      return;
    }
    const liveText = studioRef.current?.getText() ?? studioText;
    if (!liveText.trim()) {
      setToast({ text: "稿子还是空的，先在编辑区写几句。", kind: "error" });
      return;
    }
    let selection = studioSelection;
    if (selection && liveText.slice(selection.start, selection.end) !== selection.text) {
      selection = null;
      setStudioSelection(null);
    }
    const scope: ChatScope = selection ? "selection" : "full";
    const target = selection
      ? { start: selection.start, end: selection.end, original: selection.text }
      : { start: 0, end: liveText.length, original: liveText };
    const id = ++chatSeq.current;
    const turn: StudioChatTurn = {
      id,
      instruction,
      scope,
      excerpt: selection ? selection.text : `全文 ${countWords(liveText)} 字`,
      target,
      phase: "running",
    };
    setChatTurns((turns) => [...turns, turn]);
    setChatInput("");
    setChatBusy(true);
    try {
      const out = await complete(
        active.id,
        rewriteChatMessages({
          title: studioDoc.title,
          instruction,
          ...(selection ? { selected: selection.text } : { fullText: liveText }),
        }),
        selection
          ? Math.max(1800, countWords(selection.text) * 3)
          : Math.min(8000, Math.max(2400, countWords(liveText) * 2 + 400)),
      );
      if (id !== chatSeq.current) return;
      const clean = out.text.trim().replace(/^"""|"""$/g, "").trim();
      if (!clean) throw new Error("模型没有返回内容");
      setChatTurns((turns) =>
        turns.map((item) => (item.id === id ? { ...item, phase: "ready", result: clean } : item)),
      );
    } catch (error) {
      if (id !== chatSeq.current) return;
      setChatTurns((turns) =>
        turns.map((item) =>
          item.id === id
            ? {
                ...item,
                phase: "error",
                error: error instanceof Error ? error.message : String(error),
              }
            : item,
        ),
      );
      setChatInput((value) => value || instruction);
    } finally {
      if (id === chatSeq.current) setChatBusy(false);
    }
  };

  const applyStudioChat = (turn: StudioChatTurn) => {
    if (!turn.result || turn.applied) return;
    const applied = studioRef.current?.applyRewrite({
      result: turn.result,
      scope: turn.scope,
      start: turn.target.start,
      end: turn.target.end,
      original: turn.target.original,
    });
    if (!applied) {
      setToast({ text: "原文已经改动，请重新选中要改的部分再试。", kind: "error" });
      return;
    }
    setChatTurns((turns) =>
      turns.map((item) => (item.id === turn.id ? { ...item, applied: true } : item)),
    );
    setToast({
      text: turn.scope === "selection" ? "已替换选中的段落，可以撤销一次。" : "已替换全文，可以撤销一次。",
      kind: "ok",
    });
  };

  const dateOf = (seconds: number) =>
    seconds > 0
      ? new Date(seconds * 1000).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" })
      : "";

  const workspaceName = workspace ? workspace.split(/[\\/]/).filter(Boolean).pop() : "";
  const studioWords = countWords(studioText);

  return (
    <div
      className="jf-app"
      style={
        {
          "--jf-chat-width": `${chatWidth}px`,
          "--jf-editor-size": `${editorSize}px`,
          "--jf-editor-leading": String(editorLeading),
          "--jf-editor-font": EDITOR_FONT_STACKS[editorFont],
        } as CSSProperties
      }
    >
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
            onClick={() => openSettings("connections")}
            title={active ? `${active.name} · ${active.model}` : "未配置连接"}
          >
            <span className={`jf-dot ${active ? "jf-dot-on" : ""}`} />
            <span className="jf-status-text">{active ? active.model : "未连接"}</span>
          </button>
          <button
            className="jf-icon-btn jf-theme-entry"
            type="button"
            onClick={() => openSettings("appearance")}
            title="主题与正文排版"
          >
            <GlyphPalette size={17} />
          </button>
          <button className="jf-icon-btn" type="button" onClick={() => openSettings("connections")} title="设置">
            <GlyphSliders size={20} />
          </button>
        </div>
      </header>

      <div
        className={`jf-body jf-body-${mode}${mode === "studio" && !studioDoc ? " jf-body-studio-empty" : ""}`}
      >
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
                      : "新建文稿（先选保存位置）"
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
                  mode === "studio"
                    ? "打开电脑里的 txt / md"
                    : mode === "inspire" && writing
                      ? "正在写作，先停止再切换工作区"
                      : mode === "inspire" && softGuard
                        ? "当前问答或大纲还没落定，切换工作区会先确认"
                        : workspace
                          ? `工作区：${workspace}`
                          : "选择工作区"
                }
                disabled={mode === "inspire" && writing}
                onClick={() => {
                  if (mode === "studio") {
                    void openLocalText();
                  } else {
                    void chooseWorkspace();
                  }
                }}
              >
                <GlyphFolder size={16} />
              </button>
            </div>
          </div>
          <div className="jf-side-list">
            {docs.length === 0 ? (
              <p className="jf-side-empty">
                {mode === "studio" ? "还没有稿子。点 + 新建，或文件夹图标打开电脑里的 txt。" : "写下第一篇，文稿会出现在这里。"}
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

        <div className={`jf-inspire-shell jf-mode-root${mode === "inspire" ? "" : " jf-mode-hidden"}`}>
          <InspireMode
            conn={active}
            workspace={workspace}
            styleText=""
            openedDoc={openedDoc}
            newSession={newSession}
            onNeedConnection={() => openSettings("connections")}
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

        <main className={`jf-main jf-mode-root${mode === "studio" ? "" : " jf-mode-hidden"}`}>
              <div className="jf-pane" key="studio">
                <StudioPane
                  ref={studioRef}
                  doc={studioDoc}
                  conn={active}
                  onNeedConnection={() => openSettings("connections")}
                  onSelectionChange={setStudioSelection}
                  onTextChange={setStudioText}
                  onOpenChat={() => focusChat()}
                  onOpenStyles={() => setStyleLibraryOpen(true)}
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
          <aside className="jf-right jf-chat-aside">
            <div
              className={`jf-chat-resizer${chatResizing ? " jf-chat-resizer-on" : ""}`}
              role="separator"
              aria-orientation="vertical"
              aria-label="调整改写对话宽度"
              aria-valuemin={CHAT_MIN_WIDTH}
              aria-valuemax={chatMaxWidth()}
              aria-valuenow={chatWidth}
              tabIndex={0}
              title="拖动调整宽度，双击恢复默认"
              onPointerDown={beginChatResize}
              onPointerMove={moveChatResize}
              onPointerUp={stopChatResize}
              onPointerCancel={stopChatResize}
              onLostPointerCapture={() => stopChatResize()}
              onDoubleClick={() => setChatWidth(clampChatWidth(CHAT_DEFAULT_WIDTH))}
              onKeyDown={resizeChatByKey}
            />
            <div className="jf-chat">
              <div className="jf-chat-head">
                <div>
                  <span className="jf-chat-kicker">改写对话</span>
                  <h2 className="jf-chat-title">和笺帆说说</h2>
                </div>
                <span className="jf-chat-model">{active ? active.model : "未连接"}</span>
              </div>

              <div className="jf-chat-scope">
                <div className="jf-chat-scope-main">
                  <span className="jf-chat-scope-label">改哪里</span>
                  <span className="jf-chat-scope-title">
                    {studioSelection ? `选中 ${countWords(studioSelection.text)} 字` : `全文 ${studioWords} 字`}
                  </span>
                  {studioSelection ? (
                    <span className="jf-chat-scope-preview">
                      {studioSelection.text.replace(/\s+/g, " ").trim().slice(0, 58)}
                      {studioSelection.text.replace(/\s+/g, " ").trim().length > 58 ? "…" : ""}
                    </span>
                  ) : (
                    <span className="jf-chat-scope-hint">没有选中段落时，默认改全文。</span>
                  )}
                </div>
                {studioSelection ? (
                  <button className="jf-chat-scope-action" type="button" onClick={clearStudioSelection}>
                    改用全文
                  </button>
                ) : null}
              </div>

              {studioSelection ? (
                <div className="jf-chat-quick">
                  {[
                    ["扩写", "把选中的这段扩写，保持原意和语气，写得更具体。"],
                    ["缩写", "把选中的这段缩写，保留关键信息，删掉重复和空话。"],
                    ["润色", "润色选中的这段，不改变意思，只让句子更顺。"],
                    ["重写", "重写选中的这段，意思保留，换一种句式和用词。"],
                  ].map(([label, prompt]) => (
                    <button key={label} type="button" onClick={() => focusChat(prompt)}>
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="jf-chat-thread" ref={chatThreadRef}>
                {chatTurns.length === 0 ? (
                  <div className="jf-chat-empty">
                    <span className="jf-chat-empty-mark" aria-hidden="true">
                      笺
                    </span>
                    <p>{studioSelection ? "这段已经带进来了。" : "先从全文开始，也可以选中一段再改。"}</p>
                    <span>
                      {studioSelection
                        ? "想扩写、缩写，还是换一种说法？直接在下面说。"
                        : "在编辑区选中一段，它会自动出现在这里；不选就改全文。"}
                    </span>
                  </div>
                ) : (
                  chatTurns.map((turn) => (
                    <div className="jf-chat-turn" key={turn.id}>
                      <div className="jf-chat-user">
                        <span className="jf-chat-label">
                          你 · {turn.scope === "selection" ? `选中 ${countWords(turn.target.original)} 字` : `全文 ${countWords(turn.target.original)} 字`}
                        </span>
                        <p className="jf-chat-prompt">{turn.instruction}</p>
                        {turn.scope === "selection" ? (
                          <p className="jf-chat-context">{turn.excerpt}</p>
                        ) : null}
                      </div>
                      <div className={`jf-chat-ai jf-chat-ai-${turn.phase}`}>
                        <span className="jf-chat-label">笺帆</span>
                        {turn.phase === "running" ? (
                          <div className="jf-chat-running">
                            <span className="jf-ai-dots" />
                            {turn.scope === "selection" ? "正在改这一段…" : "正在改全文…"}
                          </div>
                        ) : turn.phase === "error" ? (
                          <p className="jf-chat-error">{turn.error}</p>
                        ) : (
                          <>
                            <div className="jf-chat-result">{turn.result}</div>
                            <div className="jf-chat-turn-foot">
                              <span>{countWords(turn.result ?? "")} 字</span>
                              <button
                                className="jf-chat-apply"
                                type="button"
                                disabled={turn.applied}
                                onClick={() => applyStudioChat(turn)}
                              >
                                {turn.applied
                                  ? "已替换"
                                  : turn.scope === "selection"
                                    ? "替换选中"
                                    : "替换全文"}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="jf-chat-compose">
                <textarea
                  ref={chatInputRef}
                  className="jf-chat-input"
                  rows={3}
                  value={chatInput}
                  placeholder={
                    studioSelection
                      ? "想怎么改这一段？比如：再克制一点，少用形容词。"
                      : "想怎么改全文？比如：结尾收慢一点，不要总结。"
                  }
                  onChange={(event) => setChatInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void sendStudioChat();
                    }
                  }}
                />
                <div className="jf-chat-compose-foot">
                  <span>{studioSelection ? "只改选中段落" : "默认改全文"}</span>
                  <button
                    className="jf-primary jf-chat-send"
                    type="button"
                    disabled={chatBusy || !chatInput.trim()}
                    onClick={() => void sendStudioChat()}
                  >
                    {chatBusy ? "改稿中…" : "发送"}
                  </button>
                </div>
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
          initialTab={settingsTab}
          editorFont={editorFont}
          editorSize={editorSize}
          editorLeading={editorLeading}
          onEditorFontChange={setEditorFont}
          onEditorSizeChange={setEditorSize}
          onEditorLeadingChange={setEditorLeading}
          onThemeChange={setTheme}
          onClose={() => setSettingsOpen(false)}
          onChanged={(next) => {
            setStore(next);
          }}
          notify={setToast}
        />
      ) : null}

      {styleLibraryOpen ? (
        <StyleLibraryDialog onPick={pickStylePrompt} onClose={() => setStyleLibraryOpen(false)} />
      ) : null}

      {mode === "studio" && typeHud ? (
        <div className="jf-type-hud" aria-live="polite">
          正文 {editorSize}px · 行距 {editorLeading.toFixed(1)}
        </div>
      ) : null}

      {toast ? <div className={`jf-toast jf-toast-${toast.kind}`}>{toast.text}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ 创作 */

type StudioPaneProps = {
  doc: StudioDoc | null;
  conn: Connection | null;
  onNeedConnection: () => void;
  onSaved: (path: string, nonce: number) => void;
  onSelectionChange: (selection: StudioSelection | null) => void;
  onTextChange: (text: string) => void;
  onOpenChat: () => void;
  onOpenStyles: () => void;
  onGoInspire: () => void;
};

const StudioPane = forwardRef<StudioHandle, StudioPaneProps>(function StudioPane(
  {
    doc,
    conn,
    onNeedConnection,
    onSaved,
    onSelectionChange,
    onTextChange,
    onOpenChat,
    onOpenStyles,
    onGoInspire,
  },
  ref,
) {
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
  const [undo, setUndo] = useState<{
    text: string;
    start: number;
    end: number;
    label: string;
    full?: boolean;
  } | null>(null);
  const versionRef = useRef(0);
  const docNonceRef = useRef(0);

  useImperativeHandle(ref, () => ({
    getText: () => latest.current,
    clearSelection: () => {
      setBar(null);
      const area = areaRef.current;
      if (area) area.setSelectionRange(area.selectionEnd, area.selectionEnd);
    },
    applyRewrite: (input) => {
      const before = latest.current;
      if (input.scope === "full") {
        if (before !== input.original) return false;
      } else if (
        input.start < 0 ||
        input.end > before.length ||
        before.slice(input.start, input.end) !== input.original
      ) {
        return false;
      }
      if (!input.result.trim()) return false;
      const next =
        input.scope === "full"
          ? input.result
          : before.slice(0, input.start) + input.result + before.slice(input.end);
      if (next === before) return true;
      const keep = input.scope === "full" ? 0 : (areaRef.current?.scrollTop ?? viewRef.current);
      const spot =
        input.scope === "full"
          ? { start: 0, end: 0 }
          : { start: input.start, end: input.start + input.result.length };
      setUndo({
        text: before,
        start: input.scope === "full" ? 0 : input.start,
        end: input.scope === "full" ? before.length : input.end,
        label: "改写",
        full: input.scope === "full",
      });
      latest.current = next;
      versionRef.current += 1;
      seq.current += 1;
      setText(next);
      setStatus("dirty");
      setBar(null);
      setJob(null);
      if (input.scope === "selection") {
        onSelectionChange({
          text: input.result,
          start: input.start,
          end: input.start + input.result.length,
        });
      } else {
        onSelectionChange(null);
      }
      onTextChange(next);
      requestAnimationFrame(() => {
        const area = areaRef.current;
        if (!area) return;
        area.focus();
        area.setSelectionRange(spot.start, spot.end);
        area.scrollTop = keep;
      });
      return true;
    },
  }));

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
    onSelectionChange(null);
    onTextChange(doc.text);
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
      onSelectionChange(null);
      return;
    }
    const selectedText = area.value.slice(start, end);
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
    onSelectionChange({ text: selectedText, start, end });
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
    onSelectionChange(null);
    onTextChange(next);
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
    onSelectionChange(null);
    onTextChange(undo.text);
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
        <span className="jf-studio-frame" aria-hidden="true">
          <span className="jf-studio-frame-corner jf-studio-frame-corner-tl">✦</span>
          <span className="jf-studio-frame-corner jf-studio-frame-corner-tr">✦</span>
          <span className="jf-studio-frame-corner jf-studio-frame-corner-br">✦</span>
          <span className="jf-studio-frame-corner jf-studio-frame-corner-bl">✦</span>
        </span>
        <div className="jf-studio-empty-art" aria-hidden="true">
          <span className="jf-studio-empty-cap jf-studio-empty-cap-star">VINCENT · 1889</span>
          <span className="jf-studio-empty-cap jf-studio-empty-cap-ink">
            <span className="jf-editor-art-seal">诗</span>
            <span className="jf-editor-art-vertical">李白行吟</span>
          </span>
        </div>
        <div className="jf-studio-card">
          <div className="jf-studio-art" aria-hidden="true">
            <InkPage width={176} />
          </div>
          <span className="jf-studio-eyebrow">本地文稿 · 待落笔</span>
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
          <button className="jf-ghost jf-styles-btn" type="button" onClick={onOpenStyles} title="风格提示库">
            <GlyphPen size={13} />
            风格库
          </button>
          <button className="jf-ghost" type="button" onClick={() => void save()}>
            保存
          </button>
        </div>
      </div>
      <div className="jf-editor-body">
        <div className="jf-editor-art" aria-hidden="true">
          <span className="jf-editor-art-caption jf-editor-art-caption-star">VINCENT · 1889</span>
          <span className="jf-editor-art-caption jf-editor-art-caption-ink">
            <span className="jf-editor-art-seal">诗</span>
            <span className="jf-editor-art-vertical">李白行吟</span>
          </span>
        </div>
        <span className="jf-editor-frame" aria-hidden="true">
          <span className="jf-editor-frame-corner jf-editor-frame-corner-tl">✦</span>
          <span className="jf-editor-frame-corner jf-editor-frame-corner-tr">✦</span>
          <span className="jf-editor-frame-corner jf-editor-frame-corner-bl">✦</span>
          <span className="jf-editor-frame-corner jf-editor-frame-corner-br">✦</span>
        </span>
        <textarea
        ref={areaRef}
        className="jf-editor-area"
        value={text}
        spellCheck={false}
        onChange={(event) => {
          const next = event.target.value;
          latest.current = next;
          versionRef.current += 1;
          setText(next);
          setStatus("dirty");
          setUndo(null);
          setBar(null);
          onSelectionChange(null);
          onTextChange(next);
        }}
        onMouseDown={() => {
          setBar(null);
          onSelectionChange(null);
        }}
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
            onSelectionChange(null);
          }
        }}
      />
      </div>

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
              <button
                type="button"
                onClick={() => {
                  if (window.matchMedia("(max-width: 1180px)").matches) {
                    setBar({ ...bar, custom: true });
                    return;
                  }
                  setBar(null);
                  onOpenChat();
                }}
              >
                自定义
              </button>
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
          <span>{undo.full ? "已改写全文" : `已${undo.label}这一段`}</span>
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
});

function actionName(action: EditAction): string {
  return { expand: "扩写", shorten: "缩写", polish: "润色", rewrite: "重写", custom: "改写" }[action];
}

/* ------------------------------------------------------------------ 设置 */

function SettingsDialog(props: {
  store: StoreView;
  theme: Theme;
  initialTab: SettingsTab;
  editorFont: EditorFont;
  editorSize: number;
  editorLeading: number;
  onEditorFontChange: (font: EditorFont) => void;
  onEditorSizeChange: (size: number) => void;
  onEditorLeadingChange: (leading: number) => void;
  onThemeChange: (theme: Theme) => void;
  onClose: () => void;
  onChanged: (store: StoreView) => void;
  notify: (toast: { text: string; kind: "ok" | "error" }) => void;
}) {
  const {
    store,
    theme,
    initialTab,
    editorFont,
    editorSize,
    editorLeading,
    onEditorFontChange,
    onEditorSizeChange,
    onEditorLeadingChange,
    onThemeChange,
    onClose,
    onChanged,
    notify,
  } = props;
  const [tab, setTab] = useState<SettingsTab>(initialTab);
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
              ["appearance", "主题"],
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
                <p className="jf-theme-title">主题</p>
                <p className="jf-theme-sub">三套主题，切换只影响界面，不会改动文稿。</p>
                <div className="jf-theme-grid">
                  {([
                    ["night", "夜航", "深蓝夜色 · 安静写字", "低亮、克制，适合晚上。"],
                    ["star", "星夜", "星空旋涡 · 金色题签", "灵感页右侧铺开星空，创作页留一幅写意肖像。"],
                    ["ink", "水墨", "宣纸 · 墨迹 · 李白", "宣纸底色，墨迹淡淡，适合古文言与慢写。"],
                  ] as const).map(([key, name, short, desc]) => (
                    <button
                      key={key}
                      type="button"
                      className={theme === key ? "jf-theme-card jf-theme-card-on" : "jf-theme-card"}
                      aria-pressed={theme === key}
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

                <div className="jf-type-panel">
                  <div className="jf-type-head">
                    <p className="jf-theme-title">正文排版</p>
                    <span>只改创作区，不动文稿</span>
                  </div>
                  <div className="jf-type-row">
                    <span className="jf-type-label">字体</span>
                    <div className="jf-type-seg" role="group" aria-label="正文字体">
                      {(["serif", "sans", "mono"] as const).map((font) => (
                        <button
                          key={font}
                          type="button"
                          className={editorFont === font ? "jf-type-seg-btn jf-type-seg-btn-on" : "jf-type-seg-btn"}
                          aria-pressed={editorFont === font}
                          onClick={() => onEditorFontChange(font)}
                        >
                          {EDITOR_FONT_LABELS[font]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="jf-type-row jf-type-row-range">
                    <span className="jf-type-label">字号</span>
                    <input
                      type="range"
                      min={13}
                      max={24}
                      step={1}
                      value={editorSize}
                      onChange={(event) => onEditorSizeChange(Number(event.target.value))}
                    />
                    <span className="jf-type-value">{editorSize}px</span>
                  </label>
                  <label className="jf-type-row jf-type-row-range">
                    <span className="jf-type-label">行距</span>
                    <input
                      type="range"
                      min={1.5}
                      max={2.3}
                      step={0.05}
                      value={editorLeading}
                      onChange={(event) => onEditorLeadingChange(Number(event.target.value))}
                    />
                    <span className="jf-type-value">{editorLeading.toFixed(1)}</span>
                  </label>
                  <div className="jf-type-foot">
                    <span>默认 16px / 1.9。创作区里按 Ctrl + 滚轮，可以快速调大调小。</span>
                    <button
                      className="jf-text-btn"
                      type="button"
                      onClick={() => {
                        onEditorFontChange("serif");
                        onEditorSizeChange(DEFAULT_EDITOR_SIZE);
                        onEditorLeadingChange(DEFAULT_EDITOR_LEADING);
                      }}
                    >
                      恢复默认
                    </button>
                  </div>
                </div>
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

function StyleLibraryDialog(props: { onPick: (text: string) => void; onClose: () => void }) {
  const { onPick, onClose } = props;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="jf-modal-mask jf-style-mask" onMouseDown={onClose}>
      <div className="jf-style-dialog" role="dialog" aria-label="风格库" onMouseDown={(event) => event.stopPropagation()}>
        <div className="jf-style-head">
          <div>
            <p className="jf-style-kicker">STYLE LIBRARY</p>
            <h2>风格库</h2>
            <p>不分析你的文章。挑一条，放进改写框，再改成自己的说法。</p>
          </div>
          <button className="jf-icon-btn" type="button" onClick={onClose} title="关闭">
            <GlyphClose size={17} />
          </button>
        </div>
        <div className="jf-style-grid">
          {STYLE_PROMPTS.map((item, index) => (
            <button key={item.title} className="jf-style-card" type="button" onClick={() => onPick(item.text)}>
              <span className="jf-style-index">{String(index + 1).padStart(2, "0")}</span>
              <span className="jf-style-name">{item.title}</span>
              <span className="jf-style-text">{item.text}</span>
              <span className="jf-style-put">放进改写框 →</span>
            </button>
          ))}
        </div>
        <p className="jf-style-foot">只给提示，不替你决定风格；也不会自动发送。</p>
      </div>
    </div>
  );
}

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





