/*
 * The solver on the command line, for the long runs (src/run.ts starts it):
 *
 *   solver CONFIG hands   FIRST COUNT SIZE DRAWS MAIN SEAT PCRE FORCE SALT   what random hands are worth, over all draws and over half
 *   solver CONFIG subsets FIRST COUNT DRAWS SEAT PCRE FORCE              what each part of a seven-card hand is worth
 *   solver CONFIG games   FIRST COUNT OBJECTIVE SEAT PCRE FORCE SALT     games played out, move by move
 *   solver CONFIG played  FIRST COUNT OBJECTIVE SEAT PCRE                the same, only what came of each (and begun with Gemstone Caverns if it's there)
 *   solver CONFIG on      FILE OBJECTIVE FIRST SEAT PCRE TIMES LAST      hands of a file played on to turn LAST, each with TIMES libraries (playOn)
 *   solver CONFIG race    FILE OBJECTIVE FIRST SEAT PCRE TIMES LAST      the same against opponents who go for it too (raid): won and lost by turn, attempts faced and stopped, with which cards
 *   solver CONFIG online  FILE OBJECTIVE FIRST SEAT PCRE TIMES LAST      the same, those that came off told move by move, as games are
 *   solver CONFIG value   CARD CARD …                                    what these places of the deck are worth as a hand (every first draw)
 *
 * Hand number i is always the same places of the deck, whatever cards are in them: two lists that differ by a card differ only
 * where that card matters. SEAT is 0-3, or -1 for each in turn. PCRE: how often in a thousand an opponent has a creature by the
 * second turn. FORCE: a place of the deck that is in every hand, or -1; with another one, that place + 1000 * (the other + 1).
 * SALT: another number, other draws for the same hands. Games with one are all of hand FIRST, each with the library in another order.
 */
#include "solver.c"
#include <stdio.h>
#include <stdlib.h>

static u8 deck[MAXC];
/* the deck shuffled for hand i: its first cards are the hand */
static void shuffled(int i, int force) {
  for (int k = 0; k < NC; k++) deck[k] = (u8)k;
  rng = mix(0xa0761d6478bd642full + (u64)i * 0xe7037ed1a0b428dbull);
  int from = 0;
  for (; force >= 0; force = force / 1000 - 1) {
    int f = force % 1000, at = 0;
    while (deck[at] != f) at++;
    deck[at] = deck[from]; deck[from++] = (u8)f;
  }
  for (int k = from; k < NC - 1; k++) {
    int j = k + below(NC - k);
    u8 x = deck[k]; deck[k] = deck[j]; deck[j] = x;
  }
}
/* the same hand, the library in another order */
static void again(int salt) {
  rng = mix(rng ^ (u64)salt * 0x9e3779b97f4a7c15ull);
  for (int k = 7; k < NC - 1; k++) { int j = k + below(NC - k); u8 x = deck[k]; deck[k] = deck[j]; deck[j] = x; }
}
static void lines(int n) {
  for (int k = 0; k < n; k++) {
    const Told *t = &TOLD[k];
    printf("  %d %d %d %d %d %u %d", t->m.op, t->m.a, t->m.b, t->m.c, t->goal, t->set, t->chance);
    for (int d = 0; d < t->nd; d++) printf(" %d", t->drew[d]);
    printf("\n");
  }
}
static void table(int i, int seat, int pcre) { opponents(seat < 0 ? i & 3 : seat, i, pcre); }

