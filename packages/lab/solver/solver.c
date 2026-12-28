/*
 * The opening turns of one deck, solved: the best that can be done with these cards by turn N, not knowing what will be
 * drawn. An expectimax: a player's choices are searched through, what the library decides is averaged over.
 *
 * Nothing here knows a card by name. What a card does early is its sheet (src/sheets.ts, read from the rules text the engine
 * runs on): one of the KINDS below with its numbers. A card of a known kind is data; a new way to play is a new kind.
 *
 * Several questions are answered at once (OBJECTIVES: the goal at all, the goal with one answer to disruption still in hand,
 * with two, against this table or that): every position has one value for each, and each is played as well as it can be for
 * its own sake.
 *
 * A turn is looked at as a whole: every position that can be reached in it without anything unknown happening (Turn), the
 * best goal among them, and then what is left to the library — cards drawn in the turn, and the turns after it. Of positions
 * to go on from, only those are looked at that no other one covers.
 *
 * Shortcuts that lose nothing:
 *  - Mana remembers which colours it can be (a pool counts units by the set of colours each could still be), so the colour is
 *    chosen when it is spent. A card that was looked for is the same: a "wild" card, chosen when it is played.
 *  - What untaps by itself is tapped at once; what is used up (Lotus Petal, a Treasure, a fetch land) only to pay for something.
 *  - A position that can't come to anything any more (bound) is not looked at.
 * Built with cc for the long runs and as WebAssembly for the page (build.sh).
 */
#include <stdint.h>
typedef uint8_t u8;
typedef uint16_t u16;
typedef uint32_t u32;
typedef uint64_t u64;
typedef int32_t i32;

#define NCOL 3 /* the deck's colours: U B R here; what they are is the caller's business */
#define NM (1 << NCOL)
#define ANY (NM - 1)
#define MAXC 128
#define MAXO 32
#define BACKUP 24 /* goals from here on are other plans; below, ways to the star */
#define NF 6

/* ---- small things ------------------------------------------------------------------------------------------------ */
#ifdef __wasm__
typedef unsigned long size_t;
void *memcpy(void *d, const void *s, unsigned long n) { u8 *a = d; const u8 *b = s; while (n--) *a++ = *b++; return d; }
int memcmp(const void *x, const void *y, unsigned long n) { const u8 *a = x, *b = y; for (; n--; a++, b++) if (*a != *b) return *a - *b; return 0; }
void *memset(void *d, int v, unsigned long n) { u8 *a = d; while (n--) *a++ = (u8)v; return d; }
#else
#include <string.h>
#endif

typedef struct { u64 w[2]; } Set;
static inline int has(const Set *s, int i) { return (s->w[i >> 6] >> (i & 63)) & 1; }
static inline void add(Set *s, int i) { s->w[i >> 6] |= 1ull << (i & 63); }
static inline void del(Set *s, int i) { s->w[i >> 6] &= ~(1ull << (i & 63)); }
static inline int count(const Set *s) { return __builtin_popcountll(s->w[0]) + __builtin_popcountll(s->w[1]); }
static inline int none(const Set *s) { return !(s->w[0] | s->w[1]); }
static inline Set and(Set a, Set b) { a.w[0] &= b.w[0]; a.w[1] &= b.w[1]; return a; }
static inline Set or(Set a, Set b) { a.w[0] |= b.w[0]; a.w[1] |= b.w[1]; return a; }
static inline Set minus(Set a, Set b) { a.w[0] &= ~b.w[0]; a.w[1] &= ~b.w[1]; return a; }
static inline int hits(const Set *a, const Set *b) { return ((a->w[0] & b->w[0]) | (a->w[1] & b->w[1])) != 0; }
/* for each card i of the set (copied first); `break` in it only goes on to the next one */
#define EACH(i, S) for (Set i##_s = (S); !none(&i##_s);) for (int i = i##_s.w[0] ? __builtin_ctzll(i##_s.w[0]) : 64 + __builtin_ctzll(i##_s.w[1]), i##_once = (del(&i##_s, i), 1); i##_once; i##_once = 0)

static u64 rng;
static u64 mix(u64 x) { x ^= x >> 30; x *= 0xbf58476d1ce4e5b9ull; x ^= x >> 27; x *= 0x94d049bb133111ebull; return x ^ (x >> 31); }
static u64 rnd(void) { rng += 0x9e3779b97f4a7c15ull; return mix(rng); }
static int below(int n) { return (int)(((rnd() >> 32) * (u64)n) >> 32); }

/* ---- sheets ------------------------------------------------------------------------------------------------------- */
enum {
  BLANK, LAND, FETCH, ROCK, RITUAL, TUTOR, DRAW, POLY, REANIMATE, SHOW, CAULDRON, STAFF, CLAW, BESEECH, GAMBLE, PACT, JESKA, FILTH,
  LED, OUTLET, ENGINE, GOALSPELL, EXTRA, WHEEL, TOKEN, TREASURE, BOARD, MANTLE, CREATURE, SONG,
  /* and sets of cards that aren't a kind of their own: look for a card; put one on top; draw as others play; put the star in the
     graveyard; counter free spells; are the star, a spell cast for what it does */
  LOOKS, TOPS, FEEDS, BURIES, BAUBLES, STARS, NKINDS
};
enum { T_LAND = 1, T_ART = 2, T_CRE = 4, T_ENC = 8, T_INS = 16, T_SOR = 32, T_PW = 64 };
enum {
  F_TAPPED = 1, F_STAYS = 2 /* doesn't untap */, F_SACSELF = 4, F_DRUM = 8, F_METAL = 16, F_AMBER = 32, F_OPPLAND = 64, F_CITY = 128,
  F_TOWER = 256, F_SACCRE = 512, F_IMPRINT = 1024, F_DIAMOND = 2048, F_LUCK = 4096, F_ARTONLY = 8192, F_NECRO = 16384, F_TWO = 32768 /* needs two creatures */,
  F_BAUBLE = 65536, F_INSTANT = 131072, F_NOGY = 262144 /* exiles what would be buried */, F_THRESHOLD = 524288, F_UPKEEP = 1048576 /* gone in the next upkeep */, F_KIND = 2097152 /* wants a creature that is nothing else */, F_NODISC = 4194304 /* exiles what is discarded */, F_DEBT = 8388608 /* to be paid for next upkeep, with the game */,
  F_GUIDE = 16777216 /* not cast, but exiled from the hand */, F_EARLY = 33554432 /* enters tapped from turn four on */,
  F_RETRACE = 67108864 /* discarded, it can still be cast, for a land card from the hand */, F_CASH = 134217728 /* {1}, {T}, sacrificed: a card */
};
enum { TRICK_OFFER = 1, TRICK_DAZE, TRICK_CHAIN, TRICK_SWAN };
enum { TO_HAND, TO_TOP, TO_GRAVE };
/* how a protection spell is cast while the key spell is on the stack: any one of these */
enum { P_MANA = 1, P_FREE = 2, P_COMMANDER = 4, P_PITCH1 = 8, P_PITCH2 = 16, P_ISLAND = 32, P_BOARD = 64 };

typedef struct { u8 g, p[NCOL]; } Cost;
typedef struct {
  u8 kind, types, colors, mv;
  Cost cost;
  u8 n, mask, n2, mask2, alt, altMask, filter, dest, prot, protWays, goal, cls, sub, seek, trick, gain, useful, feeds;
  u8 stop, stopWays, keep; /* on another's turn: which of the cards that could stop a win of theirs it is, how it is paid for then, and how much one would rather keep it */
  Cost protCost;
  u32 flags;
} Sheet;

#define FIELDS 40
static Sheet S[MAXC];
static int NC, NCLS, GRIS;              /* cards in the library at first; kinds of card; the card this is all about */
static Cost CMD[2]; static u8 CMDCOL[2]; static int NCMD, CMDUSE[2], CMDMV[2], CMDONLY[2];
static Set ALL, FILT[NF], LANDS, ARTS, CRES, BLUE, PROTS, ISLANDS, USEFUL, TOPINST, FREEART, SAFEPERM, DRAWS, TAKE;
static Set WANTING; /* what is paid for with a card of a colour from the hand */
static int APART; /* Lion's Eye Diamond isn't cracked while a tutor looks: to see what that is worth */
static Set CASH;    /* on the battlefield, a card for {1} */
static Set SEEKERS; /* cards that look for a card and do nothing else: looked for themselves only with Lion's Eye Diamond, or by what finds only some cards */
static Set KINDS[NKINDS]; /* the cards of each kind */
static int LASTTURN = 2; /* the last turn any question counts */
static Set WEARS; static u8 NTHWEAR[MAXC]; static int WEAR; /* lands that last two or three turns (Sandstone Needle, Gemstone Mine), and whether that is looked at: only in a game that goes on */
static u32 NOSTEP; /* of ENDS, those the game being played on is about: cast to win, not to go on from */
static u32 ENDS; /* the goals that are won as soon as the card lies there and goes on giving (Necropotence): what is done with it later is no other win */
#define TURNS 7 /* turns are numbered from 1 and may go up to 6 */
static int HORIZON = 2, JESKA_N = 6, OPPCRE = 1, STARTING = 0, NECRO_N = 18;
/* what lies there and draws a card as the others play (Rhystic Study, Mystic Remora: `feeds` 1 and 2): so many cards from the end
   of that turn of mine to the next, in some cases */
#define NFED 2
#define CASES 6
static u8 FED[4][NFED][TURNS][CASES]; /* from each seat */
static int SEAT = 1;
static int OPPMASK[TURNS] = {0, 0, ANY, ANY, ANY, ANY, ANY}, OPPLAND[4][2][NCOL]; /* the colours opponents' lands could make on each of your turns; and how often in a thousand, by seat, on your first and later */
static int S_DRAW1 = 6, S_JESKA = 6, S_WHEEL = 6, S_NECRO = 4, S_PLACES = 2;
static long BUDGET = 4000000;
static long CLOSE = 4000; /* positions looked at in one last turn */
static long SOFT = 200000; /* after so many positions for a hand, chance is tried in fewer ways */

/* ---- objectives --------------------------------------------------------------------------------------------------- */
typedef struct { u32 goals; int last; int layers; int table; float weight; float still[TURNS]; } Objective; /* still: how likely the game still goes on by that turn, and nobody has won it */
static Objective O[MAXO];
static int NO, ASKED; /* questions; as many as were asked, while only the first of them is looked at (`best`) */
static u32 FULL[32];     /* for each goal, which protections are a layer for it */
#define NTAB 64
/* a table: for a goal and a turn, samples of what the opponents answer with; each answer is the protections that beat it */
typedef struct { int off, n; float live; } Table;
static Table TAB[NTAB][32][TURNS][2]; /* table, goal, turn, storm of three or more */
static u32 *ANSWERS; /* n answers, then each one's beaten-by mask */
/* MISSTEP: an answer (the highest bit of it is set) that somebody has only for a spell that costs one mana: on the way to the goal (`pad[0]`
   of a position: there was one this turn, or in the first two), or one that protects it */
#define MISSTEP 0x80000000u
static int ONES;  /* whether that is looked at */
static u32 CHEAP; /* protections that cost one mana */

/* ---- a position ---------------------------------------------------------------------------------------------------- */
enum { AWAY, SICK, READY, SPENT }; /* a commander: in the command zone, just arrived, untapped, tapped */
enum { FL_SOUGHT = 1 /* Vexing Bauble was looked for: to protect, not for any card at random */, FL_MANTLE = 2, FL_EXTRA = 4, FL_LUCK = 8, FL_NECRO = 16, FL_LAST = 32, FL_AFAR = 64 /* a card looked for lies in exile: it can be played, not given up */, FL_BACK = 128 /* the next draw is a card put back on top (Brainstorm): one not wanted now, so nothing new */ };
typedef struct {
  Set H, E, U, T, G, L; /* hand, exiled and playable, battlefield untapped, tapped, graveyard, library */
  u8 pool[NM];
  u8 turn, land, tre, tok;
  u8 cz[2], tax[2];
  u8 wild[NF];
  u8 top, storm, imp, fl, art, lim;
  u8 fed; /* which of them (`feeds`, bits) lay there while the others played: cards still to come */
  u8 worn; /* two bits for each land that wears out (WEARS): counters gone; 3: it came this turn, tapped */
  u8 pad[2];
} State;
_Static_assert(sizeof(State) == 128, "a position is 128 bytes");

typedef struct { u8 op, a, b, c; } Move; /* what was done: for telling the line */
/* what the library or chance decides after a move */
enum { CH_NONE, CH_DRAW, CH_LOOT, CH_EXILE, CH_WHEEL, CH_DISCARD, CH_PACT, CH_NEXT };
enum { M_NONE, M_LAND, M_CAST, M_GOAL, M_TRICK, M_EQUIP, M_CLAW, M_LED, M_RECAST, M_END, M_UPKEEP, M_DAZE, M_CHAIN };

#define MAXPATH 40
typedef struct { Move m[MAXPATH]; int n; u8 left[NM]; } Path; /* left: mana that was over as the turn ended */

static long nodes, spent_out;
static int JESKA_MASK = 4;
/* the last turn there is: of those that count, or before the game is lost for an extra turn (Final Fortune) */
static int final(const State *s) { return (s->turn >= HORIZON || s->fl & FL_LAST) && !(s->fl & FL_EXTRA); }
static inline int onBoard(int z) { return z != AWAY; }
static inline int myCreatures(const State *s) { return s->tok + onBoard(s->cz[0]) + (NCMD > 1 && onBoard(s->cz[1])); }
/* one that this Polymorph can use */
static inline int fit(const State *s, u32 flags) { return flags & F_KIND ? s->tok || (CMDONLY[0] && onBoard(s->cz[0])) || (NCMD > 1 && CMDONLY[1] && onBoard(s->cz[1])) : myCreatures(s) > 0; }
static inline int bauble(const State *s) { Set b = or(s->U, s->T); return hits(&b, &KINDS[BAUBLES]); }

/* lim: how many cards of the hand may be used yet (after Necropotence seven are kept, whichever they turn out to be); 255 all, OVER one too many */
#define OVER 128
static inline void take(State *t, int c) { if (has(&t->H, c)) { del(&t->H, c); if (t->lim != 255) t->lim = t->lim && t->lim != OVER ? t->lim - 1 : OVER; } else del(&t->E, c); }
static Set NODISC, NOGY, NECROS; /* what lies there after Necropotence or its like: discards are exiled, everything is */
static inline int among(const State *t, const Set *k) { Set b = or(t->U, t->T); return hits(&b, k); }
/* a card discarded */
static inline void drop(State *t, int c) { if (!(t->fl & FL_NECRO) || !(among(t, &NODISC) || among(t, &NOGY))) add(&t->G, c); }
static inline int maySpend(const State *s) { return s->lim && s->lim != OVER; }
static inline void had(State *t) { if (t->lim != 255 && t->lim != OVER) t->lim++; } /* a card looked for, as it is used: it is none of those kept */
/* a card drawn, or back in hand: where seven are kept it lies with those that may be played besides (E) */
static inline void arrive(State *t, int c) { add(t->lim != 255 ? &t->E : &t->H, c); }

/* ---- paying -------------------------------------------------------------------------------------------------------- */
static const u8 ORD[NM] = {0, 1, 2, 4, 3, 5, 6, 7};
typedef struct { u64 p[48]; int n; } Pools;
static inline u64 pk(const u8 *p) { u64 x; memcpy(&x, p, 8); return x; }

static void payRec(u8 *pool, Cost *c, int col, int from, Pools *out) {
  while (col < NCOL && !c->p[col]) col++, from = 0;
  if (col < NCOL) {
    c->p[col]--;
    for (int j = from; j < NM; j++) {
      int m = ORD[j];
      if (!pool[m] || !(m >> col & 1)) continue;
      int less = 0;
      for (int k = 0; k < NM && !less; k++) less = k != m && pool[k] && (k & m) == k && (k >> col & 1);
      if (less) continue;
      pool[m]--;
      payRec(pool, c, col, j, out);
      pool[m]++;
    }
    c->p[col]++;
    return;
  }
  if (c->g) {
    c->g--;
    if (col == NCOL) from = 0, col = NCOL + 1; /* generic mana starts its own order */
    for (int j = from; j < NM; j++) {
      int m = ORD[j];
      if (!pool[m]) continue;
      int less = 0;
      for (int k = 0; k < NM && !less; k++) less = k != m && pool[k] && (k & m) == k;
      if (less) continue;
      pool[m]--;
      payRec(pool, c, col, j, out);
      pool[m]++;
    }
    c->g++;
    return;
  }
  u64 x = pk(pool);
  for (int i = 0; i < out->n; i++) if (out->p[i] == x) return;
  if (out->n < 48) out->p[out->n++] = x;
}
static int total(const u8 *p) { int n = 0; for (int i = 0; i < NM; i++) n += p[i]; return n; }
static int cost(Cost c) { int n = c.g; for (int i = 0; i < NCOL; i++) n += c.p[i]; return n; }

/* what is used up to make mana, only when it is needed */
typedef struct { u8 typ, a, b, n, mask; } Man;
enum { MAN_TREASURE, MAN_SACSELF, MAN_TAP, MAN_ALT, MAN_TOWER, MAN_FETCH };
static int manual(const State *s, Man *out) {
  int k = 0;
  if (s->tre) out[k++] = (Man){MAN_TREASURE, 0, 0, 1, ANY};
  int fin = final(s);
  EACH(c, s->U) {
    if (k > 24) continue;
    const Sheet *h = &S[c];
    if (h->kind == ROCK && (h->flags & F_SACSELF)) out[k++] = (Man){MAN_SACSELF, c, 0, h->n, h->mask};
    else if (h->kind == ROCK && (h->flags & F_STAYS) && !fin) out[k++] = (Man){MAN_TAP, c, 0, h->n, h->mask};
    else if (h->kind == LAND && (h->flags & F_TOWER)) {
      out[k++] = (Man){MAN_TAP, c, 0, h->n, h->mask};
      if (myCreatures(s)) out[k++] = (Man){MAN_TOWER, c, 0, h->alt, h->altMask};
    } else if (h->kind == LAND && h->alt && !fin) {
      out[k++] = (Man){MAN_TAP, c, 0, h->n, h->mask};
      out[k++] = (Man){MAN_ALT, c, 0, h->alt, h->altMask};
    } else if (h->kind == FETCH) {
      u8 seen[NM * 2] = {0};
      EACH(l, and(s->L, LANDS)) {
        if (!(S[l].sub & h->seek) || S[l].flags & F_TAPPED) continue;
        int key = S[l].mask + (S[l].sub & 2 ? NM : 0);
        if (seen[key]) continue;
        seen[key] = 1;
        out[k++] = (Man){MAN_FETCH, c, l, S[l].n, S[l].mask};
      }
    }
  }
  return k;
}
static void sacCreature(State *t) {
  if (t->tok) t->tok--;
  else if (onBoard(t->cz[0])) t->cz[0] = AWAY, t->tax[0]++, t->fl &= ~FL_MANTLE;
  else if (NCMD > 1 && onBoard(t->cz[1])) t->cz[1] = AWAY, t->tax[1]++;
}
static void use(State *t, const Man *m) {
  t->pool[m->mask] += m->n;
  switch (m->typ) {
    case MAN_TREASURE: t->tre--; break;
    case MAN_SACSELF: del(&t->U, m->a); add(&t->G, m->a); break;
    case MAN_TAP: del(&t->U, m->a); add(&t->T, m->a); break;
    case MAN_ALT: del(&t->U, m->a); add(&t->G, m->a); break;
    case MAN_TOWER: del(&t->U, m->a); add(&t->T, m->a); sacCreature(t); break;
    case MAN_FETCH: del(&t->U, m->a); add(&t->G, m->a); del(&t->L, m->b); add(&t->T, m->b); break;
  }
}
typedef struct { State s[24]; int n; } States;
static int payable(const u8 *pool, Cost c) {
  if (total(pool) < cost(c)) return 0;
  Pools p; p.n = 0;
  u8 q[NM]; memcpy(q, pool, NM);
  payRec(q, &c, 0, 0, &p);
  return p.n > 0;
}
static void payWith(const State *s, Cost c, const Man *ms, int nm, int from, int *used, int nu, States *out) {
  Pools p; p.n = 0;
  if (total(s->pool) >= cost(c)) {
    u8 q[NM]; memcpy(q, s->pool, NM);
    payRec(q, &c, 0, 0, &p);
  }
  if (p.n) {
    /* nothing used up for nothing */
    for (int i = 0; i + 1 < nu; i++) {
      u8 q[NM]; memcpy(q, s->pool, NM);
      const Man *m = &ms[used[i]];
      if (q[m->mask] >= m->n) { q[m->mask] -= m->n; if (payable(q, c)) return; }
    }
    for (int i = 0; i < p.n && out->n < 24; i++) {
      State *t = &out->s[out->n];
      *t = *s;
      memcpy(t->pool, &p.p[i], NM);
      int dup = 0;
      for (int k = 0; k < out->n && !dup; k++) dup = !memcmp(&out->s[k], t, sizeof *t);
      if (!dup) out->n++;
    }
    return;
  }
  if (nu >= 6) return;
  for (int i = from; i < nm; i++) {
    /* one use of each source (its ways are next to each other), a Treasure as often as there are */
    int clash = 0;
    for (int k = 0; k < nu && !clash; k++) clash = ms[used[k]].typ != MAN_TREASURE && ms[used[k]].a == ms[i].a && ms[i].typ != MAN_TREASURE;
    if (clash || (ms[i].typ == MAN_TREASURE && !s->tre) || (ms[i].typ == MAN_TOWER && !myCreatures(s)) || (ms[i].typ == MAN_FETCH && !has(&s->L, ms[i].b))) continue;
    State t = *s;
    use(&t, &ms[i]);
    used[nu] = i;
    payWith(&t, c, ms, nm, ms[i].typ == MAN_TREASURE ? i : i + 1, used, nu + 1, out);
  }
}
/* every way worth telling apart to pay this; mana for artifacts only goes first */
static void pay(const State *s, Cost c, int artifact, States *out) {
  out->n = 0;
  State t = *s;
  if (artifact && t.art && c.g) { int k = t.art < c.g ? t.art : c.g; t.art -= k; c.g -= k; }
  Man ms[32]; int used[8];
  int nm = payable(t.pool, c) ? 0 : manual(&t, ms);
  int most = total(t.pool) + (t.tre > 1 ? t.tre - 1 : 0);
  for (int i = 0; i < nm; i++) most += ms[i].n;
  if (most < cost(c)) return;
  payWith(&t, c, ms, nm, 0, used, 0, out);
}

