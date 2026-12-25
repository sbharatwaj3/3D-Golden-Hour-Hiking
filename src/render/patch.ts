import * as THREE from 'three';
import { SHARED_DECL, SKY_FN, WORLD_FN } from './glsl';
import { shared } from './uniforms';

export interface PatchOptions {
  /** Declarations for the vertex shader. */
  vertexDecl?: string;
  /** Changes `transformed` (and may read `position`). Runs in object space. */
  vertex?: string;
  /** Changes `objectNormal`. */
  vertexNormal?: string;
  fragmentDecl?: string;
  /** Changes `diffuseColor`, may discard. `vWPos` is the world position. */
  fragment?: string;
  /** Changes `normal` (view space). */
  fragmentNormal?: string;
  /** Changes `outgoingLight` after lighting. */
  fragmentLight?: string;
  /** Scoring buffer id: a GLSL float expression. */
  mask: string;
  /** Second scoring channel, e.g. how much of the pixel is trail. */
  maskExtra?: string;
  /** 0 to 1: light passing through thin leaves. */
  translucency?: number;
  uniforms?: Record<string, THREE.IUniform>;
  key: string;
}

const LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(
  'getDirectionalLightInfo( directionalLight, directLight );',
  'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= ghtVis;',
);

/** Gives a Lambert material the shared look: hill and cloud shadows, translucent leaves and the scoring buffer. */
export function patchLambert(material: THREE.MeshLambertMaterial, o: PatchOptions): THREE.MeshLambertMaterial {
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, o.uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${SHARED_DECL}\nvarying vec3 vWPos;\n${o.vertexDecl ?? ''}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${o.vertexNormal ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertex ?? ''}`)
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    const t = o.translucency ?? 0;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${SHARED_DECL}\nvarying vec3 vWPos;\n${SKY_FN}\n${WORLD_FN}\n${o.fragmentDecl ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${o.fragment ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${o.fragmentNormal ?? ''}\nfloat ghtVis = keyVisibility(vWPos);`)
      .replace('#include <lights_fragment_begin>', LIGHTS)
      .replace(
        '#include <envmap_fragment>',
        `${
          t > 0
            ? `{
          vec3 toEye = normalize(cameraPosition - vWPos);
          float back = pow(clamp(dot(-toEye, uKeyDir), 0.0, 1.0), 3.0) * 1.1 + 0.1;
          vec3 through = diffuseColor.rgb * vec3(1.15, 1.0, 0.45);
          outgoingLight += uKeyColor * ghtVis * through * back * ${(t * 0.3183).toFixed(4)};
        }`
            : ''
        }
        { vec3 cl = uCampLight.xyz - vWPos; float cd = dot(cl, cl);
          outgoingLight += diffuseColor.rgb * vec3(1.0, 0.45, 0.14) * uCampLight.w * uPre * (0.35 + 0.65 * max(0.0, dot(normal, normalize((viewMatrix * vec4(cl, 0.0)).xyz)))) / (0.7 + cd); }
        ${o.fragmentLight ?? ''}`,
      )
      .replace(
        '#include <dithering_fragment>',
        `if (uMask > 0.5) gl_FragColor = maskOutput(${o.mask}, ${o.maskExtra ?? '0.0'}, distance(cameraPosition, vWPos));`,
      );
  };
  material.customProgramCacheKey = () => `ght-${o.key}`;
  return material;
}

/** Depth-only twin of a patched material, so moved or cut-out shapes cast matching shadows. */
export function shadowMaterial(o: Pick<PatchOptions, 'vertexDecl' | 'vertex' | 'uniforms' | 'key'> & { fragmentDecl?: string; fragment?: string }): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, o.uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${SHARED_DECL}\n${o.vertexDecl ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertex ?? ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${SHARED_DECL}\n${o.fragmentDecl ?? ''}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${o.fragment ?? ''}`);
  };
  m.customProgramCacheKey = () => `ght-shadow-${o.key}`;
  return m;
}
