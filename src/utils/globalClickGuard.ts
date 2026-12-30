/**
 * AIICQB Global Multiple-Click Protection
 *
 * Guarantees across all modules, pages, forms, candidate portals, admin panels, and payment flows:
 * - First click executes and locks the trigger synchronously before async operations begin.
 * - Subsequent clicks while processing are silently ignored (zero alerts, toasts, or warnings).
 * - Trigger button is visually disabled with a loading spinner (except buttons marked data-no-spinner="true").
 * - Trigger automatically unlocks when the operation succeeds or fails.
 * - Independent buttons and unrelated controls continue working concurrently without interference.
 */

export interface InteractionLockState {
  id: string;
  btn: HTMLElement | null;
  form: HTMLFormElement | null;
  idempotencyKey: string;
  pendingOps: number;
  manualHolds: number;
  visualLocked: boolean;
  wasDisabled: boolean;
  observer: MutationObserver | null;
  graceTimer: ReturnType<typeof setTimeout> | null;
  safetyTimer: ReturnType<typeof setTimeout> | null;
  createdAt: number;
  released: boolean;
}

const EXCLUDED_SELECTOR = [
  'input[type="checkbox"]',
  'input[type="radio"]',
  'select',
  '[role="tab"]',
  '[role="switch"]',
  '[role="option"]',
  '[role="menuitem"]',
  '[role="radio"]',
  '[role="checkbox"]',
  '[data-allow-multi-click="true"]',
].join(', ');

const TELEMETRY_OR_BACKGROUND_URL_RE =
  /\/api\/(?:exams\/proctoring\/heartbeat|exams\/proctoring\/log-event|exams\/proctoring\/display-agent\/report|exams\/save-answers|realtime\/|auth\/refresh)|^\/(?:api\/)?realtime\//i;

const ACTION_OR_AUTH_URL_RE =
  /\/api\/|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|firestore\.googleapis\.com\/.*(?:commit|write)/i;

const SAFETY_UNLOCK_MS = 45000;
const PROVISIONAL_GRACE_MS = 120;

let installed = false;
let currentInteraction: InteractionLockState | null = null;
let inSyncDispatch = false;
let interactionSeq = 0;
const namedActionLocks = new Set<string>();

