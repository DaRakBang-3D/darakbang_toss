import * as THREE from 'three';
import { CATALOG, CELL, type ItemType, type MaterialId, type Variant } from '@/features/editor/catalog';

// ---- 재질 (값만 바꾸는 프리셋 5종: 셰이더 종류가 늘지 않아 컴파일·드로우콜 부담이 적음) ----

/** 아주 작은 절차 생성 무늬. 앱 전체에서 1장씩만 만들어 공유 */
let woodTex: THREE.CanvasTexture | null = null;
let weaveTex: THREE.CanvasTexture | null = null;

function canvasTex(size: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  if (ctx) draw(ctx);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData.shared = true;
  return t;
}

function woodGrain() {
  woodTex ??= canvasTex(128, (c) => {
    c.fillStyle = '#fff';
    c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 18; i++) {
      c.strokeStyle = `rgba(120,80,40,${0.06 + (i % 3) * 0.03})`;
      c.lineWidth = 1 + (i % 4);
      c.beginPath();
      const y = (i * 128) / 18;
      c.moveTo(0, y);
      c.bezierCurveTo(40, y + 4, 88, y - 4, 128, y);
      c.stroke();
    }
  });
  return woodTex;
}

function weave() {
  weaveTex ??= canvasTex(32, (c) => {
    c.fillStyle = '#fff';
    c.fillRect(0, 0, 32, 32);
    c.fillStyle = 'rgba(0,0,0,0.06)';
    for (let i = 0; i < 32; i += 4) {
      c.fillRect(i, 0, 2, 32);
      c.fillRect(0, i, 32, 2);
    }
  });
  return weaveTex;
}

const PRESET: Record<MaterialId, { roughness: number; metalness: number }> = {
  matte: { roughness: 0.9, metalness: 0 },
  fabric: { roughness: 1, metalness: 0 },
  wood: { roughness: 0.7, metalness: 0 },
  glossy: { roughness: 0.18, metalness: 0 },
  metal: { roughness: 0.35, metalness: 0.85 },
};

export function makeMaterial(id: MaterialId, color: string) {
  const m = new THREE.MeshStandardMaterial({ color, ...PRESET[id] });
  if (id === 'wood') m.map = woodGrain();
  if (id === 'fabric') m.map = weave();
  return m;
}

/** 사용자 사진을 입힌 패브릭 재질. 색은 흰색이어야 사진 색이 그대로 나옴 */
export function makePhotoMaterial(map: THREE.Texture) {
  return new THREE.MeshStandardMaterial({ color: '#ffffff', map, roughness: 0.95 });
}

const shared = {
  wood: new THREE.MeshStandardMaterial({ color: '#c49a6c', roughness: 0.8 }),
  white: new THREE.MeshStandardMaterial({ color: '#f6f1ea', roughness: 0.9 }),
  dark: new THREE.MeshStandardMaterial({ color: '#4a4f5a', roughness: 0.6, metalness: 0.3 }),
};
/**
 * 접지 그림자: 소품 밑에 깔리는 부드러운 그림자 판. 실시간 그림자만으로는 가구가 떠 보여서 추가.
 * 캔버스 blur 필터는 구형 iOS 미지원이라 shadowBlur로 흐림
 */
const contactShadow = new THREE.MeshBasicMaterial({
  color: '#000',
  map: canvasTex(64, (c) => {
    c.shadowColor = '#000';
    c.shadowBlur = 9;
    c.shadowOffsetX = 64; // 사각형은 캔버스 밖에 그리고 그림자만 안쪽에 남김
    c.fillRect(16 - 64, 16, 32, 32);
  }),
  transparent: true,
  opacity: 0.8,
  depthWrite: false,
  toneMapped: false,
});
contactShadow.userData.shared = true;
// 여러 소품이 함께 쓰는 재질 → 소품 삭제 시 dispose 하지 않음
Object.values(shared).forEach((m) => (m.userData.shared = true));

// ---- 도형 ----

