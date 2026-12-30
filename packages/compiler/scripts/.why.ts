// why.ts LO HI: for each unread line of cards ranked LO..HI, the first part that can't be read
import { readFileSync } from 'node:fs';
import { defaultRegistry } from '/home/claude/magicengine/packages/compiler/src/index.js';
const W = '/home/claude/work/cards/';
const [lo = '0', hi = '5000', re] = process.argv.slice(2);
const old = JSON.parse(readFileSync(W + 'rest.json', 'utf8'));
const cards = old.cards.filter((c: any) => (c.rank ?? 99999) >= +lo && (c.rank ?? 99999) < +hi).sort((a: any, b: any) => (a.rank ?? 99999) - (b.rank ?? 99999));
for (const c of cards) for (const f of c.faces) {
  const env = { cardName: c.name, faceName: f.name, typeLine: f.typeLine, manaCost: f.manaCost };
  const ok = (t: string, type = f.typeLine) => { const r = defaultRegistry.parse(t, { ...env, typeLine: type }); return !r.unparsed.length && !r.manualKeywords.length; };
  for (const l of [...f.unparsed, ...(f.manualKeywords ?? [])]) {
    if (re && !new RegExp(re).test(l)) continue;
    if (ok(l)) continue;
    let head = '', body = l.replace(/^[A-Z][A-Za-z' ,!?-]*(?:\d+)? — (?=[A-Z{])/, '');
    const trig = /^((?:When|Whenever|At) .+?, )(.+)$/s.exec(body), act = /^([^:"]+: )(.+)$/s.exec(body);
    let bad = '';
    if (trig) {
      // the longest prefix up to a comma that reads as a trigger
      const cuts = [...body.matchAll(/, /g)].map((m) => m.index!);
      let at = -1;
      for (const i of cuts) if (ok(`${body.slice(0, i)}, draw a card.`)) at = i;
      if (at < 0) bad = 'TRIGGER ' + body.slice(0, 160); else { head = body.slice(0, at + 2); body = body.slice(at + 2); }
    } else if (act) { if (!ok(act[1] + 'Draw a card.')) bad = 'COST ' + act[1]; else { head = act[1]; body = act[2]!; } }
    if (!bad) {
      const s = body.split(/(?<=\.)\s+(?=[A-Z])/);
      let k = 1; for (; k <= s.length; k++) if (!ok(head + s.slice(0, k).join(' '))) { const alone = k > 1; bad = (alone ? `[${k}/${s.length}] ` : '') + s.slice(k - 1, k + 1).join(' ').slice(0, 330) + (alone ? '   << ' + s.slice(0, k - 1).join(' ').slice(-90) : ''); break; }
    }
    console.log(`${c.rank ?? '-'} ${c.name.split(' // ')[0]} | ${bad || l}`);
  }
}