export function generateIdempotencyKey(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `idem_${crypto.randomUUID().replace(/-/g, '')}`;
    }
  } catch (_) {}
  return `idem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function isEligibleTrigger(el: EventTarget | null): HTMLElement | null {
  if (!(el instanceof Element)) return null;
  if (el.closest('[data-allow-multi-click="true"]')) return null;

  const trigger = el.closest('button, input[type="submit"], input[type="button"], [role="button"]') as HTMLElement | null;
  if (!trigger) return null;
  if (trigger.matches(EXCLUDED_SELECTOR) || trigger.closest(EXCLUDED_SELECTOR)) return null;
  return trigger;
}

function isTriggerAlreadyLocked(trigger: HTMLElement | null, form: HTMLFormElement | null): boolean {
  if (form && form.dataset.aicqbFormLock === '1') return true;
  if (!trigger) return false;
  if (trigger.dataset.aicqbLock === '1') return true;
  if ((trigger as HTMLButtonElement).disabled === true) return true;
  if (trigger.getAttribute('aria-disabled') === 'true') return true;
  return false;
}

function applyVisualLock(interaction: InteractionLockState): void {
  if (interaction.released || interaction.visualLocked) return;
  const { btn, form } = interaction;
  interaction.visualLocked = true;

  if (form && form.isConnected) {
    form.dataset.aicqbFormLock = '1';
  }

  if (btn && btn.isConnected) {
    const syncVisualAttrs = () => {
      if (interaction.released || !btn.isConnected) return;
      btn.dataset.aicqbLock = '1';
      btn.setAttribute('aria-disabled', 'true');
      btn.classList.add('aicqb-click-locked');

      if (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) {
        if (!btn.disabled) btn.disabled = true;
      }

      const noSpinner = btn.getAttribute('data-no-spinner') === 'true';
      const hasExistingReactSpinner = Boolean(btn.querySelector('.animate-spin'));
      if (!noSpinner && !hasExistingReactSpinner) {
        btn.classList.add('aicqb-btn-spinning');
        const text = (btn.textContent || '').trim();
        if (!text) {
          btn.classList.add('aicqb-btn-icon-only');
        } else {
          btn.classList.remove('aicqb-btn-icon-only');
        }
      } else {
        btn.classList.remove('aicqb-btn-spinning', 'aicqb-btn-icon-only');
      }
    };

    syncVisualAttrs();

    // Prevent React re-renders from dropping disabled/spinner attributes while async work is in progress
    if (!interaction.observer && typeof MutationObserver !== 'undefined') {
      let mutating = false;
      const obs = new MutationObserver(() => {
        if (mutating || interaction.released) return;
        const missingLock =
          btn.dataset.aicqbLock !== '1' ||
          ((btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) && !btn.disabled) ||
          !btn.classList.contains('aicqb-click-locked');
        if (missingLock) {
          mutating = true;
          try {
            syncVisualAttrs();
          } finally {
            mutating = false;
          }
        }
      });
      obs.observe(btn, { attributes: true, attributeFilter: ['disabled', 'class', 'aria-disabled'] });
      interaction.observer = obs;
    }
  }
}

function releaseInteraction(interaction: InteractionLockState | null): void {
  if (!interaction || interaction.released) return;
  interaction.released = true;

  if (interaction.graceTimer) {
    clearTimeout(interaction.graceTimer);
    interaction.graceTimer = null;
  }
  if (interaction.safetyTimer) {
    clearTimeout(interaction.safetyTimer);
    interaction.safetyTimer = null;
  }
  if (interaction.observer) {
    try {
      interaction.observer.disconnect();
    } catch (_) {}
    interaction.observer = null;
  }

  const { btn, form, wasDisabled } = interaction;
  if (form) {
    delete form.dataset.aicqbFormLock;
  }
  if (btn) {
    delete btn.dataset.aicqbLock;
    btn.classList.remove('aicqb-click-locked', 'aicqb-btn-spinning', 'aicqb-btn-icon-only');
    if (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) {
      if (!wasDisabled) {
        btn.disabled = false;
        btn.removeAttribute('aria-disabled');
      }
    } else if (!wasDisabled) {
      btn.removeAttribute('aria-disabled');
    }
  }

  if (currentInteraction === interaction) {
    currentInteraction = null;
  }
}

function tryUnlockIfIdle(interaction: InteractionLockState): void {
  if (interaction.released) return;
  if (interaction.pendingOps <= 0 && interaction.manualHolds <= 0) {
    releaseInteraction(interaction);
  }
}

function createInteraction(btn: HTMLElement | null, form: HTMLFormElement | null): InteractionLockState {
  interactionSeq += 1;
  const interaction: InteractionLockState = {
    id: `clk_${interactionSeq}`,
    btn,
    form,
    idempotencyKey: generateIdempotencyKey(),
    pendingOps: 0,
    manualHolds: 0,
    visualLocked: false,
    wasDisabled: Boolean(btn && (btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true')),
    observer: null,
    graceTimer: null,
    safetyTimer: null,
    createdAt: Date.now(),
    released: false,
  };

  if (btn) {
    btn.dataset.aicqbLock = '1';
  }
  if (form) {
    form.dataset.aicqbFormLock = '1';
  }

  currentInteraction = interaction;

  // Release synchronous UI toggles promptly if no async operation attaches within grace window
  interaction.graceTimer = setTimeout(() => {
    interaction.graceTimer = null;
    if (interaction.pendingOps === 0 && interaction.manualHolds === 0) {
      releaseInteraction(interaction);
    }
  }, PROVISIONAL_GRACE_MS);

  // Absolute failsafe so no hung network promise can leave a control locked forever
  interaction.safetyTimer = setTimeout(() => {
    releaseInteraction(interaction);
  }, SAFETY_UNLOCK_MS);

  return interaction;
}

/**
 * Returns the idempotency key associated with the active locked click interaction, if any.
 */
export function getActiveInteractionIdempotencyKey(): string {
  if (currentInteraction && !currentInteraction.released) {
    return currentInteraction.idempotencyKey;
  }
  return generateIdempotencyKey();
}

/**
 * Explicitly claims and locks the currently active click/submit button before `await` work begins.
 * Call the returned release function inside a `finally` block.
 */
export function lockActiveInteraction(): () => void {
  const interaction =
    currentInteraction && !currentInteraction.released && Date.now() - currentInteraction.createdAt < 2000
      ? currentInteraction
      : null;

  if (!interaction) {
    return () => {};
  }

  interaction.manualHolds += 1;
  applyVisualLock(interaction);

  let releasedHold = false;
  return () => {
    if (releasedHold) return;
    releasedHold = true;
    interaction.manualHolds = Math.max(0, interaction.manualHolds - 1);
    tryUnlockIfIdle(interaction);
  };
}

/**
 * Programmatic named lock for imperative flows (e.g. Razorpay launch/retry) so concurrent triggers
 * silently no-op and UI unlocks cleanly on completion or failure.
 */
export async function runWithClickLock<T>(actionKey: string, fn: () => Promise<T>): Promise<T | undefined> {
  if (namedActionLocks.has(actionKey)) {
    return undefined;
  }
  namedActionLocks.add(actionKey);
  const releaseBtn = lockActiveInteraction();
  try {
    return await fn();
  } finally {
    namedActionLocks.delete(actionKey);
    releaseBtn();
  }
}

export function isClickLockActive(actionKey: string): boolean {
  return namedActionLocks.has(actionKey);
}

function shouldBindFetchToInteraction(url: string, method: string, interaction: InteractionLockState): boolean {
  if (interaction.released) return false;
  if (TELEMETRY_OR_BACKGROUND_URL_RE.test(url)) return false;

  const upperMethod = method.toUpperCase();
  const ageMs = Date.now() - interaction.createdAt;

  // During synchronous event dispatch, any non-telemetry API/Firebase fetch belongs to this click
  if (inSyncDispatch && ACTION_OR_AUTH_URL_RE.test(url)) {
    return true;
  }

  // Within the short async handoff window (e.g. after a fast `await getIdToken()` / `await setPersistence()`),
  // bind mutations & Firebase Auth endpoints, while avoiding unrelated GET useEffect tab loads.
  if (ageMs <= 350) {
    if (upperMethod !== 'GET' && ACTION_OR_AUTH_URL_RE.test(url)) return true;
    if (/identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com/i.test(url)) return true;
  }

  return false;
}

export function installGlobalClickProtection(): void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') return;
  installed = true;

  // 1. Capture-phase click lock (runs before React synthetic event handlers)
  window.addEventListener(
    'click',
    (event: MouseEvent) => {
      if (!event.isTrusted && event.detail === 0) {
        // Allow programmatic .click() only if button itself isn't already locked
      }
      const trigger = isEligibleTrigger(event.target);
      if (!trigger) return;

      const parentForm = trigger.closest('form') as HTMLFormElement | null;
      const isSubmitButton =
        trigger.getAttribute('type') === 'submit' ||
        (trigger.tagName === 'BUTTON' && !trigger.hasAttribute('type') && Boolean(parentForm));
      const formToCheck = isSubmitButton ? parentForm : null;

      if (isTriggerAlreadyLocked(trigger, formToCheck)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        return;
      }

      createInteraction(trigger, formToCheck);
      inSyncDispatch = true;
      queueMicrotask(() => {
        inSyncDispatch = false;
      });
    },
    { capture: true }
  );

  // 2. Capture-phase form submit lock (covers Enter key submissions + double form submit)
  window.addEventListener(
    'submit',
    (event: SubmitEvent) => {
      const form = event.target instanceof HTMLFormElement ? event.target : null;
      if (!form) return;
      if (form.closest('[data-allow-multi-click="true"]')) return;

      const submitter =
        (event.submitter instanceof HTMLElement ? event.submitter : null) ||
        (currentInteraction && !currentInteraction.released && currentInteraction.form === form
          ? currentInteraction.btn
          : null) ||
        (form.querySelector('button[type="submit"], input[type="submit"], button:not([type])') as HTMLElement | null);

      // If this submit came immediately from the click interaction that just locked this same form, promote it cleanly
      const samePendingClick =
        currentInteraction &&
        !currentInteraction.released &&
        Date.now() - currentInteraction.createdAt < 100 &&
        (currentInteraction.form === form || (submitter && currentInteraction.btn === submitter));

      if (samePendingClick && currentInteraction) {
        currentInteraction.form = form;
        if (submitter && !currentInteraction.btn) {
          currentInteraction.btn = submitter;
        }
        form.dataset.aicqbFormLock = '1';
        inSyncDispatch = true;
        queueMicrotask(() => {
          inSyncDispatch = false;
        });
        return;
      }

      if (isTriggerAlreadyLocked(submitter, form)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        return;
      }

      createInteraction(submitter, form);
      inSyncDispatch = true;
      queueMicrotask(() => {
        inSyncDispatch = false;
      });
    },
    { capture: true }
  );

  // 3. Correlate fetch() calls initiated by active click/submit actions and attach X-Idempotency-Key
  const nativeFetch = window.fetch.bind(window);
  window.fetch = function wrappedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input instanceof Request
            ? input.url
            : '';
    const method = (init?.method || (input instanceof Request ? input.method : 'GET') || 'GET').toUpperCase();

    const interaction =
      currentInteraction && !currentInteraction.released && shouldBindFetchToInteraction(rawUrl, method, currentInteraction)
        ? currentInteraction
        : null;

    let patchedInit = init;
    if (
      interaction &&
      method !== 'GET' &&
      method !== 'HEAD' &&
      rawUrl.includes('/api/') &&
      !TELEMETRY_OR_BACKGROUND_URL_RE.test(rawUrl)
    ) {
      try {
        const headers = new Headers(
          init?.headers || (input instanceof Request ? input.headers : undefined)
        );
        if (!headers.has('X-Idempotency-Key') && !headers.has('x-idempotency-key')) {
          headers.set('X-Idempotency-Key', interaction.idempotencyKey);
        }
        patchedInit = { ...(init || {}), headers };
      } catch (_) {}
    }

    if (!interaction) {
      return nativeFetch(input as any, patchedInit);
    }

    interaction.pendingOps += 1;
    applyVisualLock(interaction);

    try {
      const respPromise = nativeFetch(input as any, patchedInit);
      return respPromise.finally(() => {
        interaction.pendingOps = Math.max(0, interaction.pendingOps - 1);
        tryUnlockIfIdle(interaction);
      });
    } catch (syncErr) {
      interaction.pendingOps = Math.max(0, interaction.pendingOps - 1);
      tryUnlockIfIdle(interaction);
      throw syncErr;
    }
  };
}
