(() => {
  'use strict';

  // 08:00 in Barcelona on 29 December is 07:00 UTC, wherever the viewer is.
  const departure = Date.parse('2026-12-29T08:00:00+01:00');
  const timer = document.getElementById('countdown');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const canAnimate = typeof timer.animate === 'function';
  const units = [['dia', 'dies'], ['hora', 'hores'], ['minut', 'minuts'], ['segon', 'segons']];

  // Futura Medium from the original countdown. Ink midpoint and path, in 1/1000 em.
  const glyphs = {
    '0': [308.59, 'M42.48 -381.84Q42.48 -562.01 126.46 -669.43Q201.66 -766.6 308.59 -766.6Q415.53 -766.6 490.72 -669.43Q574.71 -562.01 574.71 -376.95Q574.71 -192.38 490.72 -84.96Q415.53 12.21 309.08 12.21Q202.64 12.21 126.46 -84.96Q42.48 -192.38 42.48 -381.84ZM154.3 -381.35Q154.3 -255.86 197.75 -172.85Q241.21 -91.31 308.59 -91.31Q375.49 -91.31 419.43 -172.85Q463.38 -253.91 463.38 -377.44Q463.38 -500.98 419.43 -582.52Q375.49 -663.57 308.59 -663.57Q242.19 -663.57 198.24 -582.52Q154.3 -501.95 154.3 -381.35Z'],
    '1': [262.7, 'M271 -647.46L140.63 -647.46L203.13 -753.91L384.77 -753.91L384.77 0L271 0Z'],
    '2': [278.08, 'M250.49 -106.93L531.25 -106.93L531.25 0L24.9 0L286.62 -316.89Q325.2 -364.26 351.32 -398.93Q377.44 -433.59 391.11 -457.03Q418.95 -502.93 418.95 -539.55Q418.95 -592.29 381.84 -627.93Q344.73 -663.57 290.04 -663.57Q175.78 -663.57 159.18 -528.32L45.9 -528.32Q73.24 -766.6 286.62 -766.6Q389.65 -766.6 459.47 -701.17Q529.79 -635.74 529.79 -539.06Q529.79 -477.54 497.07 -418.46Q480.47 -387.7 448.49 -345.46Q416.5 -303.22 367.68 -245.61Z'],
    '3': [282.71, 'M258.79 -350.1L258.79 -447.27Q331.05 -447.27 355.96 -463.38Q400.39 -491.7 400.39 -554.2Q400.39 -602.54 368.16 -632.81Q336.43 -663.57 285.64 -663.57Q238.28 -663.57 212.4 -640.63Q187.5 -617.19 175.29 -561.52L62.01 -561.52Q79.59 -667.97 134.28 -717.53Q188.96 -767.09 287.11 -767.09Q386.23 -767.09 448.73 -708.5Q511.23 -650.39 511.23 -558.59Q511.23 -455.08 429.2 -397.46Q522.95 -342.29 522.95 -218.26Q522.95 -116.7 454.59 -52.25Q386.23 12.21 279.3 12.21Q143.07 12.21 77.15 -87.89Q49.8 -129.88 42.48 -204.1L152.34 -204.1Q161.13 -149.41 195.07 -120.36Q229 -91.31 283.69 -91.31Q338.87 -91.31 375 -127.93Q411.13 -165.53 411.13 -223.14Q411.13 -299.32 356.93 -331.54Q325.2 -350.1 258.79 -350.1Z'],
    '4': [291.26, 'M493.16 -210.45L573.24 -210.45L573.24 -106.93L493.16 -106.93L493.16 0L379.39 0L379.39 -106.93L9.28 -106.93L493.16 -810.06ZM379.39 -210.45L379.39 -462.89L205.57 -210.45Z'],
    '5': [278.08, 'M525.88 -647.46L293.46 -647.46L256.35 -522.46Q264.65 -523.44 272.22 -523.93Q279.79 -524.41 286.13 -524.41Q396 -524.41 466.31 -450.2Q537.11 -376.46 537.11 -261.23Q537.11 -142.09 457.03 -64.94Q376.95 12.21 255.37 12.21Q105.47 12.21 19.04 -128.42L104.98 -201.17Q140.63 -140.63 176.76 -115.72Q212.89 -91.31 265.14 -91.31Q333.5 -91.31 379.88 -139.16Q426.27 -188.48 426.27 -258.79Q426.27 -331.05 380.37 -376.95Q334.47 -424.32 265.63 -424.32Q188.96 -424.32 133.3 -357.42L95.7 -357.42L214.36 -753.91L525.88 -753.91Z'],
    '6': [308.59, 'M392.58 -780.27L476.07 -717.77L295.9 -472.66Q310.55 -474.61 320.8 -475.59Q331.05 -476.56 336.91 -476.56Q428.71 -476.56 495.61 -406.25Q562.01 -336.91 562.01 -239.26Q562.01 -135.74 487.79 -61.52Q414.06 12.21 310.55 12.21Q208.01 12.21 130.86 -60.55Q55.18 -133.3 55.18 -232.91Q55.18 -322.27 128.91 -422.36ZM451.17 -231.93Q451.17 -291.99 409.67 -333.5Q367.68 -375.49 308.59 -375.49Q249.02 -375.49 207.52 -333.98Q166.02 -292.48 166.02 -233.4Q166.02 -174.32 207.52 -132.81Q249.02 -91.31 309.08 -91.31Q367.68 -91.31 409.18 -132.81Q451.17 -174.8 451.17 -231.93Z'],
    '7': [330.81, 'M423.83 -647.46L51.76 -647.46L51.76 -753.91L613.77 -753.91L138.18 25.88L47.85 -31.25Z'],
    '8': [308.59, 'M173.83 -392.09Q90.82 -450.68 90.82 -551.76Q90.82 -643.55 153.81 -705.08Q217.29 -766.6 311.52 -766.6Q405.27 -766.6 467.77 -705.08Q530.27 -644.04 530.27 -551.27Q530.27 -454.1 447.75 -392.58Q493.16 -368.16 519.04 -321.29Q545.41 -274.41 545.41 -215.82Q545.41 -115.72 479.98 -51.76Q414.55 12.21 312.5 12.21Q208.01 12.21 140.14 -52.25Q71.78 -116.7 71.78 -214.36Q71.78 -341.31 173.83 -392.09ZM197.75 -552.25Q197.75 -503.91 230.47 -471.19Q263.67 -437.99 310.55 -437.99Q356.93 -437.99 390.14 -471.19Q423.34 -504.39 423.34 -550.78Q423.34 -597.17 390.14 -630.37Q356.93 -663.57 310.55 -663.57Q264.16 -663.57 230.96 -630.37Q197.75 -597.17 197.75 -552.25ZM183.59 -218.26Q183.59 -166.02 219.73 -128.42Q256.35 -91.31 308.59 -91.31Q360.35 -91.31 396.97 -127.93Q433.59 -165.04 433.59 -216.8Q433.59 -269.04 396.97 -305.66Q360.35 -342.29 308.59 -342.29Q257.32 -342.29 220.21 -305.66Q183.59 -269.04 183.59 -218.26Z'],
    '9': [308.59, 'M224.61 25.88L141.11 -36.13L321.29 -281.74Q306.64 -279.79 296.39 -278.81Q286.13 -277.83 279.79 -277.83Q188.48 -277.83 121.58 -347.66Q55.18 -416.99 55.18 -514.65Q55.18 -618.65 128.91 -692.38Q203.13 -766.6 306.64 -766.6Q409.67 -766.6 485.84 -693.36Q562.01 -620.61 562.01 -521.48Q562.01 -433.59 487.79 -331.54ZM166.02 -522.95Q166.02 -461.91 207.52 -420.41Q249.51 -378.42 308.59 -378.42Q367.68 -378.42 409.18 -419.92Q451.17 -461.91 451.17 -521Q451.17 -580.08 409.18 -622.07Q367.68 -663.57 308.11 -663.57Q249.51 -663.57 208.01 -622.07Q166.02 -580.08 166.02 -522.95Z'],
    ':': [154.3, 'M86.43 -54.69Q86.43 -82.03 106.45 -102.05Q126.46 -122.07 154.3 -122.07Q182.13 -122.07 202.15 -102.05Q222.17 -82.03 222.17 -54.2Q222.17 -25.88 202.15 -5.86Q182.62 13.67 154.3 13.67Q125.49 13.67 105.96 -5.86Q86.43 -25.39 86.43 -54.69ZM86.43 -421.88Q86.43 -448.73 106.45 -468.75Q126.46 -488.77 154.3 -488.77Q182.13 -488.77 202.15 -468.75Q222.17 -448.73 222.17 -420.9Q222.17 -392.58 202.15 -372.56Q182.62 -353.03 154.3 -353.03Q125.98 -353.03 105.96 -373.05Q86.43 -392.58 86.43 -421.88Z'],
  };

  // Exact free response of m*x'' + c*x' + k*x = 0, starting at rest one
  // travel distance away from the baseline. Sample by time, not frame count.
  const mass = 1, stiffness = 260, damping = 23.8;
  const decay = damping / (2 * mass);
  const frequency = Math.sqrt(stiffness / mass - decay * decay);
  const duration = 560, stagger = 60;
  const travel = 75; // percent of an em, with a rebound of less than 0.4 px at 16 px
  function displacement(ms) {
    if (ms >= duration) return 0;
    const t = ms / 1000;
    return Math.exp(-decay * t) * (Math.cos(frequency * t) +
      decay / frequency * Math.sin(frequency * t));
  }

  function setGlyph(svg, char) {
    const [center, outline] = glyphs[char];
    const path = svg.firstElementChild;
    path.setAttribute('transform', 'translate(' + -center + ' 0)');
    path.setAttribute('d', outline);
  }

  function layer() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '-500 -870 1000 1000');
    svg.setAttribute('aria-hidden', 'true');
    svg.append(document.createElementNS(ns, 'path'));
    return svg;
  }

  // Tie the end of the fade to the first tick. The seconds digit comes
  // into focus last, whatever fraction of a second the page opened on.
  const minIntro = 1500;
  function reveal(slot, untilTick, lastDigit) {
    const blur = 1.1 + Math.random() * 1.5;
    const delay = 30 + Math.random() * 400;
    const finish = untilTick - 80 - (lastDigit ? 0 : 40 + Math.random() * 220);
    slot.animate([
      {opacity: 0, filter: 'blur(' + blur + 'px)'},
      {opacity: 1, filter: 'blur(0px)'}
    ], {
      delay, duration: finish - delay,
      easing: 'cubic-bezier(.36,.04,.62,.86)', fill: 'backwards'
    });
  }

  // Both layers share one fixed origin. Keep the SVGs mounted and draw the
  // next outline only on the hidden one. Colons never need a second layer.
  function makeSlot(char) {
    const slot = document.createElement('span');
    const front = layer();
    const back = char === ':' ? null : layer();
    setGlyph(front, char);
    slot.append(front);
    front.style.opacity = '1';
    if (back) {
      back.style.opacity = '0';
      slot.append(back);
    } else slot.className = 'colon';
    timer.append(slot);
    return {slot, front, back, char};
  }

  function paint(svg, y, visibility) {
    svg.style.transform = 'translate3d(0, ' + y + '%, 0)';
    svg.style.filter = visibility === 1 ? 'none' : 'blur(' + 3.2 * (1 - visibility) ** 1.4 + 'px)';
    svg.style.opacity = String(visibility);
  }

  let slots = [], moving = [], frame = 0, wake, last = null;
  function settle(cell) {
    paint(cell.front, 0, 1);
    cell.back.style.opacity = '0';
    cell.back.style.filter = 'none';
  }

  function stopRolling() {
    cancelAnimationFrame(frame);
    for (const cell of moving) settle(cell);
    moving.length = 0;
  }

  function draw(now) {
    for (let i = moving.length - 1; i >= 0; i--) {
      const cell = moving[i];
      const age = now - cell.start;
      if (age < 0) continue;
      if (age >= duration) {
        settle(cell);
        moving.splice(i, 1);
        continue;
      }
      const d = displacement(age);
      // Crossfade once, through the first pass. The rebound stays sharp.
      const t = Math.min(1, age / 190);
      const mix = t * t * (3 - 2 * t);
      if (t < 1) paint(cell.back, (d - 1) * travel, 1 - mix);
      else cell.back.style.opacity = '0';
      paint(cell.front, d * travel, mix);
    }
    if (moving.length) frame = requestAnimationFrame(draw);
  }

  function refresh(snap = false) {
    clearTimeout(wake);
    stopRolling();
    if (document.hidden) return;
    const now = Date.now();
    const motion = canAnimate && !reduced.matches;
    // Predict the value just before the first whole second after minIntro.
    const opening = last === null && motion && departure - now > minIntro + 1000;
    const sample = opening ? now + minIntro : now;
    const total = Math.max(0, Math.ceil((departure - sample) / 1000));
    const boundary = departure - total * 1000;
    const elapsed = now - boundary;
    const parts = [Math.floor(total / 86400), Math.floor(total / 3600) % 24,
                   Math.floor(total / 60) % 60, total % 60];
    const text = parts.map(n => String(n).padStart(2, '0')).join(':');
    timer.setAttribute('aria-label', parts.map((n, i) =>
      n + ' ' + units[i][n === 1 ? 0 : 1]).join(', '));

    if (slots.length !== text.length) {
      timer.replaceChildren();
      slots = Array.from(text, makeSlot);
      if (opening) {
        const untilTick = boundary + 1000 - now;
        slots.forEach(({slot}, i) => reveal(slot, untilTick, i === slots.length - 1));
      }
    } else {
      const animate = motion && !snap && last === total + 1 && elapsed < duration;
      const start = performance.now() - elapsed;
      for (let i = text.length - 1; i >= 0; i--) {
        const cell = slots[i];
        if (snap) cell.slot.getAnimations?.().forEach(a => a.cancel());
        if (cell.char === text[i]) continue;
        cell.char = text[i];
        setGlyph(cell.back, cell.char);
        [cell.front, cell.back] = [cell.back, cell.front];
        if (animate) {
          cell.start = start + moving.length * stagger;
          moving.push(cell);
        } else settle(cell);
      }
      if (moving.length) frame = requestAnimationFrame(draw);
    }
    timer.dataset.time = text;
    last = total;
    if (total > 0) wake = setTimeout(refresh, Math.max(1, boundary + 1000 - Date.now()));
  }

  document.addEventListener('visibilitychange', () => refresh(true));
  window.addEventListener('pageshow', e => { if (e.persisted) refresh(true); });
  reduced.addEventListener('change', () => refresh(true));
  refresh();
})();
