// AttaCut's timeline, drawn on a canvas. Sizes, colors, timings and editing rules match the app's Timeline.css and model.ts.
// Positions run from 0 to 1 over the length of the video.

const clipHeight = 36;
const clipRadius = 12;
const clipColorCount = 5;
const handleWidth = { rest: 11, open: 17 };
const leavingTime = 0.24;
const layerMargin = 20;
const waveformBuckets = 640;

const clipShades = {
  body: "0.36 calc(c * 0.42) h",
  bodyHover: "0.4 calc(c * 0.46) h",
  bodySelected: "0.46 calc(c * 0.55) h",
  handle: "calc(l - 0.06) calc(c * 0.9) h",
  handleSelected: "l c h",
  handleHeld: "calc(l + 0.16) calc(c * 0.3) h",
  wave: "calc(l - 0.02) calc(c * 0.9) h",
  waveSelected: "calc(l + 0.03) calc(c * 0.9) h",
  base: "l c h",
};

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const lerp = (from, to, amount) => from + (to - from) * amount;
const withAlpha = (color, alpha) => color.replace(")", ` / ${alpha})`);

function mix(from, to, amount) {
  if (amount <= 0) return from;
  if (amount >= 1) return to;
  return `color-mix(in oklab, ${from}, ${to} ${(amount * 100).toFixed(1)}%)`;
}

// The same as cubic-bezier() in CSS.
function cubicBezier(x1, y1, x2, y2) {
  const at = (t, a, b) => 3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  return (progress) => {
    if (progress <= 0) return 0;
    if (progress >= 1) return 1;
    let low = 0;
    let high = 1;
    for (let step = 0; step < 12; step++) {
      const middle = (low + high) / 2;
      if (at(middle, x1, x2) < progress) low = middle;
      else high = middle;
    }
    return at(low, y1, y2);
  };
}

const ease = {
  fade: cubicBezier(0, 0, 0.58, 1),
  out: cubicBezier(0.2, 0.9, 0.3, 1),
  spring: cubicBezier(0.34, 1.45, 0.5, 1),
  close: cubicBezier(0.3, 0.5, 0.3, 1),
  leave: cubicBezier(0.2, 0.6, 0.35, 1),
  glide: (progress) => 1 - (1 - clamp(progress, 0, 1)) ** 3,
};

// Works like a CSS transition: when the target changes, the value moves there from wherever it is.
function transition(clip, name, target, now, seconds, curve) {
  const running = ((clip.transitions ??= {})[name] ??= { from: target, to: target, since: -Infinity, seconds });
  const value = lerp(running.from, running.to, curve((now - running.since) / running.seconds));
  if (target !== running.to) clip.transitions[name] = { from: value, to: target, since: now, seconds };
  return value;
}

function readClipPalette() {
  const probe = document.createElement("i");
  document.body.append(probe);
  const read = (color) => {
    probe.style.color = color;
    return getComputedStyle(probe).color;
  };
  const palette = Array.from({ length: clipColorCount }, (_, index) =>
    Object.fromEntries(Object.entries(clipShades).map(([name, shade]) => [name, read(`oklch(from var(--clip-${index}) ${shade})`)])),
  );
  palette.line = read("var(--line)");
  palette.text = read("var(--text)");
  palette.background = read("var(--background)");
  probe.remove();
  return palette;
}

function squirclePath(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  const corner = (cx, cy, from) => {
    for (let step = 0; step <= 8; step++) {
      const angle = from + (step / 8) * (Math.PI / 2);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      context.lineTo(cx + Math.sign(cos) * Math.sqrt(Math.abs(cos)) * r, cy + Math.sign(sin) * Math.sqrt(Math.abs(sin)) * r);
    }
  };
  context.beginPath();
  corner(x + r, y + r, Math.PI);
  corner(x + width - r, y + r, Math.PI * 1.5);
  corner(x + width - r, y + height - r, 0);
  corner(x + r, y + height - r, Math.PI / 2);
  context.closePath();
}

