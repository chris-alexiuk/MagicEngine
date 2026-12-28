/**
 * Does an ability need its source? Every ability the sandbox and the tour set off is resolved twice from the same moment, as
 * things are and with its source gone (crates/engine/src/checks/in_response.rs says more).
 *
 *   in-response.ts <cards.json.gz> [--card NAME]... [--text REGEX] [--top N] [--jobs N] [--other] [--token]
 *
 * Printed: the abilities that came out differently, with what was missing and what was new. Those that count themselves among
 * "creatures you control", or last only while the source is there, differ rightly.
 * --other: only the permanent a trigger is about goes, not the source. --token: the source is a token that has ceased to exist.
 */
import { inResponse } from '@mtg/engine/checks';
import { asked } from './cards-asked.js';
import { flag, jobs } from './cli.js';

const { pool, ids, props } = asked('in-response.ts <cards.json.gz> [--card NAME] [--text REGEX] [--top N]');
const r = inResponse(pool, ids, props, { jobs: jobs(), other: flag('--other'), token: flag('--token') });
for (const l of r.lines.sort()) console.log(l);
console.log(`${ids.length} cards, ${r.abilities} abilities resolved twice; ${r.same} came out the same, ${r.lines.length} didn't`);
