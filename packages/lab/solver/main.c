/*
 * The solver on the command line, for the long runs (src/run.ts starts it):
 *
 *   solver CONFIG hands   FIRST COUNT SIZE DRAWS MAIN SEAT PCRE FORCE SALT   what random hands are worth, over all draws and over half
 *   solver CONFIG subsets FIRST COUNT DRAWS SEAT PCRE FORCE              what each part of a seven-card hand is worth
 *   solver CONFIG games   FIRST COUNT OBJECTIVE SEAT PCRE FORCE          games played out, move by move
 *   solver CONFIG value   CARD CARD …                                    what these places of the deck are worth as a hand (every first draw)
 *
 * Hand number i is always the same places of the deck, whatever cards are in them: two lists that differ by a card differ only
 * where that card matters. SEAT is 0-3, or -1 for each in turn. PCRE: how often in a thousand an opponent has a creature by the
 * second turn. FORCE: a place of the deck that is in every hand, or -1; with another one, that place + 1000 * (the other + 1).
 * SALT: another number, other draws for the same hands.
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
static void table(int i, int seat, int pcre) {
  STARTING = (seat < 0 ? i & 3 : seat) == 0;
  OPPCRE = (int)(mix((u64)i * 77 + 5) % 1000) < pcre;
}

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
      fwrite(v, 4, (size_t)NO, stdout);
      fwrite(HALF, 4, (size_t)NO, stdout);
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
  } else if (what[0] == 'v') {
    float v[MAXO];
    u8 k[7]; int n = 0;
    for (; n < 7 && n + 3 < argc; n++) k[n] = (u8)a[n];
    opening(k, n, 0, 1, v);
    fwrite(v, 4, (size_t)NO, stdout);
  } else {
    int obj = a[2], seat = a[3], pcre = a[4], force = a[5];
    for (int i = first; i < first + many; i++) {
      shuffled(i, force);
      table(i, seat, pcre);
      memcpy(ARG, deck, (size_t)NC);
      int n = tell(7, NC - 7, obj, i, -1);
      printf("%d %d %.4f", i, OPPCRE, (double)RES[0]);
      for (int k = 0; k < NC; k++) printf(" %d", deck[k]);
      printf("\n");
      for (int k = 0; k < n; k++) {
        const Told *t = &TOLD[k];
        printf("  %d %d %d %d %d %u %d", t->m.op, t->m.a, t->m.b, t->m.c, t->goal, t->set, t->chance);
        for (int d = 0; d < t->nd; d++) printf(" %d", t->drew[d]);
        printf("\n");
      }
    }
  }
  fprintf(stderr, "%ld positions, %ld hands cut short\n", all, over);
  return 0;
}
