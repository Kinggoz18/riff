import { NOISE, READABLE, rgb, shader } from "./gl";
import { aimAt, follow, irisSize, lightLimit, opening, spring } from "./math";
import type { Backdrop, Input, SceneFactory } from "./runner";

// A camera's iris: nine overlapping metal blades that open around the composer and frame it, turning and breathing very slowly. The
// words sit in the opening, on the page's own background, and the light falls on the blades around them.
//
// It is lit the way a film set is, by two lights in the theme's own colours: a pink key, and a green kicker straight across from it.
// The key goes to where the pointer is, so each blade catches it at its own angle and the green swings to the other side; with no
// pointer it drifts round on its own. Pointing near the middle draws the blades in a little, as a lens stops down. On a light page the
// blades are pearl, with the two lights as tints and soft shadows between them.
//
// It fits the page it is on: the opening is sized and placed from the block of words itself (`irisSize`), so it holds a phone, a tablet
// and a wide screen alike, and glides wider when the composer grows. Everything is worked out per pixel from the distance to each
// blade's edge, so edges stay sharp at any size. However bright the light
// gets, quiet text over it keeps its contrast: in the page's column the shader eases the light off before the background passes the
// theme's own limit (`lightLimit`). Beside the column there is no text, and the light may go further.
const BLADES = 9;
/** Room kept either side of the words before the light may go further, in the page's pixels. */
const MARGIN = 20;

const FRAGMENT = `uniform vec2 r,ce;uniform vec4 k,li,bc;uniform vec3 hot,vt,tx,pc;
${NOISE}
${READABLE}
const float TURN=6.2831853/${BLADES}.;
// How far past blade i's edge a point is. An edge is a long arc, so the opening is a rounded polygon, as a real iris's is.
float past(vec2 p,float i){float a=k.z+TURN*i;vec2 m=vec2(cos(a),sin(a));float d=dot(p,vec2(-m.y,m.x));return dot(p,m)-k.y+d*d/(k.y*6.);}
void main(){
  float t=k.x,size=k.y;vec2 px=vec2(gl_FragCoord.x,r.y-gl_FragCoord.y),p=px-ce;
  // The blades lie in a ring, each over the one before it, so the blade seen here is the last one that reaches this point: past its
  // own edge (top), and still short of the next one's (next). gap is how far inside the opening the point is.
  float top=0.,next=0.,id=0.,gap=1e5,first=past(p,0.),here=first;
  for(int i=0;i<${BLADES};i++){float b=i==${BLADES - 1}?first:past(p,float(i)+1.);gap=min(gap,-here);if(here>0.&&b<=0.){top=here;next=-b;id=float(i);}here=b;}
  float cover=1.-smoothstep(-.7,.7,gap);
  float a=k.z+TURN*id;vec2 m=vec2(cos(a),sin(a));float along=dot(p,vec2(-m.y,m.x))/size,deep=top/size;
  // The two lights. Near the middle the key has no direction, so its pull fades there instead of spinning round.
  vec2 to=li.xy-ce;float toward=dot(m,to/max(length(to),size*.35));
  float key=smoothstep(-.35,1.,toward),kick=smoothstep(.25,1.,-toward);key*=key;
  float near=exp(-dot(px-li.xy,px-li.xy)/(li.z*li.z));
  // The metal: a bright rim, light rolling over the edge, a soft band of sheen across the brushed face, and the next blade's shadow.
  float rim=exp(-top/(size*.0032+.6))*smoothstep(0.,1.3,top),bevel=exp(-top/(size*.035)),roll=exp(-top/(size*.2));
  float swell=deep-.22-.16*along-.05*sin(t*.21+id*1.7),sheen=exp(-swell*swell*16.);
  float shade=exp(-next/(size*.11)),wide=exp(-next/(size*.42));
  float brush=.9+.2*n(vec2(top*1.1+id*31.,along*2.5)),body=(sheen*.55+roll*.3)*brush,lit=1.-.92*shade;
  vec3 pink=mix(hot,pc,.06+.22*sheen+.06*sin(id*2.1)),green=mix(vt,pc,.12);
  vec3 light=(pink*(key*(body*.62+bevel*.55)+near*.34*(.4+body))+green*kick*(body*.24+bevel*.42))*lit;
  light+=mix(pink,tx,.55)*rim*(key*1.15+near*.5)+green*rim*kick*.95+tx*rim*.1;
  light*=(1.-.35*wide)*cover;
  // The key spills over the rim into the opening.
  light+=hot*exp(-max(gap,0.)/(size*.1))*(1.-cover)*.1*pow(max(dot(normalize(p),to/max(length(to),1.))*.5+.5,0.),3.);
  // What quiet text sits on: the theme's background under Home's own gradient (.home-canvas in globals.css, kept in step with it).
  vec2 uv=px/r;
  vec3 bg=mix(mix(bc.rgb,vt,.06*max(0.,1.-length((uv-vec2(.76,.04))/vec2(.48,.42))/.72)),hot,.11*max(0.,1.-length((uv-vec2(.28,0.))/vec2(.56,.46))/.72));
  float lb=lum(bg),beside=smoothstep(li.w,li.w*1.3,abs(px.x-ce.x)),dz=(grain(gl_FragCoord.xy,t)-.5)*.007;
  if(k.w>.5){
    float most=max(light.r,max(light.g,light.b)),al=clamp(most*.62,0.,.92);
    vec3 hue=mix(light/max(most,1e-3),vec3(1.),.1);
    float shadow=cover*(.3*shade+.13*wide+.05*(1.-roll)),gleam=cover*(.55*sheen*(1.-shade)+.7*rim)*(1.-.6*key);
    float o=shadow+al*(1.-shadow);vec3 c=vec3(.36,.31,.46)*shadow+hue*al*(1.-shadow);
    c=c*(1.-gleam)+gleam;o=o*(1.-gleam)+gleam;
    gl_FragColor=readable(max(c+dz*o,0.),o,bg,lb,mix(bc.a,bc.a*.42,beside),-1.,1.);
  }else{
    vec3 steel=tx*(.028+.034*sheen*brush+.045*roll*(.4+.6*key))*lit*cover;
    vec3 c=max(light*.6+steel+dz,0.);
    // The blades are solid: they hide most of the page's gradient, and all but black out where they overlap.
    float solid=cover*(.55+.4*shade);
    gl_FragColor=readable(c,clamp(max(solid,max(c.r,max(c.g,c.b))),0.,1.),bg,lb,mix(bc.a,max(bc.a,.26),beside),1.,2.2);
    gl_FragColor.a=max(gl_FragColor.a,solid);
  }
}`;

