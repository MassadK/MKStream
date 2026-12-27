#include "check.h"
#include "ui/cursor_rule.h"

TEST("an arrow hides the remote's cursor once") {
  ui::CursorRule r;
  CHECK(r.shown());
  CHECK(r.arrow());
  CHECK(!r.shown());
  CHECK(!r.arrow());  // already hidden: nothing more to do
}

TEST("the cursor comes back only on a real move, not the jitter of a key press") {
  ui::CursorRule r;
  r.moved(500, 400);
  r.arrow();
  CHECK(!r.moved(503, 401));  // the first report after the arrow: where it is now
  CHECK(!r.moved(515, 410));  // a few pixels of jitter
  CHECK(!r.shown());
  CHECK(r.moved(560, 420));   // a real move
  CHECK(r.shown());
  CHECK(!r.moved(600, 430));  // already shown
}

TEST("a click brings the cursor back, and the TV's own show and hide keep the state") {
  ui::CursorRule r;
  r.arrow();
  CHECK(r.clicked());
  CHECK(r.shown());
  r.tv_shown(false);
  CHECK(!r.arrow());
  r.tv_shown(true);
  CHECK(r.arrow());
}