// The videos have no sound, so each gets its own made-up waveform. Quiet ranges stay close to silent.
function createWaveform(seed, quietRanges) {
  let state = seed * 7919 + 17;
  const random = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  const bumps = Array.from({ length: 48 }, () => ({ at: random(), width: 0.006 + random() * 0.035, level: 0.35 + random() * 0.6 }));
  return Array.from({ length: waveformBuckets }, (_, index) => {
    const position = index / waveformBuckets;
    const loudness = Math.max(...bumps.map(({ at, width, level }) => level * Math.exp(-(((position - at) / width) ** 2))), 0.3);
    const level = quietRanges.some(([start, end]) => position > start && position < end) ? 0.06 : loudness;
    return { up: level * (0.7 + random() * 0.45), down: level * (0.7 + random() * 0.45), core: level * (0.52 + random() * 0.16) };
  });
}

class Timeline {
  constructor({ colorOffset, waveform }) {
    this.colorOffset = colorOffset;
    this.waveform = waveform;
    this.waveformImages = new Map();
    this.layer = document.createElement("canvas");
    this.reset();
  }

  reset() {
    this.clips = [{ start: 0, end: 1, color: 0 }];
    this.removed = [];
    this.playhead = 0;
    this.playheadAlpha = 0;
    this.hovered = null;
    this.held = null;
    this.isTrimming = false;
  }

  clipAt(position) {
    return this.clips.find((clip) => position >= clip.start && (position < clip.end || clip.end === 1));
  }

  // The first unused color that differs from both neighbors.
  nextColor(...neighbors) {
    let color = 0;
    while (this.clips.some((clip) => clip.color === color) || neighbors.some((clip) => clip && clip.color % clipColorCount === color % clipColorCount)) color++;
    return color;
  }

  split(position, now) {
    const clip = this.clipAt(position);
    const index = this.clips.indexOf(clip);
    const right = { start: position, end: clip.end, color: this.nextColor(clip, this.clips[index + 1]), startSplitAt: now, endSplitAt: clip.endSplitAt, flashedAt: now };
    clip.end = position;
    clip.endSplitAt = clip.flashedAt = now;
    this.clips.splice(index + 1, 0, right);
  }

  remove(clip, now) {
    this.removed.push({ ...clip, transitions: {}, isSelected: true, removedAt: now });
    this.clips = this.clips.filter((other) => other !== clip);
  }

  // What auto detect does with silence: a single edit that takes several parts out of a clip.
  removeRanges(ranges, now) {
    const { color } = this.clips[0];
    for (const [start, end] of ranges) {
      if (start > 0) this.split(start, now);
      if (end < 1) this.split(end, now);
      const removed = this.clipAt((start + end) / 2);
      this.removed.push({ start, end, color, removedAt: now });
      this.clips = this.clips.filter((clip) => clip !== removed);
    }
    this.clips.forEach((clip, index) => (clip.color = index));
  }

  trim(side, position, now) {
    const clip = this.clipAt(position);
    clip.glide = { side, from: clip[side], since: now };
    clip[side] = position;
  }

  waveformImage(width, scale, color, shade) {
    const key = `${color} ${shade} ${width} ${scale}`;
    if (!this.waveformImages.has(key)) {
      const image = document.createElement("canvas");
      image.width = Math.ceil(width * scale);
      image.height = clipHeight * scale;
      const context = image.getContext("2d");
      const middle = image.height / 2;
      const fill = palette()[color][shade];
      const fade = context.createLinearGradient(0, 0, 0, image.height);
      fade.addColorStop(0, withAlpha(fill, 0.43));
      fade.addColorStop(0.5, fill);
      fade.addColorStop(1, withAlpha(fill, 0.43));
      const peaks = new Path2D();
      const core = new Path2D();
      for (let column = 0; column < image.width; column++) {
        const bucket = this.waveform[Math.floor((column / image.width) * waveformBuckets)];
        const top = Math.min(bucket.up, 1) * middle;
        const bottom = Math.min(bucket.down, 1) * middle;
        peaks.rect(column, middle - top, 1, top + bottom);
        core.rect(column, middle - bucket.core * middle, 1, bucket.core * middle * 2);
      }
      context.fillStyle = fade;
      context.globalAlpha = 0.55 * 0.55;
      context.fill(peaks);
      context.fillStyle = fill;
      context.globalAlpha = 0.55;
      context.fill(core);
      this.waveformImages.set(key, image);
    }
    return this.waveformImages.get(key);
  }

