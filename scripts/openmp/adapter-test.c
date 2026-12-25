/* Tries the adapter the way compiled code uses it. Not shipped. */
#include <stdio.h>
#include <stdlib.h>
#include <windows.h>

__declspec(dllimport) void _vcomp_fork(int, int, void *, ...);
__declspec(dllimport) void _vcomp_set_num_threads(int);
__declspec(dllimport) void _vcomp_barrier(void);
__declspec(dllimport) int omp_get_thread_num(void);
__declspec(dllimport) int omp_get_num_threads(void);
__declspec(dllimport) int omp_in_parallel(void);
__declspec(dllimport) void omp_set_num_threads(int);

static volatile LONG failures;
#define CHECK(ok) do { if (!(ok)) { InterlockedIncrement(&failures); printf("FAIL line %d\n", __LINE__); } } while (0)

static void none(void) { CHECK(omp_in_parallel()); }
static void count(volatile LONG *calls, volatile LONG *ids, int *team) {
  InterlockedIncrement(calls);
  InterlockedOr(ids, 1 << omp_get_thread_num());
  if (omp_get_thread_num() == 0) *team = omp_get_num_threads();
}
static void phases(volatile LONG *first, volatile LONG *wrong) {
  for (int round = 1; round <= 50; round++) {
    InterlockedIncrement(first);
    _vcomp_barrier();
    if (*first != round * omp_get_num_threads()) InterlockedIncrement(wrong);
    _vcomp_barrier();
  }
}
#define P8(n) int *a##n##0, int *a##n##1, int *a##n##2, int *a##n##3, int *a##n##4, int *a##n##5, int *a##n##6, int *a##n##7
#define S8(n) (*a##n##0 + *a##n##1 * 2 + *a##n##2 * 3 + *a##n##3 * 4 + *a##n##4 * 5 + *a##n##5 * 6 + *a##n##6 * 7 + *a##n##7 * 8)
static void many(P8(0), P8(1), P8(2), P8(3), P8(4), P8(5), P8(6), int *b0, int *b1, int *b2, int *b3, int *b4, int *b5, int *b6, volatile LONG *sum) {
  InterlockedExchangeAdd(sum, S8(0) + S8(1) + S8(2) + S8(3) + S8(4) + S8(5) + S8(6) + *b0 + *b1 + *b2 + *b3 + *b4 + *b5 + *b6);
}

static DWORD WINAPI caller(void *unused) {
  (void)unused;
  omp_set_num_threads(4);
  for (int i = 0; i < 2000; i++) {
    volatile LONG calls = 0, ids = 0; int team = 0;
    _vcomp_fork(1, 3, count, &calls, &ids, &team);
    CHECK(calls == 4 && ids == 15 && team == 4);
  }
  return 0;
}

int main(void) {
  volatile LONG calls = 0, ids = 0, wrong = 0, sum = 0; int team = 0, v[63], expected = 0;
  omp_set_num_threads(6);
  _vcomp_fork(1, 0, none);
  _vcomp_fork(1, 3, count, &calls, &ids, &team);
  CHECK(calls == 6 && ids == 63 && team == 6);
  /* A thread count is for the next parallel part only. */
  calls = ids = 0; _vcomp_set_num_threads(3);
  _vcomp_fork(1, 3, count, &calls, &ids, &team);
  CHECK(calls == 3 && ids == 7 && team == 3);
  calls = ids = 0;
  _vcomp_fork(1, 3, count, &calls, &ids, &team);
  CHECK(calls == 6 && team == 6);
  /* "if" is false: the same code runs once, on this thread. */
  calls = ids = 0;
  _vcomp_fork(0, 3, count, &calls, &ids, &team);
  CHECK(calls == 1 && ids == 1 && team == 1);
  calls = 0;
  _vcomp_fork(1, 2, phases, &calls, &wrong);
  CHECK(calls == 300 && wrong == 0);
  for (int i = 0; i < 63; i++) { v[i] = 1000 + i * 17; expected += v[i] * (i < 56 ? i % 8 + 1 : 1); }
  _vcomp_set_num_threads(2);
#define V8(n) &v[n], &v[n + 1], &v[n + 2], &v[n + 3], &v[n + 4], &v[n + 5], &v[n + 6], &v[n + 7]
  _vcomp_fork(1, 64, many, V8(0), V8(8), V8(16), V8(24), V8(32), V8(40), V8(48), &v[56], &v[57], &v[58], &v[59], &v[60], &v[61], &v[62], &sum);
  CHECK(sum == 2 * expected);
  /* Several programs' threads at once, as with more than one model. */
  HANDLE threads[4];
  for (int i = 0; i < 4; i++) threads[i] = CreateThread(NULL, 0, caller, NULL, 0, NULL);
  WaitForMultipleObjects(4, threads, TRUE, INFINITE);
  printf(failures ? "FAIL %ld\n" : "PASS adapter\n", failures);
  return failures != 0;
}
