'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname } from 'next/navigation';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { analytics } from '@/lib/analytics';
import {
  loadTranscript,
  saveTranscript,
  clearTranscript,
  type Turn as StoredTurn,
} from '@/lib/transcript-cap';
import type { AnswerScope } from '@/lib/answer-scope';
import type { WebSource } from '@/lib/answer-format';
import { answerRatedProps, type AnswerVerdict } from '@/lib/answer-rating';
import {
  billIdFor,
  pageContextFor,
  surfaceFor,
  type PublishedContext,
} from '@/lib/page-context';
import {
  clampPanelWidth,
  layoutModeFor,
  loadPanelPrefs,
  viewportWidth,
} from '@/lib/ask-panel';
import {
  INITIAL_ASK_STATE,
  nextAskState,
  type AskAction,
  type AskPhase,
  type AskState,
  type CloseReason,
  type OpenTrigger,
} from '@/lib/ask-panel-state';
import type { WorkEntry } from './work-log';

/**
 * How long the answer may show the reader nothing new before we stop waiting.
 *
 * Chosen against what the answer path actually does, not as a round number.
 * Answers complete in tens of seconds and the agent's own tool-round ceiling
 * bounds the normal case, so a gap this long with no step and no text is not a
 * slow answer, it is a stuck one. The proxy also caps the stream, but at three
 * minutes — right for releasing a server socket, far past the point a person
 * has given up and reloaded.
 *
 * Raise this rather than removing it if real answers are ever cut off; the
 * failure it produces is recorded under its own reason, so the rate of it is
 * measurable instead of guessed at.
 */
const ANSWER_STALL_MS = 45_000;

export interface Turn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: string[];
  allowed?: string[];
  entities?: Record<string, Record<string, unknown>>;
  webReason?: string;
  webSources?: WebSource[];
  work?: WorkEntry[];
  done?: boolean;
  /**
   * The assistant asked the reader a question instead of answering (the
   * `ask_reader` tool). `content` IS the question. Set only for the live turn:
   * a resumed thread has no record of it, and a question already answered by
   * the following turn no longer needs the invitation to reply.
   */
  askedReader?: boolean;
  /** Where the question was asked, so a later rating reports the same surface. */
  surface?: string;
  /**
   * The bill on screen when the question was asked, null on a page with no
   * bill. Sent back with the history, so a question asked again on another
   * bill's page is not answered as a correction of this one.
   */
  billId?: string | null;
  /** The reader's answer to "Was this answer right?". One per answer. */
  rating?: AnswerVerdict;
  /** The PostHog trace that recorded this answer (convex/aiTrace.ts). */
  traceId?: string;
}

export interface RateLimitInfo {
  kind: 'anonymous' | 'authed';
  max: number;
  resetAt: number;
}

interface AskOptions {
  source?: 'typed' | 'starter';
  /**
   * The set the question is about. Left out, a question asked on a filtered
   * list carries that list's published scope. `null` asks with no scope, for a
   * question the page's own filters would answer wrongly (an empty title search
   * that was really a question, `app/bills/bills-client.tsx`).
   */
  scope?: AnswerScope | null;
}

interface AnswerContextValue {
  turns: Turn[];
  phase: AskPhase;
  busy: boolean;
  error: string;
  rateLimit: RateLimitInfo | null;
  chatId: Id<'chats'> | null;
  /** A signed-out transcript waiting for a keep/discard decision. */
  pendingHandoff: StoredTurn[] | null;
  /** Open or dismiss. `trigger` names where it came from, for the funnel. */
  setOpen: (open: boolean, trigger?: OpenTrigger | CloseReason) => void;
  /** Bring a set-aside conversation back, thread and draft intact. */
  restore: (trigger?: 'launcher' | 'header' | 'typing') => void;
  /** Step the panel aside so the page it just opened becomes visible. */
  minimize: (reason: CloseReason) => void;
  /** What the current route has open, beyond what the path already says. */
  setPublished: (published: PublishedContext | null) => void;
  ask: (question: string, opts?: AskOptions) => Promise<void>;
  /** Record the reader's verdict on one answer. A second tap does nothing. */
  rate: (turnId: string, verdict: AnswerVerdict) => void;
  resume: (chatId: Id<'chats'>) => void;
  newChat: () => void;
  dismissRateLimit: () => void;
  acceptHandoff: () => Promise<void>;
  declineHandoff: () => void;
}

