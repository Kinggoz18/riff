import { NOISE, READABLE, rgb, shader } from "./gl";
import { follow, lightLimit, spring } from "./math";
import type { Backdrop, Input, SceneFactory } from "./runner";

// A sheet of silk behind the page: long folds that gather and open as they drift, lit from the upper left, so their crests shine and
// their valleys fall away. Its colour turns along the cloth, from the theme's pink through peach to its green.
//
// It answers the pointer as cloth does: moving across it sends a ripple out from under the pointer, which dies away when it rests. The
// folds are sized by the narrower side of the screen, so a phone shows as many as a wide screen does. Behind the words it is quieter, and
// however bright it gets quiet text keeps its contrast (`lightLimit`); beside them the light may go further.
const FRAGMENT = `uniform vec2 r;uniform vec4 k,pg,wd,bc;uniform vec3 hot,vt,tx,pc;
${NOISE}
${READABLE}
mat2 turn(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
// The height of the cloth: a few long folds, each bent by slower ones, and the ripple under the pointer.
float cloth(vec2 p,float t){
  vec2 q=turn(.62)*p;
  q.y+=.42*sin(q.x*.9+t*.11)+.16*sin(q.x*2.1-t*.09+1.7);q.x+=.25*sin(q.y*1.7+t*.07);
  float a=q.y*4.4+1.3*sin(q.x*1.05+t*.1);
  // Folded cloth has rounded crests and tight valleys, not even waves.
  float y=1.1*pow(.5+.5*sin(a),.7)-.55+.2*sin(a*2.03+q.x*1.3+t*.05)+.07*sin(a*3.7-q.x*2.2-t*.08);
  vec2 e=p-pg.xy;return y+pg.z*.22*exp(-dot(e,e)*9.)*sin(length(e)*16.-t*4.);
}
void main(){
  float t=k.x;vec2 px=vec2(gl_FragCoord.x,r.y-gl_FragCoord.y),p=(px-r*.5)/k.y;
  float e=.004,y=cloth(p,t);
  vec3 up=normalize(vec3(-vec2(cloth(p+vec2(e,0.),t)-y,cloth(p+vec2(0.,e),t)-y)/e*.3,1.));
  vec3 from=normalize(vec3(-.55,-.65,.55)),half_=normalize(from+vec3(0.,0.,1.));
  float lit=max(dot(up,from),0.),facing=max(dot(up,half_),0.),shine=pow(facing,60.)+.35*pow(facing,14.),edge=pow(1.-up.z,2.);
  vec2 q=turn(.62)*p;float along=.5+.5*sin(q.x*1.5+q.y*1.2+t*.05);
  vec3 dye=mix(hot,mix(pc,vt,smoothstep(.62,1.,along)),smoothstep(.45,.95,along+.18*y));
  // Quieter behind the words, in full beside them and away above and below them.
  vec2 off=abs(px-wd.xy)/max(wd.zw,vec2(1.));float beside=smoothstep(1.,1.5,off.x),clear=max(beside,.6*smoothstep(1.1,2.4,off.y));
  float much=mix(.5,1.,clear)*(.16+.84*smoothstep(-.7,.1,y));
  float dz=(grain(gl_FragCoord.xy,t)-.5)*.008;
  // What quiet text sits on: the theme's background under Home's own gradient (.home-canvas in globals.css, kept in step with it).
  vec2 uv=px/r;
  vec3 bg=mix(mix(bc.rgb,vt,.06*max(0.,1.-length((uv-vec2(.76,.04))/vec2(.48,.42))/.72)),hot,.11*max(0.,1.-length((uv-vec2(.28,0.))/vec2(.56,.46))/.72));
  bg=mix(bg,vec3(.74),.035);
  float lb=lum(bg);
  if(k.w>.5){
    float a=clamp((.25+.45*(1.-lit)+edge*.5)*much+dz,0.,1.);vec3 tint=mix(dye,vec3(1.),clamp(.18+.75*shine,0.,1.));
    gl_FragColor=readable(tint*a,a,bg,lb,mix(bc.a,bc.a*.5,beside),-1.,1.);
  }else{
    vec3 c=max((dye*(.10+.95*lit*lit)+mix(dye,tx,.4)*shine*.55)*much+dz,0.);
    gl_FragColor=readable(c,clamp(max(c.r,max(c.g,c.b)),0.,1.),bg,lb,mix(bc.a,max(bc.a,.3),beside),1.,2.2);
  }
}`;

/** Where in its drift the cloth starts: a moment with a full, well spread set of folds. */
const FROM_S = 20;
/** How far behind the pointer the ripple is, and how slowly it grows and dies away (seconds; `follow`). */
const HAND_S = 0.25, RIPPLE_S = 0.5;

const start: SceneFactory = (canvas, palette) => {
  const s = shader(canvas, FRAGMENT);
  if (!s) return null;
  const { gl, u } = s;
  let light = palette.light, w = 1, h = 1, unit = 1;
  const theme = (p: typeof palette) => {
    for (const [name, colour] of [["hot", p.hot], ["vt", p.volt], ["tx", p.text], ["pc", p.peach]] as const) gl.uniform3fv(u(name), rgb(colour));
    gl.uniform4f(u("bc"), ...rgb(p.bg), lightLimit(p.muted, p.bg, p.light));
    light = p.light;
  };
  theme(palette);
  const hand = { x: spring(), y: spring() }, ripple = spring();
  return {
    resize({ width, height, scale, words }) {
      w = width; h = height; unit = Math.min(h, w * 1.1);
      s.size(w, h);
      gl.uniform4f(u("wd"), words.x, words.y, words.w / 2 + 20 * scale, words.h / 2 + 20 * scale);
    },
    draw(t: number, { dt, pointer }: Input) {
      if (pointer) {
        const x = (pointer.x - w / 2) / unit, y = (pointer.y - h / 2) / unit;
        // A pointer that arrives starts where it is, so the cloth does not ripple all the way across to it.
        if (ripple.x < 0.01) { hand.x.x = x; hand.y.x = y; hand.x.v = hand.y.v = 0; }
        follow(hand.x, x, dt, HAND_S); follow(hand.y, y, dt, HAND_S);
      }
      follow(ripple, pointer ? Math.min(1, Math.hypot(hand.x.v, hand.y.v) * 1.5) * (pointer.touch ? 0.6 : 1) : 0, dt, RIPPLE_S);
      gl.uniform4f(u("k"), t + FROM_S, unit, 0, light ? 1 : 0);
      gl.uniform4f(u("pg"), hand.x.x, hand.y.x, ripple.x, 0);
      s.frame();
    },
    theme,
    dispose: s.dispose,
  };
};

/** All soft folds: half the page's resolution is plenty. */
export const silk: Backdrop = { start, sharp: false };
