import { NOISE, rgb, shader } from "./gl";
import { aimAt, follow, lightLimit, spring, stir } from "./math";
import type { Input, SceneFactory } from "./runner";

// A projector beam: a wide cone of light from a lens up behind the top left, as from the back of a dark room, with slow haze drifting
// through it, streaks of light from the lens, a little projector flicker, dust lit only where it crosses the light, and fine film
// grain. On a light page it is warm sunlight instead: a shaft on a pale wall, with dust as warm specks. The dust moves on the CPU (a
// Brownian walk on a slow rising, swaying air current); the shader draws the light and the motes.
//
// It answers the pointer like a follow spot: the beam leans toward it, light pools around it, the haze near it turns as it moves, and
// dust it passes through is stirred. A finger does the same, more gently and only while it touches. With no pointer the beam sways a
// little on its own. However bright the light gets, quiet text over it keeps its contrast: the shader eases the light off before the
// background passes the theme's own limit (`lightLimit`). Only the sharp dust specks are drawn after that, too small to matter to reading.
const MAX = 40;
const FRAGMENT = `uniform vec2 r,o,ax,sp;uniform vec4 k,pg,bc;uniform vec3 hot,vt,tx,am,pc;uniform vec4 m[${MAX}];
${NOISE}
// Relative luminance as WCAG measures it (the sRGB curve; a plain 2.2 power reads dark colours as up to a quarter too dark).
float lum(vec3 c){return dot(pow((clamp(c,0.,1.)+.055)/1.055,vec3(2.4)),vec3(.2126,.7152,.0722));}
// A soft shoulder: unchanged up to 60% of the room, then easing toward the room and never past it.
float knee(float x,float room){float a=room*.6;return x<a?x:a+(room-a)*(1.-exp(-(x-a)/max(room-a,1e-4)));}
// Eases premultiplied light (c, a) over bg off where it would move the luminance past the limit: up toward it on a dark page (dir 1),
// down toward it on a light one (dir -1). p is a first guess at how steeply the luminance grows with the light's strength (2.2 for
// light added to a dark page, about 1 for a tint over a pale one); one correcting step then uses the steepness actually measured
// between the full light and that guess.
vec4 tame(vec3 c,float a,vec3 bg,float lb,float limit,float dir,float p){
  float room=max(0.,(limit-lb)*dir),moved=(lum(c+bg*(1.-a))-lb)*dir;
  if(moved<=room*.6)return vec4(c,a);
  float want=knee(moved,room),f=pow(want/moved,1./p);
  float m=max((lum(c*f+bg*(1.-a*f))-lb)*dir,1e-6);
  float q=clamp(log(m/moved)/log(min(f,.999)),.5,3.);
  f*=pow(want/m,1./q);
  return vec4(c*f,a*f);
}
void main(){
  float t=k.x,fl=k.y,cnt=k.z,lt=k.w;
  vec2 px=vec2(gl_FragCoord.x,r.y-gl_FragCoord.y);
  vec2 d=px-o;float along=dot(d,ax);float off=(d.x*ax.y-d.y*ax.x)/(max(along,1.)*sp.x);
  float reach=max(0.,1.-along/sp.y);
  // Flat across its middle and falling off quickly at its edges, so it reads as a beam rather than a glow.
  float o2=off*off*2.4;float cone=along>0.?exp(-o2*sqrt(o2))*smoothstep(0.,r.y*.25,along)*reach:0.;
  // The pointer: a soft pool of light around it, and the haze near it turned by how fast it moves.
  vec2 e=px-pg.xy;float rad=length(r)*.13;float near=exp(-dot(e,e)/(rad*rad));
  float tw=pg.w*near;vec2 q=pg.xy+mat2(cos(tw),sin(tw),-sin(tw),cos(tw))*e-o;
  float qa=dot(q,ax);float qo=(q.x*ax.y-q.y*ax.x)/(max(qa,1.)*sp.x);
  float haze=0.;
  for(int i=0;i<4;i++){float j=float(i);
    float c=.5*sin(t*.05+j*1.9);float wd=.26+.08*sin(t*.09+j);float z=(qo-c)/wd;
    haze+=(.5+.5*sin(t*.13+j*2.4))*exp(-z*z);}
  haze*=.2+.8*fb(vec2(qa*.003,qo*1.2)+vec2(t*.03,0.));
  // Streaks from the lens, as light through a dusty room: fixed to their angle, slowly shifting.
  float rays=.5+.5*fb(vec2(qo*8.,qa*.0006+t*.035));
  float pool=pg.z*near*(.5+.5*smoothstep(0.,.45,cone));
  float light=(cone*(.85+.75*haze)*rays+pool*.8)*fl;
  // Dust: sharp specks, and large faint out-of-focus discs (a negative weight). The discs are big enough to sit behind text, so they
  // count as light; the specks are too small to matter to reading and are drawn after the limit.
  float dust=0.,blur=0.;
  for(int i=0;i<${MAX};i++){if(float(i)>=cnt)break;vec4 s=m[i];vec2 g=px-s.xy;float v=exp(-dot(g,g)/(s.z*s.z));if(s.w<0.)blur-=s.w*v;else dust+=s.w*v;}
  float dz=(grain(gl_FragCoord.xy,t)-.5)*.006;
  // What quiet text really sits on, so the limit is measured against it: the theme's background under Home's own gradient, and the
  // film grain's faint light-grey veil over both (.home-canvas and .home-backdrop::after in globals.css, kept in step with them).
  vec2 uv=px/r;
  vec3 bg=mix(mix(bc.rgb,vt,.06*max(0.,1.-length((uv-vec2(.76,.04))/vec2(.48,.42))/.72)),hot,.11*max(0.,1.-length((uv-vec2(.28,0.))/vec2(.56,.46))/.72));
  bg=mix(bg,vec3(.74),.035);
  float lb=lum(bg);
  vec4 o4;
  if(lt>.5){
    // Light: a shaft of warm sun on a pale wall, golden at its heart and rosy at its edges, and dust as warm specks.
    float core=exp(-off*off*4.);
    vec3 sun=mix(mix(pc,am,.45),mix(pc,hot,.35),.55-.45*core),speck=mix(hot,pc,.45);
    float a=clamp(light*.55+dz,0.,1.),ab=clamp(blur*.6,0.,1.);
    o4=tame(sun*a*(1.-ab)+speck*ab,a+ab*(1.-a),bg,lb,bc.a,-1.,1.);
    float ad=clamp(dust*.6,0.,1.);
    o4=vec4(o4.rgb*(1.-ad)+speck*ad,o4.a+ad*(1.-o4.a));
  }else{
    float core=exp(-off*off*5.);
    vec3 speck=mix(tx,pc,.2),c=max(mix(hot,mix(tx,pc,.3),core*.3)*light*.47+speck*blur+dz,0.);
    o4=tame(c,clamp(max(c.r,max(c.g,c.b)),0.,1.),bg,lb,bc.a,1.,2.2);
    c=o4.rgb+speck*dust;
    o4=vec4(c,clamp(max(c.r,max(c.g,c.b)),0.,1.));
  }
  gl_FragColor=o4;
}`;

