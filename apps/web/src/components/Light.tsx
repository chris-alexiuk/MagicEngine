import { useEffect, useRef } from 'react';
import { GLASS, glassOf, reducedMotion, rgb, type RGB } from './glass';
import { Rose } from './Rose';

/**
 * The light on the table: a rose window's coloured light falling across dark flagstones, drawn by a small shader at a
 * third of the screen's size (light has no hard edges, so nothing is lost). It takes the colours of whoever's turn it
 * is, travels across the floor as the turn goes on, and burns red in combat. It sits behind the cards and never on
 * them. Without WebGL the stylesheet's own washes of the same colours stay in view.
 */
export interface LightProps {
  /** Whose colours the glass has. */
  colors: readonly string[];
  /** How far through the day (the turn) it is, 0 to 1: where the light falls. */
  sun: number;
  /** How much of combat's red is in it, 0 to 1. */
  heat?: number;
  /** How bright, 0 to about 1.5. */
  power?: number;
  /** Where the middle of the pool of light falls, in fractions of the screen. */
  at?: [number, number];
  /** How large it is: 1 fits the shorter side. */
  size?: number;
  /** Hold still: draw only when something changes. */
  still?: boolean;
  /** The window itself, with the day behind it, instead of its light on the floor. */
  pane?: boolean;
}

const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';

