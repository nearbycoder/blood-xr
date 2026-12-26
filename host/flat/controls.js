// Mouse, keyboard and touch, turned into a head and two hands.
//
// Experiences only know heads and hands, so a page without a headset has to supply convincing ones.
// The right hand hangs low and right of the eye and swings with the cursor: along an arc, and
// further out as it rises, so flicking the mouse upwards throws forwards. Its aim ray passes exactly
// through the point under the cursor, `distance` metres away.
import * as abi from '../abi.js';

const NEAR = 0.05;
const FAR = 2000;
const MAX_PITCH = 1.5;

// How far the hand sits from the line of sight, in head space, and how far the aim origin (the
// controller's nose) is from the grip. The grip numbers are those of a Quest Touch controller, so
// a tool fitted to the hand in a headset is also held properly here.
const HAND_X = 0.13;
const HAND_Y = -0.16;
const HAND_Z = 0.03;
const GRIP_BACK = 0.05;
const GRIP_DOWN = 0.016;
const GRIP_TILT = Math.PI / 4;
const GRIP_SIN = Math.sin(GRIP_TILT / 2);
const GRIP_COS = Math.cos(GRIP_TILT / 2);
// Extra reach per unit of upward aim: the forward half of the throwing arc.
const LIFT = 0.8;
const MIN_REACH = 0.25;
const MAX_REACH = 1.6;

// The idle left hand: by the hip, pointing at the floor so its ray never lands on anything.
const REST_X = -0.22;
const REST_Y = -0.5;
const REST_Z = -0.18;
const REST_PITCH = -1.1;

// Velocity is measured over a window, because mouse events and frames do not line up one to one.
const HISTORY = 16;
const SAMPLE = 8;
const VELOCITY_WINDOW = 0.06;

const CLICK_SLOP = 5;
const CLICK_MS = 400;
const SQUEEZE_PULSE = 0.1;
// A first finger waits this long before it presses, in case a second one is on its way.
const TOUCH_WAIT = 0.05;

const TOUCH_LOOK = -1;
const TOUCH_IDLE = -2;

const K_FORWARD = 1 | 2;
const K_BACK = 4 | 8;
const K_LEFT = 16 | 32;
const K_RIGHT = 64 | 128;
const K_SPACE = 256;
const K_SHIFT = 512 | 1024;
const K_E = 2048;
const K_Q = 4096;
const K_R = 8192;
const K_ESCAPE = 16384;
const K_ENTER = 32768;
const K_P = 65536;
const KEYS = {
  KeyW: 1, ArrowUp: 2, KeyS: 4, ArrowDown: 8, KeyA: 16, ArrowLeft: 32, KeyD: 64, ArrowRight: 128,
  Space: 256, ShiftLeft: 512, ShiftRight: 1024, KeyE: 2048, KeyQ: 4096, KeyR: 8192, Escape: 16384,
  Enter: 32768, NumpadEnter: 32768, KeyP: 65536,
};

// Passing a fraction to a function that isn't inlined puts it on the heap, so within a frame poses
// travel through here: position xyz, then quaternion xyzw.
const pose = new Float64Array(7);
// Half the height and width of the view at one metre.
const lens = new Float64Array(2);

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

class Hand {
  constructor(side) {
    this.side = side;
    this.x = side * 0.25;
    this.y = -0.3;
    this.downX = this.x;
    this.downY = this.y;
    this.upX = this.x;
    this.upY = this.y;
    this.released = false;
    this.held = 0;
    // Pressed since the last frame, so a click shorter than a frame is still seen once.
    this.tapped = 0;
    this.waiting = false;
    this.waitFrames = 0;
    this.waitTime = 0;
    this.waitForLift = false;
    this.moved = false;
    this.lifted = false;
    this.cancelled = false;
    this.driven = side > 0;
    this.samples = new Float64Array(HISTORY * SAMPLE);
    this.count = 0;
    this.next = 0;
  }

  /** The hand is about to jump somewhere else; that jump is not a throw. */
  forget() {
    this.count = 0;
  }

  /** A drag can reach a different object before the game sees the press. */
  rememberDown() {
    this.downX = this.x;
    this.downY = this.y;
    this.released = false;
  }

  rememberUp() {
    this.upX = this.x;
    this.upY = this.y;
    this.released = true;
  }

  press() {
    this.held |= abi.BTN_TRIGGER;
    this.tapped |= abi.BTN_TRIGGER;
  }
}

class FlatControls {
  /** Metres to the point where the aim ray meets the cursor. Set it to what is under the cursor. */
  distance = 3;
  /** Metres from the eye to the hand. The wheel changes it. */
  reach = 0.5;
  /** Walking speed, in metres per second. */
  speed = 2;
  /** Vertical field of view on a landscape screen; portrait and very wide ones adapt it. */
  fov = 1.1;
  /** `{ x: [min, max], z: [min, max] }` for the head, or null. */
  limits = null;
  /** 'head' walks. 'stick' feeds the left thumbstick instead, for experiences that move by it. */
  move = 'head';
  /** The experience walks the player itself, from the same keys. */
  carried = false;
  /** Two fingers become two hands instead of look and move. */
  twoHands = false;
  /** Dragging with one finger or the left button looks around. A press then counts when it is let go without a drag. */
  dragLooks = false;
  /** Called when this canvas accepts a game key, even if the whole page takes the keys. */
  onKey = null;