  draw(context, width, scale, now, { showPlayhead }) {
    context.fillStyle = palette().line;
    context.fillRect(0, clipHeight / 2 - 1, width, 3);

    this.removed = this.removed.filter((clip) => now - clip.removedAt < leavingTime);
    for (const clip of this.removed) this.drawLeavingClip(context, clip, width, scale, now);

    const selected = showPlayhead && (this.held ?? this.clipAt(this.playhead));
    for (const clip of this.clips) this.drawClip(context, clip, width, scale, now, clip === selected);
    if (showPlayhead) this.drawPlayhead(context, this.playhead * width);
  }

  // Drawn on its own layer first, so the clip shrinks and fades as one picture.
  drawLeavingClip(context, clip, trackWidth, scale, now) {
    const left = clip.start * trackWidth;
    const width = (clip.end - clip.start) * trackWidth;
    const { layer } = this;
    layer.width = Math.ceil((width + layerMargin * 2) * scale);
    layer.height = (clipHeight + layerMargin * 2) * scale;
    const layerContext = layer.getContext("2d");
    layerContext.setTransform(scale, 0, 0, scale, (layerMargin - left) * scale, layerMargin * scale);
    this.drawClip(layerContext, clip, trackWidth, scale, now, clip.isSelected);

    const progress = ease.leave((now - clip.removedAt) / leavingTime);
    context.save();
    context.globalAlpha = 1 - progress;
    context.translate(left + width / 2, clipHeight / 2);
    context.scale(lerp(1, 0.96, progress), lerp(1, 0.8, progress));
    context.drawImage(layer, -width / 2 - layerMargin, -clipHeight / 2 - layerMargin, layer.width / scale, layer.height / scale);
    context.restore();
  }

  drawClip(context, clip, trackWidth, scale, now, isSelected) {
    const color = (clip.color + this.colorOffset) % clipColorCount;
    const shades = palette()[color];
    const edge = (side) => {
      if (clip.glide?.side !== side) return clip[side];
      return lerp(clip.glide.from, clip[side], ease.glide((now - clip.glide.since) / 0.17));
    };
    const left = edge("start") * trackWidth;
    const width = edge("end") * trackWidth - left - 1;
    if (width < 1) return;

    const isHovered = this.hovered?.clip === clip;
    const hovered = transition(clip, "hovered", isHovered ? 1 : 0, now, isHovered ? 0.06 : 0.16, ease.fade);
    const selected = transition(clip, "selected", isSelected ? 1 : 0, now, 0.16, ease.fade);
    const lifted = transition(clip, "lifted", this.held === clip && this.isTrimming ? 1 : 0, now, 0.18, ease.out);
    const flash = 0.35 * (1 - ease.fade((now - (clip.flashedAt ?? -Infinity)) / 0.45));
    const surface = mix(mix(shades.body, shades.bodyHover, hovered), shades.bodySelected, selected);
    const body = mix(surface, shades.base, flash);
    const handle = mix(shades.handle, shades.handleSelected, selected);

    context.save();
    this.drawShadow(context, left, width, scale, body, { y: lerp(2, 7, lifted), blur: lerp(4, 12, lifted), inset: lerp(1, 3, lifted), alpha: lerp(0.67, 0.87, lifted) });
    if (lifted > 0) this.drawShadow(context, left, width, scale, body, { y: 2 * lifted, blur: 4 * lifted, inset: lifted, alpha: 0.53 * lifted });
    squirclePath(context, left, 0, width, clipHeight, clipRadius);
    context.fillStyle = body;
    context.fill();
    context.clip();

    for (const [shade, alpha] of [["wave", 1 - selected], ["waveSelected", selected]]) {
      if (alpha <= 0) continue;
      const image = this.waveformImage(trackWidth, scale, color, shade);
      context.globalAlpha = alpha;
      context.drawImage(image, left * scale, 0, width * scale, image.height, left, 0, width, clipHeight);
    }

    context.fillStyle = handle;
    context.globalAlpha = lerp(0.22, 0.55, selected);
    context.fillRect(left, 0, width, 2);
    context.fillRect(left, clipHeight - 2, width, 2);
    context.globalAlpha = 1;

    this.drawHandle(context, clip, "start", { left, width, handle, held: shades.handleHeld, now });
    this.drawHandle(context, clip, "end", { left, width, handle, held: shades.handleHeld, now });
    context.restore();
  }