/* ---- what can be taken for granted --------------------------------------------------------------------------------- */
static int legends(const State *s) { int m = 0; for (int i = 0; i < NCMD; i++) if (onBoard(s->cz[i])) m |= CMDCOL[i]; return m; }
static void settle(State *s) {
  int fin = final(s), island = 0;
  EACH(c, and(s->H, PROTS)) if (S[c].protWays & P_ISLAND || S[c].trick == TRICK_DAZE) island = 1;
  for (int again = 1; again;) {
    again = 0;
    int bau = bauble(s);
    /* a commander that costs nothing is cast */
    if (s->cz[0] == AWAY && !s->tax[0] && !cost(CMD[0]) && !bau && NCMD) s->cz[0] = SICK, s->storm++, again = 1;
    /* artifacts that cost nothing and ask for nothing — unless one is wanted to be countered (tricks) */
    if (!bau && s->lim == 255) {
      Set f = and(s->H, FREEART);
      if (!none(&f)) {
        int trick = 0;
        EACH(c, s->H) if (S[c].trick == TRICK_OFFER || S[c].trick == TRICK_DAZE) trick = 1;
        if (!trick) EACH(c, f) { del(&s->H, c); add(&s->U, c); s->storm++; again = 1; }
      }
    }
    EACH(c, s->U) {
      const Sheet *h = &S[c];
      int n = h->n, m = h->mask, on = 0;
      if (h->kind == LAND) {
        if (h->flags & F_TOWER) continue;
        if (h->alt) { if (!fin) continue; n = h->alt, m = h->altMask; }
        if (h->flags & F_LUCK && s->fl & FL_LUCK) m = ANY;
        if (h->flags & F_OPPLAND) { m = OPPMASK[s->turn]; if (!m) continue; }
        if (h->flags & F_ARTONLY) { s->art += n; n = 0; }
        on = 1;
      } else if (h->kind == FETCH && fin) {
        /* the last turn: whichever of its lands has the colour that is wanted (unless it matters which: manual) */
        if (island) continue;
        int pick = -1, any = 0;
        EACH(l, and(s->L, LANDS)) if (S[l].sub & h->seek && !(S[l].flags & F_TAPPED)) { any |= S[l].mask; if (pick < 0 || (!(S[l].sub & 2) && S[pick].sub & 2)) pick = l; }
        if (pick < 0) continue;
        s->pool[any]++;
        del(&s->U, c); add(&s->G, c); del(&s->L, pick); add(&s->T, pick);
        again = 1;
        continue;
      } else if (h->kind == ROCK) {
        if (h->flags & F_SACSELF || (h->flags & F_STAYS && !fin)) continue;
        if (h->flags & F_METAL) { Set a = and(or(s->U, s->T), ARTS); if (count(&a) + s->tre < 3) continue; }
        if (h->flags & F_AMBER) { m = legends(s); if (!m) continue; }
        if (h->flags & F_OPPLAND) { m = OPPMASK[s->turn]; if (!m) continue; }
        if (h->flags & F_IMPRINT) { m = s->imp; if (!m) continue; }
        if (h->flags & F_DRUM) {
          int i = s->cz[0] == SICK || s->cz[0] == READY ? 0 : NCMD > 1 && (s->cz[1] == SICK || s->cz[1] == READY) ? 1 : -1;
          if (i < 0) continue;
          s->cz[i] = SPENT;
        }
        on = 1;
      }
      if (!on) continue;
      s->pool[m] += n;
      if (h->n2 && h->kind == ROCK) s->pool[h->mask2] += h->n2;
      del(&s->U, c);
      if (h->kind == LAND && h->alt && fin) add(&s->G, c); else add(&s->T, c);
      again = 1;
    }
    if (s->fl & FL_MANTLE && s->cz[0] == READY) s->pool[ANY]++, s->cz[0] = SPENT, again = 1;
  }
}

/* ---- the value of what was reached ------------------------------------------------------------------------------- */
typedef struct { u64 key; float v; } Slot;
#ifdef __wasm__
#define TVB 16
#else
#define TVB 20
#endif
static Slot TV[1 << TVB];
static int nTV;
static u32 LASTING; /* protections that lie on the battlefield: each beats every answer it is good for */
/* whether every answer can be beaten, each by a card of its own (few of both: tried through) */
static int beats(const u32 *a, int n, u32 set) {
  if (!n) return 1;
  int worst = 0, fewest = 99;
  for (int i = 0; i < n; i++) { int k = __builtin_popcount(a[i] & set); if (k < fewest) fewest = k, worst = i; }
  if (!fewest) return 0;
  u32 rest[16];
  int k = 0;
  for (int i = 0; i < n; i++) if (i != worst) rest[k++] = a[i];
  for (u32 m = a[worst] & set; m; m &= m - 1) if (beats(rest, k, set & ~(m & -m))) return 1;
  return 0;
}
static float worth(int o, int goal, int turn, int storm, u32 set, int ones) {
  const Objective *q = &O[o];
  if (!(q->goals >> goal & 1) || turn > q->last) return 0;
  if (q->table < 0) return __builtin_popcount(set & FULL[goal]) >= q->layers ? q->weight * q->still[turn] : 0;
  u64 key = 1 + set + ((u64)goal << 32) + ((u64)turn << 38) + ((u64)(storm > 2) << 42) + ((u64)(ones != 0) << 43) + ((u64)q->table << 44);
  u32 at = (u32)(mix(key) >> (64 - TVB));
  while (TV[at].key && TV[at].key != key) at = (at + 1) & ((1 << TVB) - 1);
  if (!TV[at].key) {
    if (nTV >= (1 << TVB) / 4 * 3) { memset(TV, 0, sizeof TV); nTV = 0; at = (u32)(mix(key) >> (64 - TVB)); }
    nTV++;
    const Table *t = &TAB[q->table][goal][turn][storm > 2];
    const u32 *p = ANSWERS + t->off;
    int good = 0;
    for (int i = 0; i < t->n; i++) {
      u32 left[16], step = 0; int n = (int)*p++, k = 0;
      for (int j = 0; j < n; j++) if (ONES && p[j] & MISSTEP) step = p[j] & set & LASTING ? 0 : p[j]; else if (k < 15 && !(p[j] & set & LASTING)) left[k++] = p[j];
      u32 with = set & ~LASTING;
      if (!step) good += beats(left, k, with);
      else { left[k] = step & ~MISSTEP; good += beats(left, k + 1, with) || (!ones && beats(left, k, with & ~CHEAP)); }
      p += n;
    }
    TV[at].key = key;
    TV[at].v = t->n ? t->live * (float)good / (float)t->n : t->live;
  }
  return TV[at].v * q->weight * q->still[turn];
}
/* the most that could be had against a table with these protections, whatever the goal */
typedef struct { u64 key; float v[MAXO]; } Most;
static Most MOST[1 << 12];
static const float *most(int turn, u32 set) {
  u64 key = 1 + set + ((u64)turn << 32);
  Most *m = &MOST[mix(key) >> 52];
  if (m->key != key) {
    m->key = key;
    for (int o = 0; o < ASKED; o++) {
      m->v[o] = 0;
      if (O[o].table < 0) continue;
      for (int g = 1; g < 32; g++) if (O[o].goals >> g & 1) { float x = worth(o, g, turn, 0, set, 0); if (x > m->v[o]) m->v[o] = x; }
    }
  }
  return m->v;
}

/* ---- can this still come to something? ------------------------------------------------------------------------------ */
#define FAR 99
static int MAXGAIN = 3; /* the most mana any card brings, less its cost */
static u8 TOT[MAXC], PIPS[MAXC]; /* a card's cost in all, and the colours it can't do without */
static u8 BYCOST[NKINDS][MAXC], NBY[NKINDS]; /* the cards of each kind, the cheapest first */
static int least(const Set *z, int kind, int cols) {
  if (!hits(z, &KINDS[kind])) return FAR;
  for (int i = 0; i < NBY[kind]; i++) { int c = BYCOST[kind][i]; if (has(z, c) && !(PIPS[c] & ~cols)) return TOT[c]; }
  return FAR;
}

/* The mana needed at least to get to the star from here: need[k] with k of the ways to look for a card (what those cost: tut,
 * the cheapest first; `wild` cards of choice cost nothing). */
static void route(const State *s, int wild, int cols, int *tut, int *need) {
  Set hand = or(s->H, s->E);
  int inL = has(&s->L, GRIS), inG = has(&s->G, GRIS), inH = has(&s->H, GRIS);
  /* a creature to turn into the star: there, or a commander cast again */
  int body = myCreatures(s) ? 0 : NCMD ? cost(CMD[0]) + 2 * s->tax[0] : FAR;
  if (body && hits(&hand, &KINDS[TOKEN])) body = 0;
  tut[0] = tut[1] = tut[2] = tut[3] = FAR;
  need[0] = need[1] = need[2] = FAR;
#define TUTOR_AT(x_) do { int x = (x_), k = 3; if (x < tut[3]) { while (k && tut[k - 1] > x) tut[k] = tut[k - 1], k--; tut[k] = x; } } while (0)
  EACH(c, and(hand, KINDS[LOOKS])) if (!(PIPS[c] & ~cols)) TUTOR_AT(TOT[c] + (S[c].kind == CLAW));
  if (hits(&s->U, &KINDS[CLAW])) TUTOR_AT(1);
  for (int i = 0; i < wild && i < 4; i++) TUTOR_AT(0);
#define NEED(k, x) do { int x_ = (x); if (x_ < need[k]) need[k] = x_; } while (0)
  if (body < FAR && inL) {
    NEED(0, body + least(&hand, POLY, cols));
    if (hits(&s->U, &KINDS[STAFF])) NEED(0, body + 3);
    if (hits(&hand, &KINDS[STAFF])) NEED(0, body + 6);
    if (hits(&hand, &KINDS[BESEECH])) NEED(0, body + 4);
    if (tut[0] < FAR) NEED(1, body + tut[0] + least(&s->L, POLY, cols));
  }
  /* the star itself, if it is a spell */
  NEED(0, least(&hand, STARS, cols));
  if (tut[0] < FAR) NEED(1, tut[0] + least(&s->L, STARS, cols));
  int led = hits(&s->U, &KINDS[LED]) || hits(&hand, &KINDS[LED]), gamble = hits(&hand, &KINDS[GAMBLE]);
  int entomb = inG ? 0 : inL ? least(&hand, BURIES, cols) : inH ? (led || hits(&hand, &KINDS[WHEEL]) ? 0 : least(&hand, OUTLET, cols)) : FAR;
  int back = least(&hand, REANIMATE, cols);
  if (back > body && hits(&s->U, &KINDS[CAULDRON])) back = body;
  if (back > body + 2 && hits(&hand, &KINDS[CAULDRON])) back = body + 2;
  NEED(0, entomb + back);
  if (inH) NEED(0, least(&hand, SHOW, cols));
  if (gamble && !inG) { /* it may discard the star */
    NEED(1, (inH ? 0 : 1) + back);
    if (tut[1] < FAR) NEED(2, tut[0] + tut[1] + 1);
  }
  if (tut[0] < FAR) {
    int entL = inL ? least(&s->L, BURIES, cols) : inH ? (hits(&s->L, &KINDS[LED]) ? -3 : least(&s->L, OUTLET, cols)) : FAR, backL = least(&s->L, REANIMATE, cols);
    if (backL > body + 2 && hits(&s->L, &KINDS[CAULDRON])) backL = body + 2;
    NEED(1, tut[0] + entomb + backL);
    NEED(1, tut[0] + entL + back);
    NEED(2, tut[0] + tut[1] + entL + backL);
    if (inH) NEED(1, tut[0] + least(&s->L, SHOW, cols));
  }
}

/* cards of a win that waits (see `waits`) */
enum { R_FLASH = 1 /* spells as though they had flash */, R_EXTRA = 2 /* a turn more */, R_ZONE = 4 /* a land that gives flash */, R_SEVEN = 8, R_FIVE = 16 /* it waits: seven cards at most are kept, or five */ };
static int WAITS, AFTER_N, KIT, KITOFF;
static u8 ROLE[MAXC];
static float WAITED[2][2];

/* `cap`: at most this can come of it, for each question. Only a last turn is judged by its mana. */
static int bound(const State *s, float *cap) {
  if (!final(s)) {
    int some = 0;
    for (int o = 0; o < NO; o++) { cap[o] = s->fl & FL_NECRO && O[o].goals & ENDS ? 0 : O[o].weight; if (cap[o] > 0) some = 1; }
    return some;
  }
  Set hand = or(s->H, s->E), field = or(s->U, s->T);
  int m = s->art + s->tre, cols = s->tre ? ANY : 0, landBest = 0, wild = 0, blue = 0;
  for (int i = 0; i < NM; i++) if (s->pool[i]) m += s->pool[i], cols |= i;
  for (int w = 0; w < NF; w++) wild += s->wild[w];
  EACH(c, s->U) {
    const Sheet *h = &S[c];
    if (h->kind == LED) m += 3, cols = ANY;
    else if (h->kind == FETCH) m += 1, cols = ANY;
    else if (h->kind == LAND || h->kind == ROCK) m += h->alt > h->n ? h->alt : h->n, cols |= h->mask | h->altMask;
  }
  int chain = 0, daze = 0, draws = 0, landIn = 0, cheap = FAR, cheap3 = FAR, bes = 0;
  EACH(c, hand) {
    const Sheet *h = &S[c];
    if (h->types & T_LAND) {
      landIn = 1;
      if (!(h->flags & F_TAPPED)) { int n = h->kind == FETCH ? 1 : h->alt > h->n ? h->alt : h->n; if (n > landBest) landBest = n; if (s->land) cols |= h->kind == FETCH ? ANY : h->mask | h->altMask; }
    } else {
      m += h->gain;
      if (h->kind == LED || h->kind == MANTLE || h->kind == TREASURE) cols = ANY;
      else if (h->kind == ROCK || h->kind == RITUAL || h->kind == JESKA || h->kind == FILTH) cols |= h->mask;
    }
    if (h->trick == TRICK_CHAIN) chain = 1;
    if (h->trick == TRICK_OFFER) m += 1, cols = ANY;
    if (h->trick == TRICK_DAZE) daze = 1;
    if (h->kind == BESEECH && hits(&s->L, &KINDS[JESKA])) m += JESKA_N > 4 ? JESKA_N - 4 : 0, cols |= JESKA_MASK, bes = 1; /* Jeska's Will for nothing */
    if (h->kind == DRAW && TOT[c] < cheap) cheap = TOT[c], draws = 1;
    if ((h->kind == WHEEL || h->kind == JESKA) && TOT[c] < cheap3) cheap3 = TOT[c];
    blue += has(&BLUE, c);
  }
  if (s->land) m += landBest ? landBest : daze ? 2 : 0;
  if (chain) EACH(c, s->T) if (S[c].kind == ROCK) m += S[c].gain, cols |= S[c].mask;
  if (hits(&hand, &KINDS[FILTH])) { Set l = and(field, LANDS); m += count(&l) - 1 + (s->land && landIn); }
  if (s->fl & FL_MANTLE || hits(&s->U, &KINDS[MANTLE])) m++, cols = ANY;
  if (!(s->fl & FL_SOUGHT)) {
    if (cheap > 1 && hits(&s->U, &CASH)) cheap = 1, draws = 1;
    if (cheap > 2 && hits(&hand, &CASH)) cheap = 2, draws = 1;
  }
  if (cheap > m) draws = 0;
  if (cheap3 <= m + draws * 3 || (bes && m >= 4)) draws += 3;
  int more = wild + draws, tut[4], need[3], extra[5];
  if (more || hits(&s->U, &KINDS[CLAW])) cols = ANY;
  route(s, more, cols, tut, need);
  if (tut[0] < FAR && cols != ANY) { cols = ANY; route(s, more, cols, tut, need); } /* (what is looked for may make any colour) */
  /* a way to look for a card that isn't needed for the star may bring mana: extra[k] from the k-th on */
  extra[4] = 0;
  for (int k = 3; k >= 0; k--) extra[k] = extra[k + 1] + (tut[k] < MAXGAIN ? MAXGAIN - tut[k] : 0);
  int gris = 0;
  for (int k = 0; k < 3; k++) if (need[k] <= m + extra[k]) gris = 1;
  /* what the answers cost, the cheapest first */
  u8 pc[24]; int np = 0; u32 bits = 0;
#define PRICE(x_) do { int k = np++; while (k && pc[k - 1] > (x_)) pc[k] = pc[k - 1], k--; pc[k] = (u8)(x_); } while (0)
  if (gris) EACH(c, and(or(field, hand), PROTS)) if (np < 16) {
    const Sheet *h = &S[c];
    int x = FAR;
    if (h->protWays & P_BOARD) x = has(&field, c) ? 0 : TOT[c];
    else if (!has(&s->H, c)) continue;
    else if (h->protWays & P_FREE || (h->protWays & P_COMMANDER && NCMD) || (h->protWays & P_PITCH1 && blue + wild > 1) || (h->protWays & P_PITCH2 && blue + wild > 2) || h->protWays & P_ISLAND) x = 0;
    else if (h->protWays & P_MANA && !(PIPS[c] & ~cols)) x = cost(h->protCost);
    if (x == FAR) continue;
    bits |= 1u << (h->prot - 1);
    PRICE(x);
  }
  if (tut[0] < FAR && (need[0] < FAR || tut[1] < FAR)) bits = ~0u;
  const float *top = 0;
  int any = 0;
  for (int o = 0; o < NO; o++) {
    const Objective *q = &O[o];
    float c = 0;
    if (s->turn <= q->last && !(s->fl & FL_NECRO && q->goals & ENDS)) {
      if (gris && q->goals & ((1u << BACKUP) - 1)) {
        if (q->table >= 0) { if (!top) top = most(s->turn, bits); c = top[o]; }
        else {
          /* so many answers besides: from the hand, or from what is left to look with */
          for (int k = 0; k < 3 && !c; k++) {
            int n = need[k] - extra[k], i = 0, j = k;
            for (int l = 0; l < q->layers && n <= m; l++) {
              int x = i < np ? pc[i] : FAR, y = j < 4 ? tut[j] : FAR;
              if (x <= y) n += x, i++; else n += y, j++;
            }
            if (n <= m) c = q->weight;
          }
        }
      }
      if (!c && q->goals >> BACKUP) {
        /* another plan: something with that goal in hand, or a way to look for it */
        int n = FAR, wait[2] = {FAR, FAR};
#define PLAN(k_, x_) do { int x1 = (x_), *to = WAITS && ROLE[k_] & (R_SEVEN | R_FIVE) ? &wait[ROLE[k_] & R_FIVE ? 1 : 0] : &n; if (x1 < *to) *to = x1; } while (0)
        EACH(k, hand) if (S[k].goal >= BACKUP && q->goals >> S[k].goal & 1) PLAN(k, TOT[k]);
        if (tut[0] < FAR) EACH(k, and(s->L, USEFUL)) if (S[k].goal >= BACKUP && q->goals >> S[k].goal & 1) PLAN(k, tut[0] + TOT[k]);
        if (n <= m + extra[0]) c = q->weight;
        else for (int i = 0; i < 2; i++) if (wait[i] <= m + extra[0]) { /* one that waits is worth less, unless mana can be over for the end step */
          float w = q->weight * WAITED[i][0];
          if (wait[i] + 2 <= m + extra[0] && q->weight * WAITED[i][1] > w) w = q->weight * WAITED[i][1];
          if (w > c) c = w;
        }
      }
    }
    cap[o] = c;
    if (c > 0) any = 1;
  }
  return any;
}

