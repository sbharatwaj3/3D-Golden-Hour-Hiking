import * as THREE from 'three';

/** Uniforms every material shares. Changing a value here changes it for the whole scene. */
export const shared = {
  uTime: { value: 0 },
  uWind: { value: 0.3 },
  /** Scales real luminance (cd/m2) into a range half floats hold well. */
  uPre: { value: 1 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uKeyDir: { value: new THREE.Vector3(0, 1, 0) },
  uKeyColor: { value: new THREE.Color(1, 1, 1) },
  uAmbient: { value: new THREE.Color(1, 1, 1) },
  /** rgb: flat overcast radiance, a: how much it hides the clear sky. */
  uOvercast: { value: new THREE.Vector4(0, 0, 0, 0) },
  uSkyAir: { value: null as THREE.Texture | null },
  uSkyMie: { value: null as THREE.Texture | null },
  uHeightTex: { value: null as THREE.Texture | null },
  uShadowTex: { value: null as THREE.Texture | null },
  uNoiseTex: { value: null as THREE.Texture | null },
  uCloud: { value: 0.2 },
  uCloudShift: { value: new THREE.Vector2() },
  uSnowLine: { value: 600 },
  uFreshSnow: { value: 0 },
  uAutumn: { value: 0 },
  uBare: { value: 0 },
  uBloom: { value: 0 },
  uWetness: { value: 0 },
  /** 1 while drawing the scoring buffer, which stores what each pixel is and how far away. */
  uMask: { value: 0 },
  /** Fog density per metre, so water can mirror fog that is only added later. */
  uFogDensity: { value: 0 },
  uCampLight: { value: new THREE.Vector4(0, -999, 0, 0) },
};
export type SharedUniforms = typeof shared;
