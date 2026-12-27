#include "data/worker.h"

namespace data {

Worker::Worker(int threads, int finish_ms) : finish_ms_(finish_ms) {
  for (int i = 0; i < (threads < 1 ? 1 : threads); ++i) threads_.emplace_back([this] { loop(); });
}

Worker::~Worker() {
  {
    std::lock_guard lock(mu_);
    stop_ = true;
    finish_by_ = std::chrono::steady_clock::now() + std::chrono::milliseconds(finish_ms_);
  }
  cv_.notify_all();
  for (auto& t : threads_) t.join();
}

void Worker::post(Job job) {
  {
    std::lock_guard lock(mu_);
    jobs_.push_back(std::move(job));
  }
  cv_.notify_one();
}

void Worker::run_done() {
  std::deque<std::function<void()>> done;
  {
    std::lock_guard lock(mu_);
    done.swap(done_);
  }
  for (auto& f : done)
    if (f) f();
}

void Worker::wait_idle() {
  std::unique_lock lock(mu_);
  idle_cv_.wait(lock, [&] { return jobs_.empty() && busy_ == 0; });
}

void Worker::loop() {
  for (;;) {
    Job job;
    {
      std::unique_lock lock(mu_);
      cv_.wait(lock, [&] { return stop_ || !jobs_.empty(); });
      if (stop_ && (jobs_.empty() || std::chrono::steady_clock::now() >= finish_by_)) return;
      job = std::move(jobs_.front());
      jobs_.pop_front();
      ++busy_;
    }
    auto after = job();
    {
      std::lock_guard lock(mu_);
      done_.push_back(std::move(after));
      --busy_;
    }
    idle_cv_.notify_all();
  }
}

}  // namespace data