/* ---- a turn ------------------------------------------------------------------------------------------------------------- */
/* What is left to the library: a position, and what happens in it. */
typedef struct { State s; u8 what, card; } Later;
#define MAXL 40000
static Later LATER[MAXL];
static Path LPATH[MAXL];
static int nLater;

typedef struct {
  float best[MAXO], cap[MAXO];
  u64 salt;
  int from, log;
  long until;
  /* when a line is told: for which question, and the best way found */
  int rec, goal, what, card; float recv; u32 set; Path path; State at, spent; /* spent: with the protection cast as well */
} Turn;
static Turn *TU;
static Path WAY; /* the moves on the way to where the search is */

static inline int full(void) { for (int o = 0; o < NO; o++) if (TU->best[o] < TU->cap[o] - 1e-6f) return 0; return 1; }

/* positions seen in the turns being looked at: taken out again, last first, when a turn is done with */
#ifdef __wasm__
#define SEENB 18
#else
#define SEENB 21
#endif
typedef struct { u64 key, pool; } Seen;
static Seen SEEN[1 << SEENB];
static u32 LOG[1 << (SEENB - 1)];
static int nLog;
static u64 salts;

static u64 keyOf(const State *s) {
  u64 p[16]; memcpy(p, s, sizeof p);
  u64 a = 0x243f6a8885a308d3ull, c = 0x13198a2e03707344ull;
  for (int i = 0; i < 16; i += 2) {
    a = (a ^ p[i]) * 0x9e3779b97f4a7c15ull; a ^= a >> 32;
    c = (c ^ p[i + 1]) * 0xc2b2ae3d27d4eb4full; c ^= c >> 29;
  }
  u64 k = mix(a ^ (c * 0x165667b19e3779f9ull));
  return k ? k : 1;
}
/*
 * Two positions of a turn are the same if they can do the same: which cards have been used up doesn't matter, only where the
 * star is and how many cards are in the graveyard; nor, on a last turn, which lands and rocks are tapped, only how many
 * artifacts there are, how many lands, and whether an Island is among them.
 */
static int seen(const State *s) {
  State k = *s;
  u64 pool = pk(k.pool);
  memset(k.pool, 0, NM);
  memset(&k.L, 0, sizeof k.L); memset(&k.G, 0, sizeof k.G);
  if (k.storm > 3) k.storm = 3;
  k.pad[0] = (u8)(has(&s->L, GRIS) | has(&s->G, GRIS) << 1 | (count(&s->G) >= 7) << 2 | s->pad[0] << 3);
  if (final(s)) {
    int chain = 0;
    EACH(c, s->H) if (S[c].trick == TRICK_CHAIN) chain = 1;
    if (!chain) {
      Set a = and(s->T, ARTS), l = and(s->T, LANDS);
      int n = count(&a), city = 0;
      EACH(c, l) if (S[c].flags & F_CITY) city = 1;
      k.pad[1] = (u8)((n > 3 ? 3 : n) | hits(&l, &ISLANDS) << 2 | city << 3 | count(&l) << 4);
      Set keep = and(s->T, or(PROTS, KINDS[ENGINE]));
      k.T = keep;
    }
  }
  u64 key = keyOf(&k) ^ TU->salt;
  if (!key) key = 1;
  u32 at = (u32)(key >> (64 - SEENB));
  for (; SEEN[at].key; at = (at + 1) & ((1u << SEENB) - 1))
    if (SEEN[at].key == key && !((((SEEN[at].pool | 0x8080808080808080ull) - pool) & 0x8080808080808080ull) ^ 0x8080808080808080ull)) return 1;
  if (nLog >= (1 << (SEENB - 1)) - 1) { spent_out = 1; return 1; }
  SEEN[at] = (Seen){key, pool};
  LOG[nLog++] = at;
  return 0;
}

#define FOREVER 0x7fffffffl
static long ENOUGH = FOREVER; /* a look that is only to say how good something could be goes no further */
static int GAVEUP;
static void choices(const State *s);
static void visit(const State *s) {
  float cap[MAXO];
  if (s->lim == OVER) return;
  nodes++;
  if (nodes > ENOUGH) { GAVEUP = 1; return; }
  if (nodes > TU->until) { spent_out = 1; return; }
  if (!bound(s, cap)) return;
  int o = 0;
  while (o < NO && cap[o] <= TU->best[o] + 1e-6f) o++;
  if (o == NO || seen(s)) return;
  choices(s);
}
static void child(State *t, Move m) {
  settle(t);
  int n = WAY.n;
  if (n < MAXPATH) WAY.m[WAY.n++] = m;
  visit(t);
  WAY.n = n;
}
static u8 OVERMANA[NM];
static void later(const State *t, int what, int card, Move m) {
  if (t->lim == OVER) return;
  if (nLater >= MAXL) { spent_out = 1; return; }
  LATER[nLater].s = *t; LATER[nLater].what = (u8)what; LATER[nLater].card = (u8)card;
  if (TU->rec >= 0) { LPATH[nLater] = WAY; memcpy(LPATH[nLater].left, OVERMANA, NM); if (WAY.n < MAXPATH) LPATH[nLater].m[LPATH[nLater].n++] = m; }
  nLater++;
}

/*
 * A win that waits: Necropotence and Necrodominance bring their cards at the end step (`after`). Until then such a goal is worth what it
 * comes to on average, by the card and by whether mana is over for something that lets one go on at the end step.
 */
static int waiting(Move m, int g) {
  if (!WAITS || m.op == M_GOAL) return -1;
  for (int i = 0; i < 2; i++) { int c = i ? m.a : m.b; if (c < NC && S[c].goal == g && ROLE[c] & (R_SEVEN | R_FIVE)) return c; }
  return -1;
}
/* mana of a ritual is gone by the end step: no more is over than lands and rocks make. Returns how much they make. */
static int lasting(State *s) {
  int total = 0, steady = 0;
  EACH(c, or(s->U, s->T)) if ((S[c].types & T_LAND && S[c].kind != FETCH) || (S[c].kind == ROCK && !(S[c].flags & F_SACSELF))) steady += S[c].n;
  for (int m = 0; m < NM; m++) total += s->pool[m];
  for (; total > steady; total--) { int k = -1; for (int m = 0; m < NM; m++) if (s->pool[m] && (k < 0 || s->pool[m] > s->pool[k])) k = m; s->pool[k]--; }
  return steady;
}
/* mana is over for one of the cards that would do, whether it is there or not */
static int overForIt(const State *at) {
  State t = *at, *s = &t;
  lasting(s);
  for (int c = 0; c < NC; c++) if (ROLE[c] & (R_FLASH | R_EXTRA) && payable(s->pool, S[c].cost)) return 1;
  return 0;
}
static float waits(const State *s, int g, Move m) {
  int c = waiting(m, g);
  return c < 0 ? 1 : WAITED[ROLE[c] & R_FIVE ? 1 : 0][overForIt(s)];
}

/* The key spell is on the stack: which protections can be cast for it with what is left? */
typedef struct { const State *at; int goal; float prob; int cards[12]; int n; Move m; } Fight;
static void fightRec(const State *s, Fight *f, int i, u32 set);
/* blue cards exiled to pay: one that is no protection if there is one, a card looked for, or else each of the protections */
static void pitch(const State *s, Fight *f, int i, u32 with, int k) {
  if (!k) { fightRec(s, f, i + 1, with); return; }
  if (!maySpend(s)) return;
  EACH(x, and(s->H, BLUE)) if (!S[x].prot) { State t = *s; take(&t, x); pitch(&t, f, i, with, k - 1); return; }
  if (!(s->fl & FL_AFAR)) for (int w = 0; w < NF; w++) if (s->wild[w] && w != 4) { State t = *s; t.wild[w]--; pitch(&t, f, i, with, k - 1); return; }
  EACH(x, and(s->H, BLUE)) { State t = *s; take(&t, x); pitch(&t, f, i, with, k - 1); }
}
static void fightRec(const State *s, Fight *f, int i, u32 set) {
  if (i == f->n) {
    float slow = waits(s, f->goal, f->m);
    for (int o = 0; o < NO; o++) {
      if (s->fl & FL_NECRO && O[o].goals & ENDS) continue;
      float v = f->prob * worth(o, f->goal, s->turn, s->storm, set, s->pad[0]) * slow;
      if (v > TU->best[o]) TU->best[o] = TU->best[o + NO] = v;
      if (o == TU->rec && v > TU->recv + 1e-6f) {
        TU->recv = v; TU->goal = f->goal; TU->set = set; TU->what = CH_NONE; TU->path = WAY; TU->at = *f->at; TU->spent = *s;
        if (WAY.n < MAXPATH) TU->path.m[TU->path.n++] = f->m;
      }
    }
    return;
  }
  int c = f->cards[i];
  const Sheet *h = &S[c];
  if ((has(&s->H, c) && maySpend(s)) || (s->lim != 255 && has(&s->E, c))) { /* it may have been exiled to pay for another */
    u32 with = set | 1u << (h->prot - 1);
    if (!bauble(s)) {
      if (h->protWays & P_FREE || (h->protWays & P_COMMANDER && (onBoard(s->cz[0]) || (NCMD > 1 && onBoard(s->cz[1]))))) {
        State t = *s; take(&t, c);
        fightRec(&t, f, i + 1, with);
        return; /* nothing is lost by it */
      }
      if (h->protWays & P_ISLAND) {
        Set isl = and(or(s->U, s->T), ISLANDS);
        if (!none(&isl)) { State t = *s; int one = -1; EACH(l, isl) one = l; take(&t, c); del(&t.U, one); del(&t.T, one); fightRec(&t, f, i + 1, with); }
      }
      int k = h->protWays & P_PITCH2 ? 2 : h->protWays & P_PITCH1 ? 1 : 0;
      if (k) { State t = *s; take(&t, c); pitch(&t, f, i, with, k); }
    }
    if (h->protWays & P_MANA) {
      States ps;
      pay(s, h->protCost, 0, &ps);
      for (int k = 0; k < ps.n && k < 4; k++) { take(&ps.s[k], c); fightRec(&ps.s[k], f, i + 1, with); }
    }
  }
  fightRec(s, f, i + 1, set);
}
/* with cards looked for and not needed otherwise: any protection, or two */
static void fightFound(const State *s, const Fight *f, u32 set, int from, int most) {
  for (int w = from; w < NF; w++) if (s->wild[w] && !full()) EACH(c, and(and(s->L, FILT[w]), PROTS)) {
    if (S[c].protWays & P_BOARD || !S[c].protWays) continue;
    State t = *s;
    t.wild[w]--; del(&t.L, c); arrive(&t, c);
    Fight k = *f;
    k.cards[k.n++] = c;
    fightRec(&t, &k, 0, set);
    if (most > 1) fightFound(&t, &k, set, w, most - 1);
  }
}
static void goal(const State *s, int g, float prob, Move m) {
  if (s->lim == OVER) return;
  Fight f = {s, g, prob, {0}, 0, m};
  u32 set = 0;
  EACH(c, and(or(s->U, s->T), PROTS)) if (S[c].protWays & P_BOARD) set |= 1u << (S[c].prot - 1);
  EACH(c, and(s->H, PROTS)) if (f.n < 9 && !(S[c].protWays & P_BOARD) && S[c].protWays) f.cards[f.n++] = c;
  fightRec(s, &f, 0, set);
  fightFound(s, &f, set, 0, 2);
}

/* ---- playing a card -------------------------------------------------------------------------------------------------- */
static void resolve(State *t, int c, Move m);

static void ledInto(State *t, int col) {
  int led = -1;
  EACH(c, and(t->U, KINDS[LED])) led = c;
  del(&t->U, led); add(&t->G, led);
  EACH(c, t->H) drop(t, c);
  memset(&t->H, 0, sizeof t->H);
  int found = 0;
  for (int w = 0; w < NF; w++) found += t->wild[w];
  if (!(t->fl & FL_AFAR && found == 1)) memset(t->wild, 0, sizeof t->wild); /* (one that lies in exile stays) */
  if (t->lim != 255) { t->lim = 0; memset(&t->E, 0, sizeof t->E); }
  t->pool[1 << col] += 3;
}
/* a card comes to the hand from the library: chosen later (wild) */
static void found(State *t, int filter, Move m) {
  if (hits(&t->U, &KINDS[LED]) && !APART) {
    /* Lion's Eye Diamond in response: the hand is gone, the card isn't there yet */
    for (int col = 0; col < NCOL; col++) {
      State u = *t;
      ledInto(&u, col);
      u.wild[filter]++;
      Move k = m; k.c = (u8)(1 + col);
      child(&u, k);
      if (full()) return;
    }
  }
  t->wild[filter]++;
  child(t, m);
}

/* a card drawn in the turn: the one put on top, or one nobody knows; Lion's Eye Diamond may be cracked before it comes */
static void oneCard(State *t, int c, Move m) {
  if (t->top) { int w = t->top - 1; t->top = 0; found(t, w, m); return; }
  later(t, CH_DRAW, c, m);
  if (hits(&t->U, &KINDS[LED]) && !APART) for (int col = 0; col < NCOL; col++) { State u = *t; Move k = m; ledInto(&u, col); k.c = (u8)(1 + col); later(&u, CH_DRAW, c, k); }
}

static void resolve(State *t, int c, Move m) {
  const Sheet *h = &S[c];
  switch (h->kind) {
    case RITUAL: {
      int n = h->n;
      if (h->flags & F_THRESHOLD && count(&t->G) >= 7) n = h->n2;
      t->pool[h->mask] += n;
      if (h->flags & F_GUIDE) t->storm--; else add(&t->G, c);
      child(t, m);
      return;
    }
    case TREASURE: t->tre += h->n; add(&t->G, c); child(t, m); return;
    case TOKEN: t->tok += h->n; add(&t->G, c); child(t, m); return;
    case TUTOR:
      add(&t->G, c);
      if (h->dest == TO_HAND) { found(t, h->filter, m); return; }
      if (h->dest == TO_TOP) { if (!t->top) { t->top = h->filter + 1; child(t, m); } return; }
      if (has(&t->L, GRIS)) { del(&t->L, GRIS); if (!(t->fl & FL_NECRO) || !among(t, &NOGY)) add(&t->G, GRIS); child(t, m); }
      return;
    case FILTH: {
      Set l = and(or(t->U, t->T), LANDS);
      int daze = 0;
      EACH(x, t->H) if (S[x].protWays & P_ISLAND) daze = 1;
      add(&t->G, c);
      EACH(x, l) if (!(daze && has(&ISLANDS, x)) && !(WEAR && has(&WEARS, x) && has(&t->T, x) && (t->worn >> 2 * NTHWEAR[x] & 3) + 1 >= S[x].n2)) { del(&t->U, x); del(&t->T, x); add(&t->G, x); t->pool[h->mask]++; }
      child(t, m); /* (only the lands that are there: CR 611.2c) */
      return;
    }
    case EXTRA: add(&t->G, c); t->fl |= FL_EXTRA; child(t, m); return;
    case OUTLET:
      add(&t->G, c);
      if (has(&t->H, GRIS)) { take(t, GRIS); drop(t, GRIS); child(t, m); }
      return;
    case DRAW:
      add(&t->G, c);
      if (h->n == 1) oneCard(t, c, m); else later(t, CH_LOOT, c, m);
      return;
    case JESKA:
      add(&t->G, c);
      t->pool[h->mask] += JESKA_N;
      if (onBoard(t->cz[0]) || (NCMD > 1 && onBoard(t->cz[1]))) later(t, CH_EXILE, c, m);
      child(t, m); /* the mana alone may do, whatever the three cards are */
      return;
    case WHEEL:
      add(&t->G, c);
      if (h->dest == TO_TOP) { t->L = or(t->L, or(t->H, t->G)); memset(&t->G, 0, sizeof t->G); } else t->G = or(t->G, t->H);
      memset(&t->H, 0, sizeof t->H);
      memset(t->wild, 0, sizeof t->wild);
      later(t, CH_WHEEL, c, m);
      return;
    case GAMBLE:
      if (t->lim != 255) return; /* (which seven are kept isn't settled, so neither is what goes at random) */
      add(&t->G, c); later(t, CH_DISCARD, c, m); return;
    case PACT:
      add(&t->G, c);
      later(t, CH_PACT, c, m);
      if (hits(&t->U, &KINDS[LED]) && !APART) for (int col = 0; col < NCOL; col++) { State u = *t; Move k = m; ledInto(&u, col); k.c = (u8)(1 + col); later(&u, CH_PACT, c, k); }
      return;
    case ENGINE:
      add(&t->U, c);
      goal(t, h->goal, 1, m);
      if (final(t) || (NOSTEP >> h->goal & 1 && h->flags & F_NECRO)) return;
      if (h->flags & F_NECRO) t->fl |= FL_NECRO;
      child(t, m);
      return;
    case POLY: { Set cr = and(t->L, CRES); goal(t, h->goal, 1.0f / (float)count(&cr), m); return; }
    case SHOW: take(t, GRIS); goal(t, h->goal, 1, m); return; /* (one of the cards in hand) */
    case GOALSPELL: case REANIMATE: goal(t, h->goal, 1, m); return;
    case BESEECH: {
      /* bargained: whatever costs four or less is cast at once for nothing */
      add(&t->G, c);
      State u0 = *t;
      /* for it, an artifact that has done its work; or else a Treasure, a creature, one that hasn't */
      int fodder = 1, pick = -1;
      EACH(x, and(or(u0.U, u0.T), or(ARTS, KINDS[ENGINE]))) if (pick < 0 || (has(&u0.T, x) && !has(&u0.T, pick)) || (S[pick].protWays & P_BOARD)) pick = x;
      if (u0.tre && (pick < 0 || !has(&u0.T, pick) || S[pick].protWays & P_BOARD)) u0.tre--;
      else if (u0.tok && (pick < 0 || !has(&u0.T, pick) || S[pick].protWays & P_BOARD)) u0.tok--;
      else if (pick >= 0) { del(&u0.U, pick); del(&u0.T, pick); add(&u0.G, pick); if (S[pick].kind == MANTLE) u0.fl &= ~FL_MANTLE; }
      else fodder = 0;
      if (fodder && !bauble(&u0)) {
        Set done = {{0, 0}};
        EACH(x, and(u0.L, USEFUL)) {
          int k = S[x].kind;
          if (has(&done, S[x].cls) || S[x].mv > 4 || S[x].types & T_LAND) continue;
          add(&done, S[x].cls);
          if (k == POLY && (!fit(&u0, S[x].flags) || !has(&u0.L, GRIS) || (S[x].flags & F_TWO && myCreatures(&u0) + OPPCRE < 2))) continue;
          if ((k == REANIMATE && !has(&u0.G, GRIS)) || (k == SHOW && !has(&u0.H, GRIS))) continue;
          if (k == BLANK || k == BESEECH || S[x].flags & (F_SACCRE | F_IMPRINT | F_DIAMOND)) continue;
          State u = u0;
          del(&u.L, x);
          u.storm++;
          if (ONES && S[x].mv == 1) u.pad[0] = 1;
          resolve(&u, x, (Move){m.op, m.a, (u8)x, m.c});
          if (full()) return;
        }
      }
      found(t, 0, m);
      return;
    }
    default: /* a permanent */
      if (h->flags & F_TAPPED) add(&t->T, c); else add(&t->U, c);
      child(t, m);
  }
}

/* the ways to play a card that is in the hand (or may be played from exile) */
static void act(const State *s, int c) {
  const Sheet *h = &S[c];
  Move m = {M_CAST, (u8)c, 255, 0};
  if (!maySpend(s) && has(&s->H, c)) return;
  if (h->types & T_LAND) {
    if (!s->land) return;
    State t = *s;
    take(&t, c);
    t.land = 0;
    EACH(x, and(or(t.U, t.T), LANDS)) if (S[x].flags & F_CITY) { del(&t.U, x); del(&t.T, x); add(&t.G, x); }
    if (h->flags & F_TAPPED || (h->flags & F_EARLY && t.turn > 3)) add(&t.T, c); else add(&t.U, c);
    child(&t, (Move){M_LAND, (u8)c, 255, 0});
    return;
  }
  /* what it asks for */
  switch (h->kind) {
    case BLANK: case CREATURE: case SONG: return;
    case POLY: if (!has(&s->L, GRIS) || !fit(s, h->flags) || (h->flags & F_TWO && myCreatures(s) + OPPCRE < 2)) return; break;
    case REANIMATE: if (!has(&s->G, GRIS)) return; break;
    case SHOW: case OUTLET: if (!has(&s->H, GRIS)) return; break;
    case EXTRA: if (s->fl & (FL_EXTRA | FL_LAST) || s->turn >= LASTTURN) return; break;
    case TUTOR:
      if (h->dest == TO_GRAVE && !has(&s->L, GRIS)) return;
      if (h->dest == TO_TOP) {
        if (s->top) return;
        /* on the last turn something must draw it: a card in hand, or one that was looked for */
        Set hand = or(s->H, s->E);
        int found = 0;
        for (int w = 0; w < NF; w++) found |= s->wild[w];
        if (final(s) && !found && !hits(&hand, &DRAWS) && (s->fl & FL_SOUGHT || !hits(&s->U, &CASH))) return;
      }
      break;
    default: break;
  }
  if ((h->flags & F_SACCRE && !myCreatures(s)) || (!TOT[c] && bauble(s) && !(h->flags & F_GUIDE)) || (h->flags & F_DEBT && !final(s))) return;
  States ps;
  pay(s, h->cost, h->types & T_ART, &ps);
  for (int i = 0; i < ps.n && !full(); i++) {
    State *t = &ps.s[i];
    if ((h->flags & F_SACCRE && !myCreatures(t)) || (h->kind == POLY && !fit(t, h->flags))) continue;
    take(t, c);
    t->storm += t->storm < 15;
    if (ONES && h->mv == 1) t->pad[0] = 1;
    if (h->flags & F_SACCRE) sacCreature(t);
    if (h->flags & (F_IMPRINT | F_DIAMOND)) {
      Set done = {{0, 0}};
      int land = (h->flags & F_DIAMOND) != 0;
      EACH(x, t->H) {
        if (land ? !(S[x].types & T_LAND) : S[x].types & (T_LAND | T_ART) || !S[x].colors) continue;
        if (has(&done, S[x].cls) || !maySpend(t)) continue;
        add(&done, S[x].cls);
        State u = *t;
        take(&u, x); add(&u.U, c);
        if (land) add(&u.G, x); else u.imp = S[x].colors;
        child(&u, (Move){M_CAST, (u8)c, (u8)x, 0});
        if (full()) return;
      }
      if (!land) { add(&t->U, c); child(t, m); } /* nothing on it: still an artifact */
      continue;
    }
    resolve(t, c, m);
  }
}