  drawShadow(context, left, width, scale, color, { y, blur, inset, alpha }) {
    context.save();
    context.shadowColor = `rgb(0 0 0 / ${alpha})`;
    context.shadowBlur = blur * scale;
    context.shadowOffsetY = y * scale;
    context.fillStyle = color;
    squirclePath(context, left + inset, inset, Math.max(width - inset * 2, 0), clipHeight - inset * 2, clipRadius - inset);
    context.fill();
    context.restore();
  }

  drawHandle(context, clip, side, { left, width, handle, held, now }) {
    const target = this.hovered?.clip === clip && this.hovered.side === side ? 1 : 0;
    const opened = transition(clip, `${side}Opened`, target, now, 0.17, ease.out);
    const lit = transition(clip, `${side}Lit`, target, now, 0.16, ease.fade);
    const stretched = transition(clip, `${side}Stretched`, target, now, 0.22, ease.spring);
    // The two handles of a fresh cut appear open and close from there.
    const fresh = 1 - ease.close((now - (clip[`${side}SplitAt`] ?? -Infinity)) / 0.45);

    // In a narrow clip the middle closes gradually, until the two handles meet at 10px.
    const middle = clamp((width - 9) / 6, 0, 1);
    const reach = lerp(lerp(handleWidth.rest, handleWidth.open, opened), handleWidth.open, fresh);
    const size = Math.min(reach, width / (2 + middle));
    const x = side === "start" ? left : left + width - size;
    const radius = 3 * middle;

    context.beginPath();
    context.roundRect(x, 0, size, clipHeight, side === "start" ? [0, radius, radius, 0] : [radius, 0, 0, radius]);
    context.fillStyle = mix(mix(handle, held, lit), mix(handle, held, 0.45), fresh);
    context.fill();

    if (width < 39) return;
    const height = 14 * lerp(lerp(1, 1.45, stretched), 1.45, fresh);
    context.beginPath();
    context.roundRect(x + size / 2 - 1, (clipHeight - height) / 2, 2, height, 1);
    context.fillStyle = `rgb(20 23 27 / ${lerp(lerp(0.65, 1, opened), 1, fresh)})`;
    context.fill();
  }

  drawPlayhead(context, x) {
    context.save();
    context.translate(x, -12);
    context.globalAlpha = this.playheadAlpha;
    context.fillStyle = palette().background;
    context.fillRect(-3, 7, 6, 48);
    context.fillStyle = palette().text;
    context.fillRect(-1, 9, 2, 44);
    context.beginPath();
    context.roundRect(-5, 0, 10, 7, [2, 2, 0, 0]);
    context.moveTo(-5, 7);
    context.lineTo(5, 7);
    context.lineTo(0, 11);
    context.closePath();
    context.fill();
    context.restore();
  }
}

let cachedPalette;
function palette() {
  return (cachedPalette ??= readClipPalette());
}
