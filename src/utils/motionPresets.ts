import type { Transition } from 'motion/react';

/**
 * Shared spring-physics vocabulary calibrated for native macOS / Linear / Craft feel:
 * - Zero muddy bounce, crisp initial velocity, smooth damped landing.
 */
export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 38,
  mass: 0.65,
};

export const SPRING_PANEL: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 35,
  mass: 0.78,
};

export const SPRING_GENTLE: Transition = {
  type: 'spring',
  stiffness: 340,
  damping: 32,
  mass: 0.85,
};

/**
 * Tactile macOS Spotlight / Linear dialog spring:
 * Crisp upward acceleration, subtle natural settle, zero rubbery bounce.
 */
export const SPRING_DIALOG: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 34,
  mass: 0.72,
};

/**
 * High-velocity floating menu / context-menu / popover spring.
 */
export const SPRING_POPOVER: Transition = {
  type: 'spring',
  stiffness: 560,
  damping: 36,
  mass: 0.58,
};

/**
 * Decisive, fast exit curve — exits should get out of the user's way immediately.
 */
export const EXIT_FAST: Transition = {
  duration: 0.13,
  ease: [0.32, 0, 0.67, 0],
};

export const EASE_SCRIM_IN: Transition = {
  duration: 0.18,
  ease: [0.16, 1, 0.3, 1],
};

export const EASE_CROSSFADE: Transition = {
  duration: 0.14,
  ease: [0.22, 1, 0.36, 1],
};
