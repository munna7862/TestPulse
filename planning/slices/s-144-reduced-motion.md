# S-144: Reduced motion

Milestone: P09-S03 task 7 · FR-UX-05.

- One global rule in `apps/web/src/app/globals.css`: under `prefers-reduced-motion: reduce`, every animation and
  transition finishes at once (0.01 ms, one iteration, no delay) and smooth scrolling jumps. Pulsing skeletons, status
  dots and the "Waking up" dot stand still; hover colour changes become instant.
- A very short duration rather than `none` keeps `animationend` and `transitionend` firing, so nothing that waits for
  them hangs.

Acceptance: SC-UX-007 (`apps/web/e2e/reduced-motion.spec.ts`).