const AnswerContext = createContext<AnswerContextValue | null>(null);

export function useAnswers(): AnswerContextValue {
  const ctx = useContext(AnswerContext);
  if (!ctx) throw new Error('useAnswers must be used inside <AnswerProvider>');
  return ctx;
}

/**
 * How the panel tells the provider that the navigation about to happen came
 * from a link inside an answer.
 *
 * Separate from the main context on purpose: it is set during a click, read
 * during the next pathname change, and never rendered — putting it on the
 * conversation context would invalidate every consumer of `useAnswers()`
 * mid-stream for a value none of them display.
 */
const NavReasonContext = createContext<(reason: CloseReason) => void>(() => {});

export function useNoteNavReason() {
  return useContext(NavReasonContext);
}

export function AnswerProvider({ children }: { children: React.ReactNode }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [askState, setAskState] = useState<AskState>(INITIAL_ASK_STATE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rateLimit, setRateLimit] = useState<RateLimitInfo | null>(null);
  const [chatId, setChatId] = useState<Id<'chats'> | null>(null);
  const [resumeId, setResumeId] = useState<Id<'chats'> | null>(null);
  const [pendingHandoff, setPendingHandoff] = useState<StoredTurn[] | null>(null);
  const [published, setPublished] = useState<PublishedContext | null>(null);

  const pathname = usePathname();
  const { isAuthenticated } = useConvexAuth();
  const saveTranscriptMutation = useMutation(api.chats.saveTranscript);
  const resumed = useQuery(api.chats.messages, resumeId ? { chatId: resumeId } : 'skip');

  const navCountRef = useRef(0);
  /**
   * One id per conversation, so PostHog groups a thread's traces into one AI
   * session. Pinned on a thread's first question and kept for its follow-ups —
   * including after a signed-in thread is saved and gets a `chatId`, which
   * would otherwise split turn 1 from the rest. Cleared on "New chat" and on
   * resuming, where the saved thread's `chatId` is used instead.
   */
  const conversationIdRef = useRef<string>('');
  const conversationId = () => {
    if (!conversationIdRef.current) conversationIdRef.current = crypto.randomUUID();
    return conversationIdRef.current;
  };
  const lastSurfaceRef = useRef('home');
  const wasAuthedRef = useRef<boolean | null>(null);

  /**
   * The phase, mirrored synchronously.
   *
   * A navigation out of an answer reaches the panel twice — once from the
   * click, before the router commits, and once from the pathname changing
   * afterwards. The reducer is idempotent so the STATE is safe either way, but
   * the analytics are not: without a synchronous read of the current phase,
   * `answer_panel_closed` would fire twice for one tap and the funnel measuring
   * this very fix would be wrong. `setState` is asynchronous; this is not.
   */
  const phaseRef = useRef<AskPhase>(INITIAL_ASK_STATE.phase);
  const turnsRef = useRef<Turn[]>(turns);
  const pathnameRef = useRef(pathname);
  const openedAtRef = useRef(0);
  const minimizedAtRef = useRef(0);
  /** Set by the panel's click-capture, so the pathname effect knows the cause. */
  const navReasonRef = useRef<CloseReason>('navigation');

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const surfaceNow = useCallback(() => surfaceFor(pathnameRef.current), []);
  const questionCount = () => turnsRef.current.filter((t) => t.role === 'user').length;

  /**
   * Run one transition. Returns the new state, or null when the reducer decided
   * nothing should change — callers report analytics only on a real transition.
   */
  const apply = useCallback((action: AskAction): AskState | null => {
    const prev = { phase: phaseRef.current };
    const next = nextAskState(prev, action);
    if (next.phase === prev.phase) return null;
    phaseRef.current = next.phase;
    setAskState(next);
    return next;
  }, []);

  const openPanel = useCallback(
    (trigger: OpenTrigger) => {
      if (!apply({ type: 'open' })) return;
      openedAtRef.current = Date.now();
      analytics.answerPanelOpened({
        surface: surfaceNow(),
        trigger,
        has_conversation: turnsRef.current.length > 0,
      });
    },
    [apply, surfaceNow],
  );

  const closePanel = useCallback(
    (reason: CloseReason) => {
      if (!apply({ type: 'close' })) return;
      analytics.answerPanelClosed({
        surface: surfaceNow(),
        reason,
        turn_count: questionCount(),
        dwell_ms: openedAtRef.current ? Date.now() - openedAtRef.current : 0,
      });
    },
    [apply, surfaceNow],
  );

  const minimize = useCallback(
    (reason: CloseReason) => {
      // Read the mode from the live viewport, in an event handler — never
      // during render, where it would be a hydration mismatch.
      const mode = layoutModeFor(viewportWidth());
      if (!apply({ type: 'minimize', mode })) return;
      minimizedAtRef.current = Date.now();
      analytics.answerPanelClosed({
        surface: surfaceNow(),
        reason,
        turn_count: questionCount(),
        dwell_ms: openedAtRef.current ? Date.now() - openedAtRef.current : 0,
      });
    },
    [apply, surfaceNow],
  );

  const restore = useCallback((trigger: 'launcher' | 'header' | 'typing' = 'launcher') => {
    const wasMinimized = phaseRef.current === 'minimized';
    if (!apply({ type: 'restore' })) return;
    openedAtRef.current = Date.now();
    if (wasMinimized) {
      analytics.answerPanelRestored({
        surface: surfaceNow(),
        trigger,
        turn_count: questionCount(),
        away_ms: minimizedAtRef.current ? Date.now() - minimizedAtRef.current : 0,
      });
      return;
    }
    analytics.answerPanelOpened({
      surface: surfaceNow(),
      trigger,
      has_conversation: turnsRef.current.length > 0,
    });
  }, [apply, surfaceNow]);

  const setOpen = useCallback(
    (open: boolean, trigger: OpenTrigger | CloseReason = 'manual') => {
      if (open) openPanel(trigger as OpenTrigger);
      else closePanel(trigger as CloseReason);
    },
    [openPanel, closePanel],
  );

  const noteNavReason = useCallback((reason: CloseReason) => {
    navReasonRef.current = reason;
  }, []);

  // ── DOM plumbing ─────────────────────────────────────────────────────────
  // The phase drives the layout push, the panel's transform, the launcher's
  // shape and the mobile scroll lock — all in CSS, off a single attribute, so
  // no component has to know the viewport.
  useEffect(() => {
    document.documentElement.dataset.ask = askState.phase;
  }, [askState.phase]);

  useEffect(
    () => () => {
      delete document.documentElement.dataset.ask;
    },
    [],
  );

  // Restore the reader's preferred width. Clamped against THIS viewport, not
  // the one it was saved on: a 640px width chosen on a large display must not
  // follow them onto a laptop and starve the page there.
  useEffect(() => {
    const { widthPx } = loadPanelPrefs();
    document.documentElement.style.setProperty(
      '--ask-w',
      `${clampPanelWidth(widthPx, viewportWidth())}px`,
    );
  }, []);

  // The on-screen keyboard. Fixed elements are positioned against the LAYOUT
  // viewport, which iOS does not shrink when the keyboard appears — so without
  // this the composer sits underneath it. Shrinking the sheet by the overlap
  // keeps the composer, the last child of a flex column, directly above the
  // keys. Absent `visualViewport`, the value stays 0 and nothing changes.
  useEffect(() => {
    const vv = typeof window === 'undefined' ? null : window.visualViewport;
    if (!vv || askState.phase !== 'open') return;
    const sync = () => {
      // Only a keyboard counts. A pinch-zoomed page also has a visual viewport
      // smaller than the window, and reading that as a keyboard opened the
      // sheet 150px down with its close button off screen. A keyboard leaves
      // the scale at 1 and needs a text field to have focus.
      const editing = (document.activeElement as HTMLElement | null)?.matches?.(
        'input, textarea, [contenteditable="true"]',
      );
      const zoomed = Math.abs((vv.scale ?? 1) - 1) > 0.01;
      const overlap =
        editing && !zoomed ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      document.documentElement.style.setProperty('--ask-kb', `${Math.round(overlap)}px`);
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    // Focus moving in or out of the composer changes the answer too.
    document.addEventListener('focusin', sync);
    document.addEventListener('focusout', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      document.removeEventListener('focusin', sync);
      document.removeEventListener('focusout', sync);
      document.documentElement.style.setProperty('--ask-kb', '0px');
    };
  }, [askState.phase]);

  // Restore an in-progress anonymous conversation after a hard refresh.
  useEffect(() => {
    const stored = loadTranscript();
    if (stored.length > 0) {
      setTurns(
        stored.map((t, i) => ({ id: `r${i}`, role: t.role, content: t.content, done: true })),
      );
    }
  }, []);

  // ── Navigation ───────────────────────────────────────────────────────────
  // Two things happen here. The first is the metric that says whether the
  // persistent panel is earning its complexity (spec §11). The second is the
  // fix for the reported bug: on a phone the sheet covers the page, so a bill
  // tapped inside an answer opened correctly and was never seen. The panel now
  // steps aside for it.
  //
  // The panel's own click-capture usually gets there first, so the motion
  // starts on the tap rather than when the route commits. This is the backstop
  // for every navigation that does not pass through it — a link in the header,
  // browser back, a programmatic push — and it cannot double-report, because
  // `minimize` no-ops once the phase has already moved.
  const isFirstPathRef = useRef(true);
  useEffect(() => {
    if (isFirstPathRef.current) {
      isFirstPathRef.current = false;
      return;
    }
    if (turnsRef.current.length > 0) navCountRef.current += 1;
    minimize(navReasonRef.current);
    navReasonRef.current = 'navigation';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Sign-in hand-off (spec §4.7). Offered ONCE, on the transition into signed
  // in, and never applied silently — the reader chose to be anonymous for
  // those turns, so keeping them is their call.
  useEffect(() => {
    const was = wasAuthedRef.current;
    wasAuthedRef.current = isAuthenticated;
    if (was === false && isAuthenticated) {
      const stored = loadTranscript();
      if (stored.length > 0) setPendingHandoff(stored);
    }
  }, [isAuthenticated]);

  // A resumed thread arrives asynchronously. `null` means "not yours or not
  // there" — indistinguishable by design (spec §4.8 Rule 3), so both start a
  // fresh conversation rather than surfacing a telling error.
  useEffect(() => {
    if (!resumeId || resumed === undefined) return;
    if (resumed === null) {
      conversationIdRef.current = '';
      setResumeId(null);
      setChatId(null);
      setTurns([]);
      return;
    }
    setTurns(
      resumed.map((m) => ({
        id: m._id,
        role: m.role,
        content: m.content,
        sources: m.citations ?? [],
        allowed: m.allowed ?? [],
        entities: (m.entities as Record<string, Record<string, unknown>>) ?? {},
        webReason: m.webReason ?? '',
        webSources: m.webSources ?? [],
        work: m.workLog ?? [],
        done: true,
      })),
    );
    setChatId(resumeId);
    setResumeId(null);
  }, [resumed, resumeId]);

  const ask = useCallback(
    async (question: string, opts: AskOptions = {}) => {
      const q = question.trim();
      if (!q || busy) return;

      // A question typed into the panel on a filtered list carries that list's
      // scope, not only the "Ask about these" button — the reader is looking at
      // the same rows either way.
      const scope =
        opts.scope === null ? undefined : (opts.scope ?? published?.scope ?? undefined);
      const context = pageContextFor(pathname, published);
      const surface = scope ? 'filtered' : surfaceFor(pathname);
      const askedAt = Date.now();
      const userTurn: Turn = { id: `u${askedAt}`, role: 'user', content: q };
      const botTurn: Turn = {
        id: `a${askedAt}`,
        role: 'assistant',
        content: '',
        work: [],
        done: false,
        surface,
        billId: context.billId ?? null,
      };
      const history = turns.map((t) => ({
        role: t.role,
        content: t.content,
        ...(t.billId !== undefined ? { billId: t.billId } : {}),
      }));

      setTurns((prev) => [...prev, userTurn, botTurn]);
      openPanel('ask');
      setBusy(true);
      setError('');

      analytics.answerQuestionSubmitted({
        surface,
        question: q,
        question_length: q.length,
        source: opts.source ?? 'typed',
        question_number: turns.filter((t) => t.role === 'user').length + 1,
        ...(scope ? { scope_label: scope.label } : {}),
      });

      if (navCountRef.current > 0) {
        analytics.answerSurvivedNavigation({
          from_surface: lastSurfaceRef.current,
          to_surface: surface,
          turn_number: turns.filter((t) => t.role === 'user').length + 1,
        });
        navCountRef.current = 0;
      }
      lastSurfaceRef.current = surface;

      const patch = (fn: (t: Turn) => Turn) =>
        setTurns((prev) => prev.map((t) => (t.id === botTurn.id ? fn(t) : t)));
      const drop = () => setTurns((prev) => prev.filter((t) => t.id !== botTurn.id));

      // Accumulated outside React state so `done` can report a real length
      // without waiting for a re-render.
      let answerText = '';
      // A stream that ends without one of these has failed in a way no event
      // described — a dropped connection, or a proxy that returned something
      // that was not SSE at all. Without this the turn sits spinning forever.
      let settled = false;
      // Whether any byte reached us before a failure. It separates "never
      // connected" from "connected, then the stream was cut mid-answer" — the
      // latter is the idle-timeout drop the proxy keep-alive exists to stop.
      let streamStarted = false;

      // A reader watching nothing happen has no way to tell a long answer from
      // a dead one, and until now nothing bounded the wait: the proxy's own cap
      // is three minutes, which is a timeout for the server's benefit, not a
      // wait any person would sit through.
      //
      // What this measures is deliberately NOT elapsed time, and not bytes
      // either. The proxy writes a keep-alive every ten seconds through a
      // silence, so bytes arrive throughout and a byte-based timer would never
      // fire. It measures time since the last thing that CHANGED WHAT THE
      // READER SEES — a step in the work log, or text in the answer. An answer
      // still producing output keeps resetting it and is never cut off, however
      // long it runs; only a screen that has sat still for the whole window
      // gives up. That is what makes a limit this short safe.
      const stalled = new AbortController();
      let stallTimer: ReturnType<typeof setTimeout> | null = null;
      let stalledOut = false;
      const clearStall = () => {
        if (stallTimer !== null) {
          clearTimeout(stallTimer);
          stallTimer = null;
        }
      };
      const armStall = () => {
        clearStall();
        stallTimer = setTimeout(() => {
          stalledOut = true;
          stalled.abort();
        }, ANSWER_STALL_MS);
      };
      armStall();

      try {
        const res = await fetch('/api/answer', {
          signal: stalled.signal,
          method: 'POST',
          // PostHog's distinct and session ids, so the server-side trace of
          // this answer and its log line land on the same person and session
          // replay.
          headers: { 'Content-Type': 'application/json', ...analytics.requestHeaders() },
          body: JSON.stringify({
            question: q,
            // `focusBillId` is redundant with `context.billId` and is sent
            // anyway: Convex deploys are manual and separate from the site's,
            // so for one release either half may be the older one.
            focusBillId: billIdFor(pathname),
            context,
            scope,
            history,
            chatId: chatId ?? undefined,
            conversationId: conversationIdRef.current || chatId || conversationId(),
            // Set only while a PostHog prompt experiment is running.
            prompt: analytics.answerPromptAssignment() ?? undefined,
          }),
        });
        if (!res.body) throw new Error('no stream');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          streamStarted = true;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const lines = frame.split('\n');
            const evLine = lines.find((l) => l.startsWith('event: '));
            const dataLine = lines.find((l) => l.startsWith('data: '));
            if (!evLine || !dataLine) continue;
            const event = evLine.slice(7);
            const data = JSON.parse(dataLine.slice(6));

            if (event === 'work') {
              // Visible progress: the reader sees a new step, so the wait
              // starts over. Only `work` and `delta` do this — a keep-alive
              // shows nothing and must not buy more time.
              armStall();
              patch((t) => ({ ...t, work: [...(t.work ?? []), data] }));
            } else if (event === 'delta') {
              armStall();
              answerText += data.text;
              patch((t) => ({ ...t, content: t.content + data.text }));
            } else if (event === 'done') {
              settled = true;
              clearStall();
              patch((t) => ({
                ...t,
                sources: data.sources ?? [],
                allowed: data.allowed ?? [],
                entities: data.entities ?? {},
                webReason: data.webReason ?? '',
                webSources: data.webSources ?? [],
                askedReader: Boolean(data.askedReader),
                ...(typeof data.traceId === 'string' ? { traceId: data.traceId } : {}),
                done: true,
              }));
              if (data.chatId) setChatId(data.chatId as Id<'chats'>);

              const webSources = (data.webSources ?? []) as WebSource[];
              analytics.answerReceived({
                surface,
                response_ms: Date.now() - askedAt,
                answer_length: answerText.length,
                db_source_count: (data.sources ?? []).filter(
                  (h: string) => !h.startsWith('web:'),
                ).length,
                web_source_count: webSources.length,
                dropped: data.dropped ?? 0,
                partial: Boolean(data.partial),
                asked_reader: Boolean(data.askedReader),
                truncated_by_length: Boolean(data.truncatedByLength),
                ...(typeof data.traceId === 'string' ? { $ai_trace_id: data.traceId } : {}),
              });
              if ((data.dropped ?? 0) > 0) {
                analytics.answerCitationUnresolved({
                  surface,
                  marker_count: data.dropped,
                  // The model that wrote this answer, as the server reports it
                  // (claude-sonnet-5-5, claude-haiku-5-5 or openai/gpt-oss-120b).
                  model: typeof data.model === 'string' ? data.model : 'unknown',
                });
              }
              if (webSources.length > 0) {
                analytics.answerWebSearchUsed({
                  surface,
                  reason: data.webReason ?? '',
                  result_count: webSources.length,
                  // 'anthropic' (Claude's web search) or 'exa' (its fallback).
                  engine: typeof data.webEngine === 'string' ? data.webEngine : 'unknown',
                });
              }
            } else if (event === 'rate_limited') {
              settled = true;
              // Settled, so the watchdog has nothing left to watch. The loop
              // does not break here — it waits for the stream to close — so
              // without this the timer stays armed past the point the turn was
              // decided. Safe today only because both senders close in the same
              // tick; if either ever closed behind an await, this would abort a
              // resolved fetch and stack a second, false failure on top of the
              // real one already reported. The reason exists to mean one thing.
              clearStall();
              drop();
              setRateLimit({ kind: data.kind, max: data.max, resetAt: data.resetAt });
              analytics.answerRateLimited({
                surface,
                limit_kind: data.kind,
                max: data.max,
              });
            } else if (event === 'error') {
              settled = true;
              clearStall();
              setError(data.message);
              drop();
              analytics.answerFailed({
                surface,
                // A durable code when the server sends one, e.g. 'empty_model_output'.
                error: data.reason ?? data.message,
                elapsed_ms: Date.now() - askedAt,
                stream_started: streamStarted,
                ...(typeof data.traceId === 'string' ? { $ai_trace_id: data.traceId } : {}),
              });
            }
          }
        }
        if (!settled) {
          setError('The answer ended unexpectedly. Please try again.');
          drop();
          analytics.answerFailed({
            surface,
            error: 'stream_incomplete',
            elapsed_ms: Date.now() - askedAt,
            stream_started: streamStarted,
          });
        }
      } catch (err) {
        setError(
          stalledOut
            ? 'That answer is taking longer than expected. Please try again.'
            : 'Failed to get a response. Please try again.',
        );
        drop();
        // A durable, specific reason in place of one opaque 'network_error':
        // 'no_stream_body' — a response with no readable body;
        // 'connection_failed' — the request never delivered a byte;
        // 'stream_dropped' — the connection was cut mid-answer, the fingerprint
        // of an idle timeout reaping a long, silent generation (the proxy
        // keep-alive in app/api/answer/route.ts exists to stop this);
        // 'stalled_no_progress' — WE gave up, nothing was cut. Checked first
        // and deliberately: aborting the fetch throws like any other broken
        // connection, so without this our own abort would be recorded as
        // 'stream_dropped' and inflate the very number that measures whether
        // the keep-alive is working.
        const reason = stalledOut
          ? 'stalled_no_progress'
          : err instanceof Error && err.message === 'no stream'
            ? 'no_stream_body'
            : streamStarted
              ? 'stream_dropped'
              : 'connection_failed';
        analytics.answerFailed({
          surface,
          error: reason,
          elapsed_ms: Date.now() - askedAt,
          stream_started: streamStarted,
        });
      } finally {
        clearStall();
        setBusy(false);
      }
    },
    [busy, chatId, openPanel, pathname, published, turns],
  );

  const rate = useCallback(
    (turnId: string, verdict: AnswerVerdict) => {
      const current = turnsRef.current;
      const turn = current.find((t) => t.id === turnId);
      if (!turn || turn.rating) return;
      const props = answerRatedProps(current, turnId, verdict, {
        // A resumed or refreshed thread has no record of where it was asked.
        surface: turn.surface ?? surfaceNow(),
        chatId,
      });
      if (!props) return;
      // Written to the ref as well as state, so a double tap inside one render
      // cannot send two verdicts for one answer.
      turnsRef.current = current.map((t) => (t.id === turnId ? { ...t, rating: verdict } : t));
      setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, rating: verdict } : t)));
      analytics.answerRated(props);
    },
    [chatId, surfaceNow],
  );

  // Session storage only. Anonymous conversations never reach the database —
  // see spec §4.7. Signed-in threads are persisted server-side instead, by the
  // answer action, so this is a no-op for them beyond refresh resilience.
  useEffect(() => {
    const finished: StoredTurn[] = turns
      .filter((t) => t.role === 'user' || t.done)
      .map((t) => ({ role: t.role, content: t.content }));
    if (finished.length > 0) saveTranscript(finished);
  }, [turns]);

  const resume = useCallback((id: Id<'chats'>) => {
    conversationIdRef.current = '';
    setError('');
    setResumeId(id);
  }, []);

  const newChat = useCallback(() => {
    conversationIdRef.current = '';
    setTurns([]);
    setChatId(null);
    setError('');
    clearTranscript();
  }, []);

  const acceptHandoff = useCallback(async () => {
    const stored = pendingHandoff ?? [];
    setPendingHandoff(null);
    if (stored.length === 0) return;
    try {
      const res = await saveTranscriptMutation({ turns: stored });
      if (res?.chatId) setChatId(res.chatId);
      analytics.answerAnonThreadSaved({ turn_count: stored.length });
    } catch {
      // Nothing is lost: the transcript is still in session storage.
    }
    clearTranscript();
  }, [pendingHandoff, saveTranscriptMutation]);

  const declineHandoff = useCallback(() => {
    setPendingHandoff(null);
    clearTranscript();
  }, []);

  const value = useMemo(
    () => ({
      turns,
      phase: askState.phase,
      busy,
      error,
      rateLimit,
      chatId,
      pendingHandoff,
      setOpen,
      restore,
      minimize,
      setPublished,
      ask,
      rate,
      resume,
      newChat,
      dismissRateLimit: () => setRateLimit(null),
      acceptHandoff,
      declineHandoff,
    }),
    [
      turns,
      askState.phase,
      busy,
      error,
      rateLimit,
      chatId,
      pendingHandoff,
      setOpen,
      restore,
      minimize,
      setPublished,
      ask,
      rate,
      resume,
      newChat,
      acceptHandoff,
      declineHandoff,
    ],
  );

  return (
    <AnswerContext.Provider value={value}>
      <NavReasonContext.Provider value={noteNavReason}>{children}</NavReasonContext.Provider>
    </AnswerContext.Provider>
  );
}

