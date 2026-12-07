/* Pointer state stays in CSS pixels. No layout reads or rendering in handlers. */
class InkPointer {
 constructor(reduced=false){this.reduced=reduced;this.x=0;this.y=0;this.targetX=0;this.targetY=0;this.strength=0;this.targetStrength=0;this.radius=120;this.dt=1/60;}
 move(x,y,type='mouse',width=1000){
  if(this.strength<.001){this.x=x;this.y=y;}
  this.targetX=x;this.targetY=y;this.targetStrength=1;
  this.radius=Math.max(65,Math.min(type==='touch'?120:150,width*(type==='touch'?.24:.12)));
 }
 clear(){this.targetStrength=0;}
 step(dt){
  // Share the same capped frame interval with the per-letter ink envelopes.
  this.dt=dt=Number.isFinite(dt)?Math.max(0,Math.min(dt,.05)):1/60;
  const follow=this.reduced?1:1-Math.exp(-dt*22),fade=this.reduced?1:1-Math.exp(-dt*(this.targetStrength?14:2));
  this.x+=(this.targetX-this.x)*follow;this.y+=(this.targetY-this.y)*follow;
  this.strength+=(this.targetStrength-this.strength)*fade;
  if(Math.abs(this.targetStrength-this.strength)<.001)this.strength=this.targetStrength;
 }
 get moving(){return Math.abs(this.targetStrength-this.strength)>.001||(this.strength>.001&&Math.hypot(this.targetX-this.x,this.targetY-this.y)>.1);}
}
