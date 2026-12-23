// A row of videos drifts past on a curve. Each one gets edited in its own way when it reaches the same spot on screen.

const driftSpeed = 40;
const introLength = 2.4;
const startInterval = 0.2;
const videoGap = 24;
const videoRadius = 16;
const trackTop = 20;
const trackSpace = 80;
const bendWidth = 8;
const playheadFade = 0.25;

// Edits are generators: they yield seconds to wait, or a function that returns true once the next step can go.
const reelVideos = [
  {
    file: "silksong",
    ratio: 16 / 9,
    colorOffset: 0,
    *edit(card) {
      yield* card.drag(0, "start", 0.76, 1.5);
      yield 0.3;
      yield* card.drag(0, "end", 0.95, 0.6);
    },
  },
  {
    file: "roblox",
    ratio: 9 / 16,
    colorOffset: 1,
    *edit(card) {
      yield* card.seek(0.1);
      yield* card.playTo(0.2);
      card.trim("start", 0.2);
      yield* card.playTo(0.85);
      card.trim("end", 0.85);
    },
  },
  {
    file: "teardown",
    ratio: 16 / 9,
    colorOffset: 2,
    *edit(card) {
      yield* card.seek(0.26);
      yield* card.playTo(0.34);
      card.split(0.34);
      yield* card.playTo(0.58);
      card.split(0.58);
      yield 0.4;
      yield* card.seek(0.4);
      card.remove(1);
      yield 0.5;
      yield* card.drag(0, "start", 0.08, 0.6);
      yield 0.2;
      yield* card.drag(1, "end", 0.8, 0.7);
    },
  },
  {
    file: "bopl-battle",
    ratio: 1,
    colorOffset: 0,
    *edit(card) {
      yield* card.seek(0.42);
      yield* card.playTo(0.5);
      card.split(0.5);
      yield 0.5;
      yield* card.drag(0, "end", 0.38, 0.6);
      yield 0.2;
      yield* card.drag(1, "start", 0.62, 0.6);
    },
  },
  {
    file: "lethal-company",
    ratio: 16 / 9,
    colorOffset: 2,
    quiet: [[0, 0.04], [0.15, 0.22], [0.32, 0.4], [0.55, 0.63], [0.74, 0.82], [0.95, 1]],
    *edit(card) {
      yield 1;
      card.removeQuiet();
    },
  },
  {
    file: "minecraft",
    ratio: 9 / 16,
    colorOffset: 3,
    *edit(card) {
      yield* card.seek(0.52);
      yield* card.playTo(0.66);
      card.split(0.66);
      yield 0.5;
      card.remove(1);
    },
  },
  {
    file: "haste",
    ratio: 21 / 9,
    colorOffset: 0,
    *edit(card) {
      yield* card.drag(0, "end", 0.93, 0.6);
      yield 0.3;
      yield* card.drag(0, "start", 0.06, 0.6);
    },
  },
  {
    file: "satisfactory",
    ratio: 4 / 3,
    colorOffset: 3,
    *edit(card) {
      yield 0.6;
      card.split(0.1, 0.36, 0.62, 0.92);
      // After each removal the clips behind it move up one place.
      for (const [index, position] of [[0, 0.02], [1, 0.45], [2, 0.93]]) {
        yield 0.5;
        yield* card.seek(position);
        card.remove(index);
      }
    },
  },
];

class ReelCard {
  constructor(reel, { file, ratio, colorOffset, quiet = [], edit }, index) {
    this.ratio = ratio;
    this.quiet = quiet;
    this.edit = edit;
    this.now = 0;
    this.timeline = new Timeline({ colorOffset, waveform: createWaveform(index + 1, quiet) });

    this.glow = new Image();
    this.glow.className = "media-glow";
    this.glow.alt = "";
    this.glow.src = `media/reel/${file}.jpg`;
    this.video = document.createElement("video");
    Object.assign(this.video, { src: `media/reel/${file}.mp4`, muted: true, loop: true, playsInline: true, preload: "none" });
    reel.append(this.glow, this.video);
  }

  start() {
    this.steps = this.edit(this);
    this.waitingFor = 0;
  }

  // Skips to the result, for videos that are already past the editing spot.
  finish() {
    if (this.steps) return;
    // Dated back, so none of the edit's animations are still running.
    this.now = -10;
    this.start();
    while (!this.steps.next().done);
    this.waitingFor = null;
    this.scrubbedTo = null;
  }

  reset() {
    this.steps = null;
    this.scrubbedTo = null;
    this.timeline.reset();
  }

