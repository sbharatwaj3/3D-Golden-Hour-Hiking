/** Shader code shared by materials. Works with both three's built-in materials and raw ShaderMaterials. */

export const SHARED_DECL = /* glsl */ `
uniform float uTime, uWind, uPre, uCloud, uSnowLine, uFreshSnow, uAutumn, uBare, uBloom, uWetness, uMask, uFogDensity;
uniform vec2 uCloudShift;
uniform vec3 uSunDir, uKeyDir, uKeyColor, uAmbient;
uniform vec4 uOvercast, uCampLight;
uniform sampler2D uSkyAir, uSkyMie, uHeightTex, uShadowTex, uNoiseTex;
`;

export const SKY_FN = /* glsl */ `
float hgPhase(float c, float g) { float g2 = g * g; return 0.0796 * (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5); }
/** Clear or overcast sky brightness in a direction, without sun disc, clouds or stars. */
vec3 skyRadiance(vec3 dir) {
  float el = asin(clamp(dir.y, -1.0, 1.0)) * 57.29578;
  float v = sign(el) * sqrt(abs(el) / 90.0) * 0.5 + 0.5;
  float u = acos(clamp(dot(normalize(dir.xz + 1e-5), normalize(uSunDir.xz + 1e-5)), -1.0, 1.0)) / 3.14159265;
  vec2 uv = (vec2(u * 31.0, v * 47.0) + 0.5) / vec2(32.0, 48.0);
  float c = dot(dir, uSunDir);
  vec3 clear = texture2D(uSkyAir, uv).rgb + texture2D(uSkyMie, uv).rgb * (hgPhase(c, 0.72) * 0.75 + hgPhase(c, 0.93) * 0.05);
  return mix(clear, uOvercast.rgb * (0.75 + 0.45 * max(dir.y, 0.0)), uOvercast.a);
}
`;

export const WORLD_FN = /* glsl */ `
vec2 worldUv(vec2 p) { return ((p + 2048.0) / 8.0 + 0.5) / 513.0; }
/** 1 in light, 0 where a hill or a passing cloud stands before the sun or moon. */
float keyVisibility(vec3 p) {
  float h = texture2D(uShadowTex, worldUv(p.xz)).r;
  float hill = smoothstep(-1.0, 3.5, p.y - h);
  float cloud = texture2D(uNoiseTex, (p.xz + uKeyDir.xz / max(uKeyDir.y, 0.12) * 900.0) / 5200.0 + uCloudShift * 0.6).r;
  float cover = smoothstep(0.15, 0.5, uCloud) * (1.0 - uOvercast.a);
  return hill * mix(1.0, smoothstep(0.62, 0.44, cloud), cover * 0.75);
}
vec4 maskOutput(float id, float extra, float dist) {
  float d = clamp(log2(1.0 + dist) / 14.0, 0.0, 0.99998) * 255.0;
  return vec4(id / 255.0, extra, floor(d) / 255.0, fract(d));
}
`;

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
