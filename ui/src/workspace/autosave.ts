// Scope: Track dirty, saving, saved, and conflict revisions for one open Markdown draft independent of the DOM.
// Excludes: Rendering save controls and CodeMirror mounting belong to workspace/draft.

export type SavePhase = "saved" | "unsaved" | "saving" | "conflict" | "error";

export interface SaveTimers {
  setTimeout: (fn: () => void, ms: number) => number;
  clearTimeout: (handle: number) => void;
}

export interface AutosaveDraft {
  name: string;
  body: string;
  generation: number;
}

export interface AutosaveOptions {
  draft: AutosaveDraft;
  save: (
    name: string,
    body: string,
    generation: number,
  ) => Promise<{ generation: number }>;
  isConflict: (err: unknown) => boolean;
  onPhase: (phase: SavePhase) => void;
  onError: (err: unknown) => void;
  timers?: SaveTimers;
  idleMs?: number;
  deadlineMs?: number;
}

export interface AutosaveController {
  change: (body: string) => void;
  flush: () => Promise<void>;
  dirty: () => boolean;
  discard: () => void;
  resume: () => void;
  dispose: () => void;
  phase: () => SavePhase;
}

const DEFAULT_TIMERS: SaveTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms) as unknown as number,
  clearTimeout: (handle) => globalThis.clearTimeout(handle),
};

// Serialize saves. Only the response for the exact text sent may clear its dirty state.
export function createAutosaveController(
  options: AutosaveOptions,
): AutosaveController {
  const timers = options.timers ?? DEFAULT_TIMERS;
  const idleMs = options.idleMs ?? 2000;
  const deadlineMs = options.deadlineMs ?? 30_000;

  let savedBody = options.draft.body;
  let idleTimer = 0;
  let deadlineTimer = 0;
  let running: Promise<void> | undefined;
  let conflict = false;
  let currentPhase: SavePhase = "saved";

  const setPhase = (next: SavePhase): void => {
    currentPhase = next;
    options.onPhase(next);
  };

  const dirty = (): boolean => savedBody !== options.draft.body;

  const clearTimers = (): void => {
    timers.clearTimeout(idleTimer);
    timers.clearTimeout(deadlineTimer);
    idleTimer = 0;
    deadlineTimer = 0;
  };

  async function drain(): Promise<void> {
    while (dirty()) {
      const bodyToSend = options.draft.body;
      setPhase("saving");
      try {
        const result = await options.save(
          options.draft.name,
          bodyToSend,
          options.draft.generation,
        );
        options.draft.generation = result.generation;
        savedBody = bodyToSend;
      } catch (err) {
        conflict = options.isConflict(err);
        setPhase(conflict ? "conflict" : "error");
        throw err;
      }
    }
    conflict = false;
    setPhase("saved");
  }

  function flush(): Promise<void> {
    clearTimers();
    if (!running) {
      running = drain().finally(() => {
        running = undefined;
      });
    }
    return running;
  }

  const triggerFlush = (): void => {
    void flush().catch((err: unknown) => options.onError(err));
  };

  return {
    flush,
    dirty,
    phase: () => currentPhase,
    dispose: clearTimers,
    discard(): void {
      clearTimers();
      options.draft.body = savedBody;
      conflict = false;
      setPhase("saved");
    },
    resume(): void {
      if (dirty() && !conflict) triggerFlush();
    },
    change(body: string): void {
      options.draft.body = body;
      if (conflict) return;
      setPhase("unsaved");
      timers.clearTimeout(idleTimer);
      idleTimer = timers.setTimeout(triggerFlush, idleMs);
      if (!deadlineTimer) {
        deadlineTimer = timers.setTimeout(triggerFlush, deadlineMs);
      }
    },
  };
}