  setShown(shown) {
    if (shown === this.shown) return;
    this.shown = shown;
    this.glow.style.visibility = shown ? "visible" : "hidden";
    if (shown) this.play();
    else this.video.pause();
  }

  play() {
    if (this.canPlay) this.video.play().catch(() => {});
  }

  update(now) {
    const { video, timeline } = this;
    const elapsed = now - this.now;
    this.now = now;
    if (this.scrubbedTo !== null && !timeline.held && !video.seeking && video.readyState >= 2) this.scrubbedTo = null;
    timeline.playhead = this.scrubbedTo ?? (video.duration ? video.currentTime / video.duration : 0);
    this.fadePlayhead(elapsed);

    while (this.steps && this.waitingFor !== null) {
      this.waitStart ??= now;
      const ready = typeof this.waitingFor === "function" ? this.waitingFor() : now - this.waitStart >= this.waitingFor;
      if (!ready) return;
      this.waitStart = null;
      const step = this.steps.next();
      this.waitingFor = step.done ? null : step.value;
    }
  }

  // Fades out before the video loops and back in after, and steps aside while a handle is dragged.
  fadePlayhead(elapsed) {
    const { video, timeline } = this;
    const isEnding = this.scrubbedTo === null && !(video.duration - video.currentTime > playheadFade);
    const isWaiting = video.readyState < 2 || (video.paused && !timeline.held);
    const target = timeline.isTrimming ? 0.25 : isEnding || isWaiting ? 0 : 1;
    const step = elapsed / (timeline.held ? 0.1 : playheadFade);
    timeline.playheadAlpha += clamp(target - timeline.playheadAlpha, -step, step);
  }

  scrub(position) {
    this.scrubbedTo = this.timeline.playhead = position;
    if (this.video.duration && !this.video.seeking) this.video.currentTime = position * this.video.duration;
  }

  *seek(position) {
    this.scrub(position);
    yield 0.35;
  }

  *playTo(position) {
    const deadline = this.now + 6;
    yield () => (this.timeline.playhead >= position && this.scrubbedTo === null) || this.now > deadline;
    this.timeline.playhead = position;
  }

  *drag(index, side, to, seconds) {
    const clip = this.timeline.clips[index];
    const from = clip[side];
    this.timeline.hovered = { clip, side };
    yield 0.3;
    this.video.pause();
    this.scrub(from);
    this.timeline.held = clip;
    yield 0.15;
    this.timeline.isTrimming = true;
    const began = this.now;
    yield () => {
      const progress = clamp((this.now - began) / seconds, 0, 1);
      clip[side] = from + (to - from) * (progress * progress * (3 - 2 * progress));
      this.scrub(clip[side]);
      return progress === 1;
    };
    clip[side] = to;
    yield 0.1;
    this.timeline.held = null;
    this.timeline.isTrimming = false;
    if (this.shown) this.play();
    yield 0.2;
    this.timeline.hovered = null;
  }

  split(...positions) {
    for (const position of positions) this.timeline.split(position, this.now);
  }

  trim(side, position) {
    this.timeline.trim(side, position, this.now);
  }

  remove(index) {
    this.timeline.remove(this.timeline.clips[index], this.now);
  }

  removeQuiet() {
    this.timeline.removeRanges(this.quiet, this.now);
  }