/** 둥근 모서리 상자 (토이·소프트 렌더 느낌) */
function rbox(w: number, h: number, d: number, r = 0.06) {
  const shape = new THREE.Shape();
  const x = -w / 2 + r;
  const y = -d / 2 + r;
  shape.moveTo(x, -d / 2);
  shape.lineTo(w / 2 - r, -d / 2);
  shape.quadraticCurveTo(w / 2, -d / 2, w / 2, y);
  shape.lineTo(w / 2, d / 2 - r);
  shape.quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2);
  shape.lineTo(x, d / 2);
  shape.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r);
  shape.lineTo(-w / 2, y);
  shape.quadraticCurveTo(-w / 2, -d / 2, x, -d / 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: h - r * 2,
    bevelEnabled: true,
    bevelThickness: r,
    bevelSize: r * 0.6,
    bevelSegments: 3,
    curveSegments: 4,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, r, 0);
  return geo;
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** 원기둥 부품 (다리·기둥·받침). 위·아래 반지름이 다르면 끝이 가늘어지는 다리 */
function cyl(
  rTop: number,
  rBottom: number,
  h: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  seg = 8,
) {
  return mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), mat, x, y, z);
}

const CORNERS = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const;

export interface ItemLook {
  type: ItemType;
  variant: Variant;
  material: MaterialId;
  color: string;
  /** 패브릭 부분에 입힐 사진 재질 (침대 이불·소파·매트) */
  photo?: THREE.Material | null;
}

