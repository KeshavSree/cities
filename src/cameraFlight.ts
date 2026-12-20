import { MathUtils } from 'three';

/** Signed shortest rotation from the current azimuth to the destination. */
export function shortestOrbitDelta(from:number,to:number){
  return MathUtils.euclideanModulo(to-from+Math.PI,Math.PI*2)-Math.PI;
}

/** Interpolate orthographic scale multiplicatively across the flight. */
export function flightZoom(from:number,to:number,ease:number){
  return Math.exp(MathUtils.lerp(Math.log(from),Math.log(to),ease));
}

/** Shift the projected center halfway across the occupied desktop drawer. */
export function drawerScreenOffset(width:number,enabled:boolean){
  return enabled?Math.min(340,width*.45)/2:0;
}
