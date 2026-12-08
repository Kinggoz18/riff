// One full-screen fragment shader on a WebGL canvas. Gradients drawn here are computed per pixel and lightly dithered with
// noise, so they stay smooth when the low-resolution canvas is stretched (canvas 2D's own gradient dithering shows as a grid).
// Returns null without WebGL; the scene then does not run and Home keeps its CSS gradient.
const VERTEX = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

/** Shared GLSL: a hash, value noise, four-octave fractal noise, and a per-pixel random value that changes about eight times a
 * second, used at a level too faint to see to break up banding. Visible film grain is a full-resolution CSS layer instead: noise
 * drawn on a stretched low-resolution canvas shows the canvas's pixel grid. */
export const NOISE = `float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
float fb(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return s;}
float grain(vec2 p,float t){return h(floor(p)+floor(t*8.)*vec2(17.31,41.77));}`;

export type Shader = { gl: WebGLRenderingContext; u: (name: string) => WebGLUniformLocation | null; size: (w: number, h: number) => void; frame: () => void; dispose: () => void };

export function shader(canvas: HTMLCanvasElement, fragment: string): Shader | null {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return null;
  const compile = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
  // High precision where the device has it: at medium precision the hash behind the grain shows a pattern.
  const head = "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n";
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, head + fragment));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const u = (name: string) => gl.getUniformLocation(prog, name);
  const res = u("r");
  return {
    gl, u,
    size(w, h) { gl.viewport(0, 0, w, h); gl.uniform2f(res, w, h); },
    frame() { gl.drawArrays(gl.TRIANGLES, 0, 3); },
    dispose() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}

export const rgb = (c: [number, number, number]) => c.map((v) => v / 255) as [number, number, number];
