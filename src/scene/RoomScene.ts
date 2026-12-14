import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CATALOG,
  CELL,
  footprint,
  GRID,
  ROOM,
  WALL_H,
  type Mood,
  type TextureSlot,
} from '@/features/editor/catalog';
import type { PlacedItem } from '@/features/editor/roomStore';
import { buildItem, makePhotoMaterial } from './itemMeshes';
import type { PerfPreset } from './perfPreset';
import type { PostFx } from './postFx';
import { floorPlanks, shaftFade, sunPatch, wallPlaster } from './proceduralTex';

export interface SceneState {
  items: PlacedItem[];
  wallColor: string;
  floorColor: string;
  mood: Mood;
  /** 슬롯별 사진 주소 (없으면 단색) */
  textureSrc: Partial<Record<TextureSlot, string>>;
  selectedId: string | null;
}

interface Callbacks {
  onSelect: (id: string | null) => void;
  /** 칸 좌표(소수). 반올림·범위 보정은 스토어가 한다 */
  onMove: (id: string, x: number, z: number) => void;
}

const ACCENT = '#f5b83d'; // 램프빛 노랑: 선택 전용
const TAP_SLOP = 6; // px: 이보다 덜 움직이면 탭
const AZ = { min: THREE.MathUtils.degToRad(12), max: THREE.MathUtils.degToRad(78) };
const POLAR = { min: THREE.MathUtils.degToRad(38), max: THREE.MathUtils.degToRad(68) };
const ZOOM = { min: 0.6, max: 1.25 };

/** 무드별 천창 빛 (브랜드 조명값은 씬 안에만 둔다) */
const MOOD_LIGHT: Record<
  Mood,
  {
    bg: string;
    sky: string;
    ground: string;
    hemi: number;
    /** 환경광(IBL) 세기: 반사·은은한 채움빛 */
    env: number;
    spot: string;
    spotI: number;
    spotPos: [number, number, number];
    glow: number;
    /** 후처리 블룸 세기 (고사양만, 0이면 후처리 안 함) */
    bloom: number;
    /** 창밖 하늘색 */
    window: string;
    /** 창문 빛줄기·바닥 햇빛 색과 세기 (0이면 안 보임) */
    sun: string;
    sunI: number;
  }
> = {
  morning: {
    bg: '#f3ede4',
    sky: '#fff8ec',
    ground: '#b9a38a',
    hemi: 0.5,
    env: 0.3,
    spot: '#ffe7b8',
    spotI: 60,
    spotPos: [0.4, 6.5, 0.6],
    glow: 0,
    bloom: 0,
    window: '#cfe6f5',
    sun: '#fff1d6',
    sunI: 0.5,
  },
  sunset: {
    bg: '#efd9c9',
    sky: '#ffd6b0',
    ground: '#8a6a5a',
    hemi: 0.4,
    env: 0.22,
    spot: '#ff9a5c',
    spotI: 70,
    spotPos: [3.2, 5, 2.4],
    glow: 0.25,
    bloom: 0, // 밝은 배경까지 임계값을 넘어 화면 전체가 뿌옇게 번져서 끔
    window: '#ffbf94',
    sun: '#ffa060',
    sunI: 0.55,
  },
  night: {
    bg: '#262a38',
    sky: '#6070a0',
    ground: '#272733',
    hemi: 0.3,
    env: 0.04,
    spot: '#a8b8ff',
    spotI: 22,
    spotPos: [0.4, 6.5, 0.6],
    glow: 1.1,
    bloom: 0.9,
    window: '#2f3a62',
    sun: '#8ea2ff',
    sunI: 0.2,
  },
};
/** 사진 반복 횟수: 정사각 사진이 벽(4m×2.6m)·바닥(4m×4m)에서 늘어나 보이지 않게 */
const WALL_REPEAT: [number, number] = [2, 1.3];
const FLOOR_REPEAT: [number, number] = [3, 3];
const H = ROOM / 2;
/** 디오라마 단면: 벽 두께, 바닥판 두께 (m) */
const WALL_T = 0.16;
const SLAB_H = 0.28;
/** 단면·마감 색 (브랜드 색은 씬 안 상수로만) */
const ROOM_COLOR = { slab: '#d8c8b2', cap: '#fbf7f1', trim: '#fffaf3' };
/** 창문 (왼쪽 벽, 가운데): 가로(z)·세로·중심 높이 */
const WIN = { w: 1.1, h: 1.0, y: 1.45 };
/** 화면에 반드시 들어와야 하는 점: 바닥판 아래 모서리 + 두 벽의 바깥 윗선 */
const FIT_POINTS = [
  new THREE.Vector3(-H - WALL_T, -SLAB_H, -H - WALL_T),
  new THREE.Vector3(H, -SLAB_H, -H - WALL_T),
  new THREE.Vector3(-H - WALL_T, -SLAB_H, H),
  new THREE.Vector3(H, -SLAB_H, H),
  new THREE.Vector3(-H - WALL_T, WALL_H, -H - WALL_T),
  new THREE.Vector3(H, WALL_H, -H - WALL_T),
  new THREE.Vector3(-H - WALL_T, WALL_H, H),
];
// 렌더마다 new 하지 않도록 재사용하는 벡터 (씬 규칙)
const CAM_TARGET = new THREE.Vector3(0, WALL_H * 0.32, 0);
const TMP_DIR = new THREE.Vector3();
const TMP_PROJ = new THREE.Vector3();