  draw(context, height, scale, now, options) {
    const image = this.video.readyState >= 2 ? this.video : this.glow;
    context.save();
    squirclePath(context, 0, 0, this.width, height, videoRadius);
    context.fillStyle = "#080808";
    context.fill();
    context.clip();
    if (image === this.video || this.glow.naturalWidth) context.drawImage(image, 0, 0, this.width, height);
    context.restore();
    squirclePath(context, 0.5, 0.5, this.width - 1, height - 1, videoRadius);
    context.strokeStyle = "#ffffff14";
    context.stroke();

    context.save();
    context.translate(0, height + trackTop);
    this.timeline.draw(context, this.width, scale, now, options);
    context.restore();
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const reel = document.getElementById("reel");
  if (!reel) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const cards = reelVideos.map((video, index) => new ReelCard(reel, video, index));
  const canvas = document.createElement("canvas");
  reel.append(canvas);
  const context = canvas.getContext("2d");
  const row = document.createElement("canvas");
  const rowContext = row.getContext("2d");

  let scale = 1;
  let width = 0;
  let videoHeight = 0;
  let rowWidth = 0;
  let rowLength = 0;
  let radius = 0;
  let lift = 0;
  let editingSpot = 0;
  let start = 0;
  let drifted = 0;
  let now = 0;
  let visible = true;

  // The row wraps around a cylinder seen from slightly above, without perspective: the sides turn away and rise.
  const angleAt = (x) => Math.asin(clamp(x / radius, -1, 1));
  const riseAt = (angle) => (lift * (1 - Math.cos(angle))) / (1 - Math.cos(angleAt(width / 2)));

  const measure = () => {
    scale = Math.min(window.devicePixelRatio || 1, 2);
    width = reel.clientWidth;
    videoHeight = reel.clientHeight - trackSpace;
    radius = width * 0.66;
    lift = Math.max(width * 0.04, 20);
    rowWidth = Math.ceil(angleAt(width / 2) * radius * 2);

    let left = 0;
    for (const card of cards) {
      card.left = left;
      card.width = Math.round(videoHeight * card.ratio);
      card.timeline.waveformImages.clear();
      card.glow.style.width = `${card.width}px`;
      left += card.width + videoGap;
    }
    rowLength = left;
    editingSpot = rowWidth / 2 + width * 0.2;
    // Opens with the third video about to reach the editing spot.
    start = cards[2].left + cards[2].width / 2 - editingSpot - driftSpeed * (introLength + 1);

    canvas.style.top = `${-lift}px`;
    canvas.style.height = `${lift + videoHeight + trackSpace}px`;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round((lift + videoHeight + trackSpace) * scale);
    row.width = Math.round(rowWidth * scale);
    row.height = Math.round((videoHeight + trackSpace) * scale);
    render();
  };

  // Browsers freeze for a second or more when several videos start at once, so they start one by one after the intro.
  let nextStart = introLength;
  const startVideos = () => {
    if (now < nextStart) return;
    const distance = (card) => Math.abs(card.screenLeft + card.width / 2 - editingSpot);
    const waiting = cards.filter((card) => card.shown && !card.canPlay).sort((a, b) => distance(a) - distance(b));
    if (!waiting.length) return;
    waiting[0].canPlay = true;
    waiting[0].play();
    nextStart = now + startInterval;
  };

  const render = () => {
    rowContext.setTransform(scale, 0, 0, scale, 0, 0);
    rowContext.clearRect(0, 0, rowWidth, videoHeight + trackSpace);
    rowContext.imageSmoothingQuality = "high";

    for (const card of cards) {
      const margin = card.width + videoGap;
      const left = ((((card.left - start - drifted + margin) % rowLength) + rowLength) % rowLength) - margin;
      card.screenLeft = left;
      const onScreen = left < rowWidth && left > -card.width;
      card.setShown(visible && onScreen);

      const reachedSpot = left + card.width / 2 < editingSpot;
      if (!onScreen) {
        if (card.steps) card.reset();
        continue;
      }
      if (reducedMotion || (reachedSpot && !card.steps && now === 0)) card.finish();
      else if (reachedSpot && !card.steps) card.start();
      if (!reducedMotion) card.update(now);

      rowContext.save();
      rowContext.translate(left, 0);
      card.draw(rowContext, videoHeight, scale, now, { showPlayhead: !reducedMotion });
      rowContext.restore();

      const angle = clamp((left + card.width / 2 - rowWidth / 2) / radius, -1.2, 1.2);
      card.glow.style.transform = `translate(${width / 2 + Math.sin(angle) * radius - card.width / 2}px, ${-riseAt(angle)}px)`;
    }

    bend();
  };

  // Copies the flat row over in narrow slanted slices. Neighboring slices share their corners, so the curve has no steps.
  const bend = () => {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    for (let x = 0; x < canvas.width; x += bendWidth) {
      const from = angleAt(x / scale - width / 2);
      const to = angleAt((x + bendWidth) / scale - width / 2);
      const top = (lift - riseAt(from)) * scale;
      const slope = ((lift - riseAt(to)) * scale - top) / bendWidth;
      context.setTransform(1, slope, 0, 1, x, top);
      const source = (from * radius + rowWidth / 2) * scale;
      context.drawImage(row, source, 0, (to - from) * radius * scale, row.height, 0, 0, bendWidth, row.height);
    }
  };

  new ResizeObserver(measure).observe(reel);
  measure();
  if (reducedMotion) {
    cards.forEach((card) => card.glow.addEventListener("load", render));
    document.fonts.ready.then(render);
    return;
  }

  let previous = performance.now();
  const tick = (time) => {
    requestAnimationFrame(tick);
    if (visible) {
      const elapsed = Math.min(time - previous, 100) / 1000;
      now += elapsed;
      drifted += elapsed * driftSpeed;
      render();
      startVideos();
    }
    previous = time;
  };
  requestAnimationFrame(tick);

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (!visible) cards.forEach((card) => card.setShown(false));
  }).observe(reel);
});
