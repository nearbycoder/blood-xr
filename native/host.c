/* A host without a browser: loads an experience built as a shared library, plays recorded input into
 * it and says what came out. It shows that the contract in engine/abi/abi.blood is all an experience
 * needs. An OpenXR host does the same with a real head and hands, and draws the result.
 *
 *   bxr_host <experience library> <input file>        on a computer, or over adb
 *   libbxr_host.so in an APK                          as android.app.NativeActivity, see build.mjs
 *
 * The input file is any number of frames of IN_WORDS floats, as native/check.mjs writes them. */
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "abi.h"

struct experience {
  uint64_t (*boot)(uint32_t *cfg, size_t);
  void (*frame)(uint64_t, float *, size_t, uint32_t *, size_t, float *, size_t, uint32_t *, size_t,
                uint32_t *, size_t, float *, size_t);
  void (*mesh_info)(uint64_t, uint32_t, uint32_t *, size_t);
  void (*copy_mesh)(uint64_t, uint32_t, float *, size_t, uint32_t *, size_t);
  void (*copy_materials)(uint64_t, float *, size_t);
  void (*free)(uint64_t);
  int32_t (*trapped)(void);
  const char *(*why)(void);
  int32_t (*thread_enter)(void);
  void (*thread_leave)(void);
};

static int load(struct experience *x, const char *path, char *error, size_t room) {
  void *lib = dlopen(path, RTLD_NOW | RTLD_LOCAL);
  if (!lib) {
    snprintf(error, room, "%s", dlerror());
    return 0;
  }
  const struct { void *to; const char *name; } wanted[] = {
      {&x->boot, "bxr_boot"},           {&x->frame, "bxr_frame"},
      {&x->mesh_info, "bxr_mesh_info"}, {&x->copy_mesh, "bxr_copy_mesh"},
      {&x->copy_materials, "bxr_copy_materials"}, {&x->free, "bxr_free"},
      {&x->trapped, "blood_cdylib_last_trap"},    {&x->why, "blood_last_trap_msg"},
      {&x->thread_enter, "blood_thread_enter"},   {&x->thread_leave, "blood_thread_leave"},
  };
  for (size_t i = 0; i < sizeof wanted / sizeof *wanted; i++) {
    void *at = dlsym(lib, wanted[i].name);
    if (!at) {
      snprintf(error, room, "%s has no %s", path, wanted[i].name);
      return 0;
    }
    memcpy(wanted[i].to, &at, sizeof at);
  }
  return 1;
}

/* FNV-1a over words, so that another host can be compared bit for bit. */
static uint32_t mix(uint32_t h, const void *data, size_t words) {
  const uint32_t *w = data;
  for (size_t i = 0; i < words; i++) h = (h ^ w[i]) * 16777619u;
  return h;
}

