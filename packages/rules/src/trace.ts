import type { RulesDoc } from './parse.js';
import { sectionOf } from './parse.js';

/**
 * Rule citations in source are written "CR 117.3a", or "CR 117.3a, 117.3c" for several.
 * Code citations mean "implemented here"; test citations mean "checked here"; a rule check
 * (crates/engine/src/rule_checks.rs, `rule: "704.5f"`) means "stated as a property and verified in every random game".
 */
export const CITATION = /\bCR\s+(\d{3}(?:\.\d+[a-z]*)?\b(?:,\s+\d{3}\.\d+[a-z]*\b)*)/g;
const RULE_CHECK = /\brule:\s*['"](\d{3}(?:\.\d+[a-z]*)?)['"]/g;

export interface Citation {
  rule: string;
  file: string;
  line: number;
  kind: 'code' | 'test' | 'check';
}

/** The rules stated as properties in a rule-checks file: its `rule: '…'` entries. */
export function findRuleChecks(source: string, file: string): Citation[] {
  const out: Citation[] = [];
  source.split('\n').forEach((text, i) => {
    for (const m of text.matchAll(RULE_CHECK)) out.push({ rule: m[1]!, file, line: i + 1, kind: 'check' });
  });
  return out;
}

/**
 * The text of each cited rule as it was when the code citing it was last looked at against it (docs/rules/PINNED.json).
 * The rules change a few times a year: a cited rule whose text no longer matches its pin is one to read again.
 */
export interface Pins {
  effectiveDate?: string;
  rules: Record<string, string>;
}

export interface PinProblem {
  rule: string;
  /** 'changed': the rule reads differently now; 'unpinned': cited, never pinned (run the trace). */
  kind: 'changed' | 'unpinned';
  was?: string;
  now: string;
  cited: Citation[];
}

/** Cited rules whose text differs from the pinned text, or that were never pinned. */
export function pinProblems(doc: RulesDoc, pins: Pins, report: TraceReport): PinProblem[] {
  const out: PinProblem[] = [];
  for (const row of report.rows) {
    const now = doc.rules[row.rule]?.text ?? '';
    const was = pins.rules[row.rule];
    const cited = [...row.code, ...row.tests, ...row.checks];
    if (was === undefined) out.push({ rule: row.rule, kind: 'unpinned', now, cited });
    else if (was !== now) out.push({ rule: row.rule, kind: 'changed', was, now, cited });
  }
  return out;
}

/** The pins with every cited rule that has none added (`all`: and every pin brought up to the rule's text now). */
export function pinned(doc: RulesDoc, pins: Pins, report: TraceReport, all = false, only?: Set<string>): Pins {
  const rules: Record<string, string> = {};
  for (const row of report.rows) {
    const now = doc.rules[row.rule]?.text ?? '';
    const was = pins.rules[row.rule];
    rules[row.rule] = was === undefined || (all && (!only || only.has(row.rule))) ? now : was;
  }
  return { ...(doc.effectiveDate ? { effectiveDate: doc.effectiveDate } : {}), rules };
}

/** What differs between two versions of the rules: rules added, removed, and reworded. */
export function diffRules(before: RulesDoc, after: RulesDoc): { added: string[]; removed: string[]; changed: string[] } {
  const a = before.rules;
  const b = after.rules;
  return {
    added: Object.keys(b).filter((id) => !a[id]).sort(compareRuleIds),
    removed: Object.keys(a).filter((id) => !b[id]).sort(compareRuleIds),
    changed: Object.keys(b).filter((id) => a[id] && a[id]!.text !== b[id]!.text).sort(compareRuleIds),
  };
}

export function findCitations(source: string, file: string, kind: Citation['kind']): Citation[] {
  const out: Citation[] = [];
  source.split('\n').forEach((text, i) => {
    for (const m of text.matchAll(CITATION)) for (const rule of m[1]!.split(/,\s+/)) out.push({ rule, file, line: i + 1, kind });
  });
  return out;
}

export interface TraceRow {
  rule: string;
  code: Citation[];
  tests: Citation[];
  checks: Citation[];
}

export interface TraceReport {
  effectiveDate?: string;
  rows: TraceRow[];
  unknown: Citation[];
  bySection: { section: string; title: string; total: number; implemented: number; tested: number }[];
}

export function buildTrace(doc: RulesDoc | null, citations: Citation[]): TraceReport {
  const rows = new Map<string, TraceRow>();
  const unknown: Citation[] = [];
  for (const c of citations) {
    if (doc && !doc.rules[c.rule]) {
      unknown.push(c);
      continue;
    }
    const row = rows.get(c.rule) ?? { rule: c.rule, code: [], tests: [], checks: [] };
    (c.kind === 'code' ? row.code : c.kind === 'test' ? row.tests : row.checks).push(c);
    rows.set(c.rule, row);
  }

  const sorted = [...rows.values()].sort((a, b) => compareRuleIds(a.rule, b.rule));
  const bySection: TraceReport['bySection'] = [];
  if (doc) {
    for (const chapter of doc.chapters) {
      for (const section of chapter.sections) {
        const inSection = sorted.filter((r) => sectionOf(r.rule) === section);
        if (inSection.length === 0) continue;
        const total = Object.keys(doc.rules).filter((id) => sectionOf(id) === section && id !== section).length;
        bySection.push({
          section,
          title: doc.rules[section]?.text ?? '',
          total,
          implemented: inSection.filter((r) => r.code.length > 0).length,
          tested: inSection.filter((r) => r.tests.length > 0).length,
        });
      }
    }
  }
  return { ...(doc?.effectiveDate ? { effectiveDate: doc.effectiveDate } : {}), rows: sorted, unknown, bySection };
}

/** Orders "100.1a" < "100.2" < "100.10" < "101". */
export function compareRuleIds(a: string, b: string): number {
  const parse = (id: string) => {
    const m = /^(\d{3})(?:\.(\d+)([a-z]*))?$/.exec(id);
    return m ? [Number(m[1]), Number(m[2] ?? -1), m[3] ?? ''] as const : ([0, 0, id] as const);
  };
  const [as, an, al] = parse(a);
  const [bs, bn, bl] = parse(b);
  return as - bs || an - bn || (al.length - bl.length) || al.localeCompare(bl);
}

export function traceMarkdown(report: TraceReport, doc: RulesDoc | null): string {
  const snippet = (id: string) => {
    const text = doc?.rules[id]?.text.split('\n')[0] ?? '';
    return text.length > 90 ? `${text.slice(0, 87)}…` : text;
  };
  const where = (cs: Citation[]) =>
    cs.length === 0 ? '' : [...new Set(cs.map((c) => `${c.file.split('/').pop()}:${c.line}`))].slice(0, 3).join(', ');
  const lines = [
    '# Comprehensive Rules trace',
    '',
    report.effectiveDate ? `Against the rules effective ${report.effectiveDate}.` : 'Rules text not available yet; citations are unchecked.',
    'Generated by `pnpm rules:trace` from `CR x.y` citations in the engine. Do not edit by hand.',
    '',
    `${report.rows.filter((r) => r.code.length).length} rules implemented, ${report.rows.filter((r) => r.tests.length).length} tested, ${report.rows.filter((r) => r.checks.length).length} stated as a property and checked in every random game.`,
    '',
  ];
  if (report.unknown.length) {
    lines.push('## Citations of rules that do not exist', '');
    for (const c of report.unknown) lines.push(`- CR ${c.rule} at ${c.file}:${c.line}`);
    lines.push('');
  }
  if (report.bySection.length) {
    lines.push('## By section', '', '| Section | Rules | Implemented | Tested |', '|---|---:|---:|---:|');
    for (const s of report.bySection) lines.push(`| ${s.section}. ${s.title} | ${s.total} | ${s.implemented} | ${s.tested} |`);
    lines.push('');
  }
  lines.push('## Cited rules', '', '| Rule | Text | Code | Tests | Checked in play |', '|---|---|---|---|---|');
  for (const r of report.rows) {
    lines.push(`| ${r.rule} | ${snippet(r.rule).replace(/\|/g, '\\|')} | ${where(r.code)} | ${where(r.tests)} | ${r.checks.length ? 'yes' : ''} |`);
  }
  lines.push('');
  return lines.join('\n');
}