const FRAG = `
precision highp float;
uniform vec2 res;uniform float t;uniform vec3 pal[5];uniform float n;
uniform float sun,heat,power,size,win,lit;uniform vec2 at;
const float PI=3.14159265;
float h1(float x){return fract(sin(x*127.1)*43758.5453);}
float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){return vn(p)*.55+vn(p*2.03+7.)*.28+vn(p*4.1+3.)*.17;}
vec3 pane(float id){
 float k=floor(h1(id+.37)*n);vec3 c=pal[0];
 if(k>3.5)c=pal[4];else if(k>2.5)c=pal[3];else if(k>1.5)c=pal[2];else if(k>.5)c=pal[1];
 float v=h1(id*3.1+1.7);
 // A window is never one flat colour: some panes run pale, some deep.
 c=mix(c,vec3(1.,.95,.84),v>.8?.55:0.);
 c*=.5+.8*h1(id*1.9+4.);
 // Its panes light one after another as it comes up.
 float w=h1(id*2.3+9.);return c*smoothstep(w*.8,w*.8+.2,lit);
}
// One ring of panes between two radii: s is how soft the lead lines fall.
vec3 ring(float r,float a,float r0,float r1,float cnt,float off,float base,float s,float arch){
 float seg=2.*PI/cnt;float u=(a+off)/seg;float i=floor(u);float f=fract(u)-.5;
 float mid=abs(f)*seg*r;                       // distance along the arc from the pane's middle
 float half_=.5*seg*r;
 float top=r1-arch*(r1-r0)*pow(abs(f)*2.,2.);  // arched outer end
 float e=min(half_-mid,min(r-r0,top-r));
 return pane(base+mod(i,cnt))*smoothstep(-s*.25,s,e-.004);
}
vec3 disc(vec2 p,float R,float id,float s){return pane(id)*smoothstep(-s*.25,s,R-length(p));}
vec3 rose(vec2 p,float s,float spin){
 float r=length(p);float a=atan(p.y,p.x)+PI+spin;vec3 c=vec3(0.);
 c+=disc(p,.115,90.,s);
 c+=ring(r,a,.145,.44,12.,0.,0.,s,.34);
 c+=ring(r,a,.47,.60,24.,.1309,20.,s,.0);
 // a ring of roundels
 float seg=2.*PI/12.;float i=floor(a/seg);float am=(i+.5)*seg-spin-PI;
 c+=disc(p-.725*vec2(cos(am),sin(am)),.105,50.+mod(i,12.),s);
 float am2=i*seg-spin-PI;float am3=(i+1.)*seg-spin-PI;
 c+=disc(p-.80*vec2(cos(am2),sin(am2)),.052,70.+mod(i,12.),s)+disc(p-.80*vec2(cos(am3),sin(am3)),.052,70.+mod(i+1.,12.),s);
 c+=ring(r,a,.87,.985,36.,0.,100.,s,.0);
 return c;
}
// The window, seen from inside: clear edges, uneven glass, and the glow round it.
vec4 window_(vec2 uv){
 vec2 p=(uv-.5)*2.3;float r=length(p);
 float px=2.3/res.x;
 vec3 g=rose(p,.004+px,0.);
 float grain=.72+.5*fbm(p*7.+3.)+.16*vn(vec2(p.x*46.,p.y*9.));
 float day=1.32-.42*length(p-vec2(.12+.05*sin(t*.12),.28));
 vec3 near=rose(p,.10,0.);vec3 wide=rose(p*.985,.24,0.);
 vec3 c=g*grain*day*1.18+near*.26+wide*.16;
 c+=pow(max(g*day-.62,0.),vec3(1.5))*.8;
 float in_=1.-smoothstep(1.-px,1.+px,r);
 // Stone round the window catches a little of it.
 vec3 halo=(pal[0]*.4+pal[1]*.3+pal[2]*.3+.25)*exp(-7.*max(r-.97,0.))*.30*lit;
 vec3 col=mix(halo,c+vec3(.008,.011,.018),in_)*power;
 float al=mix(clamp(max(halo.r,max(halo.g,halo.b))*1.1,0.,1.)*(1.-smoothstep(1.05,1.15,r)),1.,in_);
 return vec4(min(col,vec3(1.))*mix(1.-smoothstep(1.05,1.15,r),1.,in_),al);
}
void main(){
 vec2 uv=gl_FragCoord.xy/res;float asp=res.x/res.y;
 if(win>.5){gl_FragColor=window_(uv);return;}
 vec2 q=(uv-vec2(at.x,1.-at.y))*vec2(asp,1.);
 // Flagstones: large courses, their joints, and the grain of the stone.
 vec2 fl=vec2(uv.x*asp,uv.y)*3.2;fl.x+=step(1.,mod(fl.y,2.))*.5;
 vec2 cell=floor(fl),ff=fract(fl);
 float joint=min(min(ff.x,1.-ff.x),min(ff.y,1.-ff.y));
 float slab=h2(cell);float grain=fbm(vec2(uv.x*asp,uv.y)*26.);
 float relief=(.80+.20*smoothstep(.0,.035,joint))*(.86+.22*slab)*(.74+.5*grain);
 vec3 stone=vec3(.062,.074,.100)*relief;
 // The light comes in low in the morning, stands high at noon and goes long again: it slides and stretches.
 float day=(sun-.5)*2.;
 vec2 p=q-vec2(day*.34*min(asp,1.4),.03-.05*day*day);
 p.x+=p.y*(.42*day);
 p/=size*(.60+.06*day*day);
 p.y*=1.12;
 // Old glass is uneven, so its light wavers.
 p+=.012*vec2(sin(p.y*7.+t*.35),cos(p.x*6.-t*.28));
 float spin=.02*sin(t*.05)+sun*.35;
 float far=smoothstep(.0,1.25,length(p));
 vec3 L=rose(p,.030+.045*far,spin)*.72+rose(p*1.012+.01,.11,spin)*.34;
 float shimmer=.88+.18*vn(p*3.+vec2(t*.10,-t*.07));
 vec3 ember=vec3(1.,.27,.12);
 float lum=dot(L,vec3(.35,.5,.15));
 L=mix(L,ember*lum*1.55,heat*.78);
 vec3 spill=(pal[0]*.6+pal[1]*.4)*.10*exp(-2.2*dot(p,p));
 spill=mix(spill,ember*.13*exp(-1.6*dot(p,p)),heat);
 vec3 col=stone+(L*.50*shimmer+spill)*relief*power;
 float v=smoothstep(1.25,.25,length((uv-.5)*vec2(1.05,1.15)));
 col*=.55+.45*v;
 col+=ember*heat*.055*(1.-v)*power;
 col+=(h2(gl_FragCoord.xy+fract(t))-.5)/255.*1.6;
 gl_FragColor=vec4(pow(max(col,0.),vec3(.92)),1.);
}`;

interface Now {
  pal: RGB[];
  sun: number;
  heat: number;
  power: number;
  size: number;
  at: [number, number];
  lit: number;
}

const targetOf = (p: LightProps): Now => {
  const own = glassOf(p.colors).map((c) => rgb(GLASS[c]!));
  // One colour still needs a window of several panes: the colour, paler and deeper.
  const shade = (c: RGB, k: number, w: number): RGB => [c[0] * k + w, c[1] * k + w, c[2] * k + w].map((x) => Math.min(1, x)) as RGB;
  const pal = Array.from({ length: 5 }, (_, i): RGB => {
    const c = own[i % own.length]!;
    return own.length > 1 && i < own.length ? c : shade(c, [1, 0.72, 1.05, 0.55, 0.9][i]!, [0, 0.02, 0.12, 0, 0.05][i]!);
  });
  return { pal, sun: p.sun, heat: p.heat ?? 0, power: p.power ?? 1, size: p.size ?? 1, at: p.at ?? [0.5, 0.5], lit: 1 };
};

