#include "check.h"
#include "data/worker.h"
#include <atomic>
#include <chrono>
#include <thread>

TEST("the worker runs jobs in order and hands answers back on the main thread only") {
  data::Worker w;
  std::vector<int> seen;
  int on_main = 0;
  for (int i = 0; i < 5; ++i)
    w.post([i, &on_main]() -> std::function<void()> { return [i, &on_main] { on_main = on_main * 10 + i; }; });
  w.wait_idle();
  CHECK_EQ(on_main, 0);  // nothing ran on the main thread yet
  w.run_done();
  CHECK_EQ(on_main, 1234);
  data::Alive* alive = new data::Alive;
  auto watch = alive->watch();
  delete alive;
  CHECK(watch.expired());
  (void)seen;
}

TEST("writes still waiting when the app closes are sent, the reads are dropped") {
  std::atomic<int> sent{0}, read{0};
  {
    data::Worker writes(1, 3000);
    writes.post([&]() -> std::function<void()> {
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
      return {};
    });
    for (int i = 0; i < 3; ++i)
      writes.post([&]() -> std::function<void()> {
        ++sent;
        return {};
      });
  }
  CHECK_EQ(sent.load(), 3);
  {
    data::Worker reads(1);
    reads.post([&]() -> std::function<void()> {
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
      return {};
    });
    reads.post([&]() -> std::function<void()> {
      ++read;
      return {};
    });
  }
  CHECK_EQ(read.load(), 0);
}

TEST("letting go of a background answer doesn't wait for it") {
  std::promise<void> held;
  const auto wait = held.get_future().share();
  auto done = std::make_shared<std::promise<int>>();
  auto finished = done->get_future();
  {
    auto answer = data::in_background([wait, done] {
      wait.wait();
      done->set_value(1);
      return 1;
    });
    CHECK(answer.valid());
  }  // here, while the job is still held
  held.set_value();
  CHECK_EQ(finished.get(), 1);
}