static Cost plus(Cost a, Cost b) { a.g += b.g; for (int i = 0; i < NCOL; i++) a.p[i] += b.p[i]; return a; }
/* one's own spell, countered for what that brings: Treasures, a land back in hand, a creature */
static void tricks(const State *s, int c) {
  const Sheet *h = &S[c];
  States ps;
  if (h->trick == TRICK_CHAIN) {
    /* mana rocks that have been tapped come back to be played again; a tapped land sacrificed for each one more */
    Set r = and(s->T, KINDS[ROCK]);
    if (none(&r)) return;
    pay(s, h->cost, 0, &ps);
    for (int i = 0; i < ps.n && !full(); i++) {
      State t = ps.s[i];
      take(&t, c); add(&t.G, c); t.storm++; if (ONES) t.pad[0] = 1;
      int daze = 0, back = 0, first = 1;
      EACH(x, t.H) if (S[x].protWays & P_ISLAND) daze = 1;
      for (int gain = 3; gain > 0; gain--) EACH(x, and(t.T, KINDS[ROCK])) {
        if (S[x].gain != gain || S[x].flags & (F_IMPRINT | F_DIAMOND | F_DRUM)) continue;
        if (!first) {
          int l = -1;
          EACH(y, and(t.T, LANDS)) if (l < 0 || (daze && has(&ISLANDS, l))) l = y;
          if (l < 0 || (daze && has(&ISLANDS, l))) continue;
          del(&t.T, l); add(&t.G, l);
        }
        first = 0;
        del(&t.T, x); arrive(&t, x); back++;
      }
      if (back) child(&t, (Move){M_CHAIN, (u8)c, (u8)back, 0});
    }
    return;
  }
  int island = -1;
  if (h->trick == TRICK_DAZE) {
    Set hand = or(s->H, s->E);
    if (!s->land || hits(&hand, &LANDS) || bauble(s)) return;
    EACH(x, and(s->T, ISLANDS)) if (island < 0) island = x;
    if (island < 0) return;
  }
  Set done = {{0, 0}};
  EACH(j, s->H) {
    if (j == c || S[j].types & (T_LAND | T_CRE) || has(&done, S[j].cls) || TOT[j] > 1) continue;
    if (h->trick == TRICK_SWAN && !(S[j].types & (T_INS | T_SOR | T_ENC))) continue;
    /* a spell that needs a target it hasn't got can't be cast to be countered: artifacts can, and what makes or looks for something */
    if (!(S[j].types & T_ART) && S[j].kind != RITUAL && S[j].kind != TUTOR && S[j].kind != DRAW && S[j].kind != TREASURE && S[j].kind != TOKEN) continue;
    if (S[j].flags & F_SACCRE || (!TOT[j] && bauble(s))) continue;
    add(&done, S[j].cls);
    pay(s, h->trick == TRICK_DAZE ? S[j].cost : plus(h->cost, S[j].cost), 0, &ps);
    for (int i = 0; i < ps.n; i++) {
      State t = ps.s[i];
      take(&t, c); take(&t, j); add(&t.G, c); add(&t.G, j); t.storm += 2; if (ONES && (h->mv == 1 || S[j].mv == 1)) t.pad[0] = 1;
      if (h->trick == TRICK_OFFER) t.tre += 2;
      else if (h->trick == TRICK_SWAN) t.tok++;
      else { del(&t.T, island); arrive(&t, island); }
      child(&t, (Move){h->trick == TRICK_DAZE ? M_DAZE : M_TRICK, (u8)c, (u8)j, (u8)(island < 0 ? 0 : island)});
      if (full()) return;
    }
  }
}

/* a land with counters loses one for its mana, unless that much was left over: not counting what a rock or a ritual of this turn
   made, which came after (HAD: what lay there as the turn began, on the battlefield or in the graveyard) */
static Set HAD;
static void wear(State *t) {
  Set mana = and(minus(or(t->T, t->G), HAD), or(KINDS[ROCK], or(KINDS[RITUAL], KINDS[FILTH])));
  EACH(c, and(t->T, WEARS)) {
    const Sheet *h = &S[c];
    int i = 2 * NTHWEAR[c], used = t->worn >> i & 3, left = 0;
    t->worn &= (u8)~(3 << i);
    if (used == 3) continue;
    for (int m = 0; m < NM; m++) if ((m & h->mask) == h->mask) left += t->pool[m];
    EACH(r, mana) if (S[r].mask & h->mask) left -= S[r].kind == FILTH ? 9 : S[r].n;
    if (left >= h->n) { for (int m = NM - 1, k = h->n; m >= 0 && k; m--) while ((m & h->mask) == h->mask && t->pool[m] && k) t->pool[m]--, k--; }
    else if (++used >= h->n2) { del(&t->T, c); add(&t->G, c); continue; }
    t->worn |= (u8)(used << i);
  }
}
static void nextTurn(State *t) {
  if (WEAR) wear(t);
  t->turn++;
  if (t->fl & FL_EXTRA) t->fl = (t->fl & ~FL_EXTRA) | FL_LAST;
  memset(t->pool, 0, NM);
  t->art = 0; t->land = 1; t->storm = 0;
  if (t->turn > 2) t->pad[0] = 0;
  memset(&t->E, 0, sizeof t->E);
  t->fl &= ~FL_AFAR;
  t->fed = 0;
  EACH(c, and(or(t->U, t->T), KINDS[FEEDS])) t->fed |= 1 << (S[c].feeds - 1);
  EACH(c, and(or(t->U, t->T), KINDS[ENGINE])) if (S[c].flags & F_UPKEEP) { del(&t->U, c); del(&t->T, c); add(&t->G, c); }
  EACH(c, t->T) if (!(S[c].flags & F_STAYS)) { del(&t->T, c); add(&t->U, c); }
  for (int i = 0; i < 2; i++) if (t->cz[i] != AWAY) t->cz[i] = READY;
}

/* Lion's Eye Diamond, there or to come: it pays for a card that is only then looked for */
static int diamond(const State *s) { if (APART) return 0; Set x = or(s->U, or(s->H, s->E)); return hits(&x, &KINDS[LED]); }

static int atOnce(const State *s, const Set *hand) { return !s->top && !hits(hand, &KINDS[TOPS]) && !hits(hand, &WANTING) && !bauble(s); }

/* every choice there is */
static void choices(const State *s) {
  Set hand = or(s->H, s->E);
  /* a card for nothing first of all: it can only help (but one that is put on top first is drawn with it, and there may be a
     free counterspell or a Mox that would have it) */
  if (atOnce(s, &hand)) EACH(c, and(hand, DRAWS)) if (S[c].kind == DRAW && S[c].n == 1 && !TOT[c]) { act(s, c); return; }
  /* what is on the battlefield */
  States ps;
  EACH(c, s->U) {
    const Sheet *h = &S[c];
    if (h->kind == CAULDRON && has(&s->G, GRIS) && myCreatures(s)) {
      State t = *s; del(&t.U, c); add(&t.T, c); del(&t.G, GRIS);
      goal(&t, h->goal, 1, (Move){M_GOAL, (u8)c, 255, 0});
    } else if (h->kind == STAFF && has(&s->L, GRIS) && myCreatures(s)) {
      pay(s, h->protCost, 0, &ps);
      for (int i = 0; i < ps.n; i++) {
        State *t = &ps.s[i]; del(&t->U, c); add(&t->T, c);
        if (!myCreatures(t)) continue; /* (sacrificed for the mana) */
        Set cr = and(t->L, CRES);
        goal(t, h->goal, 1.0f / (float)count(&cr), (Move){M_GOAL, (u8)c, 255, 0});
      }
    } else if (h->flags & F_CASH && !(s->fl & FL_SOUGHT)) {
      pay(s, (Cost){1, {0}}, 0, &ps);
      for (int i = 0; i < ps.n && !full(); i++) { State *t = &ps.s[i]; del(&t->U, c); add(&t->G, c); oneCard(t, c, (Move){M_CLAW, (u8)c, 255, 0}); }
    } else if (h->kind == CLAW) {
      pay(s, (Cost){1, {0}}, 0, &ps);
      for (int i = 0; i < ps.n && !full(); i++) { State *t = &ps.s[i]; del(&t->U, c); found(t, 0, (Move){M_CLAW, (u8)c, 255, 0}); }
    } else if (h->kind == MANTLE && !(s->fl & FL_MANTLE) && onBoard(s->cz[0])) {
      pay(s, (Cost){1, {0}}, 0, &ps);
      for (int i = 0; i < ps.n && !full(); i++) { State *t = &ps.s[i]; t->fl |= FL_MANTLE; child(t, (Move){M_EQUIP, (u8)c, 255, 0}); }
    }
    if (full()) return;
  }
  /* cards, one of each kind; those that end it first */
  Set done = {{0, 0}};
  for (int pass = 0; pass < 2; pass++) EACH(c, hand) {
    int k = S[c].kind, end = k == POLY || k == REANIMATE || k == SHOW || k == GOALSPELL;
    if (end != !pass || has(&done, S[c].cls)) continue;
    add(&done, S[c].cls);
    act(s, c);
    if (full()) return;
  }
  int led = diamond(s);
  for (int w = 0; w < NF; w++) if (s->wild[w]) {
    memset(&done, 0, sizeof done);
    for (int pass = 0; pass < 2; pass++) EACH(c, and(and(s->L, FILT[w]), w || led ? or(USEFUL, SEEKERS) : USEFUL)) {
      int k = S[c].kind, end = k == POLY || k == REANIMATE || k == SHOW || k == GOALSPELL;
      if (end != !pass || has(&done, S[c].cls)) continue;
      add(&done, S[c].cls);
      State t = *s;
      t.wild[w]--; del(&t.L, c); add(&t.H, c); had(&t);
      if (S[c].flags & F_CASH) t.fl |= FL_SOUGHT;
      act(&t, c);
      if (full()) return;
    }
  }
  EACH(c, s->H) if (S[c].trick) { tricks(s, c); if (full()) return; }
  /* a commander again, or one that costs something */
  for (int i = 0; i < NCMD; i++) if (s->cz[i] == AWAY && (s->tax[i] || cost(CMD[i])) && CMDUSE[i]) {
    Cost k = CMD[i]; k.g += 2 * s->tax[i];
    pay(s, k, 0, &ps);
    for (int j = 0; j < ps.n && !full(); j++) { State *t = &ps.s[j]; t->cz[i] = SICK; t->storm++; child(t, (Move){M_RECAST, (u8)i, 255, 0}); }
  }
  if (hits(&s->U, &KINDS[LED])) for (int col = 0; col < NCOL && !full(); col++) {
    State t = *s; ledInto(&t, col);
    child(&t, (Move){M_LED, (u8)col, 255, 0});
  }
  if (final(s)) return;
  /* the turn may end, unless something plainly better is still to be done with mana that would be lost (but a blue card may be
     kept to pay for a free counterspell) */
  if (s->land && hits(&hand, &LANDS)) return;
  EACH(c, and(s->H, SAFEPERM)) if (s->lim != 0 && (TOT[c] || !bauble(s)) && payable(s->pool, S[c].cost)) return;
  if (!s->top) EACH(c, minus(and(s->H, KINDS[TOPS]), BLUE)) if (payable(s->pool, S[c].cost)) return;
  State t = *s;
  if (TU->rec >= 0) { memcpy(OVERMANA, s->pool, NM); OVERMANA[ANY] = (u8)(OVERMANA[ANY] + s->tre); }
  nextTurn(&t);
  later(&t, CH_NEXT, 255, (Move){M_END, 0, 255, 0});
}

/* ---- what the library decides ------------------------------------------------------------------------------------------- */
/* a is at least as good to go on from as b, for the same thing to happen */
static int covers(const State *a, const State *b) {
  if (a->tre < b->tre || a->tok < b->tok || a->land < b->land || a->art < b->art) return 0;
  if ((a->top != b->top && b->top) || a->lim != b->lim) return 0;
  for (int i = 0; i < 2; i++) if (a->cz[i] != b->cz[i] || a->tax[i] > b->tax[i]) return 0;
  if (b->fed & ~a->fed || a->pad[0] > b->pad[0]) return 0;
  for (int i = 0; i < 8 && a->worn; i += 2) if ((a->worn >> i & 3) > (b->worn >> i & 3)) return 0;
  if ((a->fl & ~FL_MANTLE) != (b->fl & ~FL_MANTLE) || (b->fl & FL_MANTLE && !(a->fl & FL_MANTLE)) || (b->imp & ~a->imp)) return 0;
  for (int i = 0; i < NM; i++) if (a->pool[i] < b->pool[i]) return 0;
  for (int i = 0; i < NF; i++) if (a->wild[i] < b->wild[i]) return 0;
  if (has(&a->H, GRIS) != has(&b->H, GRIS) || has(&a->G, GRIS) != has(&b->G, GRIS) || has(&a->L, GRIS) != has(&b->L, GRIS)) return 0;
  Set x = minus(b->U, a->U);
  if (!none(&x)) return 0;
  x = minus(b->T, or(a->T, a->U));
  if (!none(&x)) return 0;
  x = minus(b->E, a->E);
  if (!none(&x)) return 0;
  /* a card still in hand there may be on the battlefield here, if it is one to have there */
  x = minus(minus(b->H, a->H), and(a->U, SAFEPERM));
  return none(&x);
}

static void turnOf(const State *root, float *out, const float *floor);
static int SURE; /* the floor given next is no more than what the position is really worth */
static Set BOTTOM; /* put on the bottom in a mulligan: not drawn */
static int QUICK;  /* only a glance: turns to come without the card they would bring */
static int NEST;   /* how many things left to chance the search is inside of, before the last turn */
static int GAMBLES; /* how many of them are cards given up at random, or sought from the top */
static int DEEP;   /* the same, on the last turn */

static int ONEPART; /* in a mulligan the same cards are kept for every question: the best ones for the main one */
static int PICKS = 10; /* first draws each part of a hand is compared on in a mulligan */
static int GLANCE; /* only a comparison: everything left to chance in few ways */
static inline int late(void) { return GLANCE || nodes > SOFT; }
static int samples(int n) { return DEEP > 2 ? 2 : QUICK || NEST > 1 || DEEP > 1 || late() ? (n + 2) / 3 : n; }
static Set drawable(const State *s) { return minus(s->L, BOTTOM); }
static void goOn(State *u, float *w) { settle(u); turnOf(u, w, 0); }
static void draw(State *u, int c) { del(&u->L, c); arrive(u, c); }

/*
 * Chance is the same for every position of a hand: sample number i is one order of the whole deck, and what is drawn in it is
 * what comes first of the cards still in the library. So no line looks better than another for having been luckier.
 */
#define ORDERS 48
static u8 ORDER[ORDERS][MAXC];
static void orders(u64 seed) {
  rng = mix(seed ^ 0x51ed270b3ull);
  for (int i = 0; i < ORDERS; i++) {
    for (int c = 0; c < NC; c++) ORDER[i][c] = (u8)c;
    for (int k = 0; k < NC - 1; k++) { int j = k + below(NC - k); u8 x = ORDER[i][k]; ORDER[i][k] = ORDER[i][j]; ORDER[i][j] = x; }
  }
}
/* the first n cards of order i that can be drawn; `fresh`: of an order that nothing was chosen by */
static void deal(State *t, int n, Set *into, int i, u64 fresh) {
  Set l = drawable(t);
  if (fresh) {
    u8 c[MAXC];
    int m = 0;
    u64 r = mix(fresh ^ ((u64)(i + 1) << 40));
    EACH(x, l) c[m++] = (u8)x;
    for (; n && m; n--) { int j = (int)(((r >> 32) * (u64)m) >> 32); r = mix(r + 0x9e3779b97f4a7c15ull); del(&t->L, c[j]); add(into, c[j]); c[j] = c[--m]; }
    return;
  }
  for (int k = 0; k < NC && n; k++) {
    int c = ORDER[i][k];
    if (!has(&l, c)) continue;
    del(&t->L, c); add(into, c); n--;
  }
}

/*
 * Every value is two numbers for each question. v[o] is what choices are made by. What looks best over a few samples does so
 * partly because they suit it: it is too high, if anything. With BOTH, v[o + NO] is what was chosen, looked at once more over
 * other samples (`fresh`: turnOf). Nothing is chosen by it, and the choice may have been the wrong one: it is too low, if
 * anything. The middle of the two is what is told then. With many samples they close in on each other (the job `sure`).
 */
static int BOTH;
#define ALLV (sizeof(float) * (size_t)(2 * NO))
#define AVERAGE(v, w, part) for (int o_ = 0; o_ < 2 * NO; o_++) (v)[o_] += (w)[o_] * (part)
/* the middle of the two, and how far each is from it */
static void middle(float *v) { if (BOTH) for (int o = 0; o < NO; o++) { float high = v[o], low = v[o + NO]; v[o] = (high + low) / 2; v[o + NO] = (high - low) / 2; } }
/* the average over the next card: every kind of card there is, or some cards (samples) */
static float HALF[MAXO]; /* and over the first half of the samples: whoever judges a hand by one half and counts it by the other has seen nothing in advance */
static int FIRST; /* the game's first draw: the limits of the search are for each card of it, however many are tried */
static void overDraws(const State *t, int samples, float *v, u64 fresh) {
  int top = FIRST;
  long sum = 0;
  FIRST = 0;
  Set l = drawable(t);
  int n = count(&l), half = samples / 2;
  float w[MAXO], base[MAXO], h[MAXO];
  for (int o = 0; o < 2 * NO; o++) v[o] = h[o] = 0;
  if (!n) { memcpy(HALF, h, sizeof h); return; }
  if (samples && n > samples) {
    /* so many different cards, first in an order of their own */
    for (int k = 0, i = 0; k < NC && i < samples; k++) {
      int c = ORDER[ORDERS - 1][k];
      if (fresh) { int m = 0, j = (int)(((mix(fresh ^ ((u64)(i + 1) << 40)) >> 32) * (u64)(n - i)) >> 32); EACH(x, l) if (m++ == j) c = x; del(&l, c); }
      else if (!has(&l, c)) continue;
      i++;
      if (top) sum += nodes, nodes = 0;
      State u = *t;
      draw(&u, c);
      goOn(&u, w);
      for (int o = 0; o < 2 * NO; o++) { v[o] += w[o] / (float)samples; if (i <= half) h[o] += w[o] / (float)half; }
    }
    if (top) nodes += sum;
    memcpy(HALF, half ? h : v, ALLV);
    return;
  }
  /* what comes of it without the card: no card makes it worse, but for the star itself */
  { State u = *t; goOn(&u, base); }
  if (QUICK) { memcpy(v, base, ALLV); memcpy(HALF, v, ALLV); return; }
  u8 first[MAXC]; u8 many[MAXC] = {0};
  EACH(c, l) { int k = S[c].cls; if (!many[k]) first[k] = (u8)c; many[k]++; }
  for (int k = 0; k < NCLS; k++) if (many[k]) {
    if (top) sum += nodes, nodes = 0;
    State u = *t;
    int c = first[k];
    draw(&u, c);
    settle(&u);
    SURE = 1;
    turnOf(&u, w, c == GRIS ? 0 : base);
    for (int o = 0; o < 2 * NO; o++) v[o] += w[o] * (float)many[k] / (float)n;
  }
  if (top) nodes += sum;
  memcpy(HALF, v, ALLV);
}