/* Plays `frames` frames and writes one line of JSON. Returns 0 when all went well. */
static int play(const char *library, const float *script, size_t frames, char *said, size_t room) {
  struct experience x;
  if (!load(&x, library, said, room)) return 1;
  x.thread_enter();
  uint32_t cfg[CFG_WORDS] = {0};
  uint64_t h = x.boot(cfg, CFG_WORDS);
  if (x.trapped() || cfg[CFG_VERSION] != VERSION) {
    snprintf(said, room, "it speaks contract %u, this host %u. %s", cfg[CFG_VERSION], VERSION, x.trapped() ? x.why() : "");
    return 1;
  }
  size_t inst_words = (size_t)cfg[CFG_MAX_INSTANCES] * INSTANCE_STRIDE;
  size_t draw_words = (size_t)cfg[CFG_MAX_DRAWS] * DRAW_STRIDE;
  size_t event_words = (size_t)cfg[CFG_MAX_EVENTS] * EVENT_STRIDE;
  float input[IN_WORDS];
  float env[ENV_WORDS] = {0};
  uint32_t out[OUT_WORDS] = {0};
  float *inst = calloc(inst_words, sizeof *inst);
  uint32_t *draws = calloc(draw_words, sizeof *draws);
  uint32_t *events = calloc(event_words, sizeof *events);

  uint32_t hash = 2166136261u;
  for (size_t n = 0; n < frames; n++) {
    memcpy(input, script + n * IN_WORDS, sizeof input);
    x.frame(h, input, IN_WORDS, out, OUT_WORDS, inst, inst_words, draws, draw_words, events, event_words, env, ENV_WORDS);
    if (x.trapped()) {
      snprintf(said, room, "frame %zu trapped: %s", n, x.why());
      return 1;
    }
    hash = mix(hash, out, OUT_WORDS);
    hash = mix(hash, inst, (size_t)out[OUT_INSTANCES] * INSTANCE_STRIDE);
    hash = mix(hash, draws, (size_t)out[OUT_DRAWS] * DRAW_STRIDE);
    hash = mix(hash, env, ENV_WORDS);
    /* Where the player stands, which the host draws and listens from. */
    hash = mix(hash, input + IN_HEAD, 7);
    hash = mix(hash, input + IN_VIEWS, 2 * VIEW_STRIDE);
  }

  /* What a renderer would send to the GPU once. */
  uint32_t shapes = 2166136261u;
  for (uint32_t id = 0; id < out[OUT_MESH_COUNT]; id++) {
    uint32_t info[MESH_INFO_WORDS] = {0};
    x.mesh_info(h, id, info, MESH_INFO_WORDS);
    float *vertices = malloc(((size_t)info[0] * VERTEX_STRIDE + 1) * sizeof *vertices);
    uint32_t *indices = malloc(((size_t)info[1] + 1) * sizeof *indices);
    x.copy_mesh(h, id, vertices, (size_t)info[0] * VERTEX_STRIDE, indices, info[1]);
    shapes = mix(shapes, vertices, (size_t)info[0] * VERTEX_STRIDE);
    shapes = mix(shapes, indices, info[1]);
    free(vertices);
    free(indices);
  }
  float materials[MAX_MATERIALS * MATERIAL_STRIDE] = {0};
  x.copy_materials(h, materials, MAX_MATERIALS * MATERIAL_STRIDE);
  shapes = mix(shapes, materials, (size_t)out[OUT_MATERIAL_COUNT] * MATERIAL_STRIDE);
  x.free(h);
  int trapped = x.trapped();
  x.thread_leave();
  free(inst);
  free(draws);
  free(events);
  snprintf(said, room,
           "{\"frames\":%zu,\"instances\":%u,\"draws\":%u,\"triangles\":%u,\"meshes\":%u,\"hash\":\"%08x\",\"shapes\":\"%08x\"}",
           frames, out[OUT_INSTANCES], out[OUT_DRAWS], out[OUT_TRIANGLES], out[OUT_MESH_COUNT], hash, shapes);
  return trapped != 0;
}

#ifdef BXR_ACTIVITY
#include <android/asset_manager.h>
#include <android/log.h>
#include <android/native_activity.h>
#include <pthread.h>

static void *run(void *assets) {
  char said[512] = "there is no input.bin in the APK";
  AAsset *file = AAssetManager_open(assets, "input.bin", AASSET_MODE_BUFFER);
  int failed = 1;
  if (file) {
    size_t frames = (size_t)AAsset_getLength(file) / (IN_WORDS * sizeof(float));
    failed = play("libexperience.so", AAsset_getBuffer(file), frames, said, sizeof said);
    AAsset_close(file);
  }
  __android_log_print(failed ? ANDROID_LOG_ERROR : ANDROID_LOG_INFO, "bloodxr", "%s", said);
  return NULL;
}

/* The whole app. A headset's version keeps a thread like this one for its OpenXR session. */
__attribute__((visibility("default"))) void ANativeActivity_onCreate(ANativeActivity *activity, void *state, size_t size) {
  (void)state;
  (void)size;
  pthread_t thread;
  pthread_create(&thread, NULL, run, activity->assetManager);
  pthread_detach(thread);
}
#else
int main(int argc, char **argv) {
  if (argc != 3) {
    fprintf(stderr, "usage: %s <experience library> <input file>\n", argv[0]);
    return 2;
  }
  FILE *file = fopen(argv[2], "rb");
  if (!file) {
    perror(argv[2]);
    return 1;
  }
  fseek(file, 0, SEEK_END);
  size_t bytes = (size_t)ftell(file);
  rewind(file);
  float *script = malloc(bytes + 1);
  size_t frames = fread(script, IN_WORDS * sizeof(float), bytes / (IN_WORDS * sizeof(float)), file);
  fclose(file);
  char said[512];
  int failed = play(argv[1], script, frames, said, sizeof said);
  fprintf(failed ? stderr : stdout, "%s\n", said);
  free(script);
  return failed;
}
#endif
