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

export const EASE_CROSSFADE: Transition = {
  duration: 0.14,
  ease: [0.22, 1, 0.36, 1],
};
