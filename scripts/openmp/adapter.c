/*
 * Lets the published CTranslate2 for Windows run on LLVM's OpenMP runtime.
 *
 * ctranslate2.dll asks for a file called libiomp5md.dll and for 22 functions
 * in it. 19 of them are ordinary OpenMP functions that LLVM's libomp.dll has;
 * adapter.def passes those on. The other three belong to the way Microsoft's
 * compiler starts parallel work. They are written here, on top of LLVM's
 * documented entry points, so all work shares one set of threads.
 *
 * This file is not Intel's and contains nothing of Intel's or Microsoft's.
 * Part of Syllorbit. MIT licence, see LICENSE.
 */
#include <stdarg.h>
#include <stddef.h>

typedef struct { int reserved_1, flags, reserved_2, reserved_3; const char *source; } ident_t;
typedef void (*microtask_t)(int *global_id, int *bound_id, ...);

__declspec(dllimport) int __kmpc_global_thread_num(ident_t *);
__declspec(dllimport) void __kmpc_push_num_threads(ident_t *, int, int);
__declspec(dllimport) void __kmpc_fork_call(ident_t *, int, microtask_t, ...);
__declspec(dllimport) void __kmpc_serialized_parallel(ident_t *, int);
__declspec(dllimport) void __kmpc_end_serialized_parallel(ident_t *, int);
__declspec(dllimport) void __kmpc_barrier(ident_t *, int);
__declspec(dllimport) __declspec(noreturn) void __stdcall RaiseException(unsigned long, unsigned long, unsigned long, const void *);

static ident_t work = { 0, 2, 0, 0, ";ctranslate2;parallel;0;0;;" };
static ident_t wait = { 0, 2 | 32, 0, 0, ";ctranslate2;barrier;0;0;;" };

/* The compiler passes one pointer for each variable the parallel part uses. */
#define MOST 64
typedef struct { void *function; void *argument[MOST]; } call_t;

/* On 64-bit Windows the caller cleans up, so a function that takes fewer
 * arguments never sees the rest. */
#define P4 void *, void *, void *, void *
#define P16 P4, P4, P4, P4
typedef void (*body_t)(P16, P16, P16, P16);
#define A4(n) a[n], a[n + 1], a[n + 2], a[n + 3]
#define A16(n) A4(n), A4(n + 4), A4(n + 8), A4(n + 12)

static void run(const call_t *call) {
  void *const *a = call->argument;
  ((body_t)call->function)(A16(0), A16(16), A16(32), A16(48));
}

static void member(int *global_id, int *bound_id, ...) {
  va_list list;
  (void)global_id;
  va_start(list, bound_id);
  run(va_arg(list, const call_t *));
  va_end(list);
}

__declspec(dllexport) void _vcomp_fork(int parallel, int count, void *function, ...) {
  call_t call = { function, { NULL } };
  va_list list;
  /* Stop at once rather than run with missing data. */
  if (count < 0 || count > MOST) RaiseException(0xC000000D, 1, 0, NULL);
  va_start(list, function);
  for (int i = 0; i < count; i++) call.argument[i] = va_arg(list, void *);
  va_end(list);
  if (parallel) {
    __kmpc_fork_call(&work, 1, member, &call);
  } else {
    int id = __kmpc_global_thread_num(&work);
    __kmpc_serialized_parallel(&work, id);
    run(&call);
    __kmpc_end_serialized_parallel(&work, id);
  }
}

__declspec(dllexport) void _vcomp_set_num_threads(int count) {
  if (count > 0) __kmpc_push_num_threads(&work, __kmpc_global_thread_num(&work), count);
}

__declspec(dllexport) void _vcomp_barrier(void) {
  __kmpc_barrier(&wait, __kmpc_global_thread_num(&wait));
}

int __stdcall _DllMainCRTStartup(void *module, unsigned long reason, void *reserved) {
  (void)module; (void)reason; (void)reserved;
  return 1;
}
