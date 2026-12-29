// The visible frame is the sole scroll snap target. Measure the position
// CSS actually gave it, including on first paint and history restoration.
export function screenEdges(win,doc,frame) {
  function center() {
    const page=doc.scrollingElement;
    if(page && Math.abs(page.scrollTop-frame.offsetTop)>.5) {
      page.scrollTop=frame.offsetTop;
    }
  }
  win.addEventListener('pageshow',center);
  doc.addEventListener('scrollend',center);
  center();
  return center;
}
