import {smooth} from './cloud.js';

export function framing(width, height, density, visibleWidth=width, visibleHeight=height) {
  const size = Math.min(visibleHeight * .545, visibleWidth * .552);
  return {
    scale: [2 * size / width, 2 * size / height],
    center: Math.min(.027, size / height * .057),
    pixelUnit: size / 456,
    grainScale: size / (456 * Math.sqrt(density))
  };
}

export function pose(yaw = 0, pitch = 0) {
  return {
    angle: Math.max(-.38, Math.min(.38, yaw)),
    tilt: .06 + Math.max(-.06, Math.min(.19, pitch))
  };
}

// These are coordinates in the seamless noise tile. Each layer has an
// independent speed. Wrapping the coordinates keeps long sessions precise.
export function uniforms(state) {
  const {angle,tilt,scale,grainScale,detail,elapsed,wake}=state;
  const portrait=smooth((scale[0]/scale[1]-.81)*1.48);
  return {
    flow:[elapsed*2.83%256,elapsed*1.93%256,elapsed*Math.PI%256,elapsed*Math.sqrt(17)%256],
    camera:[Math.cos(angle),Math.sin(angle),Math.cos(tilt),Math.sin(tilt)],
    viewport:[...scale,state.center,grainScale*Math.sqrt(3/(1+2*detail*detail))],
    framing:[portrait,detail,wake ? 1 : 0,0]
  };
}
