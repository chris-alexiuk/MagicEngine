/**
 * MagicEngine rules engine.
 *
 *   - Pure and deterministic: no DOM, no clock, no Math.random. Same seed and
 *     same actions give the same game, in a Web Worker or on the server.
 *   - createGame() sets up; apply(state, action) is the only way state changes.
 *     It returns the new state plus the events it produced.
 *   - When a player must decide, state.pending says who and what.
 *   - Card behaviour comes from the compiled AST through registries (registry.ts);
 *     anything without a handler is resolved by hand.
 *   - Rules are cited as "CR x.y" next to the code that implements them;
 *     `pnpm rules:trace` turns those citations into docs/rules/TRACE.md.
 */
import './core-plugin.js';

export { apply, applyInPlace, foresee } from './actions.js';
export { cloneState, freezeCards } from './clone.js';
export { createGame, defaultConfig } from './setup.js';
export type { NewGameOptions, PlayerSetup } from './setup.js';
export { legalActions } from './legal.js';
export { actionFor, eventsFor, stateFromView, UNKNOWN_CARD, viewFor } from './view.js';
export type { Keep, PlayerView, SeenAction } from './view.js';
export { decidesFor } from './control-player.js';
export { planAutoTap } from './autotap.js';
export { manaMade } from './payment.js';
export { chars, hasKeyword, hasProtectionFrom, hasRule, hasType, manaAbilities, matchesFilter, power, protectionQualities, toughness, withStableChars } from './characteristics.js';
export type { Characteristics, FilterContext } from './characteristics.js';
export { activatedAbilities, flatten, spellPrograms } from './program.js';
export { canChooseTargets, defaultTargets, isLegalTarget, relatedPick, targetCandidates, targetingAs, targetPrompts, targetsRelated } from './targets.js';
export { attackRestriction, attackTax, fewestAttackers, attackTargets, combatLimits, mustAttack, blockDeclarationProblem, defendingPlayers, evasionProblem as blockProblem } from './combat.js';
export { anyColorChoices, emptyPool, parseManaCost, payFromPool } from './mana.js';
export { choiceModes, choicePrompts, costPromptOpen, costPrompts, defaultCastChoice, defaultChoiceAtX, whyNotActivated, withCharsCache, withCostAnswers, type CostPrompt } from './ui.js';
export type { ModeMenu } from './ui.js';
export { hasEffectHandler, hasStaticHandler, hasTriggerMatcher, installPlugin, installedPlugins } from './registry.js';
export type { EffectContext, EffectHandler, EffectResult, EnterReplacement, MechanicPlugin, TriggerCheck, TriggerMatcher } from './registry.js';
export * from './types.js';
export type { RngState, Seed } from './rng.js';
export { CREATURE_TYPES, learnCreatureTypes } from './creature-types.js';
export { forgetCards } from './caches.js';
export * from './history.js';
// For the tests of packages/engine, which this engine is held to as well.
export { createObject, faceOf, manaValueOf, moveObject, nameOf } from './zones.js';
export { maxHandSize } from './player-rules.js';
export { checkRules } from '../scripts/lib/rule-checks.js';
export const ruleChecks = (): { rule: string; says: string }[] => RULE_CHECKS;
import { RULE_CHECKS } from '../scripts/lib/rule-checks.js';
