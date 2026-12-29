// Safari can composite the page behind its translucent bars. Give it
// real page content on both sides of the visible window, as on /sorra.
export function screenEdges(win,doc) {
  const agent=win.navigator;
  const ua=agent?.userAgent || '';
  const ios=/iPhone|iPod|iPad/.test(ua) ||
    (agent?.platform==='MacIntel' && agent.maxTouchPoints>1);
  if(!ios) return ()=>null;
  const page=doc.documentElement;
  const tab=/Version\/\S+.*Safari\//.test(ua) && !agent.standalone &&
    win.matchMedia('(display-mode: browser)').matches;
  let overlap=0, extent=0;
  function center() {
    if(Math.abs(win.scrollY-overlap)>.5) win.scrollTo(0,overlap);
  }
  if(tab) {
    win.history.scrollRestoration='manual';
    win.addEventListener('scroll',center,{passive:true});
    win.addEventListener('pageshow',center);
  }

  return function measure() {
    const h=win.innerHeight;
    const upright=h>win.innerWidth;
    // Some iPhones report screen dimensions in portrait after rotation.
    const {width,height}=win.screen;
    const full=(upright?Math.max:Math.min)(width,height);
    const sceneHeight=Math.min(Math.max(full,h),h*1.4);
    if(!tab) {
      page.style.setProperty('--screen-height',sceneHeight+'px');
      return sceneHeight;
    }
    // A single backing surface survives toolbar collapse. Limit extra
    // drawing in a split-screen window and allow asymmetric top/bottom bars.
    const next=Math.min(Math.floor(h*1.62),Math.max(h,full)+(upright?112:64));
    // Keep an odd pixel in the scroll offset, never in the drawing buffer.
    // Resizing the buffer would discard a live drag as the bars move.
    const pad=(next-h)*.5;
    if(next!==extent || overlap!==pad) {
      extent=next;
      overlap=pad;
      page.style.setProperty('--extent',extent+'px');
      page.style.setProperty('--overlap',overlap+'px');
      page.classList.add('safari-tab');
      win.requestAnimationFrame(center);
    }
    center();
    return sceneHeight;
  };
}
