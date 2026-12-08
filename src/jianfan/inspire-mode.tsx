import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exportTxt, saveDoc, saveTemp, type Connection } from "./api";
import {
  DEFAULT_WORDS,
  analyzeTopic,
  askQuestions,
  countWords,
  findFlags,
  makeOutline,
  sectionsToText,
  textToSections,
  titleFromMarkdown,
  writeSection,
  type Analysis,
  type Flag,
  type Question,
  type Section,
} from "./inspire";
import { GlyphExport, GlyphPen, GlyphSpark } from "./glyphs";
import heroWarm from "./assets/hero-warm.png";
import heroNight from "./assets/hero-night.jpg";

type Phase = "idle" | "analyzing" | "clarify" | "outline" | "drafting" | "done";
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
  openedDoc: OpenedDoc | null;
  newSession: number;
  onNeedConnection: () => void;
  onDocsChanged: () => void;
  onTransfer: (markdown: string, title: string) => void;
  notify: (toast: Toast) => void;
}

const MAX_QUESTIONS = 15;

export function InspireMode(props: Props) {
  const { conn, workspace, styleText, openedDoc, newSession, onNeedConnection, onDocsChanged, onTransfer, notify } =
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

  const cancelRef = useRef<(() => void) | null>(null);
  const runToken = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const title = useMemo(
    () => analysis?.title?.trim() || topic.trim().slice(0, 30) || "未命名",
    [analysis?.title, topic],
  );
  const words = countWords(draft);
  const targetWords = analysis?.targetWords || DEFAULT_WORDS;

  const scrollToEnd = useCallback(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    if (opened) {
      const el = scroller.current;
      if (el) el.scrollTop = 0;
      return;
    }
    scrollToEnd();
  }, [scrollToEnd, phase, draft.length, batch.length, qa.length, flags.length, opened]);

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
    setNote("");
    setBusy(false);
    setInput("");
    setOpened(false);
  }, []);

  useEffect(() => {
    if (newSession > 0) resetSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newSession]);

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
    setOutlineText("");
    setAnalysis(null);
    setQa([]);
    setBatch([]);
    setPaused(false);
    setStreaming(false);
    setNote("从本地文稿库打开。可以导出，也可以转入创作继续改。");
    setOpened(true);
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
    runToken.current += 1;
    setTopic(text);
    setDraft("");
    setSections([]);
    setFlags([]);
    setSavedPath("");
    setQa([]);
    setBatch([]);
    setOutlineText("");
    setNote("");
    setOpened(false);
    setInput("");
    setPhase("analyzing");
    setBusy(true);
    try {
      const result = await analyzeTopic(conn.id, text, DEFAULT_WORDS);
      setAnalysis(result);
      const questions = await askQuestions(conn.id, text, result, [], 3);
      setBatch(questions);
      setBatchAnswers(questions.map(() => ""));
      setPhase("clarify");
    } catch (error) {
      notify({ text: `没来得及理解：${messageOf(error)}`, kind: "error" });
      setPhase("idle");
    } finally {
      setBusy(false);
    }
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

  const toOutline = async (skipAll = false) => {
    if (!conn || !analysis || busy) return;
    setBusy(true);
    try {
      const merged = skipAll ? [...qa, ...batch.map((q) => ({ q: q.q, a: "跳过" }))] : collectAnswers();
      setQa(merged);
      setBatch([]);
      const secs = await makeOutline(conn.id, topic, analysis, merged, targetWords);
      setSections(secs.map((s) => ({ ...s, text: "" })));
      setOutlineText(sectionsToText(secs));
      setPhase("outline");
    } catch (error) {
      notify({ text: `大纲没拟出来：${messageOf(error)}`, kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const runDraft = async (secs: SectionState[], from = 0) => {
    if (!conn) return;
    const token = ++runToken.current;
    setPhase("drafting");
    setPaused(false);
    setStreaming(true);
    setFlags([]);
    setNote("");
    let acc = from === 0 ? `# ${title}\n\n` : draft;
    if (from === 0) setDraft(acc);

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
      if (!acc.endsWith("\n\n")) acc += "\n\n";
      setDraft(acc);
      void saveTemp(workspace, title, acc).catch(() => undefined);
    }

    setStreaming(false);
    setActiveIndex(-1);
    if (token !== runToken.current) return;
    await finish(acc);
  };

  const finish = async (finalDraft: string) => {
    setPhase("done");
    setNote("");
    try {
      const path = await saveDoc(workspace, title, finalDraft);
      setSavedPath(path);
      onDocsChanged();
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
    cancelRef.current?.();
    cancelRef.current = null;
    setStreaming(false);
    setPaused(true);
    setNote("已暂停。已经写下的内容都在。");
  };

  const resume = () => {
    if (activeIndex < 0) return;
    void runDraft(sections, activeIndex);
  };

  const stopAll = () => {
    runToken.current += 1;
    cancelRef.current?.();
    cancelRef.current = null;
    setStreaming(false);
    setActiveIndex(-1);
    if (draft.trim()) void finish(draft);
    else setPhase("idle");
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

  const currentSection = activeIndex >= 0 ? sections[activeIndex] : null;

  return (
    <main className="jf-main jf-main-chat">
      <div className="jf-chat" ref={scroller}>
        {phase === "idle" ? (
          <div className="jf-hero">
            <div className="jf-hero-art" aria-hidden="true">
              <img className="jf-hero-img jf-hero-img-warm" src={heroWarm} alt="" draggable={false} />
              <img className="jf-hero-img jf-hero-img-night" src={heroNight} alt="" draggable={false} />
            </div>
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
                    void start();
                  }
                }}
                placeholder="例如：写一篇关于秋天的散文"
                rows={3}
                autoFocus
              />
              <div className="jf-hero-foot">
                <span className="jf-kbd">Ctrl + Enter · 默认 {DEFAULT_WORDS} 字</span>
                <button className="jf-primary" type="button" onClick={() => void start()} disabled={!input.trim() || busy}>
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
            <p className="jf-hero-note">文稿只留在你的电脑里 · 不经过云端</p>
            </div>
          </div>
        ) : (
          <div className="jf-thread">
            <div className="jf-turn jf-turn-user">
              <div className="jf-bubble jf-bubble-user">{topic}</div>
            </div>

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
            ) : (
              <div className="jf-turn">
                <div className="jf-avatar">笺</div>
                <div className="jf-bubble jf-bubble-quiet">
                  {opened ? "从本地文稿库打开。要改正文，翻到文末点「转入创作」。" : "先读一遍题目，想清楚再问。"}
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
              <div className="jf-turn">
                <div className="jf-avatar">笺</div>
                <div className="jf-bubble jf-bubble-wide">
                  <div className="jf-ask-head">
                    <span>还有几件事想确认</span>
                    <span className="jf-muted">
                      {qa.length + batch.length}/{MAX_QUESTIONS}
                    </span>
                  </div>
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
                        placeholder="可以写两句，也可以直接跳过"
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
                    <button className="jf-ghost" type="button" onClick={() => void toOutline(true)} disabled={busy}>
                      跳过，直接写
                    </button>
                    <button className="jf-primary" type="button" onClick={() => void toOutline(false)} disabled={busy}>
                      {busy ? "整理中…" : "说完了，拟大纲"}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {phase === "outline" ? (
              <div className="jf-turn">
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
                    rows={8}
                    spellCheck={false}
                  />
                  <div className="jf-actions">
                    <button className="jf-ghost" type="button" onClick={() => void toOutline(false)} disabled={busy}>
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
              <div className="jf-turn">
                <div className="jf-avatar">笺</div>
                <div className="jf-bubble jf-bubble-draft">
                  <div className="jf-draft-head">
                    <span>{streaming ? "正在写" : paused ? "已暂停" : "成稿"}</span>
                    <span className="jf-muted">
                      {words}/{targetWords} 字
                      {currentSection ? ` · 第 ${activeIndex + 1}/${sections.length} 节` : ""}
                    </span>
                  </div>
                  {streaming || paused ? (
                    <div className="jf-bar">
                      <span style={{ width: `${Math.min(100, (words / targetWords) * 100)}%` }} />
                    </div>
                  ) : null}
                  <div className="jf-draft">
                    <MarkdownLite text={draft} highlight={highlight} />
                    {streaming ? <span className="jf-caret" /> : null}
                  </div>

                  {streaming || paused ? (
                    <div className="jf-actions">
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
                  ) : (
                    <div className="jf-actions">
                      <button className="jf-primary" type="button" onClick={() => void exportDoc()}>
                        <GlyphExport size={16} />
                        导出文件
                      </button>
                      <button className="jf-ghost" type="button" onClick={() => onTransfer(draft, title)}>
                        <GlyphPen size={16} />
                        转入创作
                      </button>
                      <button className="jf-ghost" type="button" onClick={resetSession}>
                        <GlyphSpark size={16} />
                        写下一篇
                      </button>
                    </div>
                  )}

                  {note ? <div className="jf-flow-note">{note}</div> : null}
                  {savedPath && phase === "done" ? (
                    <div className="jf-flow-note">{opened ? "来源：" : "已存："}{savedPath}</div>
                  ) : null}

                  {phase === "done" && flags.length > 0 ? (
                    <div className="jf-flag-box">
                      <div className="jf-card-tag">待核实 {flags.length}</div>
                      {flags.map((flag, index) => (
                        <button
                          key={`${flag.quote}-${index}`}
                          type="button"
                          className={highlight === flag.quote ? "jf-flag jf-flag-on" : "jf-flag"}
                          onClick={() => setHighlight(flag.quote)}
                        >
                          <span>{flag.quote}</span>
                          <em>{flag.reason}</em>
                        </button>
                      ))}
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
