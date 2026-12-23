// WebGL for Home's backgrounds: a program on a canvas, and the usual case of one full-screen fragment shader. Gradients drawn here are computed per pixel and lightly dithered with
// noise, so they stay smooth when the canvas is stretched to the screen (canvas 2D's own gradient dithering shows as a grid).
// Returns null without WebGL; the scene then does not run and Home keeps its CSS gradient.
const VERTEX = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

/** Shared GLSL: a hash, value noise, four-octave fractal noise, and a per-pixel random value that changes about eight times a
 * second, used at a level too faint to see to break up banding. Visible film grain is a full-resolution CSS layer instead: noise
 * drawn on a stretched low-resolution canvas shows the canvas's pixel grid. */
export const NOISE = `float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
float fb(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return s;}
float grain(vec2 p,float t){return h(floor(p)+floor(t*8.)*vec2(17.31,41.77));}`;

/**
 * Shared GLSL that keeps quiet text over a scene readable. `lum` is relative luminance as WCAG measures it (the sRGB curve; a plain 2.2
 * power reads dark colours as up to a quarter too dark). `readable` eases premultiplied light (c, a) over bg off where it would move the
 * luminance past the limit: up toward it on a dark page (dir 1), down toward it on a light one (dir -1). p is a first guess at how
 * steeply the luminance grows with the light's strength (2.2 for light added to a dark page, about 1 for a tint over a pale one); one
 * correcting step then uses the steepness actually measured between the full light and that guess.
 */
export const READABLE = `float lum(vec3 c){return dot(pow((clamp(c,0.,1.)+.055)/1.055,vec3(2.4)),vec3(.2126,.7152,.0722));}
// A soft shoulder: unchanged up to 60% of the room, then easing toward the room and never past it.
float knee(float x,float room){float a=room*.6;return x<a?x:a+(room-a)*(1.-exp(-(x-a)/max(room-a,1e-4)));}
vec4 readable(vec3 c,float a,vec3 bg,float lb,float limit,float dir,float p){
  float room=max(0.,(limit-lb)*dir),moved=(lum(c+bg*(1.-a))-lb)*dir;
  if(moved<=room*.6)return vec4(c,a);
  float want=knee(moved,room),f=pow(want/moved,1./p);
  float m=max((lum(c*f+bg*(1.-a*f))-lb)*dir,1e-6);
  float q=clamp(log(m/moved)/log(min(f,.999)),.5,3.);
  f*=pow(want/m,1./q);
  return vec4(c*f,a*f);
}`;

export type Program = { gl: WebGLRenderingContext; u: (name: string) => WebGLUniformLocation | null; at: (name: string) => number; size: (w: number, h: number) => void; dispose: () => void };
export type Shader = Omit<Program, "at"> & { frame: () => void };

/** A WebGL context on the canvas running one program, which knows the canvas's size as `r`. Null without WebGL. */
export function build(canvas: HTMLCanvasElement, vertex: string, fragment: string): Program | null {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return null;
  const compile = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
  // High precision where the device has it: at medium precision the hash behind the grain shows a pattern.
  const head = "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n";
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vertex));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, head + fragment));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const u = (name: string) => gl.getUniformLocation(prog, name);
  const res = u("r");
  return {
    gl, u,
    at: (name) => gl.getAttribLocation(prog, name),
    size(w, h) { gl.viewport(0, 0, w, h); gl.uniform2f(res, w, h); },
    dispose() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}

/** A program whose fragment shader fills the whole canvas. */
export function shader(canvas: HTMLCanvasElement, fragment: string): Shader | null {
  const program = build(canvas, VERTEX, fragment);
  if (!program) return null;
  const { gl, u, at, size, dispose } = program;
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(at("p"));
  gl.vertexAttribPointer(at("p"), 2, gl.FLOAT, false, 0, 0);
  return { gl, u, size, frame() { gl.drawArrays(gl.TRIANGLES, 0, 3); }, dispose };
}

export const rgb = (c: [number, number, number]) => c.map((v) => v / 255) as [number, number, number];