#define BETTER for (int o_ = 0; o_ < NO; o_++) if (w[o_] > v[o_]) v[o_] = w[o_], v[o_ + NO] = w[o_ + NO]
/* in the upkeep, before the draw: an instant that puts a card on top, for mana of this turn */
static void upkeep(const State *t0, float *v) {
  State t = *t0;
  float w[MAXO];
  if (!t.top) EACH(c, and(t.H, TOPINST)) {
    int col = 0;
    while (col < NCOL && !S[c].cost.p[col]) col++;
    State up = t;
    take(&up, c); add(&up.G, c); up.wild[S[c].filter]++; up.storm = 1; if (ONES) up.pad[0] = 1;
    if (t.tre) { State u = up; u.tre--; goOn(&u, w); BETTER; }
    u8 done[MAXC] = {0};
    EACH(x, t.U) {
      const Sheet *h = &S[x];
      if (done[h->cls] || !(h->kind == LAND || h->kind == FETCH || h->kind == ROCK) || h->flags & (F_DRUM | F_METAL | F_AMBER | F_IMPRINT | F_ARTONLY)) continue;
      done[h->cls] = 1;
      if (h->kind == FETCH) {
        u8 kinds[MAXC] = {0};
        EACH(l, and(t.L, LANDS)) if (S[l].sub & h->seek && S[l].mask >> col & 1 && !kinds[S[l].cls]) {
          kinds[S[l].cls] = 1;
          State u = up;
          del(&u.U, x); add(&u.G, x); del(&u.L, l); add(&u.T, l);
          goOn(&u, w); BETTER;
        }
        continue;
      }
      int mask = h->flags & F_LUCK && t.fl & FL_LUCK ? ANY : h->flags & F_OPPLAND ? OPPMASK[t.turn] : h->mask;
      if (!(mask >> col & 1)) continue;
      State u = up;
      del(&u.U, x);
      add(h->flags & F_SACSELF ? &u.G : &u.T, x);
      goOn(&u, w); BETTER;
    }
  }
}

/* the cards left at the end of the turn: seven, or as many as it says on what lies there */
static int keeps(const State *t) {
  int k = 7;
  EACH(c, and(or(t->U, t->T), NECROS)) if (S[c].n2 && S[c].n2 < k) k = S[c].n2;
  return k;
}
/* the cards that came of what the others played since that turn of mine, in case i */
static int fedCards(int fed, int turn, int i) { int n = 0; for (int k = 0; k < NFED; k++) if (fed >> k & 1) n += FED[SEAT][k][turn][i]; return n; }
/* a new turn: its upkeep, its draw, and all that follows */
static void newTurn(const State *t0, float *v, u64 fresh) {
  State t = *t0;
  float w[MAXO];
  for (int o = 0; o < 2 * NO; o++) v[o] = 0;
  if (t.fl & FL_NECRO) {
    /* the cards of Necropotence, seven of them kept: whichever are of use (lim) */
    for (int i = 0; i < S_NECRO; i++) {
      State u = t;
      deal(&u, NECRO_N, &u.H, i, fresh);
      u.lim = (u8)keeps(&t);
      goOn(&u, w);
      AVERAGE(v, w, 1 / (float)S_NECRO);
    }
    return;
  }
  if (t.fed) {
    /* Mystic Remora, Rhystic Study: so many cards from what the others did in between, and the draw. (A card put on top comes first.) */
    int fed = t.fed, back = t.fl & FL_BACK ? 2 : 0; /* (Brainstorm's two come first, and are nothing new) */
    t.fed = 0; t.fl &= ~FL_BACK;
    for (int i = 0; i < CASES; i++) {
      State u = t;
      int n = 1 + fedCards(fed, t.turn - 1, i) - back;
      if (n < 0) n = 0;
      if (u.top && n) u.wild[u.top - 1]++, u.top = 0, n--;
      deal(&u, n, &u.H, i, fresh);
      goOn(&u, w);
      AVERAGE(v, w, 1 / (float)CASES);
    }
    return;
  }
  int back = t.fl & FL_BACK;
  t.fl &= ~FL_BACK;
  upkeep(&t, v);
  if (back && !t.top) { goOn(&t, w); BETTER; return; }
  if (t.top) { t.wild[t.top - 1]++; t.top = 0; goOn(&t, w); BETTER; return; }
  overDraws(&t, 0, w, 0);
  BETTER;
}

static int noUse(int c) { int k = S[c].kind; return k == BLANK ? 0 : k == LAND || k == FETCH ? 1 : 2; }
/* the cards to discard, or to put back: the one this is about, then what does nothing */
static void letGo(State *u, int n, int back) {
  for (int d = 0; d < n; d++) {
    int x = -1;
    if (has(&u->H, GRIS)) x = GRIS;
    else EACH(y, u->H) if (x < 0 || noUse(y) < noUse(x)) x = y;
    if (x >= 0) { del(&u->H, x); if (back) add(&u->L, x); else drop(u, x); }
  }
}

/* y is discarded. One with retrace can still be cast, for a land card: that one goes in its place, if it is better so (for question o; -1: each for itself, what it is worth in out). */
static void discarded(State *s, int y, int o, float *out) {
  State from = *s;
  float w[MAXO];
  del(&s->H, y); drop(s, y);
  if (o < 0) { State u = *s; goOn(&u, out); }
  if (!(S[y].flags & F_RETRACE) || !hits(&from.H, &LANDS)) return;
  if (o >= 0) { State u = *s; goOn(&u, w); }
  float best = o < 0 ? 0 : w[o];
  u8 done[MAXC] = {0};
  EACH(l, and(from.H, LANDS)) if (!done[S[l].cls]) {
    State u = from;
    done[S[l].cls] = 1;
    del(&u.H, l); add(&u.G, l);
    State v = u;
    goOn(&u, w);
    if (o < 0) { for (int p = 0; p < NO; p++) if (w[p] > out[p]) out[p] = w[p], out[p + NO] = w[p + NO]; }
    else if (w[o] > best + 1e-6f) best = w[o], *s = v;
  }
}
/* Gamble: this card, then one at random is gone. `most`: what it is worth with nothing lost; it is given up once it can't beat v. */
static void gambled(const State *t, int x, const float *most, const float *v, float *out) {
  float w[MAXO];
  State u = *t;
  draw(&u, x);
  int n = count(&u.H), left = n;
  u8 done[MAXC] = {0}, many[MAXC] = {0};
  for (int o = 0; o < 2 * NO; o++) out[o] = 0;
  EACH(y, u.H) many[S[y].cls]++;
  EACH(y, u.H) {
    int k = S[y].cls;
    if (done[k]) continue;
    done[k] = 1;
    State d = u;
    discarded(&d, y, -1, w);
    left -= many[k];
    int more = 0;
    for (int o = 0; o < NO; o++) { out[o] += w[o] * (float)many[k] / (float)n; out[o + NO] += w[o + NO] * (float)many[k] / (float)n; if (out[o] + most[o] * (float)left / (float)n > v[o] + 1e-6f) more = 1; }
    if (!more) { for (int o = 0; o < 2 * NO; o++) out[o] = 0; return; }
  }
}
/* the card it was for the last time, in a position of this sort: tried first, the others soon fall short of it */
#define HINTS 1024
static u8 HINT[HINTS][MAXO];
static u32 sortOf(const State *t) {
  int cols = 0;
  for (int i = 0; i < NM; i++) if (t->pool[i]) cols |= i;
  return (u32)(mix(1 + (u64)total(t->pool) + ((u64)cols << 8) + ((u64)count(&t->H) << 16) + ((u64)t->turn << 24) + ((u64)hits(&t->H, &KINDS[POLY]) << 28)) >> 54);
}
/* the most a position could come to, looked for among so many others; if that isn't enough to tell, `cap` */
#define LOOK 1500
static void glimpse(const State *u, const float *floor, const float *cap, float *out, float *hope) {
  long enough = ENOUGH;
  int gaveup = GAVEUP, cut = spent_out;
  GAVEUP = 0;
  if (nodes + LOOK < ENOUGH) ENOUGH = nodes + LOOK;
  turnOf(u, out, floor);
  if (hope) memcpy(hope, out, sizeof(float) * (size_t)NO);
  if (GAVEUP) { for (int o = 0; o < NO; o++) if (cap[o] > out[o]) out[o] = cap[o]; }
  ENOUGH = enough; GAVEUP = gaveup || nodes > enough; spent_out = cut;
}
/* what a card of one's choice, for nothing, would be worth at most; whether that is any better than `best` */
static int hopeful(const State *t, const float *best, float *w) {
  State u = *t;
  float cap[MAXO] = {0};
  u.wild[0]++;
  settle(&u);
  for (int o = 0; o < NO; o++) cap[o] = O[o].weight;
  glimpse(&u, best, cap, w, 0);
  for (int o = 0; o < NO; o++) if (w[o] > best[o] + 1e-6f) return 1;
  return 0;
}

static int GOTX; /* the card Gamble was for (when a line is told) */
static void weigh(const Later *l, const float *best, float *v, u64 fresh) {
  const Sheet *h = l->card < NC ? &S[l->card] : 0;
  const State *t = &l->s;
  float w[MAXO];
  for (int o = 0; o < 2 * NO; o++) v[o] = 0;
  switch (l->what) {
    case CH_NEXT: newTurn(t, v, fresh); return;
    case CH_DRAW: {
      /* A free card on turn one, drawn at once as there is no reason to wait: as good as another card of the opening hand. So few
         do, with the first draws there are, and each is searched as far as a first draw is. */
      Set hand = or(t->H, t->E);
      if (!final(t) && NEST == 1 && !QUICK && !GLANCE && ENOUGH == FOREVER && h->kind == DRAW && !TOT[l->card] && atOnce(t, &hand) && !hits(&t->U, &KINDS[LED])) {
        long before = nodes;
        FIRST = 1;
        overDraws(t, 3, v, fresh);
        nodes = before + (nodes - before) / 3;
        return;
      }
      overDraws(t, samples(S_DRAW1), v, fresh);
      return;
    }
    case CH_LOOT: case CH_EXILE: case CH_WHEEL: {
      int k = samples(l->what == CH_WHEEL ? S_WHEEL : S_JESKA);
      for (int i = 0; i < k; i++) {
        State u = *t;
        int n = h->n;
        if (u.top) { u.wild[u.top - 1]++, u.top = 0, n--; if (l->what == CH_EXILE) u.fl |= FL_AFAR; }
        deal(&u, n, l->what == CH_EXILE ? &u.E : &u.H, i, fresh);
        if (l->what == CH_LOOT) letGo(&u, h->n2, h->dest == TO_TOP);
        if (l->what == CH_LOOT && h->dest == TO_TOP) u.fl |= FL_BACK;
        goOn(&u, w);
        AVERAGE(v, w, 1 / (float)k);
      }
      return;
    }
    case CH_DISCARD: {
      float ub[MAXO], pick[MAXO];
      if (!hopeful(t, best, ub)) return;
      Set can = or(USEFUL, PROTS);
      if (diamond(t)) can = or(can, SEEKERS);
      can = and(can, t->L);
      u8 done[MAXC] = {0}, which[MAXO];
      u8 *hint = HINT[sortOf(t)];
      int fin = final(t), quick = QUICK;
      float got = TU->rec >= 0 ? best[TU->rec] : 0;
      for (int o = 0; o < NO; o++) pick[o] = best[o], pick[o + NO] = best[o + NO], which[o] = 255;
      if (!fin) QUICK = 1;
      for (int pass = 0; pass < NO + 1; pass++) {
        Set some = can;
        if (pass < NO) { int x = hint[pass]; Set z = {{0, 0}}; some = z; if (x < NC && has(&can, x)) add(&some, x); }
        EACH(x, some) {
          if (done[S[x].cls]) continue;
          done[S[x].cls] = 1;
          /* with nothing lost: if that is no better than what there is, it won't do */
          State u = *t;
          draw(&u, x);
          settle(&u);
          turnOf(&u, ub, pick);
          int o = 0;
          while (o < NO && ub[o] <= pick[o] + 1e-6f) o++;
          if (o == NO) continue;
          gambled(t, x, ub, pick, w);
          for (o = 0; o < NO; o++) if (w[o] > pick[o] + 1e-6f) pick[o] = w[o], pick[o + NO] = w[o + NO], which[o] = (u8)x;
          if (fin && TU->rec >= 0 && w[TU->rec] > got) got = w[TU->rec], GOTX = x;
        }
      }
      QUICK = quick;
      for (int o = 0; o < NO; o++) if (which[o] != 255) hint[o] = which[o];
      if (fin || quick) { memcpy(v, pick, ALLV); return; }
      /* on an earlier turn: the cards that looked best at a glance, looked at properly */
      u8 again[MAXC] = {0};
      float all[MAXO], zero[MAXO];
      for (int o = 0; o < NO; o++) all[o] = O[o].weight, zero[o] = 0;
      for (int o = 0; o < NO; o++) if (which[o] != 255 && !again[which[o]]) {
        again[which[o]] = 1;
        gambled(t, which[o], all, zero, w);
        for (int p = 0; p < NO; p++) if (w[p] > v[p]) v[p] = w[p], v[p + NO] = w[p + NO];
        if (TU->rec >= 0 && w[TU->rec] > got) got = w[TU->rec], GOTX = which[o];
      }
      return;
    }
    case CH_PACT: {
      /*
       * Card after card from the top is exiled until one is kept: anything worth more than going on is, unless the star goes by
       * before it. What is worth no more than what there is already (best) is not kept, so how much less doesn't matter.
       */
      static float VAL[4][MAXC][MAXO];
      static int depth;
      float ub[MAXO];
      if (depth > 3 || !hopeful(t, best, ub)) return;
      float (*val)[MAXO] = VAL[depth++];
      int many[MAXC], k = 0, fin = final(t), quick = QUICK, inL = has(&t->L, GRIS);
      u8 at[MAXC], first[MAXC];
      memset(at, 255, sizeof at);
      if (!fin) QUICK = 1;
      EACH(x, drawable(t)) {
        if (x == GRIS) continue;
        int q = S[x].cls;
        if (at[q] != 255) { many[at[q]]++; continue; }
        at[q] = (u8)k; many[k] = 1; first[k] = (u8)x;
        if (has(&TAKE, x)) { State u = *t; draw(&u, x); settle(&u); turnOf(&u, w, best); memcpy(val[k], w, sizeof w); }
        else memcpy(val[k], best, ALLV);
        k++;
      }
      QUICK = quick;
      for (int o = 0; o < NO; o++) for (int i = 0; i < k; i++) {
        /* keep anything worth at least this: the average of those, if one comes before the star */
        float level = val[i][o], sum = 0, told = 0; int n = 0;
        if (level <= best[o] + 1e-6f) continue;
        for (int j = 0; j < k; j++) if (val[j][o] >= level) sum += val[j][o] * (float)many[j], told += val[j][o + NO] * (float)many[j], n += many[j];
        float e = sum / (float)(n + inL);
        if (e > v[o]) v[o] = e, v[o + NO] = told / (float)(n + inL);
      }
      if (!fin && !quick) {
        /* how much a proper look adds to a glance, on the best few */
        float a[MAXO] = {0}, g[MAXO] = {0};
        for (int r = 0; r < 4; r++) {
          int b = -1;
          for (int i = 0; i < k; i++) if (val[i][0] > best[0] && (b < 0 || val[i][0] > val[b][0])) b = i;
          if (b < 0) break;
          State u = *t; draw(&u, first[b]); goOn(&u, w);
          for (int o = 0; o < 2 * NO; o++) a[o] += w[o], g[o] += val[b][o];
          val[b][0] = 0;
        }
        for (int o = 0; o < 2 * NO; o++) if (g[o] > 0) { v[o] *= a[o] / g[o]; if (v[o] > O[o % NO].weight) v[o] = O[o % NO].weight; }
      }
      depth--;
      return;
    }
    default: return;
  }
}

/* ---- positions remembered by what they are worth -------------------------------------------------------------------- */
#ifdef __wasm__
#define MEMOB 17
#else
#define MEMOB 20
#endif
typedef struct { u64 key; u32 gen, at, sure; } Memo; /* sure: for which questions the value is what it is worth, not just the most it could be */
static Memo MEMO[1 << MEMOB];
static float VALS[1 << (MEMOB - 1)][MAXO];
static u32 gen, nvals;
static void forget(void) { gen++; nvals = 0; memset(HINT, 255, sizeof HINT); }
static int recall(u64 key, const float *floor, float *out) {
  u32 at = (u32)(key >> (64 - MEMOB));
  while (MEMO[at].gen == gen && MEMO[at].key != key) at = (at + 1) & ((1u << MEMOB) - 1);
  if (MEMO[at].gen != gen) return 0;
  const float *v = VALS[MEMO[at].at];
  for (int o = 0; o < NO; o++) {
    float f = floor ? floor[o] : 0;
    if (v[o] <= f + 1e-6f) out[o] = f, out[o + NO] = floor ? floor[o + NO] : 0;
    else if (MEMO[at].sure >> o & 1) out[o] = v[o], out[o + NO] = v[o + NO];
    else return 0;
  }
  return 1;
}
static void remember(u64 key, const float *v, u32 sure) {
  if (nvals >= (1u << (MEMOB - 1)) - 1) gen++, nvals = 0;
  u32 at = (u32)(key >> (64 - MEMOB));
  while (MEMO[at].gen == gen && MEMO[at].key != key) at = (at + 1) & ((1u << MEMOB) - 1);
  if (MEMO[at].gen != gen) MEMO[at] = (Memo){key, gen, nvals++, sure};
  MEMO[at].sure = sure;
  memcpy(VALS[MEMO[at].at], v, ALLV);
}

/*
 * The positions a turn may end in. All go on with the same cards drawn, a few at a time; one that has fallen behind the best for
 * every question is left (behind: by more than those draws could explain). What the last ones are worth is worked out over
 * every card there is, so leaving one can only lose a little, never make a hand look better than it is.
 */
