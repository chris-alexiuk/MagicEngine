/**
 * The game host: what stands between the rules engine and whoever plays — people on one screen, players on a server,
 * programs in a simulation.
 *
 *   - match.ts: one game, held in one place. Actions come in from seats and are checked; each seat sees its own view.
 *   - stops.ts: whose priority is passed for them, and where they are asked.
 *   - loops.ts: "I do that again, n times" (CR 732), carried out by the engine rather than taken on trust.
 *   - dummy.ts: a seat that does nothing, and answers what it's asked with the plainest legal answer.
 */
export * from './targets.js';
export * from './stops.js';
export * from './dummy.js';
export * from './match.js';
export * from './loops.js';