/**
 * 다락방 3D 씬 (React 밖에서 관리).
 * - 변화가 있을 때만 그린다 (상시 루프 없음 → 배터리·발열 절약)
 * - 카메라 거리는 화면 비율로 계산 → 어떤 폰에서도 방 전체가 보임
 */
export class RoomScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  // 좁은 화각 → 원근 왜곡이 줄어 미니어처(디오라마) 느낌. 거리는 placeCamera가 화각에 맞춰 계산
  private camera = new THREE.PerspectiveCamera(26, 1, 0.1, 80);
  private raycaster = new THREE.Raycaster();
  private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private floorMat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  private wallMat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  private windowMat = new THREE.MeshBasicMaterial({ toneMapped: false });
  /** 사진이 없을 때 벽·바닥에 까는 기본 무늬 */
  private floorTex = floorPlanks();
  private wallTex = wallPlaster();
  /** 창문 빛 (고사양에서만 생성) */
  private sunMats: THREE.MeshBasicMaterial[] = [];
  private post: PostFx | null = null;
  /** 배경색: 기본 렌더용 / 후처리용(톤매핑 보정) */
  private bg = new THREE.Color();
  private bgPost = new THREE.Color();
  private disposed = false;
  private itemsRoot = new THREE.Group();
  private itemObjs = new Map<string, { group: THREE.Group; key: string }>();
  private envMap: THREE.Texture;
  private hemi!: THREE.HemisphereLight;
  private sky!: THREE.SpotLight;
  private textures = new Map<string, THREE.Texture>();
  private loader = new THREE.TextureLoader();
  private photoMat: { src: string; mat: THREE.MeshStandardMaterial } | null = null;
  private selection: THREE.Group;
  private grid: THREE.GridHelper;
  private ro: ResizeObserver;
  private frame = 0;

  private az = THREE.MathUtils.degToRad(45);
  private polar = THREE.MathUtils.degToRad(55);
  private zoom = 1;
  private state: SceneState | null = null;

  private pointers = new Map<number, { x: number; y: number }>();
  private gesture:
    | { kind: 'none' }
    | { kind: 'drag'; id: string; offset: THREE.Vector3 }
    | { kind: 'orbit'; startX: number; startY: number; moved: boolean }
    | { kind: 'pinch'; startDist: number; startZoom: number } = { kind: 'none' };

  constructor(
    private host: HTMLElement,
    preset: PerfPreset,
    private cb: Callbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: preset.antialias, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, preset.maxDpr));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.VSMShadowMap;
    // ACES는 파스텔 색을 탁하게 눌러서, 원래 색을 지키는 Neutral 사용
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.style.display = 'block';
    host.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#f3ede4');
    // 환경광: 시작할 때 1회만 굽는다. 없으면 반사가 없어 재질이 납작하고 금속은 검게 보임
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new RoomEnvironment();
    this.envMap = pmrem.fromScene(envScene, 0.04).texture;
    envScene.dispose();
    pmrem.dispose();
    this.scene.environment = this.envMap;
    this.buildRoom(preset);
    this.scene.add(this.itemsRoot);

    this.selection = this.buildSelection();
    this.scene.add(this.selection);
    this.grid = new THREE.GridHelper(ROOM, GRID, ACCENT, '#bfae96');
    this.grid.position.y = 0.011;
    this.grid.visible = false;
    this.scene.add(this.grid);

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMoveEvt);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);

    if (preset.postFx) void this.loadPost();

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
  }

  // ---------- 공개 API ----------

  sync(state: SceneState) {
    this.state = state;
    this.applySurface(this.wallMat, state.wallColor, state.textureSrc.wall, WALL_REPEAT, this.wallTex);
    this.applySurface(this.floorMat, state.floorColor, state.textureSrc.floor, FLOOR_REPEAT, this.floorTex);
    this.applyMood(state.mood);
    const photo = this.fabricMaterial(state.textureSrc.fabric);
    const glow = MOOD_LIGHT[state.mood].glow;

    const alive = new Set<string>();
    for (const it of state.items) {
      alive.add(it.id);
      const usePhoto = it.useFabricPhoto && CATALOG[it.type].fabric && photo;
      const key = `${it.type}|${it.variant}|${it.material}|${it.color}|${usePhoto ? state.textureSrc.fabric : ''}|${glow}`;
      let obj = this.itemObjs.get(it.id);
      if (!obj || obj.key !== key) {
        if (obj) this.disposeGroup(obj.group);
        const group = buildItem({ ...it, photo: usePhoto ? photo : null });
        // 밤·노을 무드에서 전등 갓이 은은하게 빛남 (실제 광원 추가 없이 → 성능 부담 없음)
        group.traverse((o) => {
          if (o instanceof THREE.Mesh && o.userData.glow) {
            const m = o.material as THREE.MeshStandardMaterial;
            m.emissive.copy(m.color);
            m.emissiveIntensity = glow;
          }
        });
        group.userData.itemId = it.id;
        group.traverse((o) => (o.userData.itemId = it.id));
        this.itemsRoot.add(group);
        obj = { group, key };
        this.itemObjs.set(it.id, obj);
      }
      const { w, d } = footprint(it.type, it.rot);
      obj.group.position.set(-ROOM / 2 + (it.x + w / 2) * CELL, 0, -ROOM / 2 + (it.z + d / 2) * CELL);
      obj.group.rotation.y = (-it.rot * Math.PI) / 2;
    }
    for (const [id, obj] of this.itemObjs) {
      if (!alive.has(id)) {
        this.disposeGroup(obj.group);
        this.itemObjs.delete(id);
      }
    }

    const sel = state.items.find((i) => i.id === state.selectedId);
    this.selection.visible = !!sel;
    if (sel) {
      const { w, d } = footprint(sel.type, sel.rot);
      this.selection.scale.set(w * CELL, 1, d * CELL);
      this.selection.position.set(
        -ROOM / 2 + (sel.x + w / 2) * CELL,
        0.012,
        -ROOM / 2 + (sel.z + d / 2) * CELL,
      );
    }
    this.requestRender();
  }

  dispose() {
    this.disposed = true;
    this.post?.dispose();
    cancelAnimationFrame(this.frame);
    this.ro.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointermove', this.onMoveEvt);
    el.removeEventListener('pointerup', this.onUp);
    el.removeEventListener('pointercancel', this.onUp);
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => m.dispose());
      }
    });
    this.textures.forEach((t) => t.dispose());
    [this.floorTex, this.wallTex, ...this.sunMats.map((m) => m.map)].forEach((t) => t?.dispose());
    this.envMap.dispose();
    this.photoMat?.mat.dispose();
    this.renderer.dispose();
    el.remove();
  }

  /** 후처리 모듈은 고사양일 때만 따로 내려받는다 */
  private async loadPost() {
    try {
      const { createPostFx } = await import('./postFx');
      if (this.disposed) return;
      this.post = createPostFx(this.renderer, this.scene, this.camera);
      this.post.setSize(this.host.clientWidth, this.host.clientHeight);
      if (this.state) this.applyMood(this.state.mood);
      this.requestRender();
    } catch (e) {
      console.warn('[RoomScene] 후처리 로드 실패, 기본 렌더로 계속', e);
    }
  }

  // ---------- 장면 구성 ----------

  private buildRoom(preset: PerfPreset) {
    // 디오라마: 두꺼운 바닥판 위에 바닥 마감, 두께 있는 벽 + 윗면 단면 캡 → 잘라낸 방 모형처럼 보이게
    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      this.scene.add(m);
      return m;
    };
    const slabMat = new THREE.MeshStandardMaterial({ color: ROOM_COLOR.slab, roughness: 0.9 });
    const capMat = new THREE.MeshStandardMaterial({ color: ROOM_COLOR.cap, roughness: 0.8 });
    const trimMat = new THREE.MeshStandardMaterial({ color: ROOM_COLOR.trim, roughness: 0.6 });
    const outer = ROOM + WALL_T;
    const c = -WALL_T / 2; // 벽까지 포함한 바닥판의 중심 (벽은 -x, -z 쪽 바깥에 있음)
    box(outer, SLAB_H - 0.04, outer, slabMat, c, -0.04 - (SLAB_H - 0.04) / 2, c);
    box(ROOM, 0.04, ROOM, this.floorMat, 0, -0.02, 0);
    const wallH = WALL_H + 0.04;
    box(WALL_T, wallH, outer, this.wallMat, -H - WALL_T / 2, wallH / 2 - 0.04, c);
    box(ROOM, wallH, WALL_T, this.wallMat, 0, wallH / 2 - 0.04, -H - WALL_T / 2);
    box(WALL_T, 0.03, outer, capMat, -H - WALL_T / 2, WALL_H + 0.015, c);
    box(ROOM, 0.03, WALL_T, capMat, 0, WALL_H + 0.015, -H - WALL_T / 2);

    // 걸레받이·창틀은 같은 재질이라 한 메시로 합쳐 드로우콜 1번
    const part = (w: number, h: number, d: number, x: number, y: number, z: number) =>
      new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const F = 0.05; // 창틀 굵기
    const wx = -H + 0.02;
    const parts = [
      part(ROOM, 0.08, 0.02, 0, 0.04, -H + 0.01),
      part(0.02, 0.08, ROOM, -H + 0.01, 0.04, 0),
      part(0.04, F, WIN.w + F * 2, wx, WIN.y + WIN.h / 2 + F / 2, 0),
      part(0.04, F, WIN.w + F * 2, wx, WIN.y - WIN.h / 2 - F / 2, 0),
      part(0.04, WIN.h, F, wx, WIN.y, WIN.w / 2 + F / 2),
      part(0.04, WIN.h, F, wx, WIN.y, -WIN.w / 2 - F / 2),
      part(0.03, WIN.h, 0.03, wx, WIN.y, 0),
      part(0.03, 0.03, WIN.w, wx, WIN.y, 0),
      part(0.12, 0.035, WIN.w + 0.2, -H + 0.06, WIN.y - WIN.h / 2 - F - 0.0175, 0),
    ];
    const trim = new THREE.Mesh(mergeGeometries(parts), trimMat);
    parts.forEach((g) => g.dispose());
    trim.castShadow = trim.receiveShadow = true;
    this.scene.add(trim);

    // 창밖 하늘: 조명 계산 없는 단색 판 (무드에 따라 색만 바뀜)
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(WIN.w, WIN.h).rotateY(Math.PI / 2), this.windowMat);
    glass.position.set(-H + 0.003, WIN.y, 0);
    this.scene.add(glass);

    // 브랜드 시그니처: 천창 빛 (색·세기·위치는 무드에 따라 applyMood가 바꿈)
    this.hemi = new THREE.HemisphereLight('#fff8ec', '#b9a38a', 0.9);
    this.scene.add(this.hemi);
    const sky = new THREE.SpotLight('#ffe7b8', 60, 14, Math.PI / 5, 0.95, 1.4);
    this.sky = sky;
    sky.position.set(0.4, 6.5, 0.6);
    sky.target.position.set(0, 0, 0);
    sky.castShadow = true;
    sky.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    sky.shadow.radius = 6;
    sky.shadow.bias = -0.0005;
    this.scene.add(sky, sky.target);

    // 바닥 무늬는 비스듬히 보여서 이방성 필터가 없으면 멀리서 뭉개짐
    this.floorTex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    if (preset.volumetricLight) this.buildSunlight();
  }

  /**
   * 창문 햇빛: 창에서 바닥까지 이어지는 빛줄기 + 바닥에 떨어진 창 모양 빛.
   * 실제 광원·그림자 없이 반투명 판(가산 혼합)만 써서 렌더 비용이 거의 없음
   */
  private buildSunlight() {
    const k = 1.1; // 빛 기울기: 1m 내려올 때 방 안쪽(+x)으로 들어오는 거리
    const yT = WIN.y + WIN.h / 2;
    const yB = WIN.y - WIN.h / 2;
    const hw = WIN.w / 2;
    const floorY = 0.004;
    // gain: 빛줄기는 공간 전체에 겹쳐 보여서 바닥 햇빛보다 훨씬 옅게
    const mat = (map: THREE.Texture, gain: number) =>
      new THREE.MeshBasicMaterial({
        map,
        userData: { gain },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });

    // 빛줄기: 창 네 변 → 바닥 네 변을 잇는 면 4장 (v=0 창, v=1 바닥)
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const win = { t: (s: number) => v(-H + 0.01, yT, s * hw), b: (s: number) => v(-H + 0.01, yB, s * hw) };
    const flr = {
      t: (s: number) => v(-H + yT * k, floorY, s * hw),
      b: (s: number) => v(-H + yB * k, floorY, s * hw),
    };
    const quads: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [
      [win.t(-1), win.t(1), flr.t(1), flr.t(-1)],
      [win.b(-1), win.b(1), flr.b(1), flr.b(-1)],
      [win.t(1), win.b(1), flr.b(1), flr.t(1)],
      [win.t(-1), win.b(-1), flr.b(-1), flr.t(-1)],
    ];
    const pos: number[] = [];
    const uv: number[] = [];
    for (const [a, b, c, d] of quads) {
      for (const p of [a, b, c, a, c, d]) pos.push(p.x, p.y, p.z);
      uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
    }
    const shaftGeo = new THREE.BufferGeometry();
    shaftGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    shaftGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const shaft = new THREE.Mesh(shaftGeo, mat(shaftFade(), 0.45));

    const len = (yT - yB) * k;
    const patchGeo = new THREE.PlaneGeometry(len, WIN.w).rotateX(-Math.PI / 2);
    const patch = new THREE.Mesh(patchGeo, mat(sunPatch(), 1));
    patch.position.set(-H + yB * k + len / 2, floorY, 0);

    for (const m of [shaft, patch]) {
      m.raycast = () => {}; // 빛 판이 소품 탭을 가로채지 않게
      this.sunMats.push(m.material);
      this.scene.add(m);
    }
  }

  private applyMood(mood: Mood) {
    const m = MOOD_LIGHT[mood];
    this.bg.set(m.bg);
    this.bgPost.copy(this.post ? this.post.matchBackground(this.bg) : this.bg);
    this.hemi.color.set(m.sky);
    this.hemi.groundColor.set(m.ground);
    this.hemi.intensity = m.hemi;
    this.post?.setBloom(m.bloom);
    this.windowMat.color.set(m.window);
    for (const mat of this.sunMats) {
      mat.color.set(m.sun);
      mat.opacity = m.sunI * (mat.userData.gain as number);
    }
    this.scene.environmentIntensity = m.env;
    this.sky.color.set(m.spot);
    this.sky.intensity = m.spotI;
    this.sky.position.set(...m.spotPos);
  }

  /** 사진 텍스처 로드 (주소별 1회, 로드되면 다시 그림) */
  private texture(src: string) {
    let t = this.textures.get(src);
    if (!t) {
      t = this.loader.load(src, () => this.requestRender());
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      this.textures.set(src, t);
    }
    return t;
  }

  /** 벽·바닥: 사진이 있으면 사진(색은 흰색이어야 사진 색 그대로), 없으면 기본 무늬 × 고른 색 */
  private applySurface(
    mat: THREE.MeshStandardMaterial,
    color: string,
    src: string | undefined,
    repeat: [number, number],
    fallback: THREE.Texture,
  ) {
    const photo = src ? this.texture(src) : null;
    if (photo) photo.repeat.set(...repeat);
    const map = photo ?? fallback;
    if (mat.map !== map) {
      mat.map = map;
      mat.needsUpdate = true;
    }
    mat.color.set(photo ? '#ffffff' : color);
  }

  /** 패브릭 사진 재질: 사진이 바뀔 때만 새로 만들고 이전 것은 정리 */
  private fabricMaterial(src: string | undefined) {
    if (this.photoMat?.src === src) return this.photoMat?.mat ?? null;
    this.photoMat?.mat.dispose();
    this.photoMat = null;
    if (!src) return null;
    const mat = makePhotoMaterial(this.texture(src));
    mat.userData.shared = true; // 여러 소품이 함께 씀 → 소품 삭제 시 dispose 안 함
    this.photoMat = { src, mat };
    return mat;
  }

  private buildSelection() {
    const g = new THREE.Group();
    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.22, depthWrite: false }),
    );
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)),
      new THREE.LineBasicMaterial({ color: ACCENT }),
    );
    g.add(fill, edge);
    g.visible = false;
    return g;
  }

  private disposeGroup(group: THREE.Group) {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const m = o.material as THREE.Material;
        if (!m.userData.shared) m.dispose();
      }
    });
    group.removeFromParent();
  }

  // ---------- 카메라 / 렌더 ----------

  /**
   * 화면 비율 맞춤: 방의 실제 모서리(바닥 4점 + 벽 윗선 3점)가 화면 안(여백 8%)에 들어오는
   * 가장 가까운 거리를 이분 탐색. 세로로 긴 폰·폴드·태블릿 모두 방이 꽉 차게 보인다.
   */
  private placeCamera() {
    const dir = TMP_DIR.set(
      Math.sin(this.polar) * Math.sin(this.az),
      Math.cos(this.polar),
      Math.sin(this.polar) * Math.cos(this.az),
    );
    const put = (dist: number) => {
      this.camera.position.copy(CAM_TARGET).addScaledVector(dir, dist);
      this.camera.lookAt(CAM_TARGET);
      this.camera.updateMatrixWorld();
    };
    const fits = () =>
      FIT_POINTS.every((p) => {
        const v = TMP_PROJ.copy(p).project(this.camera);
        return Math.abs(v.x) <= 0.92 && Math.abs(v.y) <= 0.92;
      });

    let lo = 2;
    let hi = 40;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      put(mid);
      if (fits()) hi = mid;
      else lo = mid;
    }
    put(hi * this.zoom);
  }

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.post?.setSize(w, h);
    this.requestRender();
  }

  private requestRender() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.placeCamera();
      // 후처리는 손을 뗐을 때만: 드래그·회전 중엔 가벼운 기본 렌더로 끊김 방지
      const bg = this.scene.background as THREE.Color;
      // 블룸이 꺼진 무드(아침)엔 후처리가 할 일이 없으니 기본 렌더
      const bloomOn = !!this.state && MOOD_LIGHT[this.state.mood].bloom > 0;
      if (this.post && bloomOn && this.gesture.kind === 'none') {
        bg.copy(this.bgPost);
        this.post.render();
      } else {
        bg.copy(this.bg);
        this.renderer.render(this.scene, this.camera);
      }
    });
  }

  // ---------- 입력 ----------

  private ndc(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1,
    );
  }

  private floorPoint(e: PointerEvent) {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.floorPlane, p) ? p : null;
  }

  private pickItem(e: PointerEvent): string | null {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hit = this.raycaster.intersectObjects(this.itemsRoot.children, true)[0];
    return (hit?.object.userData.itemId as string | undefined) ?? null;
  }

  private onDown = (e: PointerEvent) => {
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      this.endDrag();
      this.gesture = { kind: 'pinch', startDist: Math.hypot(a.x - b.x, a.y - b.y), startZoom: this.zoom };
      return;
    }
    if (this.pointers.size > 2) return;

    const id = this.pickItem(e);
    const it = id && this.state?.items.find((i) => i.id === id);
    const p = this.floorPoint(e);
    if (it && p) {
      this.cb.onSelect(it.id);
      const obj = this.itemObjs.get(it.id)!;
      this.gesture = { kind: 'drag', id: it.id, offset: p.sub(obj.group.position).setY(0) };
      this.grid.visible = true;
      this.requestRender();
    } else {
      this.gesture = { kind: 'orbit', startX: e.clientX, startY: e.clientY, moved: false };
    }
  };

  private onMoveEvt = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = this.gesture;

    if (g.kind === 'pinch' && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      this.zoom = THREE.MathUtils.clamp((g.startZoom * g.startDist) / Math.max(dist, 1), ZOOM.min, ZOOM.max);
      this.requestRender();
    } else if (g.kind === 'drag' && this.state) {
      const p = this.floorPoint(e);
      const it = this.state.items.find((i) => i.id === g.id);
      if (!p || !it) return;
      p.sub(g.offset);
      const { w, d } = footprint(it.type, it.rot);
      this.cb.onMove(g.id, (p.x + ROOM / 2) / CELL - w / 2, (p.z + ROOM / 2) / CELL - d / 2);
    } else if (g.kind === 'orbit') {
      if (!g.moved && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) < TAP_SLOP) return;
      g.moved = true;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      this.az = THREE.MathUtils.clamp(this.az - dx * 0.006, AZ.min, AZ.max);
      this.polar = THREE.MathUtils.clamp(this.polar - dy * 0.004, POLAR.min, POLAR.max);
      this.requestRender();
    }
  };

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (g.kind === 'orbit' && !g.moved) this.cb.onSelect(null); // 빈 곳 탭 → 선택 해제
    if (this.pointers.size === 0) {
      this.endDrag();
      this.gesture = { kind: 'none' };
      if (this.post) this.requestRender(); // 멈춘 화면을 후처리 품질로 다시 그림
    }
  };

  private endDrag() {
    if (this.grid.visible) {
      this.grid.visible = false;
      this.requestRender();
    }
  }
}