#define RUNS (1 << 20)
static float RUN[RUNS]; /* what each was worth with each card so far */
static int nRun;
typedef struct { int at; float up[MAXO], ub[MAXO] /* no more than this */, hope[MAXO] /* with a card of one's choice, as far as was looked */, base[MAXO], sum[MAXO]; float w; u8 many[MAXC], first[MAXC]; u16 n; float *val; } Racer;
static Racer RACER[2048];
static int nRacer;
static int RACE = 1;
static const u8 ROUND[] = {5, 11, 19, 30, 255}, PLACES[] = {16, 7, 4, 3, 2};
static int plain(const State *t) {
  return !(t->fl & FL_NECRO) && !t->fed && !t->top;
}
static inline float estimate(const Racer *r, int o) { float e = r->w > 0 ? r->sum[o] / r->w : 0; return e > r->up[o] ? e : r->up[o]; }
static int looked(const State *t) { for (int w = 0; w < NF; w++) if (t->wild[w]) return 1; return 0; }
static int named(Turn *t, Racer *r, int rec);
static const Racer *FOR; /* the race is about which card to look for: whose turn it is for */
/* returns whether it could be done this way (there is room) */
static int race(Turn *t, int from, int to, int rec) {
  const Racer *is = FOR;
  FOR = 0;
  int r0 = nRacer, run0 = nRun, k0 = 0;
  u8 order[MAXC], in[MAXC] = {0};
  for (int k = 0; k < NC; k++) { int c = ORDER[ORDERS - 1][k], q = S[c].cls; if (!in[q]) in[q] = 1, order[k0++] = (u8)q; }
  for (int i = from; i < to; i++) {
    if (LATER[i].what != CH_NEXT || !plain(&LATER[i].s)) continue;
    if (nRacer >= 2048 || nRun + k0 * NO > RUNS) { nRacer = r0; nRun = run0; return 0; }
    Racer *r = &RACER[nRacer];
    float cap[MAXO];
    /* at best a card of one's choice */
    State u = LATER[i].s;
    u.wild[0]++;
    settle(&u);
    if (!bound(&u, cap)) continue;
    int o = 0;
    while (o < NO && cap[o] <= t->best[o] + 1e-6f) o++;
    if (o == NO) continue;
    r->at = i; r->w = 0; r->n = 0;
    for (o = 0; o < 2 * NO; o++) r->up[o] = 0, r->sum[o] = 0;
    nRacer++;
    TU = t;
    if (is) memcpy(r->ub, is->ub, sizeof r->ub), memset(r->hope, 0, sizeof r->hope); else glimpse(&u, t->best, cap, r->ub, r->hope);
    r = &RACER[nRacer - 1];
    upkeep(&LATER[i].s, r->up);
    for (o = 0; o < NO; o++) if (r->up[o] > t->best[o]) t->best[o] = r->up[o], t->best[o + NO] = r->up[o + NO];
    if (rec >= 0 && r->up[rec] > t->recv + 1e-6f) { t->recv = r->up[rec]; t->goal = -1; t->what = CH_NEXT; t->card = 255; t->path = LPATH[i]; t->at = LATER[i].s; }
    for (o = 0; o < NO && r->ub[o] <= t->best[o] + 1e-6f;) o++;
    if (o == NO) { nRacer--; continue; }
    u = LATER[i].s;
    goOn(&u, r->base);
    if (QUICK) { memcpy(r->sum, r->base, sizeof r->base); r->w = 1; continue; }
    memset(r->many, 0, sizeof r->many);
    EACH(c, drawable(&LATER[i].s)) { int q = S[c].cls; if (!r->many[q]) r->first[q] = (u8)c; r->many[q]++; r->n++; }
    r->val = RUN + nRun; nRun += k0 * NO;
  }
  int n = nRacer - r0, lap = 0;
  u16 *alive = (u16 *)__builtin_alloca(sizeof(u16) * (size_t)(n + 1));
  for (int i = 0; i < n; i++) alive[i] = (u16)(r0 + i);
  for (int round = 0; n && !QUICK && lap < k0; round++) {
    int upto = !RACE || ROUND[round] > k0 ? k0 : ROUND[round];
    if (round > (GLANCE ? GLANCE : 2) && late()) break; /* (what a third of the cards say) */
    for (; lap < upto; lap++) {
      int q = order[lap];
      for (int i = 0; i < n; i++) {
        Racer *r = &RACER[alive[i]];
        float *w = r->val + lap * NO;
        if (!r->many[q]) { for (int o = 0; o < NO; o++) w[o] = -1; continue; }
        State u = LATER[r->at].s;
        int c = r->first[q];
        draw(&u, c);
        settle(&u);
        TU = t;
        float x[MAXO];
        SURE = 1;
        turnOf(&u, x, c == GRIS ? 0 : r->base);
        float part = (float)r->many[q] / (float)r->n;
        r->w += part;
        for (int o = 0; o < NO; o++) w[o] = x[o], r->sum[o] += part * x[o], r->sum[o + NO] += part * x[o + NO];
      }
    }
    if (lap >= k0 || n < 2) continue;
    /* who goes on: for each question the first few, if not clearly behind the first */
    u8 *on = (u8 *)__builtin_alloca((size_t)n);
    memset(on, 0, (size_t)n);
    for (int o = 0; o < NO; o++) {
      int lead = -1;
      float top = t->best[o] + 1e-6f;
      for (int i = 0; i < n; i++) { float e = estimate(&RACER[alive[i]], o); if (lead < 0 || e > estimate(&RACER[alive[lead]], o)) lead = i; }
      const Racer *L = &RACER[alive[lead]];
      if (estimate(L, o) <= 0) { /* nothing yet: the one that could make most of a card of choice */
        for (int i = 0; i < n; i++) if (RACER[alive[i]].hope[o] > RACER[alive[lead]].hope[o]) lead = i;
        L = &RACER[alive[lead]];
      }
      if (L->ub[o] > top) on[lead] = 1;
      u8 *took = (u8 *)__builtin_alloca((size_t)n);
      memset(took, 0, (size_t)n);
      took[lead] = 1;
      for (int place = 1; place < PLACES[round]; place++) {
        int next = -1;
        for (int i = 0; i < n; i++) if (!took[i]) {
          const Racer *r = &RACER[alive[i]];
          if (next < 0) { next = i; continue; }
          const Racer *b = &RACER[alive[next]];
          float d = estimate(r, o) - estimate(b, o);
          if (d > 1e-6f || (d > -1e-6f && r->hope[o] > b->hope[o])) next = i;
        }
        if (next < 0) break;
        took[next] = 1;
        const Racer *r = &RACER[alive[next]];
        if (r->ub[o] <= top) continue;
        /* the difference to the leader, draw by draw */
        float m = 0, q = 0; int k = 0;
        for (int l = 0; l < lap; l++) { float a = L->val[l * NO + o], b = r->val[l * NO + o]; if (a < 0 || b < 0) continue; m += a - b; q += (a - b) * (a - b); k++; }
        if (k) {
          m /= (float)k; q = q / (float)k - m * m;
          float left = 1 - L->w;
          if (m > 0 && m * m * (float)k > 1.7f * q * (left > 0 ? left : 0) + 1e-9f) continue; /* (1.3 times what chance would do) */
        }
        on[next] = 1;
      }
    }
    int m = 0;
    for (int i = 0; i < n; i++) if (on[i]) alive[m++] = alive[i];
    n = m;
  }
  /* A card that was looked for this turn is still to be named (wild), and has been taken for whatever goes best with each draw:
     whoever leads by that has to name it now. */
  if (!QUICK && !GLANCE) for (int o = 0; o < NO; o++) for (;;) {
    int lead = -1;
    float most = t->best[o] + 1e-6f;
    for (int i = 0; i < n; i++) { const Racer *r = &RACER[alive[i]]; float e = r->w > 0 ? r->sum[o] / r->w : 0; if (e > most) most = e, lead = i; }
    if (lead < 0 || !looked(&LATER[RACER[alive[lead]].at].s) || !named(t, &RACER[alive[lead]], rec)) break;
  }
  for (int i = 0; i < n; i++) {
    const Racer *r = &RACER[alive[i]];
    const float w = r->w > 0 ? r->w : 1;
    for (int o = 0; o < NO; o++) if (r->sum[o] / w > t->best[o]) t->best[o] = r->sum[o] / w, t->best[o + NO] = r->sum[o + NO] / w;
    if (rec >= 0 && r->sum[rec] / w > t->recv + 1e-6f) { t->recv = r->sum[rec] / w; t->goal = -1; t->what = CH_NEXT; t->card = 255; t->path = LPATH[r->at]; t->at = LATER[r->at].s; }
  }
  nRacer = r0; nRun = run0;
  return 1;
}

/* the card looked for, whichever is best for each question over the draws to come: what the position is worth then. (Named, it isn't asked for again.) */
static int named(Turn *t, Racer *r, int rec) {
  int at = r->at, from = nLater, w = -1;
  State s = LATER[at].s;
  for (int i = 0; i < NF; i++) if (s.wild[i] && (w < 0 || i)) w = i; /* (one that can't be just any card first) */
  u8 done[MAXC] = {0};
  EACH(c, and(and(s.L, FILT[w]), or(or(USEFUL, PROTS), w || diamond(&s) ? SEEKERS : USEFUL))) if (!done[S[c].cls] && nLater < MAXL) {
    State u = s;
    done[S[c].cls] = 1;
    u.wild[w]--; draw(&u, c);
    if (S[c].flags & F_CASH) u.fl |= FL_SOUGHT;
    LATER[nLater].s = u; LATER[nLater].what = CH_NEXT; LATER[nLater].card = 255;
    if (rec >= 0) LPATH[nLater] = LPATH[at];
    nLater++;
  }
  Turn sub = *t;
  sub.recv = 0;
  FOR = r;
  int could = race(&sub, from, nLater, rec);
  FOR = 0; TU = t;
  nLater = from;
  if (!could) return 0;
  /* (what it was taken for before is forgotten: it is one of these now, or none if they are no better than what there is) */
  memcpy(r->sum, sub.best, sizeof r->sum); r->w = 1;
  memset(LATER[at].s.wild, 0, sizeof s.wild);
  if (rec >= 0 && sub.recv > 0) LATER[at].s = sub.at, LPATH[at] = sub.path;
  return 1;
}

/* What the turn is worth from here. `floor`: known to be at least this (SURE), or not of interest if it is no more. */
static Turn LAST; /* the turn that was told */
static int TELL = -1;
static void turnOf(const State *root, float *out, const float *floor) {
  int rec = TELL, sure = SURE;
  TELL = -1; SURE = 0;
  Turn t;
  if (!bound(root, t.cap)) { for (int o = 0; o < 2 * NO; o++) out[o] = floor ? floor[o] : 0; if (rec >= 0) LAST.recv = 0; return; }
  if (floor && rec < 0) {
    int o = 0;
    while (o < NO && t.cap[o] <= floor[o] + 1e-6f) o++;
    if (o == NO) { memcpy(out, floor, ALLV); return; }
  }
  u64 key = keyOf(root) ^ (u64)QUICK;
  if (rec < 0 && recall(key, floor, out)) return;
  Turn *up = TU;
  Path way = WAY;
  for (int o = 0; o < 2 * NO; o++) t.best[o] = floor ? floor[o] : 0;
  t.salt = mix(++salts); t.from = nLater; t.log = nLog; t.rec = rec; t.recv = 0; t.goal = -1; t.set = 0; t.path.n = 0; t.what = CH_NONE;
  t.until = root->lim != 255 && nodes + 30000 < BUDGET ? nodes + 30000 : BUDGET;
  if (final(root) && nodes + CLOSE < t.until) t.until = nodes + CLOSE;
  TU = &t;
  WAY.n = 0;
  int cut = spent_out;
  visit(root);
  if (t.until < BUDGET) spent_out = cut; /* (seven of twenty-five cards: what was found in time will do) */
  while (nLog > t.log) SEEN[LOG[--nLog]].key = 0;
  /* of positions waiting for the same thing, those no other covers */
  int n = t.from;
  for (int i = t.from; i < nLater; i++) {
    int no = 0;
    for (int j = t.from; j < n && !no; j++) no = LATER[j].what == LATER[i].what && LATER[j].card == LATER[i].card && covers(&LATER[j].s, &LATER[i].s);
    if (no) continue;
    for (int j = t.from; j < n; j++) if (LATER[j].what == LATER[i].what && LATER[j].card == LATER[i].card && covers(&LATER[i].s, &LATER[j].s)) { n--; LATER[j] = LATER[n]; LPATH[j] = LPATH[n]; j--; }
    LATER[n] = LATER[i]; LPATH[n] = LPATH[i];
    n++;
  }
  {
    /* a card that brings others is best played before what they might change: from the few positions with most still to do (and
       from as many with the hand given up for it, to Lion's Eye Diamond) */
    for (int i = t.from; i < n; i++) {
      int more = 0, h = count(&LATER[i].s.H) * 8 + total(LATER[i].s.pool), bare = none(&LATER[i].s.H);
      for (int j = t.from; j < n; j++) if (j != i && LATER[j].card == LATER[i].card && LATER[i].what != CH_NEXT && none(&LATER[j].s.H) == bare) { int k = count(&LATER[j].s.H) * 8 + total(LATER[j].s.pool); more += k > h || (k == h && j < i); }
      if (more >= (DEEP || late() ? 1 : S_PLACES)) LATER[i].what |= 128;
    }
    for (int i = t.from; i < n; i++) if (LATER[i].what & 128) { n--; LATER[i] = LATER[n]; LPATH[i] = LPATH[n]; i--; }
  }
  nLater = n;
  int raced = race(&t, t.from, n, rec), won[MAXO];
  for (int o = 0; o < NO; o++) won[o] = -1;
  for (int i = t.from; i < n; i++) {
    if (raced && LATER[i].what == CH_NEXT && plain(&LATER[i].s)) continue;
    float cap[MAXO], v[MAXO];
    /* at best a card of one's choice, or several */
    State u = LATER[i].s;
    u.wild[0] += LATER[i].what == CH_EXILE || LATER[i].what == CH_LOOT || LATER[i].what == CH_WHEEL ? 3 : 1;
    if (LATER[i].what == CH_NEXT && u.top) u.wild[u.top - 1]++, u.wild[0]--;
    settle(&u);
    int o = 0;
    if (!(u.fl & FL_NECRO)) { /* (after Necropotence anything may be there) */
      if (!bound(&u, cap)) continue;
      while (o < NO && cap[o] <= t.best[o] + 1e-6f) o++;
      if (o == NO && rec < 0) continue;
    }
    /* a gamble within a gamble before the last turn: left for the last turn */
    int chance = LATER[i].what != CH_NEXT && !final(&LATER[i].s), gamble = LATER[i].what == CH_DISCARD || LATER[i].what == CH_PACT;
    if (gamble && (chance ? GAMBLES : DEEP > 1)) continue;
    int deep = LATER[i].what != CH_NEXT && final(&LATER[i].s);
    NEST += chance; DEEP += deep; GAMBLES += gamble;
    TU = &t;
    weigh(&LATER[i], t.best, v, 0);
    TU = &t;
    NEST -= chance; DEEP -= deep; GAMBLES -= gamble;
    for (o = 0; o < NO; o++) if (v[o] > t.best[o]) t.best[o] = v[o], t.best[o + NO] = v[o + NO], won[o] = i;
    if (rec >= 0 && v[rec] > t.recv + 1e-6f) {
      t.recv = v[rec]; t.goal = -1; t.what = LATER[i].what; t.card = LATER[i].card == 255 ? 255 : LATER[i].card; t.path = LPATH[i]; t.at = LATER[i].s;
      if (t.what == CH_DISCARD) t.set = (u32)GOTX;
    }
  }
  /* what was chosen by samples, here or on the way here: over others */
  if (BOTH && !QUICK && !GLANCE && !GAVEUP) for (int o = 0; o < NO; o++) {
    const Later *l = &LATER[won[o] < 0 ? 0 : won[o]];
    if (won[o] < 0 || l->what == CH_DISCARD || l->what == CH_PACT || (l->what == CH_NEXT && plain(&l->s))) continue;
    float v[MAXO];
    int chance = l->what != CH_NEXT && !final(&l->s), deep = l->what != CH_NEXT && final(&l->s), i = won[o];
    long before = nodes, enough = ENOUGH; /* (this takes nothing from the search) */
    ENOUGH = FOREVER;
    NEST += chance; DEEP += deep;
    TU = &t;
    weigh(l, t.best, v, mix(key ^ ((u64)l->card << 8 | l->what)) | 1);
    TU = &t;
    NEST -= chance; DEEP -= deep;
    nodes = before; ENOUGH = enough;
    for (int p = o; p < NO; p++) if (won[p] == i) t.best[p + NO] = v[p + NO], won[p] = -1;
  }
  nLater = t.from;
  TU = up;
  WAY = way;
  memcpy(out, t.best, ALLV);
  if (rec >= 0) { LAST = t; return; }
  u32 exact = 0;
  for (int o = 0; o < NO; o++) if (!floor || sure || out[o] > floor[o] + 1e-6f) exact |= 1u << o;
  if (!GAVEUP) remember(key, out, exact);
}

/* ---- openings ------------------------------------------------------------------------------------------------------------ */
static void startWith(State *s, const u8 *cards, int n) {
  memset(s, 0, sizeof *s);
  s->L = ALL; s->turn = 1; s->land = 1; s->lim = 255;
  for (int i = 0; i < n; i++) { del(&s->L, cards[i]); add(&s->H, cards[i]); }
}
static Set ASIDE; /* cards taken out of the game: for what a hand is worth without them */
/* the average over nd first draws (0: every one), for each way to begin the game with this hand */
static void opening(const u8 *cards, int n, int nd, u64 seed, float *out) {
  State s;
  startWith(&s, cards, n);
  s.L = minus(s.L, ASIDE);
  forget();
  nodes = 0; TU = 0; nLater = 0; WAY.n = 0; NEST = DEEP = GAMBLES = 0; nRacer = nRun = 0;
  orders(seed);
  FIRST = 1;
  overDraws(&s, nd, out, 0);
  float half[MAXO];
  memcpy(half, HALF, sizeof half);
  /* Gemstone Caverns: on the battlefield before the game, for a card from the hand: which one is seen at a glance */
  if (!STARTING) EACH(c, s.H) if (S[c].flags & F_LUCK) {
    u8 done[MAXC] = {0};
    float top[MAXO]; int which[MAXO];
    int quick = QUICK;
    for (int o = 0; o < NO; o++) top[o] = 0, which[o] = -1;
    for (int pass = 0; pass < 2; pass++) EACH(x, s.H) {
      if (x == c) continue;
      if (!pass && done[S[x].cls]) continue;
      done[S[x].cls] = 1;
      int wanted = !pass;
      for (int o = 0; o < NO; o++) if (which[o] == x) wanted = 1;
      if (!wanted || (pass && quick)) continue;
      State t = s;
      float v[MAXO];
      del(&t.H, c); add(&t.U, c); del(&t.H, x); t.fl |= FL_LUCK;
      QUICK = quick || !pass;
      FIRST = 1;
      overDraws(&t, nd, v, 0);
      QUICK = quick;
      for (int o = 0; o < NO; o++) {
        if (!pass && v[o] > top[o] + 1e-6f) top[o] = v[o], which[o] = x;
        if ((pass || quick) && v[o] > out[o]) out[o] = v[o], half[o] = HALF[o], out[o + NO] = v[o + NO], half[o + NO] = HALF[o + NO];
      }
    }
  }
  memcpy(HALF, half, sizeof half);
}

/* the first question for these cards with first draw number i */
static float firstOf(const u8 *seven, int m, u64 seed, int i, long *all) {
  State s; u8 k[7]; int j = 0; float w[MAXO] = {0};
  memset(&BOTTOM, 0, sizeof BOTTOM);
  for (int x = 0; x < 7; x++) if (m >> x & 1) k[j++] = seven[x]; else add(&BOTTOM, seven[x]);
  startWith(&s, k, j);
  forget();
  nodes = 0; TU = 0; nLater = 0; WAY.n = 0; NEST = DEEP = GAMBLES = 0; nRacer = nRun = 0; FIRST = 0;
  orders(seed);
  Set l = drawable(&s);
  for (int x = 0; x < NC; x++) if (has(&l, ORDER[ORDERS - 1][x]) && !i--) { draw(&s, ORDER[ORDERS - 1][x]); goOn(&s, w); break; }
  *all += nodes;
  return w[0];
}
/*
 * Which n of the seven are best for the first question, over PICKS first draws, without looking at every part with every draw. None
 * does better with a draw than all seven would, or all but the star, which may be of more use in the library. So the part that could
 * still come to most is looked at next, until that is one that has been looked at with every draw.
 */
static int best1(const u8 *seven, int n, u64 seed, long *all) {
  float most1[64], got[128][64], up[128]; u8 seen1[128] = {0};
  int asked = NO, best = -1, lucky = 0, star = 0;
  NO = 1;
  for (int x = 0; x < 7; x++) if (S[seven[x]].flags & F_LUCK && !STARTING) lucky |= 1 << x;
  for (int x = 0; x < 7; x++) if (seven[x] == GRIS) star = 1 << x;
  float top = 0;
  for (int i = 0; i < PICKS; i++) {
    most1[i] = lucky ? 1 : firstOf(seven, 127, seed, i, all);
    if (star && most1[i] < 1) { float v = firstOf(seven, 127 & ~star, seed, i, all); if (v > most1[i]) most1[i] = v; }
    top += most1[i];
  }
  for (int m = 0; m < 128; m++) up[m] = __builtin_popcount((unsigned)m) == n ? top : -1;
  for (;;) {
    float high = -1;
    for (int m = 0; m < 128; m++) if (up[m] > high) high = up[m];
    for (best = 0; up[best] < 0 || up[best] < high - 1e-5f; best++) ;
    if (seen1[best] == PICKS) break;
    if (best & lucky) { /* (Gemstone Caverns has ways to begin of its own) */
      u8 k[7]; int j = 0; float v[MAXO];
      memset(&BOTTOM, 0, sizeof BOTTOM);
      for (int x = 0; x < 7; x++) if (best >> x & 1) k[j++] = seven[x]; else add(&BOTTOM, seven[x]);
      opening(k, n, PICKS, seed, v);
      *all += nodes; up[best] = v[0] * (float)PICKS; seen1[best] = (u8)PICKS;
      continue;
    }
    int i = seen1[best]++;
    got[best][i] = firstOf(seven, best, seed, i, all);
    up[best] = 0;
    for (int x = 0; x < PICKS; x++) up[best] += x <= i ? got[best][x] : most1[x];
  }
  NO = asked;
  return best;
}

/* seven cards seen, n kept, the rest on the bottom (CR 103.5): the best n for each question, compared at a glance over draws of their own, then judged properly */
static void keepBest(const u8 *seven, int n, int nd, u64 seed, int main, float *out, u8 *kept) {
  if (n == 7) { memset(&BOTTOM, 0, sizeof BOTTOM); opening(seven, 7, nd, seed, out); if (kept) memcpy(kept, seven, 7); return; }
  float best[MAXO], v[MAXO], half[MAXO];
  int which[MAXO];
  long all = 0;
  for (int o = 0; o < NO; o++) best[o] = -1, which[o] = 0, out[o] = half[o] = out[o + NO] = half[o + NO] = 0;
  GLANCE = 1;
  if (ONEPART && !main) which[0] = best1(seven, n, seed + 0x51ed27, &all);
  else for (int m = 0; m < 128; m++) {
    if (__builtin_popcount((unsigned)m) != n) continue;
    u8 k[7]; int j = 0;
    memset(&BOTTOM, 0, sizeof BOTTOM);
    for (int i = 0; i < 7; i++) if (m >> i & 1) k[j++] = seven[i]; else add(&BOTTOM, seven[i]);
    opening(k, n, PICKS, seed + 0x51ed27, v);
    all += nodes;
    for (int o = 0; o < NO; o++) if (v[o] > best[o] + 1e-6f) best[o] = v[o], which[o] = m;
  }
  GLANCE = 0;
  u8 done[128] = {0};
  if (ONEPART) for (int o = 0; o < NO; o++) which[o] = which[main], best[o] = 0;
  for (int o = 0; o < NO; o++) {
    int m = which[o];
    if (best[o] <= 0 && o != main) continue;
    if (done[m]) continue;
    done[m] = 1;
    u8 k[7]; int j = 0;
    memset(&BOTTOM, 0, sizeof BOTTOM);
    for (int i = 0; i < 7; i++) if (m >> i & 1) k[j++] = seven[i]; else add(&BOTTOM, seven[i]);
    opening(k, n, nd, seed, v);
    all += nodes;
    for (int p = 0; p < NO; p++) if (which[p] == m) out[p] = v[p], half[p] = HALF[p], out[p + NO] = v[p + NO], half[p + NO] = HALF[p + NO];
    if (which[main] == m && kept) memcpy(kept, k, (size_t)n);
  }
  nodes = all;
  memcpy(HALF, half, ALLV);
  memset(&BOTTOM, 0, sizeof BOTTOM);
}