int main(int argc, char **argv) {
  if (argc < 5) { fprintf(stderr, "solver CONFIG hands|subsets|games ...\n"); return 2; }
  FILE *f = fopen(argv[1], "rb");
  if (!f || fread(IN, 4, INMAX, f) < 32) { fprintf(stderr, "no config\n"); return 2; }
  fclose(f);
  load();
  char *what = argv[2];
  int a[10] = {0};
  for (int i = 3; i < argc && i < 13; i++) a[i - 3] = atoi(argv[i]);
  int first = a[0], many = a[1];
  long all = 0, over = 0;
  if (what[0] == 'h') {
    int size = a[2], nd = a[3], main = a[4], seat = a[5], pcre = a[6], force = a[7], salt = a[8];
    for (int i = first; i < first + many; i++) {
      float v[MAXO];
      u8 kept[8] = {255, 255, 255, 255, 255, 255, 255, 0};
      shuffled(i, force);
      table(i, seat, pcre);
      spent_out = 0;
      keepBest(deck, size, nd, (u64)i + ((u64)salt << 32), main, v, kept);
      all += nodes; over += spent_out;
      fwrite(deck, 1, 7, stdout); fputc(spent_out ? 1 : 0, stdout);
      fwrite(kept, 1, 8, stdout);
      middle(v); middle(HALF);
      fwrite(v, 4, (size_t)NO, stdout);
      fwrite(HALF, 4, (size_t)NO, stdout);
      if (BOTH) fwrite(v + NO, 4, (size_t)NO, stdout);
    }
  } else if (what[0] == 's') {
    int nd = a[2], seat = a[3], pcre = a[4], force = a[5];
    for (int i = first; i < first + many; i++) {
      shuffled(i, force);
      table(i, seat, pcre);
      fwrite(deck, 1, 7, stdout); fputc(0, stdout);
      for (int m = 0; m < 128; m++) {
        u8 k[7]; int j = 0; float v[MAXO];
        Set z = {{0, 0}}; ASIDE = z;
        for (int x = 0; x < 7; x++) if (m >> x & 1) k[j++] = deck[x]; else add(&ASIDE, deck[x]);
        opening(k, j, nd, (u64)i, v);
        all += nodes;
        fwrite(v, 4, (size_t)NO, stdout);
      }
      Set z = {{0, 0}}; ASIDE = z;
    }
  } else if (what[0] == 'o' || what[0] == 'r') {
    /* a line of the file: the hand's number, how many cards are kept and which, how many are on the bottom and which */
    int obj = a[1], begin = a[2], seat = a[3], pcre = a[4], times = a[5], last = a[6], i, n, c, tell = what[2] == 'l', race = what[0] == 'r';
    ONCE = tell;
    FILE *h = fopen(argv[3], "r");
    if (!h) return 2;
    while (fscanf(h, "%d %d", &i, &n) == 2) {
      u8 hand[8]; Set out = {{0, 0}}, under = {{0, 0}};
      for (int k = 0; k < n; k++) { if (fscanf(h, "%d", &c) != 1) return 2; hand[k & 7] = (u8)c; add(&out, c); }
      int m; if (fscanf(h, "%d", &m) != 1) return 2;
      for (int k = 0; k < m; k++) { if (fscanf(h, "%d", &c) != 1) return 2; add(&under, c); }
      if (!tell) printf("%d", i);
      for (int r = 0; r < times; r++) {
        int left = 0;
        for (int k = 0; k < NC; k++) if (!has(&out, k) && !has(&under, k)) deck[left++] = (u8)k;
        rng = mix(0x9d8a7f3c11ull + (u64)i * 0xe7037ed1a0b428dbull + (u64)r * 0x9e3779b97f4a7c15ull);
        for (int k = 0; k < left - 1; k++) { int j = k + below(left - k); u8 x = deck[k]; deck[k] = deck[j]; deck[j] = x; }
        u64 seed = mix(rng);
        table(i, seat, pcre);
        State s;
        startWith(&s, hand, n);
        BOTTOM = under;
        TU = 0; nLater = 0; WAY.n = 0; NEST = 0; DEEP = 0; nRacer = nRun = 0; spent_out = 0;
        orders(seed);
        if (!race) RAIDS = 0; else if (!NRAID) return 3;
        else RAID = (i * times + r) % NRAID;
        draw(&s, deck[0]);
        float won = playOn(s, deck + 1, left - 1, obj, begin, seed, last);
        if (tell) {
          if (won <= 0) continue;
          printf("%d %d %.4f", i, OPPCRE, (double)won);
          for (int k = 0; k < n; k++) printf(" %d", hand[k]);
          for (int k = 0; k < left; k++) printf(" %d", deck[k]);
          printf("\n");
          lines(nTold);
          continue;
        }
        for (int t = 1; t < TURNS; t++) printf(" %.4f", (double)ON[t]);
        if (race) { for (int t = 0; t < TURNS; t++) printf(" %.4f", (double)LOST[t]); printf(" %d %d %u", FACED, HELD, USED); for (int i = 0; i < 16; i++) printf(" %.4f", (double)((float *)SLOW)[i]); }
        else printf(" %d %d %d %d", ONFED, deck[0], deck[1], deck[2]);
        over += spent_out;
      }
      if (!tell) printf("\n");
    }
  } else if (what[0] == 'v') {
    float v[MAXO];
    u8 k[7]; int n = 0;
    for (; n < 7 && n + 3 < argc; n++) k[n] = (u8)a[n];
    opening(k, n, 0, 1, v);
    fwrite(v, 4, (size_t)NO, stdout);
  } else {
    int obj = a[2], seat = a[3], pcre = a[4], bare = what[0] == 'p', force = bare ? -1 : a[5], salt = bare ? 0 : a[6];
    for (int g = 0; g < many; g++) {
      int i = salt ? first : first + g;
      shuffled(i, force);
      if (salt) again(salt + g);
      table(i, seat, pcre);
      memcpy(ARG, deck, (size_t)NC);
      int n = tell(7, NC - 7, obj, salt ? salt + g : i, bare ? -2 : -1);
      if (bare) { printf("%d %.4f\n", i, (double)RES[0]); continue; }
      printf("%d %d %.4f", i, OPPCRE, (double)RES[0]);
      for (int k = 0; k < NC; k++) printf(" %d", deck[k]);
      printf("\n");
      lines(n);
    }
  }
  fprintf(stderr, "%ld positions, %ld hands cut short\n", all, over);
  return 0;
}
