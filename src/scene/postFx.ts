import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * 후처리 (고사양 전용, 동적 import → 저사양 기기는 이 코드를 내려받지 않음).
 * AO(GTAO)는 시험해 봤으나 가구 테두리에 번짐 자국이 생기고 접지 그림자로 충분해서 뺐다
 */
export interface PostFx {
  render: () => void;
  setSize: (w: number, h: number) => void;
  /** 블룸 세기. 0이면 후처리 자체를 쓰지 않는 게 맞다 (RoomScene이 판단) */
  setBloom: (strength: number) => void;
  /** 후처리 후 화면에 원하는 배경색이 나오도록 보정한 색 (톤매핑 역산) */
  matchBackground: (color: THREE.Color) => THREE.Color;
  dispose: () => void;
}

/** Khronos PBR Neutral 톤매핑 (three의 NeutralToneMapping과 같은 식) */
function neutral(c: number[]) {
  const x = Math.min(...c);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  let v = c.map((n) => n - offset);
  const peak = Math.max(...v);
  const start = 0.76;
  if (peak < start) return v;
  const d = 1 - start;
  const newPeak = 1 - (d * d) / (peak + d - start);
  v = v.map((n) => (n * newPeak) / peak);
  const g = 1 - 1 / (0.15 * (peak - newPeak) + 1);
  return v.map((n) => n + (newPeak - n) * g);
}

/**
 * 기본 렌더는 배경(clear color)에 톤매핑을 안 하지만 후처리는 배경까지 톤매핑해서
 * 밤 배경이 거의 검게 눌림 → 톤매핑하면 원래 색이 되는 색을 반복 근사로 찾는다
 */
function inverseNeutral(color: THREE.Color) {
  const target = [color.r, color.g, color.b];
  let x = [...target];
  for (let i = 0; i < 40; i++) {
    const t = neutral(x);
    x = x.map((n, k) => Math.max(0, n + (target[k] ?? 0) - (t[k] ?? 0)));
  }
  const [r = 0, g = 0, b = 0] = x;
  return new THREE.Color(r, g, b);
}

/** 밤·노을 전등 번짐(블룸). 톤매핑·색공간 변환은 OutputPass가 맡음 */
export function createPostFx(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
): PostFx {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  // 후처리를 거치면 기본 안티에일리어싱이 사라져서 렌더 타깃에서 MSAA
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0, 0.5, 0.7);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  return {
    render: () => composer.render(),
    setSize: (w, h) => {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, h);
    },
    setBloom: (strength) => {
      bloom.strength = strength;
    },
    matchBackground: inverseNeutral,
    dispose: () => {
      bloom.dispose();
      composer.dispose();
    },
  };
}