/* ---- one game, played as well as it can be, with the library as it lies ---------------------------------------------- */
#define MAXM 64
#define MAXD 24 /* (Necropotence's cards, and to spare) */
typedef struct { Move m; int goal; u32 set; int chance; u8 drew[MAXD]; int nd; } Told;
static Told TOLD[MAXM];
static int nTold;
static int drawFrom(State *s, const u8 *order, int n, int *at) {
  while (*at < n) { int c = order[(*at)++]; if (has(&s->L, c) && !has(&BOTTOM, c)) { del(&s->L, c); return c; } }
  return -1;
}
static void newTurnTold(State *s, int obj, Told *t);
/* order: the library from the top. Returns what the last choice was worth: 1 (times the odds of the goal spell) or 0. */
static float play(State s, const u8 *order, int n, int obj, u64 seed) {
  int at = 0;
  float w[MAXO];
  nTold = 0;
  u64 dice = mix(seed ^ 0xd1ceull);
  for (int turns = 0; turns < 12; turns++) {
    if (turns) { forget(); nodes = 0; } /* (every step is thought through as far as the first) */
    settle(&s);
    TELL = obj;
    turnOf(&s, w, 0);
    if (LAST.recv <= 0) return 0;
    Turn t = LAST;
    for (int i = 0; i < t.path.n && nTold < MAXM; i++) TOLD[nTold++] = (Told){t.path.m[i], -1, 0, 0, {0}, 0};
    Told *last = &TOLD[nTold - 1];
    last->goal = t.goal; last->set = t.set; last->chance = t.what;
    if (t.goal >= 0) return t.recv;
    s = t.at;
    nodes = 0;
    int k = 0;
    switch (t.what) {
      case CH_DRAW: k = 1; break;
      case CH_LOOT: case CH_EXILE: case CH_WHEEL: k = S[t.card].n; break;
      case CH_NEXT:
        if (s.fl & FL_NECRO) { k = NECRO_N; s.lim = (u8)keeps(&s); }
        else if (s.fed) { k = 1 + fedCards(s.fed, s.turn - 1, (int)(dice % CASES)) - (s.fl & FL_BACK ? 2 : 0); if (k < 0) k = 0; dice = mix(dice); s.fed = 0; s.fl &= ~FL_BACK; }
        else { newTurnTold(&s, obj, last); k = s.pad[1]; s.pad[1] = 0; }
        break;
      default: break;
    }
    if (s.top && k) { s.wild[s.top - 1]++; s.top = 0; k--; if (t.what == CH_EXILE) s.fl |= FL_AFAR; }
    for (int i = 0; i < k; i++) {
      int c = drawFrom(&s, order, n, &at);
      if (c < 0) break;
      if (last->nd < MAXD) last->drew[last->nd++] = (u8)c;
      if (t.what == CH_EXILE) add(&s.E, c); else if (t.what == CH_DRAW) arrive(&s, c); else add(&s.H, c);
    }
    if (t.what == CH_LOOT) letGo(&s, S[t.card].n2, S[t.card].dest == TO_TOP);
    if (t.what == CH_LOOT && S[t.card].dest == TO_TOP) s.fl |= FL_BACK;
    if (t.what == CH_DISCARD) {
      int x = (int)t.set;
      last->m.b = (u8)x; last->set = 0;
      draw(&s, x);
      int m = count(&s.H), r = (int)(dice % (u64)m), i = 0;
      dice = mix(dice);
      EACH(y, s.H) if (i++ == r) { last->drew[last->nd++] = (u8)y; discarded(&s, y, obj, 0); }
    }
    if (t.what == CH_PACT) {
      /* go on until a card is as good as going on is */
      for (;;) {
        int c = drawFrom(&s, order, n, &at);
        if (c < 0 || c == GRIS) return 0;
        State u = s;
        nodes = 0;
        arrive(&u, c); goOn(&u, w);
        if (w[obj] >= t.recv - 1e-6f) { arrive(&s, c); last->drew[last->nd++] = (u8)c; break; }
      }
    }
  }
  return 0;
}
/* the upkeep as it is played: an instant that puts a card on top, if that is better than the draw (noted in the move: the card, and what paid for it) */
static void newTurnTold(State *s, int obj, Told *t) {
  float v[MAXO], w[MAXO], best;
  int back = s->fl & FL_BACK && !s->top;
  s->fl &= ~FL_BACK;
  s->pad[1] = !back;
  if (s->top) return;
  State plain = *s;
  Set tops = and(s->H, TOPINST);
  if (none(&tops)) return;
  plain.pad[1] = 0;
  State p = plain;
  EACH(c, tops) del(&p.H, c); /* (what the draw is worth, the tutor kept for nothing) */
  if (back) goOn(&plain, v); else overDraws(&plain, 0, v, 0);
  best = v[obj];
  State pick = *s;
  EACH(c, tops) {
    int col = 0;
    while (col < NCOL && !S[c].cost.p[col]) col++;
    State up = plain;
    take(&up, c); add(&up.G, c); up.wild[S[c].filter]++; up.storm = 1; if (ONES) up.pad[0] = 1;
    if (plain.tre) { State u = up; u.tre--; State g = u; goOn(&g, w); if (w[obj] > best + 1e-6f) best = w[obj], pick = u, pick.pad[1] = 0, t->m.a = (u8)c, t->m.b = 254; }
    EACH(x, plain.U) {
      const Sheet *h = &S[x];
      if (!(h->kind == LAND || h->kind == FETCH || h->kind == ROCK) || h->flags & (F_DRUM | F_METAL | F_AMBER | F_IMPRINT | F_ARTONLY)) continue;
      int mask = h->flags & F_LUCK && plain.fl & FL_LUCK ? ANY : h->flags & F_OPPLAND ? OPPMASK[plain.turn] : h->mask;
      if (h->kind == FETCH) {
        EACH(l, and(plain.L, LANDS)) if (S[l].sub & h->seek && S[l].mask >> col & 1) {
          State u = up;
          del(&u.U, x); add(&u.G, x); del(&u.L, l); add(&u.T, l);
          State g = u; goOn(&g, w);
          if (w[obj] > best + 1e-6f) best = w[obj], pick = u, pick.pad[1] = 0, t->m.a = (u8)c, t->m.b = (u8)x, t->m.c = (u8)(l + 1);
        }
        continue;
      }
      if (!(mask >> col & 1)) continue;
      State u = up;
      del(&u.U, x); add(h->flags & F_SACSELF ? &u.G : &u.T, x);
      State g = u; goOn(&g, w);
      if (w[obj] > best + 1e-6f) best = w[obj], pick = u, pick.pad[1] = 0, t->m.a = (u8)c, t->m.b = (u8)x, t->m.c = 0;
    }
  }
  if (t->m.b != 255) t->m.op = M_UPKEEP;
  *s = pick;
}

/* ---- a game that goes on ------------------------------------------------------------------------------------------------- */
/*
 * Turn after turn with the library as it lies, each turn played for the best chance by the end of the next one: what a hand comes
 * to if it isn't there by turn two. ON[t]: how likely the goal is reached on turn t, if nobody else has won by then. Against a table
 * an attempt gets through so often; if it doesn't, the game goes on without the key spell and what was cast for it. A turn from
 * which nothing can be hoped for yet is spent on lands, mana and cards.
 */
static float ON[TURNS];
static int ONCE; /* the game is told up to the first attempt */
static int ONFED; /* cards a Rhystic Study or Mystic Remora brought */
static int promise(const State *s) {
  int n = 0;
  EACH(c, and(or(s->U, s->T), ALL)) { const Sheet *h = &S[c]; if ((h->kind == LAND && !(h->flags & F_CITY)) || (h->kind == ROCK && !(h->flags & (F_SACSELF | F_STAYS)))) n += 4 * (h->n > 0 ? h->n : 1); else if (h->kind == FETCH) n += 4; else if (h->feeds) n += 12; else n += 2; }
  return n + 3 * count(&s->H) + 3 * s->tre + (s->fed ? 6 : 0) + (s->top ? 2 : 0);
}
/* down to seven cards at the end of a turn: first the star (he may come back from the graveyard) and what does nothing, then lands past the second */
static void downTo(State *s, int most) {
  while (count(&s->H) > most) {
    int x = -1, low = 99, lands = 0;
    EACH(c, and(s->H, LANDS)) lands++;
    EACH(c, s->H) {
      const Sheet *h = &S[c];
      int v = c == GRIS || (h->kind == BLANK && !h->prot) || h->kind == CREATURE || h->kind == SONG ? 0 : h->types & T_LAND ? (lands > 2 ? 1 : 5) : h->prot ? 4 : 3;
      if (v < low) low = v, x = c;
    }
    del(&s->H, x); drop(s, x);
  }
}
/* the turn spent as well as may be: of the positions it can end in, the one with most to go on with; and how */
static int develop(const State *root, State *out, Path *how) {
  Turn t;
  memset(&t, 0, sizeof t);
  for (int o = 0; o < NO; o++) t.cap[o] = O[o].weight;
  t.salt = mix(++salts); t.from = nLater; t.log = nLog; t.rec = 0; t.goal = -1; t.until = nodes + 20000; /* (rec: so that the ways are kept) */
  TU = &t; WAY.n = 0;
  int cut = spent_out;
  visit(root);
  spent_out = cut;
  while (nLog > t.log) SEEN[LOG[--nLog]].key = 0;
  int best = -1, at = -1;
  for (int i = t.from; i < nLater; i++) if (LATER[i].what == CH_NEXT) { int p = promise(&LATER[i].s); if (p > best) best = p, at = i; }
  if (at >= 0) *out = LATER[at].s, *how = LPATH[at];
  nLater = t.from; TU = 0;
  return at >= 0;
}
/* what was done from there on, told in order. A land in hand is played first: the search doesn't mind when its mana comes (but Daze
   takes one back, and City of Traitors goes with the next) */
static void tellPath(const Path *p, const State *root) {
  int from = nTold, first = 1;
  Set field = or(root->U, root->T);
  EACH(c, field) if (S[c].flags & F_CITY) first = 0;
  for (int i = 0; i < p->n; i++) if (p->m[i].op == M_DAZE) first = 0;
  for (int i = 0; i < p->n && nTold < MAXM; i++) {
    int at = nTold++;
    if (first && p->m[i].op == M_LAND && has(&root->H, p->m[i].a)) for (; at > from; at--) TOLD[at] = TOLD[at - 1];
    TOLD[at] = (Told){p->m[i], -1, 0, 0, {0}, 0};
  }
}
/* the key spell was stopped: it is gone, what was cast for it too, and the mana. (An ability of an artifact was: the creature it was for is gone, the artifact is not.) */
static State failed(const Turn *t) {
  State s = t->spent;
  Move m = t->path.m[t->path.n - 1];
  memset(s.pool, 0, NM); s.art = 0;
  if (m.op == M_GOAL) {
    if (S[m.a].kind == CAULDRON) add(&s.G, GRIS);
    for (int i = 0; i < 2; i++) if (onBoard(s.cz[i])) { s.cz[i] = AWAY; s.tax[i]++; if (!i) s.fl &= ~FL_MANTLE; break; }
  } else for (int i = 0; i < 2; i++) {
    int c = i ? m.a : m.b;
    if (c >= NC || S[c].goal != t->goal) continue;
    del(&s.H, c); del(&s.E, c); del(&s.U, c); del(&s.T, c); add(&s.G, c);
    break;
  }
  return s;
}
/*
 * The others go for it too (rivals.ts): between one turn of mine and the next, the attempts of theirs that got through everybody else.
 * Each says which cards of mine stop it by themselves, which are some use, and how many of those it takes. If I can't, the game is
 * over; if I can, the cards that are missed least are gone, and it goes on.
 */
#define MAXRAID 6
enum { W_STORM = 64 /* for nothing, once they have cast three spells */ };
static const i32 *RAIDS; /* scripts, for each turn (0: before my first): how many, and for each of up to MAXRAID: alone, any, need | storm << 8 | slow << 9 | then << 13 (rivals.ts: nothing is lost yet if a slow one isn't stopped, only its
   `then` can come) */
static int NRAID, RAID;  /* how many scripts; which one this game follows */
static float LOST[TURNS]; /* the game was lost after that turn of mine, as often as it hadn't been won */
static int FACED, HELD;   /* attempts that were mine to stop; that I did */
static u32 USED;          /* with which cards */
static int leastBlue(const State *s, int not, int not2) {
  int x = -1;
  EACH(b, and(s->H, BLUE)) if (b != not && b != not2 && (x < 0 || S[b].keep < S[x].keep)) x = b;
  return x;
}
/* what it would cost to stop something with this card, in cards one would rather keep; or -1. Done, if `t` is given. */
static int stopWith(const State *s, int c, int storm, const u8 *left, State *t) {
  const Sheet *h = &S[c];
  int w = h->stopWays, sum = h->keep, a = -1, b = -1, isle = -1;
  Cost k = h->prot ? h->protCost : h->cost;
  if (h->types & T_LAND) k = (Cost){2, {0}}, k.p[0] = 1; /* (Otawara, with a commander or two) */
  if (w & P_FREE || (w & P_COMMANDER && (onBoard(s->cz[0]) || (NCMD > 1 && onBoard(s->cz[1])))) || (w & W_STORM && storm)) ;
  else if (w & P_MANA && left && payable(left, k)) ;
  else if (w & (P_PITCH1 | P_PITCH2)) {
    if ((a = leastBlue(s, c, -1)) < 0) return -1;
    sum += S[a].keep;
    if (w & P_PITCH2) { if ((b = leastBlue(s, c, a)) < 0) return -1; sum += S[b].keep; }
  } else if (w & P_ISLAND) {
    EACH(l, and(or(s->U, s->T), ISLANDS)) isle = l;
    if (isle < 0) return -1;
    sum += 30;
  } else return -1;
  if (t) {
    *t = *s;
    del(&t->H, c); add(&t->G, c);
    if (a >= 0) del(&t->H, a);
    if (b >= 0) del(&t->H, b);
    if (isle >= 0) { del(&t->U, isle); del(&t->T, isle); add(&t->H, isle); }
  }
  return sum;
}
static u32 DOOM; /* slow ones that weren't stopped */
static int raid(State *s, int turn, const u8 *left) {
  if (!RAIDS) return 1;
  const i32 *p = RAIDS + (long)RAID * TURNS * (1 + 3 * MAXRAID) + turn * (1 + 3 * MAXRAID);
  int n = *p++;
  for (int i = 0; i < n; i++, p += 3) {
    u32 alone = (u32)p[0], any = (u32)p[1]; int need = p[2] & 255, storm = p[2] >> 8 & 1, slow = p[2] >> 9 & 15, then = p[2] >> 13 & 15, best = -1, low = 1 << 20;
    if (then && !(DOOM >> then & 1)) continue;
    FACED++;
    EACH(c, s->H) if (S[c].stop && alone >> (S[c].stop - 1) & 1) { int v = stopWith(s, c, storm, left, 0); if (v >= 0 && v < low) low = v, best = c; }
    if (best >= 0) { State t; stopWith(s, best, storm, left, &t); *s = t; USED |= 1u << (S[best].stop - 1); HELD++; continue; }
    State t = *s; u32 used = 0; const u8 *had = left;
    if (need < 2) need = 2;
    for (; need; need--) {
      best = -1; low = 1 << 20;
      EACH(c, t.H) if (S[c].stop && any >> (S[c].stop - 1) & 1) { int v = stopWith(&t, c, storm, left, 0); if (v >= 0 && v < low) low = v, best = c; }
      if (best < 0) break;
      State u; stopWith(&t, best, storm, left, &u); t = u; used |= 1u << (S[best].stop - 1);
      left = 0; /* (that mana is spent) */
    }
    if (need) { if (!slow) return 0; DOOM |= 1u << slow; left = had; continue; }
    *s = t; USED |= used; HELD++;
  }
  return 1;
}
static int costs(Cost c) { int n = c.g; for (int i = 0; i < NCOL; i++) n += c.p[i]; return n; }
/* mana for this, with up to so many instant rituals from the hand on the way */
static int canPay(const State *s, Cost c, int rituals) {
  if (payable(s->pool, c)) return 1;
  if (rituals) EACH(r, s->H) {
    const Sheet *h = &S[r];
    if (h->kind != RITUAL || !(h->types & T_INS) || (h->flags & F_SACCRE && !onBoard(s->cz[0]) && !(NCMD > 1 && onBoard(s->cz[1]))) || !payable(s->pool, h->cost)) continue;
    States ps;
    pay(s, h->cost, 0, &ps);
    for (int k = 0; k < ps.n; k++) { State t = ps.s[k]; del(&t.H, r); t.pool[h->mask] = (u8)(t.pool[h->mask] + h->n); if (canPay(&t, c, rituals - 1)) return 1; }
  }
  return 0;
}
/* the answers among these cards that could be cast for nothing, for another blue card (which isn't one of them), or with so much mana */
static u32 shields(const State *s, int mana) {
  u32 set = 0;
  Set blue = and(s->H, BLUE);
  int spare = count(&blue), there = onBoard(s->cz[0]) || (NCMD > 1 && onBoard(s->cz[1]));
  EACH(c, and(s->H, PROTS)) if (S[c].protWays & P_FREE || (there && S[c].protWays & P_COMMANDER)) { set |= 1u << (S[c].prot - 1); spare -= has(&BLUE, c); }
  EACH(c, and(s->H, PROTS)) if (!(set >> (S[c].prot - 1) & 1) && S[c].protWays & P_MANA && costs(S[c].protCost) <= mana) { set |= 1u << (S[c].prot - 1); spare -= has(&BLUE, c); mana -= costs(S[c].protCost); }
  EACH(c, and(s->H, PROTS)) if (!(set >> (S[c].prot - 1) & 1) && S[c].protWays & (P_PITCH1 | P_PITCH2)) { int k = S[c].protWays & P_PITCH1 ? 2 : 3; if (spare >= k) set |= 1u << (S[c].prot - 1), spare -= k; }
  return set;
}
/* the same table a turn later (pods.ts: followed): for each turn of mine, tables with what they answered then, and what they have for the next one */
static const i32 *FOLLOW;
static int stands(const u32 *a, int n, u32 set) {
  u32 left[16]; int k = 0;
  for (int i = 0; i < n && k < 16; i++) if (!(a[i] & set & LASTING)) left[k++] = a[i];
  return beats(left, k, set & ~LASTING);
}
/* how often the next one gets there as well, given that these did for the first */
static float through(int turn, u32 then, u32 now) {
  const i32 *p = FOLLOW + FOLLOW[2 * turn]; int n = FOLLOW[2 * turn + 1], all = 0, good = 0;
  for (int i = 0; i < n; i++) {
    int a = *p++; const u32 *x = (const u32 *)p; p += a;
    int b = *p++; const u32 *y = (const u32 *)p; p += b;
    if (stands(x, a, then)) { all++; good += stands(y, b, now | (then & LASTING)); }
  }
  return all ? (float)good / (float)all : 0;
}
/* and how often nobody had anything to say to the first, so that these are all still there */
static float calm(int turn, u32 then) {
  const i32 *p = FOLLOW + FOLLOW[2 * turn]; int n = FOLLOW[2 * turn + 1], all = 0, none = 0;
  for (int i = 0; i < n; i++) {
    int a = *p++; const u32 *x = (const u32 *)p; p += a; p += 1 + *p;
    if (stands(x, a, then)) { all++; none += stands(x, a, then & LASTING); }
  }
  return all ? (float)none / (float)all : 0;
}
/*
 * The cards of a Necropotence (or Necrodominance) that resolved come now, at the end step. With a card among them that lets one go on
 * at once and the mana for it, the game is won there, with all the answers drawn to protect it. If not, the turn is over: seven cards
 * are kept (or five), some of them to win with, the rest answers; what the others try has to be stopped with those, and the next turn's
 * attempt has to get through them. How the game is won with those cards isn't looked at: that they are there is what a win means here.
 */
