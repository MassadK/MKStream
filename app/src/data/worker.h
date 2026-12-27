// Background threads for the app's requests: each one's answer is handed back to the main thread (run_done() in the
// frame loop), never touching a screen from the thread. With one thread, jobs run in order.
// A screen that may close first guards its answer with a weak_ptr (see Alive).
#pragma once

#include <chrono>
#include <condition_variable>
#include <deque>
#include <functional>
#include <future>
#include <memory>
#include <mutex>
#include <thread>
#include <type_traits>
#include <utility>
#include <vector>

namespace data {

class Worker {
 public:
  // job runs on the worker thread and returns what to do on the main thread afterwards (may be empty).
  using Job = std::function<std::function<void()>()>;
  // finish_ms: on closing, jobs still waiting are run for up to this long (the writes: the play position and the
  // stream stop that a player closed with the app posts last were dropped, so Plex resumed from an older point).
  explicit Worker(int threads = 1, int finish_ms = 0);
  ~Worker();
  Worker(const Worker&) = delete;
  Worker& operator=(const Worker&) = delete;
  void post(Job job);
  // Runs the answers that came back (main thread, once a frame).
  void run_done();
  // For tests: waits until every posted job has finished.
  void wait_idle();

 private:
  void loop();
  std::mutex mu_;
  std::condition_variable cv_, idle_cv_;
  std::deque<Job> jobs_;
  std::deque<std::function<void()>> done_;
  bool stop_ = false;
  int busy_ = 0;
  int finish_ms_ = 0;
  std::chrono::steady_clock::time_point finish_by_;
  std::vector<std::thread> threads_;
};

// A job on a thread of its own, its answer as a future. Unlike std::async's, letting go of the future never waits for
// the job: closing a page whose details hadn't come held the whole app until the PC answered.
// The job must not touch the screen that asked.
template <class F>
auto in_background(F job) {
  std::packaged_task<std::invoke_result_t<F>()> task(std::move(job));
  auto answer = task.get_future();
  std::thread(std::move(task)).detach();
  return answer;
}

// A screen's "still open" token: callbacks capture `alive.watch()` and do nothing once the screen is gone.
class Alive {
 public:
  std::weak_ptr<int> watch() const { return token_; }

 private:
  std::shared_ptr<int> token_ = std::make_shared<int>(0);
};

}  // namespace data
