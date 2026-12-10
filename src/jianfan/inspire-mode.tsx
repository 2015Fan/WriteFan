import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { discardTemp, exportTxt, saveDoc, saveTemp, saveText, type Connection } from "./api";
import {
  DEFAULT_WORDS,
  analyzeTopic,
  askQuestions,
  countWords,
  findFlags,
  inferTargetWords,
  makeOutline,
  sectionsToText,
  textToSections,
  titleFromMarkdown,
  toPlainText,
  writeSection,
  type Analysis,
  type Flag,
  type Question,
  type Section,
} from "./inspire";
import { GlyphCopy, GlyphExport, GlyphPen, GlyphSeal, GlyphSpark } from "./glyphs";
import heroNight from "./assets/hero-night.jpg";
import heroStar from "./assets/theme-star-hero.jpg";
import heroInk from "./assets/theme-ink-figure.jpg";

type Phase = "idle" | "talk" | "analyzing" | "clarify" | "outline" | "drafting" | "done";
type Toast = { text: string; kind: "ok" | "error" };

interface SectionState extends Section {
  text: string;
}

export interface OpenedDoc {
  path: string;
  text: string;
  nonce: number;
}

interface Props {
  conn: Connection | null;
  workspace: string | null;
  styleText: string;
  styleName: string | null;
  onOpenStyles: () => void;
  openedDoc: OpenedDoc | null;
  newSession: number;
  onNeedConnection: () => void;
  onDocsChanged: () => void;
  onSavedPathChange?: (path: string) => void;
  onTransfer: (markdown: string, title: string) => void;
  onCritique: (markdown: string, title: string) => void;
  onWritingChange?: (writing: boolean) => void;
  onDraftGuardChange?: (guarded: boolean) => void;
  notify: (toast: Toast) => void;
}

const MAX_QUESTIONS = 15;