/** How far the key goes toward a mouse, and toward a finger, from where it would be on its own. */
const PULL = 0.65, TOUCH_PULL = 0.4;
/** How far behind the pointer the key is, how slowly the blades draw in, and how slowly they fit themselves to words that changed (seconds; `follow`). */
const KEY_S = 1.5, STOP_S = 1.4, FIT_S = 0.5;
/** How far the blades turn as they open, and how far they turn in a second after that (radians): a drift, never a spin. */
const OPEN_TURN = 0.2, DRIFT = 0.006;

const start: SceneFactory = (canvas, palette) => {
  const s = shader(canvas, FRAGMENT);
  if (!s) return null;
  const { gl, u } = s;
  let light = palette.light;
  const theme = (p: typeof palette) => {
    for (const [name, colour] of [["hot", p.hot], ["vt", p.volt], ["tx", p.text], ["pc", p.peach]] as const) gl.uniform3fv(u(name), rgb(colour));
    gl.uniform4f(u("bc"), ...rgb(p.bg), lightLimit(p.muted, p.bg, p.light));
    light = p.light;
  };
  theme(palette);
  let w = 1, h = 1, size = 1, column = 1, placed = false, to = { x: 0, y: 0 };
  const middle = { x: spring(), y: spring() }, open = spring(), key = { x: spring(), y: spring() }, stop = spring();
  return {
    resize({ width, height, scale, words }) {
      // A new stage is fitted at once; words that only grew or moved on the same one are followed.
      const fx = width / w, fy = height / h, fresh = width !== w || height !== h;
      w = width; h = height; to = { x: words.x, y: words.y };
      size = irisSize(w, h, words.w, words.h); column = words.w / 2 + MARGIN * scale;
      if (placed && fresh) { key.x.x *= fx; key.y.x *= fy; middle.x.x = to.x; middle.y.x = to.y; open.x = size; middle.x.v = middle.y.v = open.v = 0; }
      s.size(w, h);
    },
    draw(t: number, { dt, pointer }: Input) {
      const turn = t * 0.05 + 3.95;
      const want = aimAt({ x: to.x + Math.cos(turn) * w * 0.46, y: to.y + Math.sin(turn) * h * 0.5 }, pointer, pointer?.touch ? TOUCH_PULL : PULL);
      if (!placed) { middle.x.x = to.x; middle.y.x = to.y; open.x = size; key.x.x = want.x; key.y.x = want.y; placed = true; }
      follow(middle.x, to.x, dt, FIT_S); follow(middle.y, to.y, dt, FIT_S); follow(open, size, dt, FIT_S);
      follow(key.x, want.x, dt, KEY_S); follow(key.y, want.y, dt, KEY_S);
      follow(stop, pointer ? Math.max(0, 1 - Math.hypot(pointer.x - to.x, pointer.y - to.y) / size) : 0, dt, STOP_S);
      const share = opening(t);
      gl.uniform2f(u("ce"), middle.x.x, middle.y.x);
      gl.uniform4f(u("k"), t, open.x * share * (1 + 0.014 * Math.sin(t * 0.25) - 0.02 * stop.x), 0.5 + t * DRIFT - ((1 - share) / (1 - opening(0))) * OPEN_TURN - 0.02 * stop.x, light ? 1 : 0);
      gl.uniform4f(u("li"), key.x.x, key.y.x, Math.hypot(w, h) * 0.13, column);
      s.frame();
    },
    // Sharp edges moving slowly show every missed frame as a step, so it is drawn as often as the screen can show.
    quick: () => true,
    theme,
    dispose: s.dispose,
  };
};

/** Fine metal edges: drawn at the screen's own resolution. */
export const iris: Backdrop = { start, sharp: true };
