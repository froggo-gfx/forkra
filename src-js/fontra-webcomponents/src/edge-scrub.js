// Keeps counting travel while the cursor is held at a window edge (pointer lock would show a browser notice).
// shortcut: a move exactly against the edge with no cross travel reports nothing; fine for real hands.
const EDGE_PIXELS_PER_MOVE = 4;

export class EdgeScrub {
  constructor(element) {
    this.element = element;
    this.lastX = 0;
  }

  begin(event) {
    this.lastX = event.clientX;
  }

  delta(event) {
    const dx = event.clientX - this.lastX;
    this.lastX = event.clientX;
    if (dx) {
      return dx;
    }
    // Pointer capture keeps events coming past the edge; travel counts when the cursor does not move.
    if (event.clientX <= 0) {
      return -EDGE_PIXELS_PER_MOVE;
    }
    if (event.clientX >= window.innerWidth - 1) {
      return EDGE_PIXELS_PER_MOVE;
    }
    return 0;
  }

  end() {}
}
