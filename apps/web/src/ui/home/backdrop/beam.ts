import { NOISE, rgb, shader } from "./gl";
import type { SceneFactory } from "./runner";

// A projector beam: a wide, soft cone of light from a lens up behind the top-left, as from the back of a dark room, with slow haze
// drifting through it, a little projector flicker, dust lit only where it crosses the light, and fine film grain. On a light page
// it is soft sunlight instead: a warm shaft on a pale wall, with dust as faint warm specks. The dust moves
// on the CPU (a Brownian walk on a slow rising, swaying air current); the shader draws the light and the motes.
// Few motes, drifting slowly: enough to read as dust in a beam, never enough to pull the eye from the prompt.
const MAX = 28;
const FRAGMENT = `uniform vec2 r,o,ax;uniform float t,sp,fl,cnt,lt;uniform vec3 hot,tx,am,pc,mu;uniform vec4 m[${MAX}];
${NOISE}
void main(){
  vec2 px=vec2(gl_FragCoord.x,r.y-gl_FragCoord.y);
  vec2 d=px-o;float along=dot(d,ax);float side=d.x*ax.y-d.y*ax.x;
  float off=side/(max(along,1.)*sp);
  float reach=max(0.,1.-along/(length(r)*1.15));
  float cone=along>0.?exp(-off*off*2.4)*smoothstep(0.,r.y*.25,along)*reach:0.;
  float haze=0.;
  for(int i=0;i<4;i++){float k=float(i);
    float c=.5*sin(t*.05+k*1.9);float wd=.26+.08*sin(t*.09+k);
    haze+=(.5+.5*sin(t*.13+k*2.4))*exp(-pow((off-c)/wd,2.));}
  haze*=.3+.7*fb(vec2(along*.003,off*1.2)+vec2(t*.03,0.));
  float light=cone*(1.+.35*haze)*fl;
  vec3 col=mix(hot,tx,exp(-off*off*5.)*.45)*light*.19;
  float dust=0.;
  for(int i=0;i<${MAX};i++){if(float(i)>=cnt)break;vec4 q=m[i];vec2 e=px-q.xy;dust+=q.w*exp(-dot(e,e)/(q.z*q.z));}
  float dz=(grain(gl_FragCoord.xy,t)-.5)*.006;
  if(lt>.5){
    // Light: a shaft of warm sun on a pale wall, and dust that shows as faint warm specks.
    float a=clamp(light*.3+dz,0.,1.);
    vec3 c=mix(mix(pc,am,.35),hot,.16)*a;
    float ad=clamp(dust*.4,0.,1.);
    gl_FragColor=vec4(c*(1.-ad)+mu*ad,a+ad*(1.-a));
  }else{
    col+=tx*dust*.7+dz;
    gl_FragColor=vec4(max(col,0.),clamp(max(col.r,max(col.g,col.b)),0.,1.));
  }
}`;

export const beam: SceneFactory = (canvas, palette, quality) => {
  const s = shader(canvas, FRAGMENT);
  if (!s) return null;
  const { gl, u } = s;
  const count = quality.lite ? 16 : MAX;
  const theme = (p: typeof palette) => { for (const [k, v] of [["hot", p.hot], ["tx", p.text], ["am", p.amber], ["pc", p.peach], ["mu", p.muted]] as const) gl.uniform3fv(u(k), rgb(v)); gl.uniform1f(u("lt"), p.light ? 1 : 0); };
  theme(palette);
  gl.uniform1f(u("cnt"), count);
  const spread = 0.46;
  gl.uniform1f(u("sp"), spread);
  let w = 1, h = 1, ox = 0, oy = 0, ax = 0, ay = 0;
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  type Mote = { x: number; y: number; vx: number; vy: number; r: number; tw: number; soft: boolean };
  const motes: Mote[] = [];
  const data = new Float32Array(MAX * 4);
  // How lit a point is: inside the cone, brightest on its axis and fading away from the lens.
  const light = (x: number, y: number) => {
    const dx = x - ox, dy = y - oy, along = dx * ax + dy * ay;
    if (along <= 0) return 0;
    const off = (dx * ay - dy * ax) / (along * spread);
    return Math.exp(-off * off * 2.4) * Math.max(0, 1 - along / (Math.hypot(w, h) * 1.15));
  };
  return {
    resize(width, height) {
      w = width; h = height;
      s.size(w, h);
      ox = w * 0.18; oy = -h * 0.32;
      const tx = w * 0.62, ty = h * 0.95, len = Math.hypot(tx - ox, ty - oy);
      ax = (tx - ox) / len; ay = (ty - oy) / len;
      gl.uniform2f(u("o"), ox, oy);
      gl.uniform2f(u("ax"), ax, ay);
      if (!motes.length) for (let i = 0; i < count; i++) motes.push({ x: rand() * w, y: rand() * h, vx: 0, vy: 0, r: 0.5 + rand(), tw: rand() * 6.28, soft: rand() < 0.15 });
    },
    draw(t) {
      const flicker = 0.93 + 0.04 * Math.sin(t * 1.7) + 0.03 * Math.sin(t * 11.3);
      const step = h / 750;
      motes.forEach((m, i) => {
        m.vx = m.vx * 0.97 + (rand() - 0.5) * 0.03 * step + Math.sin(t * 0.21 + m.y * 0.013) * 0.002 * step;
        m.vy = m.vy * 0.97 + (rand() - 0.5) * 0.03 * step - 0.004 * step;
        m.x += m.vx; m.y += m.vy;
        if (m.y < -8) m.y = h + 8; if (m.y > h + 8) m.y = -8;
        if (m.x < -8) m.x = w + 8; if (m.x > w + 8) m.x = -8;
        const lit = light(m.x, m.y) * (0.6 + 0.4 * Math.sin(t * 1.1 + m.tw)) * flicker;
        // A sharp speck, or a large faint disc for dust near the lens, out of focus.
        data.set([m.x, m.y, (m.soft ? 3.5 + m.r * 3 : 0.55 + m.r * 0.6) * (h / 450), lit * (m.soft ? 0.12 : 0.9)], i * 4);
      });
      gl.uniform4fv(u("m"), data);
      gl.uniform1f(u("fl"), flicker);
      gl.uniform1f(u("t"), t);
      s.frame();
    },
    theme,
    dispose: s.dispose,
  };
};