export function InspireMode(props: Props) {
  const { conn, workspace, styleText, styleName, onOpenStyles, openedDoc, newSession, onNeedConnection, onDocsChanged, onSavedPathChange, onTransfer, onCritique, onWritingChange, onDraftGuardChange, notify } =
    props;

  const [phase, setPhase] = useState<Phase>("idle");
  const [input, setInput] = useState("");
  const [topic, setTopic] = useState("");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [qa, setQa] = useState<{ q: string; a: string }[]>([]);
  const [batch, setBatch] = useState<Question[]>([]);
  const [batchAnswers, setBatchAnswers] = useState<string[]>([]);
  const [outlineText, setOutlineText] = useState("");
  const [sections, setSections] = useState<SectionState[]>([]);
  const [draft, setDraft] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const [streaming, setStreaming] = useState(false);
  const [paused, setPaused] = useState(false);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [highlight, setHighlight] = useState("");
  const [savedPath, setSavedPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [opened, setOpened] = useState(false);
  const [partial, setPartial] = useState(false);
  const [flagsOpen, setFlagsOpen] = useState(false);

  const cancelRef = useRef<(() => void) | null>(null);
  const runToken = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const talkRef = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const draftTurnRef = useRef<HTMLDivElement>(null);
  const askTurnRef = useRef<HTMLDivElement>(null);
  const outlineTurnRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const completedRef = useRef(-1);
  const savedPathRef = useRef("");
  const tempPathRef = useRef("");

  const title = useMemo(
    () => analysis?.title?.trim() || topic.trim().slice(0, 30) || "未命名",
    [analysis?.title, topic],
  );
  const words = countWords(toPlainText(draft.replace(/^#\s.*$/m, "")));
  const targetWords = analysis?.targetWords || DEFAULT_WORDS;

  const scrollToEnd = useCallback(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const scrollToTurn = useCallback((node: HTMLElement | null, offset = 18) => {
    const el = scroller.current;
    if (!el || !node) return;
    const delta = node.getBoundingClientRect().top - el.getBoundingClientRect().top;
    el.scrollTop = Math.max(0, el.scrollTop + delta - offset);
  }, []);

  const keepFollowing = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 56;
  }, []);

  useEffect(() => {
    if (opened) {
      const el = scroller.current;
      if (el) el.scrollTop = 0;
      followRef.current = true;
      return;
    }
    if (phase === "clarify") {
      followRef.current = false;
      requestAnimationFrame(() => scrollToTurn(askTurnRef.current));
      return;
    }
    if (phase === "outline") {
      followRef.current = false;
      requestAnimationFrame(() => scrollToTurn(outlineTurnRef.current));
      return;
    }
    if (followRef.current) {
      scrollToEnd();
    }
  }, [scrollToEnd, scrollToTurn, phase, draft.length, batch.length, opened]);

  const resetSession = useCallback(() => {
    runToken.current += 1;
    cancelRef.current?.();
    cancelRef.current = null;
    setPhase("idle");
    setTopic("");
    setAnalysis(null);
    setQa([]);
    setBatch([]);
    setBatchAnswers([]);
    setOutlineText("");
    setSections([]);
    setDraft("");
    setActiveIndex(-1);
    setStreaming(false);
    setPaused(false);
    setFlags([]);
    setHighlight("");
    setSavedPath("");
    savedPathRef.current = "";
    tempPathRef.current = "";
    onSavedPathChange?.("");
    setNote("");
    setBusy(false);
    setInput("");
    setOpened(false);
    setPartial(false);
    setFlagsOpen(false);
    completedRef.current = -1;
    followRef.current = true;
  }, [onSavedPathChange]);

  useEffect(() => {
    if (newSession > 0) resetSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newSession]);

  useEffect(() => {
    onWritingChange?.(streaming || paused);
  }, [streaming, paused, onWritingChange]);

  useEffect(() => {
    onDraftGuardChange?.(phase === "analyzing" || phase === "clarify" || phase === "outline");
  }, [phase, onDraftGuardChange]);

  useEffect(() => {
    if (!openedDoc) return;
    runToken.current += 1;
    cancelRef.current?.();
    cancelRef.current = null;
    const text = openedDoc.text;
    setTopic(titleFromMarkdown(text, "未命名"));
    setDraft(text);
    setSections([]);
    setPhase("done");
    setFlags([]);
    setSavedPath(openedDoc.path);
    savedPathRef.current = openedDoc.path;
    tempPathRef.current = "";
    onSavedPathChange?.(openedDoc.path);
    setOutlineText("");
    setAnalysis(null);
    setQa([]);
    setBatch([]);
    setPaused(false);
    setStreaming(false);
    setNote("");
    setOpened(true);
    setPartial(false);
    setFlagsOpen(false);
    completedRef.current = -1;
    followRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openedDoc?.nonce]);

  useEffect(() => {
    if (!highlight) return;
    const hit = document.querySelector(".jf-flag-hit");
    hit?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlight, draft]);

  const start = async () => {
    const text = input.trim();
    if (!text || busy) return;
    if (!conn) {
      onNeedConnection();
      notify({ text: "先添加一条连接，再开始写", kind: "error" });
      return;
    }
    const fromTalk = phase === "talk";
    const explicitTarget = inferTargetWords(text);
    const target = explicitTarget ?? DEFAULT_WORDS;
    runToken.current += 1;
    setTopic(text);
    setDraft("");
    setSections([]);
    setFlags([]);
    setSavedPath("");
    savedPathRef.current = "";
    tempPathRef.current = "";
    onSavedPathChange?.("");
    setQa([]);
    setBatch([]);
    setBatchAnswers([]);
    setOutlineText("");
    setAnalysis(null);
    setNote("");
    setOpened(false);
    setPartial(false);
    setFlagsOpen(false);
    completedRef.current = -1;
    followRef.current = true;
    setPhase("analyzing");
    setBusy(true);

    let result: Analysis;
    try {
      result = await analyzeTopic(conn.id, text, target);
    } catch (error) {
      setBusy(false);
      setPhase(fromTalk ? "talk" : "idle");
      notify({ text: `没来得及理解：${messageOf(error)}`, kind: "error" });
      return;
    }

    const finalAnalysis = explicitTarget ? { ...result, targetWords: explicitTarget } : result;
    setAnalysis(finalAnalysis);
    setInput("");

    let questions: Question[] = [];
    try {
      const questionCount = target <= 480 ? 1 : target <= 960 ? 2 : 3;
      questions = await askQuestions(conn.id, text, finalAnalysis, [], questionCount);
    } catch (error) {
      notify({ text: `追问没生成，可以直接拟大纲：${messageOf(error)}`, kind: "error" });
    }
    setBatch(questions);
    setBatchAnswers(questions.map(() => ""));
    setPhase("clarify");
    setBusy(false);
  };

  const enterTalk = () => {
    if (busy) return;
    if (!conn) {
      onNeedConnection();
      notify({ text: "先添加一条连接，再开始写", kind: "error" });
      return;
    }
    setPhase("talk");
    requestAnimationFrame(() => talkRef.current?.focus());
  };

  const startOrTalk = () => {
    if (input.trim()) void start();
    else enterTalk();
  };

  const collectAnswers = (extra: { q: string; a: string }[] = []) => {
    const answered = batch
      .map((question, index) => ({ q: question.q, a: (batchAnswers[index] ?? "").trim() || "跳过" }))
      .filter((_, index) => (batchAnswers[index] ?? "").trim() !== "");
    return [...qa, ...answered, ...extra];
  };

  const moreQuestions = async () => {
    if (!conn || !analysis || busy) return;
    if (qa.length + batch.length >= MAX_QUESTIONS) return;
    setBusy(true);
    try {
      const merged = collectAnswers();
      const next = await askQuestions(conn.id, topic, analysis, merged, 2);
      setQa(merged);
      setBatch(next);
      setBatchAnswers(next.map(() => ""));
    } catch (error) {
      notify({ text: `追问失败：${messageOf(error)}`, kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const toOutline = async () => {
    if (!conn || !analysis || busy) return;
    setBusy(true);
    try {
      const merged = collectAnswers();
      const secs = await makeOutline(conn.id, topic, analysis, merged, analysis.targetWords);
      setQa(merged);
      setBatch([]);
      setBatchAnswers([]);
      setSections(secs.map((s) => ({ ...s, text: "" })));
      setOutlineText(sectionsToText(secs));
      setPhase("outline");
    } catch (error) {
      notify({ text: `大纲没拟出来：${messageOf(error)}`, kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const runDraft = async (secs: SectionState[], from = 0, fresh = from === 0) => {
    if (!conn) return;
    const token = ++runToken.current;
    setPhase("drafting");
    setPaused(false);
    setStreaming(true);
    setPartial(false);
    setFlags([]);
    setFlagsOpen(false);
    setNote("");
    followRef.current = true;
    if (fresh) completedRef.current = -1;
    let acc = fresh ? `# ${title}\n\n` : draft;
    if (fresh) setDraft(acc);

    for (let i = from; i < secs.length; i += 1) {
      if (token !== runToken.current) return;
      setActiveIndex(i);
      const existing = secs[i].text ?? "";
      try {
        await writeSection(conn.id, {
          topic,
          analysis: analysis ?? { genre: "", targetWords, assumptions: [], summary: topic },
          outline: outlineText,
          section: secs[i],
          index: i,
          total: secs.length,
          previousTail: acc.slice(-200),
          written: existing,
          style: styleText,
          onCancelReady: (cancel) => {
            cancelRef.current = cancel;
          },
          onDelta: (piece) => {
            if (token !== runToken.current) return;
            acc += piece;
            setDraft(acc);
            setSections((prev) => {
              const next = [...prev];
              if (next[i]) next[i] = { ...next[i], text: next[i].text + piece };
              return next;
            });
          },
        });
      } catch (error) {
        cancelRef.current = null;
        if (token !== runToken.current) return;
        setStreaming(false);
        setPaused(true);
        notify({ text: `这一节卡住了：${messageOf(error)}`, kind: "error" });
        setNote("已暂停，已经写下的都在。可以继续写，或者停下先导出。");
        return;
      }
      cancelRef.current = null;
      if (token !== runToken.current) return;
      completedRef.current = i;
      if (!acc.endsWith("\n\n")) acc += "\n\n";
      setDraft(acc);
      void saveTemp(workspace, title, acc)
        .then((path) => {
          if (path && token === runToken.current) tempPathRef.current = path;
        })
        .catch(() => undefined);
    }

    setStreaming(false);
    setActiveIndex(-1);
    if (token !== runToken.current) return;
    await finish(acc, false);
  };

  const finish = async (finalDraft: string, stopped = false) => {
    const el = scroller.current;
    const nearBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 120 : true;
    setPartial(stopped);
    setStreaming(false);
    setPaused(false);
    followRef.current = false;
    setPhase("done");
    setFlagsOpen(false);
    setNote("");
    if (nearBottom) {
      window.setTimeout(() => scrollToTurn(draftTurnRef.current, 22), 80);
    }
    try {
      const existing = savedPathRef.current;
      const path = existing
        ? await saveText(existing, finalDraft)
        : await saveDoc(workspace, title, finalDraft);
      savedPathRef.current = path;
      setSavedPath(path);
      onSavedPathChange?.(path);
      onDocsChanged();
      const tempPath = tempPathRef.current;
      if (tempPath) {
        tempPathRef.current = "";
        void discardTemp(tempPath).catch(() => undefined);
      }
    } catch (error) {
      notify({ text: `保存失败：${messageOf(error)}`, kind: "error" });
    }
    if (conn) {
      void findFlags(conn.id, finalDraft)
        .then(setFlags)
        .catch(() => undefined);
    }
  };

  const startDraft = () => {
    const secs = textToSections(outlineText);
    if (secs.length === 0) {
      notify({ text: "大纲是空的", kind: "error" });
      return;
    }
    const withText: SectionState[] = secs.map((s, i) => ({ ...s, text: sections[i]?.text ?? "" }));
    setSections(withText);
    void runDraft(withText, 0);
  };

  const pause = () => {
    runToken.current += 1;
    cancelRef.current?.();
    cancelRef.current = null;
    setStreaming(false);
    setPaused(true);
    setNote("已暂停。已经写下的内容都在。");
  };

  const resume = () => {
    const next = completedRef.current + 1;
    followRef.current = true;
    if (next >= sections.length) {
      void finish(draft, false);
      return;
    }
    void runDraft(sections, Math.max(0, next), false);
  };

  const stopAll = () => {
    runToken.current += 1;
    cancelRef.current?.();
    cancelRef.current = null;
    setStreaming(false);
    setPaused(false);
    const body = draft.replace(/^#\s.*$/m, "").trim();
    if (body) {
      void finish(draft, true);
    } else {
      setActiveIndex(-1);
      setPhase("outline");
      setPaused(false);
      setNote("还没写出正文，回到大纲。");
    }
  };

  const exportDoc = async () => {
    if (!draft.trim()) return;
    try {
      const path = await exportTxt(workspace, title, draft);
      notify({ text: `已导出 ${path}`, kind: "ok" });
    } catch (error) {
      notify({ text: `导出失败：${messageOf(error)}`, kind: "error" });
    }
  };

  const copyAll = async () => {
    if (!draft.trim()) return;
    try {
      await navigator.clipboard.writeText(draft);
      notify({ text: "已复制全文", kind: "ok" });
    } catch {
      notify({ text: "复制失败，请手动选中正文", kind: "error" });
    }
  };

  const currentSection = activeIndex >= 0 ? sections[activeIndex] : null;
  const hintedWords = inferTargetWords(input);
  const headLabel = opened ? "文稿" : partial ? "已停下" : streaming ? "正在写" : paused ? "已暂停" : "成稿";
  const countLabel = opened || partial || phase === "done" ? `${words} 字` : `${words}/${targetWords} 字`;
  const fileName = (savedPath.split(/[\\/]/).pop() || savedPath)
    .replace(/^\d{4}-\d{2}-\d{2}\s+/, "")
    .replace(/\.md$/i, "");

  return (
    <main className={`jf-main jf-main-chat${phase === "idle" ? "" : " jf-main-talking"}`}>
      <div className={`jf-hero-art${phase === "idle" ? "" : " jf-hero-art-dim"}`} aria-hidden="true">
        <img className="jf-hero-img jf-hero-img-night" src={heroNight} alt="" draggable={false} />
        <img className="jf-hero-img jf-hero-img-star" src={heroStar} alt="" draggable={false} />
        <img className="jf-hero-img jf-hero-img-ink" src={heroInk} alt="" draggable={false} />
        <img
          className="jf-hero-img jf-hero-img-talk jf-hero-img-talk-night"
          src={heroNight}
          alt=""
          draggable={false}
        />
        <img
          className="jf-hero-img jf-hero-img-talk jf-hero-img-talk-star"
          src={heroStar}
          alt=""
          draggable={false}
        />
        <div className="jf-hero-shade" />
        <div className="jf-hero-art-caption jf-hero-art-caption-star">
          <span className="jf-hero-art-line" />
          <span>STARRY NIGHT · 1889</span>
        </div>
        <div className="jf-hero-art-caption jf-hero-art-caption-ink">
          <span className="jf-hero-art-seal">诗</span>
          <span className="jf-hero-art-vertical">李白行吟</span>
        </div>
      </div>
      <div className="jf-chat" ref={scroller} onScroll={keepFollowing}>
        {phase === "idle" ? (
          <div className="jf-hero">
            <div className="jf-hero-copy">
            <div className="jf-hero-eyebrow">
              <span className="jf-hero-eyebrow-rule" />
              灵感模式 · 一句话起稿
            </div>
            <h1>你想写点什么？</h1>
            <p className="jf-hero-sub">给一个主题、一句想法，或者半篇没写完的稿子。</p>
            <div className="jf-hero-box">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault();
                    startOrTalk();
                  }
                }}
                placeholder="例如：写一篇关于秋天的散文"
                rows={3}
                autoFocus
              />
              <div className="jf-hero-foot">
                <span className="jf-kbd">
                  Ctrl + Enter · {hintedWords ? `约 ${hintedWords} 字` : `长文默认 ${DEFAULT_WORDS} 字`}
                </span>
                <button className="jf-primary" type="button" onClick={startOrTalk} disabled={busy}>
                  开始写
                </button>
              </div>
            </div>
            <div className="jf-examples">
              {["写一篇关于秋天的散文", "写一段产品发布会的开场白", "帮我写一封辞职邮件"].map((text, index) => (
                <button key={text} type="button" className="jf-example" onClick={() => setInput(text)}>
                  <span className="jf-example-index">0{index + 1}</span>
                  {text}
                </button>
              ))}
            </div>
            <button
              className={`jf-hero-style${styleName ? " is-set" : ""}`}
              type="button"
              onClick={onOpenStyles}
              title="风格库：先定这篇的语气"
            >
              <GlyphPen size={12} />
              <span>{styleName ? `本篇语气 · ${styleName}` : "给这篇定个语气"}</span>
              <span className="jf-hero-style-arrow">风格库 →</span>
            </button>
            <p className="jf-hero-note">文稿只留在你的电脑里 · 不经过云端</p>
            </div>
          </div>
        ) : (
          <div className="jf-thread">
            {phase === "talk" ? (
              <div className="jf-talk">
                <div className="jf-talk-head">
                  <div className="jf-avatar">笺</div>
                  <div>
                    <p className="jf-talk-kicker">灵感 · 先聊两句</p>
                    <h2>想写点什么？</h2>
                    <p className="jf-talk-sub">
                      一句话、一个标题，或者半篇没写完的都行。想清楚再落笔，也不迟。
                    </p>
                  </div>
                </div>
                <div className="jf-talk-box">
                  <textarea
                    ref={talkRef}
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                        event.preventDefault();
                        void start();
                      }
                    }}
                    placeholder="例如：写一篇关于秋天的散文"
                    rows={3}
                  />
                  <div className="jf-talk-foot">
                    <span className="jf-kbd">Ctrl + Enter · 直接开始</span>
                    <div className="jf-talk-actions">
                      <button className="jf-ghost" type="button" onClick={() => setPhase("idle")}>
                        回封面
                      </button>
                      <button className="jf-primary" type="button" onClick={() => void start()} disabled={!input.trim() || busy}>
                        开始写
                      </button>
                    </div>
                  </div>
                </div>
                <div className="jf-talk-examples">
                  {["写一篇关于秋天的散文", "写一段产品发布会的开场白", "帮我写一封辞职邮件"].map((text) => (
                    <button
                      key={text}
                      type="button"
                      className="jf-example"
                      onClick={() => {
                        setInput(text);
                        requestAnimationFrame(() => talkRef.current?.focus());
                      }}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {!opened && phase !== "talk" ? (
              <div className="jf-turn jf-turn-user">
                <div className="jf-bubble jf-bubble-user">{topic}</div>
              </div>
            ) : null}

            {analysis ? (
              <div className="jf-turn">
                <div className="jf-avatar">笺</div>
                <div className="jf-bubble">
                  <div className="jf-card-tag">理解</div>
                  <p className="jf-card-main">{analysis.summary}</p>
                  <div className="jf-assume">
                    <span>{analysis.genre}</span>
                    <span>约 {analysis.targetWords} 字</span>
                    {analysis.assumptions.map((item) => (
                      <span key={item}>假设：{item}</span>
                    ))}
                  </div>
                </div>
              </div>
            ) : opened || phase === "talk" ? null : (
              <div className="jf-turn">
                <div className="jf-avatar">笺</div>
                <div className="jf-bubble jf-bubble-quiet">
                  先读一遍题目，想清楚再问。
                </div>
              </div>
            )}

            {qa.length > 0 ? (
              <div className="jf-turn">
                <div className="jf-avatar">笺</div>
                <div className="jf-bubble jf-bubble-quiet">
                  {qa.map((item, index) => (
                    <p key={`${item.q}-${index}`} className="jf-qa-line">
                      <span>{item.q}</span>
                      <b>{item.a || "跳过"}</b>
                    </p>
                  ))}
                </div>
              </div>
            ) : null}

            {phase === "clarify" ? (
              <div className="jf-turn" ref={askTurnRef}>
                <div className="jf-avatar">笺</div>
                <div className="jf-bubble jf-bubble-wide">
                  <div className="jf-ask-head">
                    <span>还有几件事想确认</span>
                    <span className="jf-muted">
                      {batch.length > 0 ? `还剩 ${batch.length} 个问题 · 都可以跳过` : "没有更多问题"}
                    </span>
                  </div>
                  {batch.length === 0 ? (
                    <p className="jf-ask-empty">没有额外要问的了，直接拟大纲，或者再问几个。</p>
                  ) : null}
                  {batch.map((question, index) => (
                    <div className="jf-qcard" key={question.q}>
                      <div className="jf-qcard-q">{question.q}</div>
                      {question.hint ? <div className="jf-qcard-hint">{question.hint}</div> : null}
                      {question.options && question.options.length > 0 ? (
                        <div className="jf-chips">
                          {question.options.map((option) => (
                            <button
                              key={option}
                              type="button"
                              className={batchAnswers[index] === option ? "jf-chip jf-chip-on" : "jf-chip"}
                              onClick={() =>
                                setBatchAnswers((prev) => {
                                  const next = [...prev];
                                  next[index] = next[index] === option ? "" : option;
                                  return next;
                                })
                              }
                            >
                              {option}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <textarea
                        className="jf-qcard-input"
                        rows={2}
                        placeholder="补充一句（可跳过）"
                        value={batchAnswers[index] ?? ""}
                        onChange={(event) =>
                          setBatchAnswers((prev) => {
                            const next = [...prev];
                            next[index] = event.target.value;
                            return next;
                          })
                        }
                      />
                    </div>
                  ))}
                  <div className="jf-actions">
                    <button
                      className="jf-ghost"
                      type="button"
                      onClick={() => void moreQuestions()}
                      disabled={busy || qa.length + batch.length >= MAX_QUESTIONS}
                    >
                      再问几个
                    </button>
                    <button className="jf-primary" type="button" onClick={() => void toOutline()} disabled={busy}>
                      {busy
                        ? "整理中…"
                        : batch.length > 0 && !batchAnswers.some((answer) => answer.trim())
                          ? "跳过，拟大纲"
                          : "拟大纲"}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {phase === "outline" ? (
              <div className="jf-turn" ref={outlineTurnRef}>
                <div className="jf-avatar">笺</div>
                <div className="jf-bubble jf-bubble-wide">
                  <div className="jf-ask-head">
                    <span>大纲</span>
                    <span className="jf-muted">
                      合计 {textToSections(outlineText).reduce((sum, item) => sum + item.words, 0)} 字 · 可直接改
                    </span>
                  </div>
                  <textarea
                    className="jf-outline"
                    value={outlineText}
                    onChange={(event) => setOutlineText(event.target.value)}
                    rows={Math.min(9, Math.max(3, textToSections(outlineText).length + 1))}
                    spellCheck={false}
                  />
                  <div className="jf-actions">
                    <button className="jf-ghost" type="button" onClick={() => void toOutline()} disabled={busy}>
                      重拟一份
                    </button>
                    <button className="jf-primary" type="button" onClick={startDraft}>
                      就按这个写
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {phase === "drafting" || draft ? (
              <div className="jf-turn" ref={draftTurnRef}>
                <div className="jf-avatar">笺</div>
                <div className="jf-bubble jf-bubble-draft">
                  {streaming || paused ? null : (
                    <div className="jf-draft-head">
                      <span>{headLabel}</span>
                      <div className="jf-draft-head-meta">
                        <span className="jf-muted">
                          {countLabel}
                          {currentSection ? ` · 第 ${activeIndex + 1}/${sections.length} 节` : ""}
                        </span>
                      </div>
                    </div>
                  )}
                  <div className="jf-draft">
                    <MarkdownLite text={draft} highlight={highlight} />
                    {streaming ? <span className="jf-caret" /> : null}
                  </div>

                  {streaming || paused ? null : (
                    <div className="jf-actions">
                      {partial && activeIndex >= 0 ? (
                        <button className="jf-primary" type="button" onClick={resume}>
                          继续写
                        </button>
                      ) : null}
                      <button className={partial ? "jf-ghost" : "jf-primary"} type="button" onClick={() => void exportDoc()}>
                        <GlyphExport size={16} />
                        导出文件
                      </button>
                      <button className="jf-ghost" type="button" onClick={() => void copyAll()}>
                        <GlyphCopy size={16} />
                        复制全文
                      </button>
                      <button className="jf-ghost" type="button" onClick={() => onTransfer(draft, title)}>
                        <GlyphPen size={16} />
                        转入创作
                      </button>
                      <button className="jf-ghost" type="button" onClick={() => onCritique(draft, title)}>
                        <GlyphSeal size={16} />
                        请人评一评
                      </button>
                      <button className="jf-ghost" type="button" onClick={resetSession}>
                        <GlyphSpark size={16} />
                        写下一篇
                      </button>
                    </div>
                  )}

                  {note ? <div className="jf-flow-note">{note}</div> : null}
                  {savedPath && phase === "done" ? (
                    <div className="jf-flow-note" title={savedPath}>
                      {opened ? "来自文稿库 · " : "已存到文稿库 · "}
                      {fileName}
                    </div>
                  ) : null}

                  {phase === "done" && flags.length > 0 ? (
                    <div className="jf-flag-box">
                      <button
                        className="jf-flag-summary"
                        type="button"
                        aria-expanded={flagsOpen}
                        onClick={() => setFlagsOpen((value) => !value)}
                      >
                        <span>可核对 {flags.length} 处事实</span>
                        <span className="jf-muted">{flagsOpen ? "收起" : "查看"}</span>
                      </button>
                      {flagsOpen
                        ? flags.map((flag, index) => (
                            <button
                              key={`${flag.quote}-${index}`}
                              type="button"
                              className={highlight === flag.quote ? "jf-flag jf-flag-on" : "jf-flag"}
                              onClick={() => setHighlight(flag.quote)}
                            >
                              <span>{flag.quote}</span>
                              <em>{flag.reason}</em>
                            </button>
                          ))
                        : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {phase === "analyzing" || busy ? (
              <div className="jf-turn">
                <div className="jf-avatar">笺</div>
                <div className="jf-bubble jf-bubble-quiet">
                  <span className="jf-typing" /> 正在想…
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
      {phase === "drafting" && (streaming || paused) ? (
        <div className="jf-runbar" role="status">
          <div className="jf-runbar-copy">
            <span className={streaming ? "jf-runbar-dot jf-runbar-dot-live" : "jf-runbar-dot"} />
            <strong>{streaming ? "正在写" : "已暂停"}</strong>
            <span className="jf-muted">
              {countLabel}
              {currentSection ? ` · 第 ${activeIndex + 1}/${sections.length} 节` : ""}
            </span>
          </div>
          <div className="jf-runbar-track" aria-hidden="true">
            <span style={{ width: `${Math.min(100, (words / Math.max(1, targetWords)) * 100)}%` }} />
          </div>
          <div className="jf-runbar-actions">
            {streaming ? (
              <button className="jf-ghost" type="button" onClick={pause}>
                暂停
              </button>
            ) : (
              <button className="jf-primary" type="button" onClick={resume} disabled={activeIndex < 0}>
                继续写
              </button>
            )}
            <button className="jf-ghost" type="button" onClick={stopAll}>
              停止，保留已写
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}

export function MarkdownLite({ text, highlight }: { text: string; highlight: string }) {
  const blocks = text.split(/\n{2,}/);
  return (
    <>
      {blocks.map((block, index) => {
        const trimmed = block.trim();
        if (!trimmed) return null;
        const heading = trimmed.match(/^(#{1,3})\s+(.*)$/);
        if (heading) {
          const level = heading[1].length;
          const content = heading[2];
          const Tag = level === 1 ? "h2" : level === 2 ? "h3" : "h4";
          return (
            <Tag key={index} className={`jf-md-h${level}`}>
              {content}
            </Tag>
          );
        }
        return (
          <p key={index} className="jf-md-p">
            {highlight && trimmed.includes(highlight) ? splitHighlight(trimmed, highlight) : trimmed}
          </p>
        );
      })}
    </>
  );
}

function splitHighlight(text: string, highlight: string) {
  const at = text.indexOf(highlight);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="jf-flag-hit">{highlight}</mark>
      {text.slice(at + highlight.length)}
    </>
  );
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
