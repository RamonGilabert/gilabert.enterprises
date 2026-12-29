import {smooth} from './cloud.js?v=982764ad4bd5';

export function framing(width, height, density, visibleWidth=width, visibleHeight=height) {
  const size = Math.min(visibleHeight * .545, visibleWidth * .552);
  return {
    scale: [2 * size / width, 2 * size / height],
    // Locate the edges of the visible frame in particle coordinates.
    // Skip the extra light for the desktop's two-pixel overdraw.
    edgeScale: height>visibleHeight*1.08 ? 2*size/visibleHeight : 0,
    center: Math.min(.027, size / height * .057),
    pixelUnit: size / 456,
    grainScale: size / (456 * Math.sqrt(density))
  };
}

// A fixed viewpoint preserves depth without rotating the whole field.
const camera=Object.freeze([1,0,Math.cos(.06),Math.sin(.06)]);

// These are coordinates in the seamless noise tile. Each layer has an
// independent speed. Wrapping the coordinates keeps long sessions precise.
export function uniforms(state) {
  const {scale,grainScale,detail,elapsed,wake}=state;
  const portrait=smooth((scale[0]/scale[1]-.81)*1.48);
  return {
    flow:[elapsed*2.83%256,elapsed*1.93%256,elapsed*Math.PI%256,elapsed*Math.sqrt(17)%256],
    camera,
    viewport:[...scale,state.center,grainScale*Math.sqrt(3/(1+2*detail*detail))],
    framing:[portrait,detail,wake ? 1 : 0,state.edgeScale||0],
    wakeGrid:wake ? [wake.w,wake.h,1/wake.w,.5/wake.h] : [0,0,0,0]
  };
}