/** How far the beam leans toward a mouse, and toward a finger. */
const PULL = 0.62, TOUCH_PULL = 0.38;
/** How far behind the pointer the beam's aim, the pool of light, its fading in and out, and the turn of the haze lag (seconds; `follow`). */
const AIM_S = 0.6, POOL_S = 0.12, FADE_S = 0.4, TWIST_S = 0.5;

export const beam: SceneFactory = (canvas, palette, quality) => {
  const s = shader(canvas, FRAGMENT);
  if (!s) return null;
  const { gl, u } = s;
  const count = quality.lite ? 20 : MAX;
  let light = palette.light;
  const theme = (p: typeof palette) => {
    for (const [k, v] of [["hot", p.hot], ["vt", p.volt], ["tx", p.text], ["am", p.amber], ["pc", p.peach]] as const) gl.uniform3fv(u(k), rgb(v));
    gl.uniform4f(u("bc"), ...rgb(p.bg), lightLimit(p.muted, p.bg, p.light));
    light = p.light;
  };
  theme(palette);
  // How wide the beam opens and how far it carries. A tall phone screen gets a narrower beam that carries further, so it still reads as
  // a beam crossing the page rather than a wash over all of it.
  let spread = 0.46, reach = 1;
  let w = 1, h = 1, ox = 0, oy = 0, ax = 0, ay = 0, last = -1, placed = false;
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  type Mote = { x: number; y: number; vx: number; vy: number; r: number; tw: number; soft: boolean };
  const motes: Mote[] = [];
  const data = new Float32Array(MAX * 4);
  // The pointer's answer, eased: where the beam aims, where the pool of light is and how strong, and how far the haze is turned.
  const aim = { x: spring(), y: spring() }, pool = { x: spring(), y: spring(), on: spring() }, twist = spring();
  // How lit a point is: inside the cone, brightest on its axis and fading away from the lens, plus the pool around the pointer.
  const lit = (x: number, y: number) => {
    const diag = Math.hypot(w, h), rad = diag * 0.13, px = x - pool.x.x, py = y - pool.y.x;
    const near = pool.on.x * Math.exp(-(px * px + py * py) / (rad * rad));
    const dx = x - ox, dy = y - oy, along = dx * ax + dy * ay;
    if (along <= 0) return near * 0.5 * 0.8;
    const off = (dx * ay - dy * ax) / (along * spread), o2 = off * off * 2.4;
    const cone = Math.exp(-o2 * Math.sqrt(o2)) * Math.max(0, 1 - along / reach);
    return cone + near * (0.5 + 0.5 * Math.min(1, cone / 0.45)) * 0.8;
  };
  // Points the beam from the lens through (x, y). The lens drifts a little the same way, so the turn reads as depth, not a swing.
  const point = (x: number, y: number, restX: number) => {
    ox = w * 0.18 + (x - restX) * 0.16; oy = -h * 0.32;
    const len = Math.hypot(x - ox, y - oy) || 1;
    ax = (x - ox) / len; ay = (y - oy) / len;
    gl.uniform2f(u("o"), ox, oy);
    gl.uniform2f(u("ax"), ax, ay);
  };
  const draw = (t: number, { dt, pointer }: Input) => {
    // At rest the beam sways a little on its own, in scene time, so it stops with the scene and is one fixed pose for reduced motion.
    const rest = { x: w * (0.62 + 0.05 * Math.sin(t * 0.11) + 0.025 * Math.sin(t * 0.047 + 1)), y: h * 0.95 };
    const want = aimAt(rest, pointer, pointer?.touch ? TOUCH_PULL : PULL);
    if (!placed) { aim.x.x = want.x; aim.y.x = want.y; placed = true; }
    follow(aim.x, want.x, dt, AIM_S); follow(aim.y, want.y, dt, AIM_S);
    point(aim.x.x, aim.y.x, rest.x);
    // The pool follows the pointer closely and fades in and out where the pointer is; a finger's is softer.
    if (pointer) {
      if (pool.on.x < 0.01) { pool.x.x = pointer.x; pool.y.x = pointer.y; pool.x.v = pool.y.v = 0; }
      follow(pool.x, pointer.x, dt, POOL_S); follow(pool.y, pointer.y, dt, POOL_S);
    }
    follow(pool.on, pointer ? (pointer.touch ? 0.6 : 1) : 0, dt, FADE_S);
    const diag = Math.hypot(w, h);
    // Moving right turns the haze near the pointer one way, left the other; it unwinds when the pointer rests.
    follow(twist, pointer ? Math.max(-1, Math.min(1, pool.x.v / diag)) * 0.9 : 0, dt, TWIST_S);
    // The dust moves in scene time (24 steps a second), so it slows with the scene, and a redraw of the same moment moves nothing.
    const step = Math.min(3, Math.max(0, last < 0 ? 0 : (t - last) * 24));
    last = t;
    const flicker = 0.93 + 0.04 * Math.sin(t * 1.7) + 0.03 * Math.sin(t * 11.3);
    const scale = h / 750, damping = 0.97 ** step;
    const hand = { x: pool.x.x, y: pool.y.x, vx: (pool.x.v / 24) * pool.on.x, vy: (pool.y.v / 24) * pool.on.x };
    motes.forEach((m, i) => {
      if (step > 0) {
        m.vx = m.vx * damping + ((rand() - 0.5) * 0.03 * scale + Math.sin(t * 0.21 + m.y * 0.013) * 0.002 * scale) * step;
        m.vy = m.vy * damping + ((rand() - 0.5) * 0.03 * scale - 0.004 * scale) * step;
        stir(m, hand, diag * 0.11, 0.04 * Math.min(step, 1));
        m.x += m.vx * step; m.y += m.vy * step;
        if (m.y < -8) m.y = h + 8; if (m.y > h + 8) m.y = -8;
        if (m.x < -8) m.x = w + 8; if (m.x > w + 8) m.x = -8;
      }
      const glow = lit(m.x, m.y) * (0.6 + 0.4 * Math.sin(t * 1.1 + m.tw)) * flicker;
      // A sharp speck, or a large faint disc for dust near the lens, out of focus.
      data.set([m.x, m.y, (m.soft ? 3.5 + m.r * 3 : 0.7 + m.r * 0.7) * (h / 450), glow * (m.soft ? -0.14 : light ? 0.9 : 1.1)], i * 4);
    });
    gl.uniform4fv(u("m"), data);
    gl.uniform4f(u("k"), t, flicker, count, light ? 1 : 0);
    gl.uniform4f(u("pg"), pool.x.x, pool.y.x, pool.on.x, twist.x);
    s.frame();
  };
  return {
    resize(width, height) {
      // Everything is kept as a share of the canvas, so a resize neither jumps the beam nor bunches the dust.
      const fx = w > 1 ? width / w : 1, fy = h > 1 ? height / h : 1;
      w = width; h = height;
      s.size(w, h);
      spread = 0.46 * (0.7 + 0.3 * Math.min(1, w / h)); reach = Math.max(Math.hypot(w, h) * 1.15, h * 1.9);
      gl.uniform2f(u("sp"), spread, reach);
      aim.x.x *= fx; aim.y.x *= fy; pool.x.x *= fx; pool.y.x *= fy;
      for (const m of motes) { m.x *= fx; m.y *= fy; }
      if (!motes.length) for (let i = 0; i < count; i++) motes.push({ x: rand() * w, y: rand() * h, vx: 0, vy: 0, r: 0.5 + rand(), tw: rand() * 6.28, soft: rand() < 0.15 });
    },
    draw,
    theme,
    dispose: s.dispose,
  };
};
