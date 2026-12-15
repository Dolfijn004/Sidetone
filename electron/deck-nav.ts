/**
 * The navigation bar of a deck.
 *
 * Every page shows the same three jobs in the same places: the page before, the
 * page after, and back. Back closes a folder, goes to the first page, and stops
 * every sound when there is nothing else left to go back to.
 *
 * A deck with side keys puts the bar on them: those keys have no screen and no
 * sound of their own, so no place for a sound is lost. A deck with only screen
 * keys puts the bar at the end of the last row, and it spends fewer keys when
 * the deck is small, so a sound keeps a place to sit. Nothing here knows one
 * model by name; the numbers come from the model the app found.
 */
export type DeckNavJob = 'prev' | 'back' | 'next';

/** One fixed navigation key. `index` counts inside its own kind. */
export type DeckNavKey = {
  job: DeckNavJob;
  kind: 'side' | 'key';
  index: number;
};

export type DeckNavPlan = {
  /** The bar, in the order the deck report shows it. */
  keys: DeckNavKey[];
  /** Screen keys that show a sound. The bar never uses these. */
  soundKeys: number;
};

/** The part of a model the bar needs. `keys` is the number of screen keys. */
export type NavModel = {
  displays: number;
  side: number;
};

const PREV_BACK_NEXT: DeckNavJob[] = ['prev', 'back', 'next'];
const PREV_NEXT: DeckNavJob[] = ['prev', 'next'];
const NEXT_ONLY: DeckNavJob[] = ['next'];

/**
 * How many keys a deck without side keys may spend on the bar. A wide deck has
 * room for all three; a small one keeps two, and the smallest keeps one. A deck
 * with fewer than three screen keys has no bar at all: a sound needs the place.
 */
export function navKeyCount(displays: number): number {
  if (displays >= 12) return 3;
  if (displays >= 6) return 2;
  if (displays >= 3) return 1;
  return 0;
}

export function navPlan(model: NavModel): DeckNavPlan {
  const displays = Math.max(0, Math.trunc(model.displays));
  const side = Math.max(0, Math.trunc(model.side));

  if (side >= 3) {
    return {
      keys: [
        { job: 'prev', kind: 'side', index: 0 },
        { job: 'back', kind: 'side', index: 1 },
        { job: 'next', kind: 'side', index: 2 },
      ],
      soundKeys: displays,
    };
  }

  const count = navKeyCount(displays);
  if (!count) return { keys: [], soundKeys: displays };
  const jobs = count === 3 ? PREV_BACK_NEXT : count === 2 ? PREV_NEXT : NEXT_ONLY;
  return {
    keys: jobs.map((job, offset) => ({
      job,
      kind: 'key' as const,
      index: displays - count + offset,
    })),
    soundKeys: displays - count,
  };
}

/** The job of one control, or null when that control is not part of the bar. */
export function navJobAt(plan: DeckNavPlan, kind: 'key' | 'side', index: number): DeckNavJob | null {
  const found = plan.keys.find((key) => key.kind === kind && key.index === index);
  return found ? found.job : null;
}

/** What a user reads on a bar key, in the app and on the deck. */
export const NAV_LABELS: Record<DeckNavJob, string> = {
  prev: 'Page back',
  back: 'Back',
  next: 'Page on',
};

export const NAV_ICONS: Record<DeckNavJob, string> = {
  prev: '‹',
  back: '⌂',
  next: '›',
};

// ------------------------------------------------------------- placed by hand
// A user can put a bar job on any screen key by hand. Such a key keeps
// `nav:<job>` for its value, the way a folder key keeps `folder:<id>`, so the
// page, the state file and a profile carry it without a second list.

/** A key value that means "do this navigation job" instead of holding a sound. */
export const NAV_PREFIX = 'nav:';

const NAV_JOBS: DeckNavJob[] = ['prev', 'back', 'next'];

/** The value a key keeps to do one navigation job. */
export function navRef(job: DeckNavJob): string {
  return NAV_JOBS.includes(job) ? `${NAV_PREFIX}${job}` : '';
}

/** The job a key value asks for, or null when the key holds a sound or a folder. */
export function navJobOf(value: unknown): DeckNavJob | null {
  if (typeof value !== 'string' || !value.startsWith(NAV_PREFIX)) return null;
  const job = value.slice(NAV_PREFIX.length);
  return job === 'prev' || job === 'back' || job === 'next' ? job : null;
}

/**
 * The same bar without the jobs a user placed by hand, so a job never appears
 * twice and one press never does two things. A screen key that the bar gives up
 * can hold a sound again, so `soundKeys` grows by that key.
 */
export function withoutJobs(plan: DeckNavPlan, jobs: DeckNavJob[]): DeckNavPlan {
  if (!jobs.length) return plan;
  const keys = plan.keys.filter((key) => !jobs.includes(key.job));
  if (keys.length === plan.keys.length) return plan;
  const freed = plan.keys.filter((key) => key.kind === 'key' && jobs.includes(key.job)).length;
  return { keys, soundKeys: plan.soundKeys + freed };
}
