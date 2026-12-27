// Pictures from the PC: downloaded and decoded on worker threads, put on the graphics chip on the main thread
// within a time budget per frame. The UI asks every frame for what it shows, nearest-the-focus first; what isn't
// asked for any more is dropped from the queue. Textures live within a memory budget (least recently drawn go).
#pragma once

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <list>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#include "gfx/renderer.h"

namespace data {

struct ImageStats {
  size_t textures = 0;
  size_t texture_bytes = 0;
  size_t queued = 0;
  size_t decoding = 0;
  size_t jpeg_bytes = 0;
};

class Images {
 public:
  Images(std::string host, uint16_t port, int threads, size_t texture_budget, size_t jpeg_budget);
  ~Images();
  // The texture for a server path when it's ready; otherwise asks for it (lower priority = sooner).
  const gfx::Texture* get(const std::string& path, int priority);
  // Downloads a picture into memory (its JPEG bytes, not decoded) without making a texture: a later get() of the
  // same path then needs no download. For pictures soon wanted (the reader's pages further ahead). Asked every frame
  // like get(); a get() of the same path takes over the ask.
  void warm(const std::string& path, int priority);
  // Uploads decoded pictures until the budget runs out. Returns how long each uploaded one took from first ask
  // to ready (ms), for the measurements.
  std::vector<float> pump(float budget_ms);
  // The server couldn't give this picture (the caller shows another one instead).
  bool failed(const std::string& path) const { return path.empty() || failed_.count(path) > 0; }  // no path: nothing will come
  // Called at the start of each frame: asks not repeated for a few frames are dropped from the queue.
  void next_frame() { ++frame_; }
  ImageStats stats() const;

 private:
  using Clock = std::chrono::steady_clock;
  struct Job {
    std::string path;
    int priority = 0;
    uint64_t frame = 0;
    Clock::time_point asked;
    bool warm = false;  // download only (warm())
  };
  struct Ready {
    std::string path;
    std::vector<uint8_t> rgb;
    int w = 0, h = 0;
    int channels = 3;  // 4: a PNG with see-through parts (kept RGBA)
    Clock::time_point asked;
    bool gone = false;  // the PC said there is no such picture (404): not asked again this run
  };
  struct Entry {
    gfx::Texture tex;
    uint64_t used = 0;
  };
  void work();
  bool take_job(Job& out);
  void keep_jpeg(const std::string& path, std::shared_ptr<const std::string> bytes);
  void forget_jpeg(const std::string& path);
  // The kept bytes are shared, not copied: a decode reads them in place, outside the lock.
  std::shared_ptr<const std::string> cached_jpeg(const std::string& path);
  void evict();

  std::string host_;
  uint16_t port_;
  size_t texture_budget_, jpeg_budget_;
  std::atomic<uint64_t> frame_{0};
  std::vector<std::thread> threads_;
  mutable std::mutex mu_;
  std::condition_variable cv_;
  bool stop_ = false;
  std::unordered_map<std::string, Job> pending_;   // asked, not started
  std::unordered_map<std::string, int> working_;   // being fetched/decoded
  std::deque<Ready> ready_;
  size_t ready_bytes_ = 0;
  std::unordered_map<std::string, std::string> failed_reason_;
  // JPEG bytes kept in memory so a picture scrolled away and back needs no download (LRU).
  std::list<std::string> jpeg_order_;
  std::unordered_map<std::string, std::pair<std::shared_ptr<const std::string>, std::list<std::string>::iterator>> jpegs_;
  size_t jpeg_total_ = 0;
  // Main thread only.
  std::unordered_map<std::string, Entry> textures_;
  struct Failure {
    uint64_t frame = 0;  // when it last failed
    int count = 0;       // how many times: each retry waits twice as long (10 s, 20 s … about 10 min)
    bool gone = false;   // there is none (404): never asked again this run
  };
  std::unordered_map<std::string, Failure> failed_;  // stays failed while it's asked again (no flicker to a loading tile)
  size_t texture_total_ = 0;
};

}  // namespace data
