// 正交相机下的球面反射。用流动的法线改变内层材质，外层玻璃轮廓始终稳定。
const vertex = `
  attribute vec2 position;
  varying vec2 uv;
  void main() {
    uv = position;
    gl_Position = vec4(position, 0., 1.);
  }
`;

const fragment = `
  precision highp float;
  varying vec2 uv;
  uniform vec2 turn;
  uniform float time;

  mat2 rotate(float a) {
    float c = cos(a), s = sin(a);
    return mat2(c, s, -s, c);
  }
  float band(float x, float center, float width) {
    float v = (x - center) / width;
    return exp(-v*v);
  }

  // Studio environment: broad softboxes, blue horizon and narrow reflected strips.
  vec3 studio(vec3 r, vec3 p) {
    float y = r.y + .16 * r.x - .19 * r.z;
    vec3 ice = vec3(.62, .84, 1.);
    vec3 glass = vec3(.93, .97, 1.);
    vec3 cobalt = vec3(.065, .23, .85);
    vec3 col = mix(cobalt, ice, smoothstep(-.88, -.12, y));
    col = mix(col, glass, smoothstep(-.16, .16, y));
    col = mix(col, vec3(.26, .55, 1.), band(y, .52, .19));
    col = mix(col, vec3(.07, .20, .59), .92 * band(y, .675, .068));
    col = mix(col, ice, smoothstep(.72, .91, y));
    col += .54 * band(y, .79, .055) + .33 * band(y, -.39, .03);
    col += .67 * band(y, -.72, .065) * smoothstep(-.4, .6, r.x);
    col = mix(col, vec3(.99, .91, .88), .68 * band(r.x, -.66, .22) * smoothstep(.2, .85, r.z));
    col += vec3(.24, .10, .025) * band(y, -.29, .18) * (1. - p.x) * .5;
    return col;
  }

  void main() {
    float r2 = dot(uv, uv);
    if (r2 >= 1.) discard;
    vec3 p = vec3(uv, sqrt(1. - r2));
    vec3 q = p;
    q.xy = rotate(-.48 + .12 * sin(.23 * time)) * q.xy;
    q.xz = rotate(turn.x + .22 * sin(time * .31)) * q.xz;
    q.yz = rotate(turn.y + .14 * cos(time * .36)) * q.yz;
    float t = .43 * time;
    // Curving folds around a glass core. Normals flatten at grazing angles.
    float a = 3.35 * q.x + 2.4 * q.z + t;
    float b = 3.10 * q.y - 1.6 * q.z + .68 * sin(a) - t * .73;
    float c = 2.15 * q.z + 2.8 * q.x - 1.35 * q.y + .74 * sin(b) + t * .48;
    vec3 wave = vec3(.56 * cos(c) + .34 * sin(b), sin(a) - .52 * cos(b), .28 * sin(c));
    vec3 n = normalize(p + wave * (.37 + .045 * sin(t)) * p.z);
    vec3 reflection = reflect(vec3(0.,0.,-1.), n);
    vec3 color = studio(reflection, p);

    // A refracted second surface and a fine prismatic seam.
    float curve = q.y + .32 * sin(3. * q.x - t * .7 + .86 * q.z) + .11 * cos(c);
    vec3 inside = mix(vec3(.035, .19, .84), vec3(.23, .68, 1.), smoothstep(-.65, .19, curve));
    inside = mix(inside, vec3(.9, .99, 1.), smoothstep(.08, .54, curve));
    color = mix(color, inside, (.12 + .5 * band(curve, -.2, .32)) * p.z);
    color += vec3(.44, .58, .57) * band(curve, .16, .027) * p.z;
    color += vec3(.7, .38, .23) * band(curve, .19, .016) * p.z;
    color += .08 * pow(.5 + .5 * cos(curve * 160.), 5.) * band(curve, .31, .16);
    float rim = 1. - p.z;
    color = mix(color, vec3(.08, .35, .92), .63 * band(rim, .56, .12));
    color += .55 * band(rim, .68, .05) + .34 * band(rim, .84, .022);
    color = mix(color, vec3(.9, .97, 1.), smoothstep(.74, 1., rim));
    float shine = dot(p, normalize(vec3(-.43,.65,.69)));
    color += .75 * pow(max(0., shine), 34.) + .24 * pow(max(0., shine), 7.);
    gl_FragColor = vec4(color, 1.);
  }
`;

export function createCoreMaterial(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", { powerPreference: "low-power", antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  if (!program) return null;

  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) {
      gl.deleteProgram(program);
      return null;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const time = gl.getUniformLocation(program, "time");
  const turn = gl.getUniformLocation(program, "turn");

  return {
    draw(seconds: number, x: number, y: number) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(time, seconds);
      gl.uniform2f(turn, x, y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
  };
}