static float SLOW[2][2][4]; /* by card, by whether mana was over: how often it resolved, won at once, won the turn after, was lost in between */
static void after(const State *spent, int card, int open, const u8 *order, int n, int at, u32 then, float p) {
  State s = *spent;
  int five = ROLE[card] & R_FIVE ? 1 : 0, turn = s.turn, how = 0, over = 0;
  float *out = SLOW[five][open];
  out[0] += p;
  for (int i = 0; i < AFTER_N; i++) { int c = drawFrom(&s, order, n, &at); if (c < 0) break; add(&s.H, c); }
  int steady = lasting(&s);
  for (int m = 0; m < NM; m++) over += s.pool[m];
  /* (a land that gives flash takes one mana and itself) */
  EACH(c, s.H) if (ROLE[c] & (R_FLASH | R_EXTRA) && canPay(&s, S[c].cost, 2)) how = 1;
  EACH(c, or(s.U, s.T)) if (ROLE[c] & R_ZONE && over >= 2) how = 1;
  /* (whoever had an answer has used it on the card that brought all this) */
  if (how) { ON[turn] += p; out[1] += p; return; }
  /* what is kept: answers, those first that one would miss most; with two mana for the win, and what is left for them */
  State k = s;
  int room = (five ? 5 - KITOFF : 7) - KIT, mana = steady - 2 - (five ? KITOFF : 0);
  memset(&k.H, 0, sizeof k.H);
  for (; room > 0; room--) {
    int x = -1;
    EACH(c, s.H) if ((S[c].prot || S[c].stop) && ((S[c].protWays | S[c].stopWays) & ~P_MANA || costs(S[c].prot ? S[c].protCost : S[c].cost) <= mana) && !(S[c].protWays & P_BOARD) && (x < 0 || S[c].keep > S[x].keep)) x = c;
    if (x < 0) break;
    del(&s.H, x); add(&k.H, x);
  }
  int faced = FACED, stopped = HELD; u32 used = USED, doom = DOOM;
  int held = raid(&k, turn, s.pool);
  FACED = faced; HELD = stopped; USED = used; DOOM = doom;
  if (!held) { LOST[turn] += p; out[3] += p; return; }
  float w = through(turn, then, shields(&k, mana));
  ON[turn + 1 < TURNS ? turn + 1 : turn] += p * w; out[2] += p * w;
}
static float playOn(State s, const u8 *order, int n, int obj, int first, u64 seed, int last) {
  int at = 0, horizon = HORIZON, lastturn = LASTTURN;
  Path how;
  nTold = 0; WEAR = !none(&WEARS); NOSTEP = O[obj].goals & ENDS;
  float w[MAXO], sum = 0, alive = 1;
  u64 dice = mix(seed ^ 0xd1ceull);
  for (int t = 0; t < TURNS; t++) ON[t] = LOST[t] = 0;
  ONFED = 0; FACED = HELD = 0; USED = DOOM = 0; memset(SLOW, 0, sizeof SLOW);
  HAD = or(or(s.U, s.T), s.G);
  if (!raid(&s, 0, 0)) { LOST[0] = 1; goto over; }
  for (int steps = 0; steps < 24 && s.turn <= last; steps++) {
    HORIZON = LASTTURN = s.turn < last ? s.turn + 1 : last;
    /* (the first two turns may be played for another question: Rhystic Study rather than a win) */
    int ask = s.turn < HORIZON && s.turn == 1 ? first : obj;
    forget(); nodes = 0;
    settle(&s);
    TELL = ask; turnOf(&s, w, 0);
    Turn t = LAST;
    if (LAST.recv <= 0 && ask != obj) { TELL = obj; turnOf(&s, w, 0); t = LAST; }
    const u8 *over = t.path.left;
    if (LAST.recv <= 0) {
      State root = s;
      if (s.turn >= last || final(&s) || !develop(&root, &s, &how)) break;
      t.what = CH_NEXT; t.goal = -1; over = how.left;
      tellPath(&how, &root);
    } else {
      tellPath(&t.path, &s);
      if (t.goal >= 0 && (O[obj].goals >> t.goal & 1)) {
        Move last1 = t.path.m[t.path.n - 1];
        int slow = waiting(last1, t.goal);
        float p = t.recv / O[obj].still[s.turn];
        if (slow >= 0) p /= waits(&t.spent, t.goal, last1);
        if (p > 1) p = 1;
        sum += alive * t.recv;
        if (slow >= 0 && RAIDS && FOLLOW) {
          int open = overForIt(&t.spent); float none = calm(s.turn, t.set);
          if (none > 0) after(&t.at, slow, open, order, n, at, t.set & LASTING, alive * p * none);
          if (none < 1) after(&t.spent, slow, open, order, n, at, t.set, alive * p * (1 - none));
        } else ON[s.turn] += alive * p;
        alive *= 1 - p;
        TOLD[nTold - 1].goal = t.goal; TOLD[nTold - 1].set = t.set;
        if (ONCE || s.turn >= last || s.fl & FL_LAST || alive * O[obj].still[s.turn + 1] < 0.08f) break;
        t.at = failed(&t);
      }
      if (t.goal >= 0) { /* it was the other plan: it lies there now, and the turn goes on */
        State u = t.at;
        if (!develop(&u, &s, &how)) break;
        t.what = CH_NEXT; over = how.left;
        tellPath(&how, &u);
      } else s = t.at;
    }
    int k = 0;
    Told *told = &TOLD[nTold - 1];
    told->chance = t.what;
    switch (t.what) {
      case CH_DRAW: k = 1; break;
      case CH_LOOT: case CH_EXILE: case CH_WHEEL: k = S[t.card].n; break;
      case CH_NEXT:
        downTo(&s, 7);
        /* (nobody else has a turn before that of a Final Fortune) */
        if (s.fl & FL_LAST) s.fed = 0;
        else if (!raid(&s, s.turn - 1, over)) { LOST[s.turn - 1] += alive; goto over; }
        if (s.fl & FL_NECRO) { k = NECRO_N; s.lim = (u8)keeps(&s); }
        else if (s.fed) { int c = fedCards(s.fed, s.turn - 1, (int)(dice % CASES)); ONFED += c; k = 1 + c - (s.fl & FL_BACK ? 2 : 0); if (k < 0) k = 0; dice = mix(dice); s.fed = 0; s.fl &= ~FL_BACK; }
        else { forget(); nodes = 0; HORIZON = LASTTURN = s.turn < last ? s.turn + 1 : last; newTurnTold(&s, obj, told); k = s.pad[1]; s.pad[1] = 0; }
        HAD = or(or(s.U, s.T), s.G);
        break;
      default: break;
    }
    if (s.top && k) { s.wild[s.top - 1]++; s.top = 0; k--; if (t.what == CH_EXILE) s.fl |= FL_AFAR; }
    for (int i = 0; i < k; i++) {
      int c = drawFrom(&s, order, n, &at);
      if (c < 0) break;
      if (told->nd < MAXD) told->drew[told->nd++] = (u8)c;
      if (t.what == CH_EXILE) add(&s.E, c); else if (t.what == CH_DRAW) arrive(&s, c); else add(&s.H, c);
    }
    if (t.what == CH_LOOT) letGo(&s, S[t.card].n2, S[t.card].dest == TO_TOP);
    if (t.what == CH_LOOT && S[t.card].dest == TO_TOP) s.fl |= FL_BACK;
    if (t.what == CH_DISCARD) {
      int x = (int)t.set;
      told->m.b = (u8)x;
      draw(&s, x);
      int m = count(&s.H), r = (int)(dice % (u64)m), i = 0;
      dice = mix(dice);
      nodes = 0;
      EACH(y, s.H) if (i++ == r) { told->drew[told->nd++] = (u8)y; discarded(&s, y, obj, 0); }
    }
    if (t.what == CH_PACT) for (;;) {
      int c = drawFrom(&s, order, n, &at);
      if (c < 0 || c == GRIS) goto over;
      State u = s;
      nodes = 0;
      arrive(&u, c); goOn(&u, w);
      if (w[obj] >= t.recv - 1e-6f) { arrive(&s, c); told->drew[told->nd++] = (u8)c; break; }
    }
  }
over:
  HORIZON = horizon; LASTTURN = lastturn; WEAR = 0; NOSTEP = 0;
  return sum;
}

/* ---- the sheets come in ---------------------------------------------------------------------------------------------------- */
#ifdef __wasm__
#define INMAX (1 << 17)
#else
#define INMAX (1 << 22)
#endif
static i32 IN[INMAX];
i32 *config(void) { return IN; }
/* what hand i meets at the table: a creature, and lands of these colours, as often as they are there */
static void opponents(int seat, int i, int pcre) {
  SEAT = seat;
  STARTING = seat == 0;
  OPPCRE = (int)(mix((u64)i * 77 + 5) % 1000) < pcre;
  for (int t = 1; t < TURNS; t++) OPPMASK[t] = 0;
  for (int c = 0; c < NCOL; c++) {
    int roll = (int)(mix((u64)i * 131 + 11 + (u64)c * 7919) % 1000);
    for (int t = 1; t < TURNS; t++) if (roll < OPPLAND[seat][t > 1][c]) OPPMASK[t] |= 1 << c;
  }
}
int load(void) {
  const i32 *p = IN;
  NC = p[0]; GRIS = p[1]; NCMD = p[2]; HORIZON = p[3]; JESKA_N = p[4]; OPPCRE = p[5]; STARTING = p[6]; NECRO_N = p[8];
  S_DRAW1 = p[12]; S_JESKA = p[13]; S_WHEEL = p[14]; S_NECRO = p[15]; S_PLACES = p[16]; BUDGET = p[17];
  NO = ASKED = p[18]; NCLS = p[19]; SOFT = p[20]; if (p[21]) PICKS = p[21]; ONEPART = p[22]; APART = p[23]; BOTH = p[24]; ONES = p[26];
  RAIDS = 0; NRAID = 0; if (p[25]) RAIDS = IN + p[25] + 1, NRAID = IN[p[25]];
  WAITS = 0; FOLLOW = p[28] ? IN + p[28] : 0;
  if (p[27]) {
    const i32 *q = IN + p[27];
    WAITS = 1;
    for (int c = 0; c < NC; c++) ROLE[c] = (u8)*q++;
    AFTER_N = *q++; KIT = *q++; KITOFF = *q++;
    for (int i = 0; i < 4; i++) WAITED[i >> 1][i & 1] = (float)*q++ / 1000.0f;
  }
  p += 32;
  for (int s = 0; s < 4; s++) for (int t = 0; t < 2; t++) for (int c = 0; c < NCOL; c++) OPPLAND[s][t][c] = *p++;
  for (int s = 0; s < 4; s++) for (int k = 0; k < NFED; k++) for (int t = 0; t < TURNS; t++) for (int i = 0; i < CASES; i++) FED[s][k][t][i] = (u8)*p++;
  opponents(1, 0, 1000);
  for (int i = 0; i < 2; i++, p += 8) { CMD[i].g = p[0]; for (int c = 0; c < NCOL; c++) CMD[i].p[c] = p[1 + c]; CMDCOL[i] = p[1 + NCOL]; CMDUSE[i] = p[2 + NCOL]; CMDMV[i] = p[3 + NCOL]; CMDONLY[i] = p[4 + NCOL]; }
  for (int o = 0; o < NO; o++, p += 6) {
    O[o] = (Objective){(u32)p[0], p[1], p[2], p[3], (float)p[4] / 1000.0f, {0}};
    for (int t = 0; t < 3; t++) O[o].still[t] = 1;
    for (int t = 3; t < TURNS; t++) O[o].still[t] = O[o].still[t - 1] * (p[5] ? (float)p[5] / 1000.0f : 1.0f);
  }
  LASTTURN = 0;
  for (int o = 0; o < NO; o++) if (O[o].last > LASTTURN) LASTTURN = O[o].last;
  for (int g = 0; g < 32; g++) FULL[g] = (u32)*p++;
  memset(&ALL, 0, sizeof ALL);
  memset(FILT, 0, sizeof FILT); memset(KINDS, 0, sizeof KINDS);
  Set z = {{0, 0}};
  WEARS = z; ENDS = 0;
  LANDS = ARTS = CRES = BLUE = PROTS = ISLANDS = USEFUL = TOPINST = FREEART = SAFEPERM = DRAWS = TAKE = WANTING = CASH = SEEKERS = BOTTOM = ASIDE = NODISC = NOGY = NECROS = z;
  for (int c = 0; c < NC; c++, p += FIELDS) {
    Sheet *h = &S[c];
    h->kind = p[0]; h->types = p[1]; h->colors = p[2]; h->mv = p[3];
    h->cost.g = p[4]; for (int i = 0; i < NCOL; i++) h->cost.p[i] = p[5 + i];
    h->n = p[10]; h->mask = p[11]; h->n2 = p[12]; h->mask2 = p[13]; h->alt = p[14]; h->altMask = p[15]; h->flags = (u32)p[16];
    h->filter = p[17]; h->dest = p[18]; h->prot = p[19]; h->protWays = p[20]; h->protCost.g = p[21]; for (int i = 0; i < NCOL; i++) h->protCost.p[i] = p[22 + i];
    h->goal = p[27]; h->cls = p[28]; h->sub = p[29]; h->seek = p[30]; h->trick = p[31]; h->gain = p[32]; h->useful = p[33]; h->feeds = p[36]; h->stop = p[37]; h->stopWays = p[38]; h->keep = p[39];
    if (!c) MAXGAIN = 1;
    if (h->gain > MAXGAIN) MAXGAIN = h->gain;
    TOT[c] = (u8)cost(h->cost); PIPS[c] = 0;
    for (int i = 0; i < NCOL; i++) if (h->cost.p[i]) PIPS[c] |= 1 << i;
    add(&ALL, c);
    add(&KINDS[h->kind], c);
    if (h->kind == JESKA) JESKA_MASK = h->mask;
    if (h->types & T_LAND) add(&LANDS, c);
    if (h->kind == LAND && h->n2 && count(&WEARS) < 4) NTHWEAR[c] = (u8)count(&WEARS), add(&WEARS, c);
    if (h->flags & F_NECRO && h->goal) ENDS |= 1u << h->goal;
    if (h->types & T_ART) add(&ARTS, c);
    if (h->types & T_CRE) add(&CRES, c);
    if (p[34]) add(&BLUE, c); /* may be exiled to pay for a free counterspell */
    if (h->prot) add(&PROTS, c);
    if (h->protWays & (P_PITCH1 | P_PITCH2) || h->flags & F_IMPRINT) add(&WANTING, c);
    if (h->sub & 2) add(&ISLANDS, c);
    if (h->useful) add(&USEFUL, c);
    if (h->useful || h->prot || h->types & T_LAND || h->kind == TUTOR || h->kind == CLAW || h->kind == GAMBLE || h->kind == DRAW) add(&TAKE, c); /* worth stopping at with Tainted Pact */
    if (h->kind == DRAW || h->kind == WHEEL || h->kind == JESKA) add(&DRAWS, c);
    if (h->kind == TUTOR && h->dest == TO_TOP) { add(&KINDS[TOPS], c); if (h->flags & F_INSTANT) add(&TOPINST, c); }
    if (h->kind == TUTOR && h->dest == TO_GRAVE) add(&KINDS[BURIES], c);
    if ((h->kind == TUTOR && h->dest == TO_HAND) || h->kind == CLAW || h->kind == GAMBLE || h->kind == PACT || h->kind == BESEECH) add(&KINDS[LOOKS], c);
    if (has(&KINDS[LOOKS], c) && !h->useful) add(&SEEKERS, c);
    if (h->flags & F_BAUBLE) add(&KINDS[BAUBLES], c);
    if (h->flags & F_CASH) add(&CASH, c);
    if ((h->kind == GOALSPELL || h->kind == ENGINE) && h->goal && h->goal < BACKUP) add(&KINDS[STARS], c);
    if (h->flags & F_NODISC) add(&NODISC, c);
    if (h->flags & F_NOGY) add(&NOGY, c);
    if (h->flags & F_NECRO) add(&NECROS, c);
    if (h->feeds) add(&KINDS[FEEDS], c);
    if ((h->kind == ROCK || h->kind == LED || h->kind == MANTLE) && !cost(h->cost) && !(h->flags & (F_IMPRINT | F_DIAMOND))) add(&FREEART, c);
    /* better there than in hand (not one that is still to be given a card, nor one that could pay for a free counterspell) */
    if (!(h->flags & (F_IMPRINT | F_DIAMOND)) && !has(&BLUE, c) && (h->kind == ROCK || h->kind == ENGINE || h->kind == CLAW || h->kind == STAFF || h->kind == CAULDRON || (h->kind == BOARD && !(h->flags & F_BAUBLE)))) add(&SAFEPERM, c);
    for (int f = 0; f < NF; f++) if (p[35] >> f & 1) add(&FILT[f], c);
  }
  LASTING = CHEAP = 0;
  EACH(c, PROTS) if (S[c].mv == 1) CHEAP |= 1u << (S[c].prot - 1);
  EACH(c, PROTS) if (S[c].protWays & P_BOARD) LASTING |= 1u << (S[c].prot - 1);
  memset(NBY, 0, sizeof NBY);
  for (int k = 0; k < NKINDS; k++) EACH(c, KINDS[k]) { int i = NBY[k]++; while (i && TOT[BYCOST[k][i - 1]] > TOT[c]) BYCOST[k][i] = BYCOST[k][i - 1], i--; BYCOST[k][i] = (u8)c; }
  /* what the opponents answer with, as sampled by the caller */
  nTV = 0;
  memset(TV, 0, sizeof TV); memset(MOST, 0, sizeof MOST); memset(TAB, 0, sizeof TAB);
  int nt = *p++;
  for (int i = 0; i < nt; i++, p += 7) TAB[p[0]][p[1]][p[2]][p[3]] = (Table){p[4], p[5], (float)p[6] / 1e6f};
  ANSWERS = (u32 *)p;
  return NC;
}

/* ---- calls ------------------------------------------------------------------------------------------------------------------ */
static u8 ARG[256];
static float RES[MAXO * 2];
u8 *args(void) { return ARG; }
float *results(void) { return RES; }
long visited(void) { return nodes; }
/* what the hand in ARG (n cards, `keep` of them kept) is worth */
void value(int n, int keep, int nd, int seed, int main) {
  u8 kept[7] = {0};
  if (n == 7 && keep < 7) keepBest(ARG, keep, nd, (u64)(u32)seed, main, RES, kept), memcpy(ARG + 128, kept, 7);
  else opening(ARG, n, nd, (u64)(u32)seed, RES);
  middle(RES);
}
static int drewOn(const Told *t, int c) { for (int i = 0; i < t->nd; i++) if (t->drew[i] == c) return 1; return 0; }
/* the card a hand is best begun without, to have Gemstone Caverns on the battlefield: at a glance, for this question; -1: none */
static int forLuck(const State *s, int obj) {
  int pick = -1;
  float v[MAXO], best;
  if (STARTING) return -1;
  EACH(c, s->H) if (S[c].flags & F_LUCK) {
    u8 done[MAXC] = {0};
    QUICK = 1;
    FIRST = 1; overDraws(s, 8, v, 0); best = v[obj];
    EACH(x, s->H) if (x != c && !done[S[x].cls]) {
      State t = *s;
      done[S[x].cls] = 1;
      del(&t.H, c); add(&t.U, c); del(&t.H, x); t.fl |= FL_LUCK;
      FIRST = 1; overDraws(&t, 8, v, 0);
      if (v[obj] > best + 1e-6f) best = v[obj], pick = x;
    }
    QUICK = 0;
  }
  return pick;
}
/* plays the hand in ARG (n cards) with the library behind it; returns how many moves there are to tell */
int tell(int n, int m, int obj, int seed, int first) {
  State s;
  startWith(&s, ARG, n);
  TU = 0; nLater = 0; WAY.n = 0;
  forget(); nodes = 0; orders((u64)(u32)seed);
  if (first == -2) { first = forLuck(&s, obj); forget(); nodes = 0; }
  if (first >= 0) { /* begins with Gemstone Caverns, this card exiled for it */
    EACH(c, s.H) if (S[c].flags & F_LUCK) { del(&s.H, c); add(&s.U, c); s.fl |= FL_LUCK; }
    del(&s.H, first);
  }
  TU = 0; nLater = 0; WAY.n = 0;
  int at = 0, c = drawFrom(&s, ARG + n, m, &at);
  if (c >= 0) add(&s.H, c);
  RES[0] = play(s, ARG + n + at, m - at, obj, (u64)(u32)seed);
  /* A fetch land shuffles. The search doesn't mind when in the turn it is played; told in order, it comes before a card is put on
     top of the library, unless it was drawn since. */
  for (int j = 1; j < nTold; j++) {
    Told land = TOLD[j];
    int to = j;
    if (land.m.op != M_LAND || S[land.m.a].kind != FETCH) continue;
    for (int i = j - 1; i >= 0 && TOLD[i].m.op != M_END && TOLD[i].m.op != M_UPKEEP && !drewOn(&TOLD[i], land.m.a); i--)
      if (TOLD[i].m.op == M_CAST && S[TOLD[i].m.a].kind == TUTOR && S[TOLD[i].m.a].dest == TO_TOP) to = i;
    for (int i = j; i > to; i--) TOLD[i] = TOLD[i - 1];
    TOLD[to] = land;
  }
  return nTold;
}
int told(int i, int what) {
  const Told *t = &TOLD[i];
  switch (what) {
    case 0: return t->m.op; case 1: return t->m.a; case 2: return t->m.b; case 3: return t->m.c;
    case 4: return t->goal; case 5: return (int)t->set; case 6: return t->chance; case 7: return t->nd;
    default: return what - 8 < t->nd ? t->drew[what - 8] : 0;
  }
}