/** 소품 그룹 생성. 원점 = 바닥 중심, 회전 0 기준 크기 w×d 칸 */
export function buildItem({ type, variant, material, color, photo }: ItemLook): THREE.Group {
  const g = new THREE.Group();
  const main = makeMaterial(material, color);
  const cloth = photo ?? main;
  const { w: cw, d: cd } = CATALOG[type];
  const w = cw * CELL - 0.06;
  const d = cd * CELL - 0.06;

  switch (type) {
    case 'bed': {
      for (const [x, z] of CORNERS)
        g.add(cyl(0.03, 0.025, 0.1, shared.dark, x * (w / 2 - 0.1), 0.05, z * (d / 2 - 0.1)));
      g.add(mesh(rbox(w, 0.2, d, 0.04), shared.wood, 0, 0.1, 0));
      g.add(mesh(rbox(w - 0.08, 0.2, d - 0.12, 0.07), shared.white, 0, 0.28, 0.03));
      // 이불은 매트리스보다 살짝 넓게 → 옆으로 흘러내린 느낌, 위쪽은 흰 시트를 접어 올린 띠
      g.add(mesh(rbox(w - 0.02, 0.07, d * 0.64, 0.035), cloth, 0, 0.44, d * 0.17));
      g.add(mesh(rbox(w - 0.03, 0.08, 0.12, 0.035), shared.white, 0, 0.45, -d * 0.15 + 0.05));
      for (const sx of [-1, 1])
        g.add(mesh(rbox(w * 0.38, 0.12, 0.3, 0.05), shared.white, sx * w * 0.22, 0.47, -d / 2 + 0.27));
      if (variant === 0) {
        g.add(mesh(rbox(w, 0.95, 0.08, 0.03), main, 0, 0, -d / 2 + 0.04));
        g.add(mesh(rbox(w - 0.16, 0.4, 0.04, 0.015), cloth, 0, 0.5, -d / 2 + 0.09));
      } else {
        // 반원판: 원기둥 절반(θ=π/2~3π/2)을 눕혀 위쪽 반원이 되게
        const geo = new THREE.CylinderGeometry(w / 2, w / 2, 0.08, 24, 1, false, Math.PI / 2, Math.PI);
        geo.rotateX(Math.PI / 2);
        g.add(mesh(geo, main, 0, 0.45, -d / 2 + 0.04), mesh(rbox(w, 0.45, 0.08), main, 0, 0, -d / 2 + 0.04));
      }
      break;
    }
    case 'lamp':
      g.add(cyl(0.13, 0.15, 0.04, shared.dark, 0, 0.02, 0, 20));
      g.add(cyl(0.035, 0.05, 0.04, shared.dark, 0, 0.06, 0, 12));
      if (variant === 0) {
        g.add(cyl(0.015, 0.015, 1.28, shared.dark, 0, 0.7, 0));
        g.add(mesh(new THREE.SphereGeometry(0.05, 12, 8), shared.white, 0, 1.32, 0));
        // 열린 갓 안쪽이 아래에서 보이므로 양면 (main은 갓에만 쓰여 다른 부품에 영향 없음)
        main.side = THREE.DoubleSide;
        const shade = mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.26, 20, 1, true), main, 0, 1.38, 0);
        shade.userData.glow = true;
        g.add(shade);
      } else {
        g.add(cyl(0.015, 0.015, 0.4, shared.dark, 0, 0.28, 0));
        g.add(cyl(0.05, 0.06, 0.05, shared.dark, 0, 0.495, 0, 12));
        const globe = mesh(new THREE.SphereGeometry(0.2, 20, 14), main, 0, 0.7, 0);
        globe.userData.glow = true;
        g.add(globe);
      }
      break;
    case 'desk':
      g.add(mesh(rbox(w, 0.045, d, 0.018), main, 0, 0.7, 0));
      if (variant === 0) {
        for (const [x, z] of CORNERS)
          g.add(cyl(0.022, 0.016, 0.7, shared.dark, x * (w / 2 - 0.06), 0.35, z * (d / 2 - 0.05)));
        g.add(mesh(rbox(w - 0.12, 0.07, 0.02, 0.008), main, 0, 0.62, -d / 2 + 0.05));
      } else {
        const cw = w * 0.36;
        const cx = w / 2 - cw / 2 - 0.01;
        g.add(mesh(rbox(cw, 0.68, d - 0.04, 0.02), main, cx, 0.02, 0));
        for (const y of [0.05, 0.37]) {
          g.add(mesh(rbox(cw - 0.04, 0.29, 0.02, 0.008), main, cx, y, (d - 0.04) / 2 + 0.005));
          g.add(mesh(rbox(0.08, 0.02, 0.02, 0.006), shared.dark, cx, y + 0.22, (d - 0.04) / 2 + 0.025));
        }
        for (const z of [-1, 1])
          g.add(cyl(0.022, 0.016, 0.7, shared.dark, -(w / 2 - 0.06), 0.35, z * (d / 2 - 0.05)));
      }
      break;
    case 'wardrobe':
      g.add(mesh(rbox(w - 0.06, 0.06, d - 0.06, 0.02), shared.dark));
      g.add(mesh(rbox(w, 1.84, d, 0.04), main, 0, 0.06, 0));
      g.add(mesh(rbox(0.012, 1.7, 0.012, 0.004), shared.dark, 0, 0.13, d / 2));
      for (const sx of [-1, 1])
        g.add(mesh(rbox(0.02, 0.22, 0.025, 0.008), shared.dark, sx * 0.05, 0.9, d / 2 + 0.01));
      if (variant === 0) g.add(mesh(rbox(w + 0.04, 0.04, d + 0.03, 0.015), main, 0, 1.88, 0));
      else {
        // 반원기둥을 앞뒤 방향으로 눕혀 지붕처럼 얹고 높이만 납작하게
        const geo = new THREE.CylinderGeometry(w / 2, w / 2, d, 24, 1, false, -Math.PI / 2, Math.PI);
        geo.rotateX(-Math.PI / 2);
        geo.scale(1, 0.35, 1);
        g.add(mesh(geo, main, 0, 1.9, 0));
      }
      break;
    case 'chair':
      if (variant === 0) {
        for (const [x, z] of CORNERS)
          g.add(cyl(0.022, 0.018, 0.42, shared.wood, x * w * 0.38, 0.21, z * d * 0.38));
        g.add(mesh(rbox(w * 0.92, 0.06, d * 0.92, 0.025), main, 0, 0.42, 0));
        // 등받이는 판 하나 대신 기둥 2개 + 가로대 → 뒤가 비쳐 보여 가벼운 인상
        for (const sx of [-1, 1]) g.add(cyl(0.018, 0.018, 0.42, shared.wood, sx * w * 0.36, 0.69, -d * 0.39));
        g.add(mesh(rbox(w * 0.86, 0.16, 0.04, 0.018), main, 0, 0.72, -d * 0.4));
      } else {
        const tilt = 0.15;
        for (let i = 0; i < 3; i++) {
          // 아래로 갈수록 바깥으로 벌어진 다리: 기울인 뒤 각도만큼 돌려 배치
          const a = (i * Math.PI * 2) / 3 + Math.PI / 2;
          const geo = new THREE.CylinderGeometry(0.018, 0.022, 0.46, 8);
          geo.rotateZ(tilt);
          geo.rotateY(-a);
          g.add(mesh(geo, shared.dark, Math.cos(a) * 0.12, 0.23, Math.sin(a) * 0.12));
        }
        const ring = new THREE.TorusGeometry(0.13, 0.01, 6, 24);
        ring.rotateX(Math.PI / 2);
        g.add(mesh(ring, shared.dark, 0, 0.16, 0));
        g.add(cyl(w * 0.42, w * 0.4, 0.07, main, 0, 0.47, 0, 24));
      }
      break;
    case 'sofa': {
      const armW = variant === 0 ? 0.2 : 0.28;
      const cw = (w - armW * 2) / 2;
      for (const [x, z] of CORNERS)
        g.add(cyl(0.025, 0.02, 0.08, shared.dark, x * (w / 2 - 0.1), 0.04, z * (d / 2 - 0.1)));
      g.add(mesh(rbox(w, 0.22, d, 0.05), cloth, 0, 0.08, 0));
      g.add(mesh(rbox(w, 0.5, 0.22, 0.06), cloth, 0, 0.3, -d / 2 + 0.11));
      // 방석 2개로 나눠 가운데 골이 생기게
      for (const sx of [-1, 1])
        g.add(mesh(rbox(cw - 0.02, 0.12, d - 0.26, 0.05), cloth, (sx * cw) / 2, 0.29, 0.1));
      for (const sx of [-1, 1]) {
        const ax = sx * (w / 2 - armW / 2);
        if (variant === 0) g.add(mesh(rbox(armW, 0.5, d, 0.05), cloth, ax, 0.08, 0));
        else {
          g.add(mesh(rbox(armW, 0.38, d, 0.05), cloth, ax, 0.08, 0));
          const arm = mesh(new THREE.CylinderGeometry(armW / 2, armW / 2, d, 16), cloth, ax, 0.46, 0);
          arm.rotation.x = Math.PI / 2;
          g.add(arm);
        }
      }
      break;
    }
    case 'rug': {
      const rug =
        variant === 0
          ? mesh(rbox(w, 0.02, d, 0.01), cloth)
          : mesh(
              new THREE.CylinderGeometry(Math.min(w, d) / 2, Math.min(w, d) / 2, 0.02, 48),
              cloth,
              0,
              0.01,
              0,
            );
      rug.castShadow = false;
      g.add(rug);
      break;
    }
    case 'drawer': {
      // 서랍 앞판을 본체보다 살짝 튀어나오게 → 같은 재질이어도 틈 그림자로 칸이 보임
      const front = (y: number, h: number) => {
        g.add(mesh(rbox(w - 0.08, h, 0.02, 0.008), main, 0, y, d / 2 + 0.005));
        g.add(mesh(rbox(w * 0.2, 0.025, 0.025, 0.008), shared.dark, 0, y + h / 2, d / 2 + 0.025));
      };
      if (variant === 0) {
        g.add(mesh(rbox(w - 0.06, 0.05, d - 0.06, 0.015), shared.dark));
        g.add(mesh(rbox(w, 0.86, d, 0.03), main, 0, 0.04, 0));
        for (const y of [0.08, 0.34, 0.6]) front(y, 0.24);
      } else {
        g.add(mesh(rbox(w, 0.5, d, 0.03), main, 0, 0.25, 0));
        for (const y of [0.29, 0.52]) front(y, 0.21);
        for (const [x, z] of CORNERS)
          g.add(cyl(0.022, 0.014, 0.25, shared.dark, x * w * 0.42, 0.125, z * d * 0.35));
      }
      break;
    }
  }
  if (type !== 'rug') {
    // 그림자 텍스처는 가운데 절반이 진한 영역 → 판을 바닥 면적의 약 2배로 깔면 가장자리부터 번짐
    const narrow = type === 'lamp' ? 0.3 : type === 'chair' && variant === 1 ? 0.4 : 0;
    const geo = new THREE.PlaneGeometry((narrow || w) * 1.9, (narrow || d) * 1.9);
    geo.rotateX(-Math.PI / 2);
    const blob = new THREE.Mesh(geo, contactShadow);
    blob.position.y = 0.003;
    blob.renderOrder = -1;
    // 판이 바닥 면적보다 넓어서, 옆을 탭해도 이 소품이 선택되지 않게 레이캐스트에서 제외
    blob.raycast = () => {};
    g.add(blob);
  }
  return g;
}