export function Light(props: LightProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const goal = useRef<Now>(targetOf(props));
  const still = useRef(false);
  const pane = useRef(Boolean(props.pane));
  const wake = useRef<() => void>(() => {});
  goal.current = targetOf(props);
  still.current = Boolean(props.still) || reducedMotion();
  const key = JSON.stringify(goal.current) + String(still.current);
  useEffect(() => wake.current(), [key]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { antialias: false, alpha: pane.current, premultipliedAlpha: true, depth: false, powerPreference: 'low-power' });
    if (!gl) return;
    const build = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, build(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, build(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('MagicEngine: the light could not be drawn here.', gl.getProgramInfoLog(prog));
      return;
    }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(prog, 0, 'p');
    gl.vertexAttribPointer(gl.getAttribLocation(prog, 'p'), 2, gl.FLOAT, false, 0, 0);
    const at = (name: string) => gl.getUniformLocation(prog, name);
    const u = { res: at('res'), t: at('t'), pal: at('pal'), n: at('n'), sun: at('sun'), heat: at('heat'), power: at('power'), size: at('size'), at: at('at'), win: at('win'), lit: at('lit') };
    const now: Now = structuredClone(goal.current);
    if (pane.current && !still.current) now.lit = 0;
    let raf = 0;
    let last = 0;
    let clock = Math.random() * 100;
    let shown = false;
    const fit = () => {
      const scale = pane.current ? Math.min(window.devicePixelRatio || 1, 1.5) : 1 / 3;
      const w = Math.max(1, Math.round(canvas.clientWidth * scale));
      const h = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };
    const ease = (a: number, b: number, k: number) => (Math.abs(a - b) < 0.0015 ? b : a + (b - a) * k);
    const draw = (ms: number) => {
      raf = 0;
      if (document.hidden) return;
      const dt = Math.min(0.1, (ms - last) / 1000 || 0.016);
      // Twenty-five frames a second is plenty for light that drifts (fewer still for the window, once it's all lit).
      if (last && ms - last < (pane.current && now.lit === 1 ? 70 : 38)) {
        raf = requestAnimationFrame(draw);
        return;
      }
      const before = last || ms;
      last = ms;
      clock += dt;
      const g = goal.current;
      const k = still.current ? 1 : 1 - Math.exp(-dt * 2.6);
      now.sun = ease(now.sun, g.sun, k * 0.8);
      now.heat = ease(now.heat, g.heat, k);
      now.power = ease(now.power, g.power, k);
      now.size = ease(now.size, g.size, k);
      // (Straight up, not easing: the last pane should light as surely as the first.)
      now.lit = still.current ? 1 : Math.min(1, now.lit + Math.min(0.4, (ms - before) / 1000) / 1.7);
      now.at = [ease(now.at[0], g.at[0], k), ease(now.at[1], g.at[1], k)];
      now.pal = now.pal.map((c, i) => c.map((x, j) => ease(x, g.pal[i]![j]!, k)) as RGB);
      fit();
      gl.uniform2f(u.res, canvas.width, canvas.height);
      gl.uniform1f(u.t, clock);
      gl.uniform3fv(u.pal, new Float32Array(now.pal.flat()));
      gl.uniform1f(u.n, 5);
      gl.uniform1f(u.sun, now.sun);
      gl.uniform1f(u.heat, now.heat);
      gl.uniform1f(u.power, now.power);
      gl.uniform1f(u.size, now.size);
      gl.uniform2f(u.at, now.at[0], now.at[1]);
      gl.uniform1f(u.win, pane.current ? 1 : 0);
      gl.uniform1f(u.lit, now.lit);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!shown) {
        shown = true;
        canvas.classList.add('lit');
      }
      if (!still.current) raf = requestAnimationFrame(draw);
    };
    wake.current = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    wake.current();
    const onShow = () => wake.current();
    document.addEventListener('visibilitychange', onShow);
    const ro = new ResizeObserver(() => wake.current());
    ro.observe(canvas);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('visibilitychange', onShow);
    };
  }, []);

  return <canvas ref={ref} className={props.pane ? 'light window-light' : 'light'} aria-hidden="true" />;
}

/** The rose window itself, with the day behind it. Where the shader can't run, the drawn one stands in its place. */
export function Window({ colors, power = 1, className = '' }: { colors: readonly string[]; power?: number; className?: string }) {
  return (
    <div className={`window ${className}`} aria-hidden="true">
      <Rose detail="full" colors={colors} />
      <Light pane colors={colors} sun={0.5} power={power} />
    </div>
  );
}
