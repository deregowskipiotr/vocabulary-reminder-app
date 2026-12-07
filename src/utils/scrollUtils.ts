/**
 * Utility for smooth scrolling to top and choreographed mobile transitions.
 * On mobile (< 768px): Uses a dedicated requestAnimationFrame cubic ease-out
 * animation with `{ behavior: 'instant' }` per frame (preventing CSS
 * `scroll-behavior: smooth` from fighting the animation), and swaps word state
 * mid-scroll so the new word glides in as the viewport arrives at the top.
 * On desktop (>= 768px): Uses native window.scrollTo({ behavior: 'smooth' })
 * to keep desktop behavior completely unchanged.
 */

let activeScrollRafId: number | null = null;
let pendingSwapAction: (() => void) | null = null;

// Smooth deceleration curve with immediate, crisp upward takeoff
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

// Fraction of the upward scroll at which the word state swaps mid-flight
const MOBILE_SWAP_PROGRESS = 0.32;

// Threshold below which the viewport is already considered at the top
const AT_TOP_THRESHOLD = 24;

/** Check if the user prefers reduced motion */
const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Scroll immediately to `y`, bypassing CSS `html { scroll-behavior: smooth }`
 * so per-frame RAF updates never fight the browser's native smooth scroller.
 */
const instantScrollTo = (y: number): void => {
  window.scrollTo({ top: y, left: 0, behavior: 'instant' });
};

/** Toggle CSS hook on the card stage to gently dim/lift during initial upward scroll */
const setMobileWordExiting = (exiting: boolean): void => {
  if (typeof document === 'undefined') return;
  const stage = document.querySelector<HTMLElement>('.mobile-word-stage');
  if (!stage) return;
  if (exiting) {
    stage.dataset.exiting = 'true';
  } else {
    delete stage.dataset.exiting;
  }
};

// Events that indicate the user is manually scrolling
const USER_SCROLL_EVENTS: string[] = ['wheel', 'touchstart', 'touchmove'];

/** Remove gesture listeners that cancel the animation */
const removeGestureListeners = (): void => {
  for (const evt of USER_SCROLL_EVENTS) {
    window.removeEventListener(evt, onUserScroll);
  }
};

/** Execute and clear any queued mid-scroll state update so clicks are never lost */
const flushPendingSwap = (): void => {
  setMobileWordExiting(false);
  if (pendingSwapAction) {
    const action = pendingSwapAction;
    pendingSwapAction = null;
    action();
  }
};

/** Handler: cancel the active animation when the user scrolls manually */
function onUserScroll(): void {
  cancelActiveScroll(true);
}

/**
 * Starts the mobile RAF scroll animation loop.
 * Respects prefers-reduced-motion (instant jump), cancels on user gestures,
 * and optionally triggers a queued state swap mid-flight.
 */
const startMobileScrollAnimation = (
  startY: number,
  swapAction?: () => void
): void => {
  // Reduced-motion: jump immediately, no animation
  if (prefersReducedMotion()) {
    setMobileWordExiting(false);
    instantScrollTo(0);
    if (swapAction) {
      swapAction();
    }
    return;
  }

  // Adaptive duration: brisk for short scrolls, silky for long cards
  const duration = Math.round(Math.min(540, Math.max(360, 280 + startY * 0.32)));
  // Slight 8ms head start so the very first RAF tick visibly lifts the viewport
  const startTime = performance.now() - 8;

  if (swapAction) {
    pendingSwapAction = swapAction;
    setMobileWordExiting(true);
  }

  // Listen for user-initiated scroll gestures so we can cancel cleanly
  for (const evt of USER_SCROLL_EVENTS) {
    window.addEventListener(evt, onUserScroll, { passive: true, once: true });
  }

  const step = (currentTime: number) => {
    const elapsed = Math.max(0, currentTime - startTime);
    const progress = Math.min(elapsed / duration, 1);
    const ease = easeOutCubic(progress);

    instantScrollTo(Math.round(startY * (1 - ease)));

    // Mid-flight swap: commit the new word while smoothly approaching the top
    if (pendingSwapAction && progress >= MOBILE_SWAP_PROGRESS) {
      flushPendingSwap();
    }

    if (progress < 1) {
      activeScrollRafId = requestAnimationFrame(step);
    } else {
      activeScrollRafId = null;
      instantScrollTo(0);
      removeGestureListeners();
      flushPendingSwap();
    }
  };

  activeScrollRafId = requestAnimationFrame(step);
};

/** Cancel any in-flight scroll animation (optionally flushing any queued word swap) */
const cancelActiveScroll = (shouldFlushPending = false): void => {
  if (activeScrollRafId !== null) {
    cancelAnimationFrame(activeScrollRafId);
    activeScrollRafId = null;
    removeGestureListeners();
  }
  if (shouldFlushPending) {
    flushPendingSwap();
  } else {
    setMobileWordExiting(false);
    pendingSwapAction = null;
  }
};

export const smoothScrollToTop = (overrideIsMobile?: boolean): void => {
  if (typeof window === 'undefined') return;

  const isMobile =
    typeof overrideIsMobile === 'boolean'
      ? overrideIsMobile
      : window.innerWidth < 768;

  // Always cancel any active scroll animation immediately to prevent fights
  cancelActiveScroll(true);

  if (isMobile) {
    const startY = window.scrollY || document.documentElement.scrollTop;
    if (startY <= 4) {
      instantScrollTo(0);
      return;
    }

    startMobileScrollAnimation(startY);
  } else {
    // Preserve desktop behavior 100% untouched
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
};

/**
 * Coordinated scroll + state action for mobile.
 *
 * On mobile (< 768px):
 *   1. If scrolled down, immediately glides the viewport upward while softly
 *      dimming the departing card (no abrupt content pop at the bottom).
 *   2. Swaps to the new word mid-flight (~32% scroll progress) so the new word's
 *      entrance animation settles smoothly right as the scroll lands at the top.
 *   3. If already near the top (<= 24px) or reduced-motion is enabled, commits
 *      immediately with no unnecessary delay.
 *
 * On desktop (>= 768px), runs the action then native smooth-scroll (unchanged).
 */
export const scrollThenAct = (action: () => void): void => {
  if (typeof window === 'undefined') {
    action();
    return;
  }

  const isMobile = window.innerWidth < 768;

  if (isMobile) {
    // Complete any earlier mid-flight click so rapid taps never drop navigation steps
    cancelActiveScroll(true);

    const startY = window.scrollY || document.documentElement.scrollTop;

    if (startY <= AT_TOP_THRESHOLD || prefersReducedMotion()) {
      if (startY > 0) {
        instantScrollTo(0);
      }
      action();
      return;
    }

    startMobileScrollAnimation(startY, action);
  } else {
    // Desktop: action first, then native smooth scroll (unchanged)
    cancelActiveScroll(true);
    action();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
};