  #canvas;
  #off = new AbortController();
  #observer;
  #hands = [new Hand(-1), new Hand(1)];
  #head = new Float64Array([0, 1.6, 0]);
  #yaw = 0;
  #pitch = 0;
  #q = new Float64Array(4);
  #body = new Float64Array(4);
  #clock = 0;
  #focus = 3;
  #reachNow = 0;
  // Where the right hand's ray starts, along the cursor's line of sight and squared from the eye.
  #along = 0;
  #apart = 0;
  #vx = 0;
  #vz = 0;
  #walk = 0;
  #lookX = 0;
  #lookY = 0;
  #wheel = 0;
  #keys = 0;
  #keysTapped = 0;
  #mouse = 0;
  // A button counts only if it went down on the canvas; a drag that wanders in does not.
  #pressedHere = false;
  #pulse = 0;
  #radPerPx = 0.002;
  #lastX = 0;
  #lastY = 0;
  #dragged = 0;
  #rightAt = 0;
  #locked = false;
  #fills = false;
  #touch = false;
  #fingers = [
    { id: -1, x: 0, y: 0, startX: 0, startY: 0, role: TOUCH_IDLE },
    { id: -1, x: 0, y: 0, startX: 0, startY: 0, role: TOUCH_IDLE },
  ];
  #before;

  constructor(canvas, options) {
    this.#canvas = canvas;
    const { position, lookAt, ...rest } = options;
    Object.assign(this, rest);
    if (position) this.place(position[0], position[1], position[2]);
    if (lookAt) this.lookAt(lookAt[0], lookAt[1], lookAt[2]);
    this.#focus = this.distance;
    this.#reachNow = this.reach;
    this.#touch = matchMedia('(pointer: coarse)').matches;

    const { style } = canvas;
    this.#before = [canvas.getAttribute('tabindex'), style.touchAction, style.userSelect, style.webkitUserSelect];
    if (this.#before[0] === null) canvas.tabIndex = 0;
    style.userSelect = style.webkitUserSelect = 'none';

    const { signal } = this.#off;
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerenter',
      'mousedown', 'contextmenu', 'focus', 'blur']) canvas.addEventListener(type, this, { signal });
    canvas.addEventListener('wheel', this, { signal, passive: false });
    for (const type of ['keydown', 'keyup', 'resize']) window.addEventListener(type, this, { signal });
    window.addEventListener('blur', this, { signal });
    document.addEventListener('visibilitychange', this, { signal });
    document.addEventListener('pointerlockchange', this, { signal });
    this.#observer = new ResizeObserver(() => this.#fit());
    this.#observer.observe(canvas);
    this.#observer.observe(document.documentElement);
    this.#fit();
  }

  get locked() { return this.#locked; }

  /** Moves the head. */
  place(x, y, z) {
    this.#head[0] = x; this.#head[1] = y; this.#head[2] = z;
    this.#forget();
  }

  /** Turns the head towards a point. */
  lookAt(x, y, z) {
    const dx = x - this.#head[0];
    const dy = y - this.#head[1];
    const dz = z - this.#head[2];
    if (dx !== 0 || dz !== 0) this.#yaw = Math.atan2(-dx, -dz);
    this.#pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -MAX_PITCH, MAX_PITCH);
    this.#forget();
  }

  /** Captures the mouse for looking around, with the hand fixed on the centre. Needs a click. */
  async lock() {
    this.#canvas.focus({ preventScroll: true });
    try {
      await this.#canvas.requestPointerLock();
      return true;
    } catch {
      return false;
    }
  }

  unlock() {
    if (this.#locked) document.exitPointerLock();
  }

  dispose() {
    this.unlock();
    this.#off.abort();
    this.#observer.disconnect();
    const { style } = this.#canvas;
    const [tabindex, touchAction, userSelect, webkitUserSelect] = this.#before;
    if (tabindex === null) this.#canvas.removeAttribute('tabindex');
    Object.assign(style, { touchAction, userSelect, webkitUserSelect });
  }

  // ── Events ────────────────────────────────────────────────────────────────────────────────────

  handleEvent(e) {
    switch (e.type) {
      case 'pointermove': return e.pointerType === 'touch' ? this.#fingerMove(e) : this.#mouseMove(e);
      case 'pointerdown': return e.pointerType === 'touch' ? this.#fingerDown(e) : this.#mouseDown(e);
      case 'pointerup': return e.pointerType === 'touch' ? this.#fingerUp(e, false) : this.#mouseButtons(e);
      case 'pointercancel': return e.pointerType === 'touch' ? this.#fingerUp(e, true) : this.#release();
      case 'pointerenter':
        // Entering from the far side is a jump. A captured drag never left, so it is not.
        if (e.pointerType !== 'touch' && !e.buttons) this.#hands[1].forget();
        return;
      case 'mousedown':
        // Stops text selection and the middle button's autoscroll. Focus is taken by hand.
        return e.preventDefault();
      case 'contextmenu': return e.preventDefault();
      case 'wheel': return this.#onWheel(e);
      case 'keydown': return this.#keyDown(e);
      case 'keyup': return this.#keyUp(e);
      case 'focus': return this.#fit();
      case 'blur': this.#release(); return this.#fit();
      case 'visibilitychange': return document.hidden ? this.#release() : undefined;
      case 'pointerlockchange': return this.#lockChanged();
      case 'resize': return this.#fit();
    }
  }

  // Whether the canvas is the whole page or a part of one decides who owns scrolling. A part gets
  // the wheel and vertical swipes only once it has been used, and gives them back on blur.
  #fit() {
    const box = this.#canvas.getBoundingClientRect();
    const page = document.scrollingElement ?? document.documentElement;
    this.#fills = window.top === window
      && box.width >= innerWidth * 0.9 && box.height >= innerHeight * 0.9
      && page.scrollHeight <= innerHeight + 1;
    this.#canvas.style.touchAction = this.#fills || this.#focused() ? 'none' : 'pan-y';
  }

  // Inside a shadow root, the document only sees the element that holds it.
  #root() {
    return this.#canvas.getRootNode?.() ?? document;
  }

  #focused() {
    return this.#root().activeElement === this.#canvas;
  }

  #active() {
    const { activeElement } = document;
    return this.#locked || this.#focused()
      || (this.#fills && (!activeElement || activeElement === document.body));
  }

  #forget() {
    this.#hands[0].forget();
    this.#hands[1].forget();
  }

  #release() {
    this.#keys = 0;
    this.#mouse = 0;
    this.#pressedHere = false;
    for (const finger of this.#fingers) finger.id = -1;
    for (const hand of this.#hands) {
      if (hand.held) hand.cancelled = true;
      hand.tapped = 0;
      hand.held = 0;
      hand.waiting = false;
      hand.released = false;
    }
  }

  #aimAt(hand, e) {
    const box = this.#canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    hand.x = clamp(((e.clientX - box.left) / box.width) * 2 - 1, -1, 1);
    hand.y = clamp(1 - ((e.clientY - box.top) / box.height) * 2, -1, 1);
  }

  #turn(yaw, pitch) {
    const before = this.#pitch;
    this.#yaw += yaw;
    this.#pitch = clamp(before + pitch, -MAX_PITCH, MAX_PITCH);
    this.#lookX -= yaw;
    this.#lookY += this.#pitch - before;
  }

  #capture(e) {
    // Fails for a pointer that has already gone; the press itself still counts.
    try { this.#canvas.setPointerCapture(e.pointerId); } catch {}
  }

  #mouseDown(e) {
    this.#touch = false;
    this.#pressedHere = true;
    this.#canvas.focus({ preventScroll: true });
    this.#capture(e);
    this.#lastX = e.clientX;
    this.#lastY = e.clientY;
    if (!this.#locked) this.#aimAt(this.#hands[1], e);
    this.#mouseButtons(e);
  }

  #mouseMove(e) {
    this.#touch = false;
    if (this.#locked) {
      this.#turn(-e.movementX * this.#radPerPx, -e.movementY * this.#radPerPx);
    } else {
      this.#aimAt(this.#hands[1], e);
      if (this.#mouse & (this.dragLooks ? 3 : 2)) {
        const dx = e.clientX - this.#lastX;
        const dy = e.clientY - this.#lastY;
        const before = this.#dragged;
        this.#dragged += Math.abs(dx) + Math.abs(dy);
        // The slop is swallowed, so a slightly shaky right-click does not nudge the view.
        // The left button takes hold of the picture, as a finger does. The right one turns the head.
        const way = this.#mouse & 1 ? this.#radPerPx : -this.#radPerPx;
        if (before >= CLICK_SLOP) this.#turn(dx * way, dy * way);
      }
      this.#lastX = e.clientX;
      this.#lastY = e.clientY;
    }
    // While one button is down, others arrive as moves.
    if (this.#pressedHere && e.buttons !== this.#mouse) this.#mouseButtons(e);
  }

  #mouseButtons(e) {
    const now = e.buttons;
    const changed = now ^ this.#mouse;
    this.#mouse = now;
    if (!now) this.#pressedHere = false;
    const hand = this.#hands[1];
    if (changed & 1) {
      if (now & 1) hand.rememberDown();
      if (this.dragLooks && !this.#locked) {
        if (now & 1) this.#dragged = 0;
        else if (this.#dragged < CLICK_SLOP) hand.tapped |= abi.BTN_TRIGGER;
      } else if (now & 1) hand.press();
      else {
        if (!this.#locked) {
          this.#aimAt(hand, e);
          hand.rememberUp();
        }
        hand.held &= ~abi.BTN_TRIGGER;
      }
    }
    if (changed & 2) {
      if (this.#locked) {
        if (now & 2) {
          hand.held |= abi.BTN_SQUEEZE;
          hand.tapped |= abi.BTN_SQUEEZE;
        } else hand.held &= ~abi.BTN_SQUEEZE;
      } else if (now & 2) {
        this.#dragged = 0;
        this.#rightAt = e.timeStamp;
      } else if (this.#dragged < CLICK_SLOP && e.timeStamp - this.#rightAt < CLICK_MS) {
        this.#pulse = SQUEEZE_PULSE;
      }
    }
  }

  #lockChanged() {
    this.#locked = this.#root().pointerLockElement === this.#canvas;
    this.#release();
    const hand = this.#hands[1];
    hand.forget();
    if (this.#locked) hand.x = hand.y = 0;
  }

  #onWheel(e) {
    // Ctrl and wheel is the browser's zoom, and what a trackpad pinch sends.
    if (e.ctrlKey || !this.#active()) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const dx = e.deltaX * unit;
    const dy = e.deltaY * unit;
    // A sideways swipe on a trackpad turns, because dragging with its right button is a chore.
    if (Math.abs(dx) > Math.abs(dy) * 1.5) {
      this.#turn(-dx * this.#radPerPx, 0);
      return;
    }
    this.#wheel -= dy / 100;
    this.reach = clamp(this.reach * Math.exp(-dy * 0.0014), MIN_REACH, MAX_REACH);
  }

  #keyDown(e) {
    // macOS sends no keyup for a key released under Command, so holding one would stick.
    if (e.metaKey) this.#keys = 0;
    if (e.metaKey || e.ctrlKey || e.altKey || !this.#active()) return;
    const bit = KEYS[e.code];
    if (!bit) return;
    if (bit !== K_ESCAPE) e.preventDefault();
    if (e.repeat) return;
    this.onKey?.();
    this.#keys |= bit;
    this.#keysTapped |= bit;
  }

  #keyUp(e) {
    const bit = KEYS[e.code];
    if (bit) this.#keys &= ~bit;
  }

  // ── Touch ─────────────────────────────────────────────────────────────────────────────────────

  #fingerDown(e) {
    this.#touch = true;
    const [a, b] = this.#fingers;
    const finger = a.id < 0 ? a : b.id < 0 ? b : null;
    if (!finger) return;
    const other = finger === a ? b : a;
    this.#capture(e);
    finger.id = e.pointerId;
    finger.x = finger.startX = e.clientX;
    finger.y = finger.startY = e.clientY;

    let side = 1;
    if (this.twoHands) {
      const box = this.#canvas.getBoundingClientRect();
      side = e.clientX < box.left + box.width / 2 ? 0 : 1;
      if (other.id >= 0 && other.role === side) side = 1 - side;
    } else if (other.id >= 0) {
      const holding = other.role === 1 && !this.#hands[1].waiting;
      if (holding) {
        // Something is in hand: keep it there and look around with the new finger.
        finger.role = TOUCH_LOOK;
        return;
      }
      if (other.role !== TOUCH_LOOK) {
        this.#hands[1].waiting = false;
        finger.role = other.role = TOUCH_LOOK;
        return;
      }
    }
    finger.role = side;
    const hand = this.#hands[side];
    hand.forget();
    this.#aimAt(hand, e);
    hand.rememberDown();
    hand.driven = true;
    hand.waiting = true;
    hand.waitFrames = 0;
    hand.waitTime = 0;
    hand.moved = hand.lifted = false;
    // Until an embedded canvas is in use, this may be the start of a page scroll.
    // Nothing is pressed before the finger lifts, because it may be about to look around.
    hand.waitForLift = this.dragLooks || this.#canvas.style.touchAction !== 'none';
  }

  #fingerMove(e) {
    const [a, b] = this.#fingers;
    const finger = a.id === e.pointerId ? a : b.id === e.pointerId ? b : null;
    if (!finger) return;
    const other = finger === a ? b : a;
    const dx = e.clientX - finger.x;
    const dy = e.clientY - finger.y;
    if (finger.role >= 0) {
      const hand = this.#hands[finger.role];
      this.#aimAt(hand, e);
      const slop = hand.waitForLift ? CLICK_SLOP * 2 : CLICK_SLOP;
      const across = Math.abs(e.clientX - finger.startX);
      if (this.dragLooks && Math.hypot(across, e.clientY - finger.startY) > slop) {
        hand.waiting = false;
        finger.role = TOUCH_LOOK;
        finger.x = e.clientX;
        finger.y = e.clientY;
        return;
      }
      if (across > slop || (!hand.waitForLift && Math.abs(e.clientY - finger.startY) > slop)) hand.moved = true;
    } else if (finger.role === TOUCH_LOOK) {
      const pair = other.id >= 0 && other.role === TOUCH_LOOK;
      const share = pair ? 0.5 : 1;
      // The world follows the fingers, unlike the mouse, which steers.
      this.#turn(dx * share * this.#radPerPx, dy * share * this.#radPerPx);
      if (pair) {
        const from = Math.max(Math.hypot(finger.x - other.x, finger.y - other.y), 20);
        const to = Math.max(Math.hypot(e.clientX - other.x, e.clientY - other.y), 20);
        this.#walk += Math.log(to / from) * 2.5;
      }
    }
    finger.x = e.clientX;
    finger.y = e.clientY;
  }

  #fingerUp(e, cancelled) {
    const [a, b] = this.#fingers;
    const finger = a.id === e.pointerId ? a : b.id === e.pointerId ? b : null;
    if (!finger) return;
    const other = finger === a ? b : a;
    finger.id = -1;
    if (finger.role >= 0) {
      const hand = this.#hands[finger.role];
      if (cancelled) {
        // A swipe that only scrolled the surrounding page never pressed anything.
        if (hand.held & abi.BTN_TRIGGER) hand.cancelled = true;
        hand.waiting = false;
        hand.tapped &= ~abi.BTN_TRIGGER;
      } else if (hand.waiting || (hand.held & abi.BTN_TRIGGER)) {
        this.#aimAt(hand, e);
        hand.rememberUp();
      }
      hand.held &= ~abi.BTN_TRIGGER;
      hand.lifted = true;
    } else if (other.id >= 0 && other.role === TOUCH_LOOK) {
      // What is left of a pinch must not turn into a press.
      other.role = TOUCH_IDLE;
    }
    // Focus on lift, not on touch: a swipe that scrolled past must not take over the canvas.
    if (!cancelled) this.#canvas.focus({ preventScroll: true });
  }

  // ── Every frame ───────────────────────────────────────────────────────────────────────────────

  /** The right hand's ray found something this many metres along: keep the ray on it. */
  pointed(metres) {
    // The hand is beside the eye, so the point is further along the line of sight than along the ray.
    const across = metres * metres - this.#apart + this.#along * this.#along;
    if (across > 0) this.distance = this.#along + Math.sqrt(across);
  }

  /**
   * Fills everything in `input` but the time. `width` and `height` are the canvas's, in any unit.
   * A `dt` of 0 means time jumped, as after a headset session, and drops anything stale.
   */
  write(input, width, height, dt) {
    const hands = this.#hands;
    if (dt === 0) {
      this.#forget();
      this.#keysTapped = hands[0].tapped = hands[1].tapped = 0;
      hands[0].released = hands[1].released = false;
      this.#walk = this.#wheel = this.#lookX = this.#lookY = this.#pulse = this.#vx = this.#vz = 0;
    }
    this.#clock += dt;
    const keys = this.#keys | this.#keysTapped;
    this.#keysTapped = 0;
    const moveX = (keys & K_RIGHT ? 1 : 0) - (keys & K_LEFT ? 1 : 0);
    const moveZ = (keys & K_BACK ? 1 : 0) - (keys & K_FORWARD ? 1 : 0);
    this.#step(moveX, moveZ, dt);

    const ease = 1 - Math.exp(-dt * 25);
    this.#focus += (this.distance - this.#focus) * ease;
    this.#reachNow += (this.reach - this.#reachNow) * ease;

    this.#fitLens(width, height);
    this.#radPerPx = (2 * lens[0]) / Math.max(this.#canvas.clientHeight, 1);

    input[abi.IN_MODE] = abi.MODE_FLAT;
    input[abi.IN_DEVICE] = this.#touch ? abi.DEVICE_PHONE : abi.DEVICE_DESKTOP;
    input[abi.IN_VIEW_COUNT] = 1;
    // Left over from a headset session, these would be ghosts.
    input[abi.IN_POINTERS] = input[abi.IN_POINTERS + abi.POINTER_STRIDE] = 0;
    input[abi.IN_PLANE_COUNT] = input[abi.IN_LIGHT] = input[abi.IN_REFRESH_HZ] = 0;
    input[abi.IN_BLEND] = abi.BLEND_OPAQUE;
    this.#writeHead(input);

    let extra = 0;
    if (keys & K_E) extra |= abi.BTN_SQUEEZE;
    if (keys & (K_SPACE | K_SHIFT)) extra |= abi.BTN_PRIMARY;
    if (keys & K_Q) extra |= abi.BTN_SECONDARY;
    if (this.#pulse > 0) {
      extra |= abi.BTN_SQUEEZE;
      this.#pulse -= dt;
    }
    const stick = this.move === 'stick';
    this.#writeHand(input, 0, 0, stick ? moveX : 0, stick ? moveZ : 0, dt);
    this.#writeHand(input, 1, extra, 0, 0, dt);

    const d = abi.IN_DESKTOP;
    input[d + abi.DESK_BUTTONS] = this.#mouse;
    // Notches, positive away from you. Looking right and up is positive too.
    input[d + abi.DESK_WHEEL] = this.#wheel;
    input[d + abi.DESK_MOVE_X] = moveX;
    input[d + abi.DESK_MOVE_Z] = moveZ;
    input[d + abi.DESK_KEYS] = (keys & K_SPACE ? abi.KEY_SPACE : 0) | (keys & K_SHIFT ? abi.KEY_SHIFT : 0)
      | (keys & K_E ? abi.KEY_E : 0) | (keys & K_Q ? abi.KEY_Q : 0) | (keys & K_R ? abi.KEY_R : 0)
      | (keys & K_ESCAPE ? abi.KEY_ESCAPE : 0) | (keys & K_ENTER ? abi.KEY_ENTER : 0) | (keys & K_P ? abi.KEY_P : 0);
    input[d + abi.DESK_LOOK_X] = this.#lookX;
    input[d + abi.DESK_LOOK_Y] = this.#lookY;
    this.#wheel = this.#lookX = this.#lookY = 0;
  }

  // At a fixed vertical angle portrait screens become a keyhole and wide banners a fisheye, so both
  // ends give way.
  #fitLens(width, height) {
    const aspect = width > 0 && height > 0 ? width / height : 1;
    let tan = Math.tan(this.fov / 2);
    const narrow = 0.47 / aspect;
    const wide = 1.2 / aspect;
    if (tan < narrow) tan = Math.min(narrow, 0.95);
    if (tan > wide) tan = wide;
    lens[0] = tan;
    lens[1] = tan * aspect;
  }

  #step(moveX, moveZ, dt) {
    const walking = this.move === 'head' && !this.carried && (moveX !== 0 || moveZ !== 0);
    const speed = walking ? this.speed / Math.sqrt(moveX * moveX + moveZ * moveZ) : 0;
    const sin = Math.sin(this.#yaw);
    const cos = Math.cos(this.#yaw);
    // Starting is brisk and stopping brisker: a glide past the mark feels like ice.
    const ease = 1 - Math.exp(-dt * (walking ? 10 : 16));
    this.#vx += ((moveX * cos + moveZ * sin) * speed - this.#vx) * ease;
    this.#vz += ((moveZ * cos - moveX * sin) * speed - this.#vz) * ease;
    const pinch = this.#walk * (1 - Math.exp(-dt * 18));
    this.#walk -= pinch;
    const head = this.#head;
    head[0] += this.#vx * dt - sin * pinch;
    head[2] += this.#vz * dt - cos * pinch;
    const { limits } = this;
    if (limits) {
      if (limits.x) head[0] = clamp(head[0], limits.x[0], limits.x[1]);
      if (limits.z) head[2] = clamp(head[2], limits.z[0], limits.z[1]);
    }
  }

  #writeHead(input) {
    const p = this.#head;
    const q = this.#q;
    const body = this.#body;
    const sy = Math.sin(this.#yaw / 2);
    const cy = Math.cos(this.#yaw / 2);
    const sx = Math.sin(this.#pitch / 2);
    const cx = Math.cos(this.#pitch / 2);
    body[1] = sy; body[3] = cy;
    q[0] = cy * sx; q[1] = sy * cx; q[2] = -sy * sx; q[3] = cy * cx;
    const h = abi.IN_HEAD;
    input[h] = p[0]; input[h + 1] = p[1]; input[h + 2] = p[2];
    input[h + 3] = q[0]; input[h + 4] = q[1]; input[h + 5] = q[2]; input[h + 6] = q[3];

    // The inverse of the head pose: its axes as rows, and the head seen from itself.
    const sinY = Math.sin(this.#yaw);
    const cosY = Math.cos(this.#yaw);
    const sinP = Math.sin(this.#pitch);
    const cosP = Math.cos(this.#pitch);
    const v = abi.IN_VIEWS;
    const ux = sinY * sinP;
    const uz = cosY * sinP;
    const bx = sinY * cosP;
    const bz = cosY * cosP;
    input[v] = cosY; input[v + 1] = ux; input[v + 2] = bx; input[v + 3] = 0;
    input[v + 4] = 0; input[v + 5] = cosP; input[v + 6] = -sinP; input[v + 7] = 0;
    input[v + 8] = -sinY; input[v + 9] = uz; input[v + 10] = bz; input[v + 11] = 0;
    input[v + 12] = -(cosY * p[0] - sinY * p[2]);
    input[v + 13] = -(ux * p[0] + cosP * p[1] + uz * p[2]);
    input[v + 14] = -(bx * p[0] - sinP * p[1] + bz * p[2]);
    input[v + 15] = 1;

    const m = v + 16;
    for (let i = 0; i < 16; i++) input[m + i] = 0;
    input[m] = 1 / lens[1];
    input[m + 5] = 1 / lens[0];
    input[m + 10] = (FAR + NEAR) / (NEAR - FAR);
    input[m + 11] = -1;
    input[m + 14] = (2 * FAR * NEAR) / (NEAR - FAR);
  }

  #writeHand(input, index, extra, stickX, stickY, dt) {
    const hand = this.#hands[index];
    // The first frame of a touch only aims, so whatever is touched gets to notice the hand first.
    if (hand.waiting) {
      // On the first frame dt includes time before the touch. Give the second finger
      // the full pinch window, even when the preceding frame was slow.
      if (hand.waitFrames > 0) hand.waitTime += dt;
      const ready = hand.lifted || hand.moved || (!hand.waitForLift && hand.waitTime >= TOUCH_WAIT);
      if (hand.waitFrames++ > 0 && ready) {
        hand.waiting = false;
        hand.press();
        if (hand.lifted) hand.held &= ~abi.BTN_TRIGGER;
      }
    }
    // The touch preview, first trigger frame and desktop cursor must all pick the
    // same spot. Keep the drop for one frame too, even if the mouse has moved away.
    const down = hand.waiting || (hand.tapped & abi.BTN_TRIGGER);
    const cursorX = down ? hand.downX : hand.released ? hand.upX : hand.x;
    const cursorY = down ? hand.downY : hand.released ? hand.upY : hand.y;
    if (!down) hand.released = false;
    if (index === 1) {
      input[abi.IN_DESKTOP + abi.DESK_X] = cursorX;
      input[abi.IN_DESKTOP + abi.DESK_Y] = cursorY;
    }
    const buttons = hand.held | hand.tapped | extra;
    hand.tapped = 0;

    const at = abi.IN_HANDS + index * abi.HAND_STRIDE;
    input[at + abi.HAND_KIND] = abi.HAND_CONTROLLER;
    input[at + abi.HAND_TRACKED] = abi.TRACKED_GRIP | abi.TRACKED_AIM;
    input[at + abi.HAND_TOUCHES] = buttons;
    input[at + abi.HAND_BUTTONS] = buttons | (hand.cancelled ? abi.BTN_CANCEL : 0);
    hand.cancelled = false;
    input[at + abi.HAND_TRIGGER] = buttons & abi.BTN_TRIGGER ? 1 : 0;
    input[at + abi.HAND_SQUEEZE] = buttons & abi.BTN_SQUEEZE ? 1 : 0;
    input[at + abi.HAND_STICK_X] = stickX;
    input[at + abi.HAND_STICK_Y] = stickY;

    if (!hand.driven) {
      const half = REST_PITCH / 2;
      pose[0] = REST_X; pose[1] = REST_Y; pose[2] = REST_Z;
      pose[3] = Math.sin(half); pose[4] = pose[5] = 0; pose[6] = Math.cos(half);
      this.#writePoses(input, at, hand, this.#body);
      return;
    }
    // The line of sight through the cursor, in head space.
    let dx = cursorX * lens[1];
    let dy = cursorY * lens[0];
    let dz = -1;
    const n = 1 / Math.sqrt(dx * dx + dy * dy + 1);
    dx *= n; dy *= n; dz *= n;
    const arc = 1 + LIFT * dy;
    const reach = this.#reachNow * arc;
    // A far hand closes in on the line of sight, so it lands on what the cursor points at.
    const aside = (1 - 0.85 * clamp((this.#reachNow - 0.6) / 0.6, 0, 1)) * Math.min(arc, 1);
    // Tucked in on narrow screens and towards the edges, or the hand would leave the picture.
    const slim = clamp(lens[1] / 0.8, 0.5, 1);
    const inside = 1 - 0.8 * Math.max(cursorX * hand.side, 0);
    const x = dx * reach + HAND_X * hand.side * aside * slim * inside;
    const y = dy * reach + HAND_Y * aside * (1 - 0.8 * Math.max(-cursorY, 0));
    const z = dz * reach + HAND_Z * aside * inside;
    if (index === 1) {
      this.#along = x * dx + y * dy + z * dz;
      this.#apart = x * x + y * y + z * z;
    }
    // Never converge behind the hand.
    const focus = Math.max(this.#focus, reach + 0.15);
    let fx = dx * focus - x;
    let fy = dy * focus - y;
    let fz = dz * focus - z;
    const f = 1 / Math.sqrt(fx * fx + fy * fy + fz * fz);
    fx *= f; fy *= f; fz *= f;
    // The shortest turn from straight ahead. In head space it has no poles to flip at.
    const w = 1 - fz;
    const s = 1 / Math.sqrt(fy * fy + fx * fx + w * w);
    pose[0] = x; pose[1] = y; pose[2] = z;
    pose[3] = fy * s; pose[4] = -fx * s; pose[5] = 0; pose[6] = w * s;
    this.#writePoses(input, at, hand, this.#q);
  }

  // Takes `pose` as the aim in the space of `q` at the head. Its quaternion never has a z part.
  #writePoses(input, at, hand, q) {
    const x = pose[0]; const y = pose[1]; const z = pose[2];
    const lx = pose[3]; const ly = pose[4]; const lw = pose[6];
    const head = this.#head;
    const qx = q[0]; const qy = q[1]; const qz = q[2]; const qw = q[3];
    let tx = 2 * (qy * z - qz * y);
    let ty = 2 * (qz * x - qx * z);
    let tz = 2 * (qx * y - qy * x);
    const px = head[0] + x + qw * tx + qy * tz - qz * ty;
    const py = head[1] + y + qw * ty + qz * tx - qx * tz;
    const pz = head[2] + z + qw * tz + qx * ty - qy * tx;
    const ax = qw * lx + qx * lw - qz * ly;
    const ay = qw * ly + qy * lw + qz * lx;
    const az = qz * lw + qx * ly - qy * lx;
    const aw = qw * lw - qx * lx - qy * ly;

    const a = at + abi.HAND_AIM;
    input[a] = px; input[a + 1] = py; input[a + 2] = pz;
    input[a + 3] = ax; input[a + 4] = ay; input[a + 5] = az; input[a + 6] = aw;

    tx = 2 * (ay * GRIP_BACK + az * GRIP_DOWN);
    ty = 2 * -ax * GRIP_BACK;
    tz = 2 * -ax * GRIP_DOWN;
    const gx = px + aw * tx + ay * tz - az * ty;
    const gy = py - GRIP_DOWN + aw * ty + az * tx - ax * tz;
    const gz = pz + GRIP_BACK + aw * tz + ax * ty - ay * tx;
    const g = at + abi.HAND_GRIP;
    input[g] = gx; input[g + 1] = gy; input[g + 2] = gz;
    input[g + 3] = ax * GRIP_COS + aw * GRIP_SIN;
    input[g + 4] = ay * GRIP_COS + az * GRIP_SIN;
    input[g + 5] = az * GRIP_COS - ay * GRIP_SIN;
    input[g + 6] = aw * GRIP_COS - ax * GRIP_SIN;

    pose[0] = gx; pose[1] = gy; pose[2] = gz;
    pose[3] = ax; pose[4] = ay; pose[5] = az; pose[6] = aw;
    this.#writeVelocity(input, at, hand);
  }

  #writeVelocity(input, at, hand) {
    const x = pose[0]; const y = pose[1]; const z = pose[2];
    const qx = pose[3]; const qy = pose[4]; const qz = pose[5]; const qw = pose[6];
    const { samples } = hand;
    const now = this.#clock;
    let from = -1;
    for (let back = 1; back <= hand.count; back++) {
      const i = ((hand.next - back + HISTORY) % HISTORY) * SAMPLE;
      if (from >= 0 && now - samples[i] > VELOCITY_WINDOW) break;
      from = i;
    }
    let lx = 0; let ly = 0; let lz = 0;
    let wx = 0; let wy = 0; let wz = 0;
    const span = from >= 0 ? now - samples[from] : 0;
    if (span > 0) {
      lx = (x - samples[from + 1]) / span;
      ly = (y - samples[from + 2]) / span;
      lz = (z - samples[from + 3]) / span;
      const ox = -samples[from + 4]; const oy = -samples[from + 5]; const oz = -samples[from + 6];
      const ow = samples[from + 7];
      const dw = qw * ow - qx * ox - qy * oy - qz * oz;
      const dx = qw * ox + qx * ow + qy * oz - qz * oy;
      const dy = qw * oy - qx * oz + qy * ow + qz * ox;
      const dz = qw * oz + qx * oy - qy * ox + qz * ow;
      const sin = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (sin > 1e-9) {
        const rate = (2 * Math.atan2(sin, Math.abs(dw)) * (dw < 0 ? -1 : 1)) / (sin * span);
        wx = dx * rate; wy = dy * rate; wz = dz * rate;
      }
    }
    const l = at + abi.HAND_LINEAR_VEL;
    input[l] = lx; input[l + 1] = ly; input[l + 2] = lz;
    const a = at + abi.HAND_ANGULAR_VEL;
    input[a] = wx; input[a + 1] = wy; input[a + 2] = wz;

    const i = hand.next * SAMPLE;
    samples[i] = now;
    samples[i + 1] = x; samples[i + 2] = y; samples[i + 3] = z;
    samples[i + 4] = qx; samples[i + 5] = qy; samples[i + 6] = qz; samples[i + 7] = qw;
    hand.next = (hand.next + 1) % HISTORY;
    if (hand.count < HISTORY) hand.count++;
  }
}

/**
 * Emulates a head and two controllers on a flat page.
 *
 * Options, all but the first two also settable later as fields: `position` and `lookAt` ([x, y, z]
 * start pose), `distance`, `reach`, `speed`, `fov`, `limits`, `move`, `twoHands`.
 */
export function createFlatControls(canvas, options = {}) {
  return new FlatControls(canvas, options);
}
