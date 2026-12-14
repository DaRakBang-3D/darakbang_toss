import * as THREE from 'three';

/** 캔버스로 그린 작은 반복 텍스처 (이미지 파일 다운로드 없음 → 첫 로딩에 영향 없음) */
export function canvasTex(size: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  if (ctx) draw(ctx);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 시드 고정 난수: 열 때마다 무늬가 바뀌지 않게 */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/**
 * 마루 무늬 (흰 바탕 명암만 → 재질 색이 곱해져 사용자가 고른 바닥색이 그대로 살아남).
 * 한 장에 판자 8줄, 반복 2 → 4m 방에서 판자 폭 25cm
 */
export function floorPlanks() {
  const t = canvasTex(256, (c) => {
    const r = rng(7);
    const row = 32;
    c.fillStyle = '#fff';
    c.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += row) {
      const joint = Math.floor(r() * 256);
      for (const [x0, x1] of [
        [0, joint],
        [joint, 256],
      ] as const) {
        c.fillStyle = `rgba(90,60,30,${0.03 + r() * 0.07})`;
        c.fillRect(x0, y, x1 - x0, row);
      }
      c.strokeStyle = 'rgba(120,85,50,0.1)';
      c.lineWidth = 1;
      for (let i = 0; i < 3; i++) {
        const gy = y + 5 + r() * (row - 10);
        c.beginPath();
        c.moveTo(0, gy);
        c.bezierCurveTo(80, gy + r() * 4 - 2, 170, gy + r() * 4 - 2, 256, gy);
        c.stroke();
      }
      c.fillStyle = 'rgba(70,45,25,0.35)';
      c.fillRect(0, y, 256, 1.5);
      c.fillRect(joint, y, 1.5, row);
    }
  });
  t.repeat.set(2, 2);
  return t;
}

/** 벽: 아주 옅은 회벽 얼룩 (단색 벽이 CG처럼 매끈해 보이는 것 완화) */
export function wallPlaster() {
  const t = canvasTex(128, (c) => {
    const r = rng(11);
    c.fillStyle = '#fff';
    c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 900; i++) {
      c.fillStyle = `rgba(80,70,60,${r() * 0.03})`;
      c.fillRect(r() * 128, r() * 128, 1 + r() * 3, 1 + r() * 3);
    }
  });
  t.repeat.set(4, 3);
  return t;
}

/** 창문 빛줄기: 창(아래, v=0)에서 진하고 바닥(위, v=1)으로 갈수록 옅어짐, 좌우 가장자리도 흐리게 */
export function shaftFade() {
  const t = canvasTex(32, (c) => {
    const img = c.createImageData(32, 32);
    for (let y = 0; y < 32; y++)
      for (let x = 0; x < 32; x++) {
        const along = y / 31; // 캔버스 위 = 바닥 쪽 (flipY)
        const edge = Math.sin((x / 31) * Math.PI);
        const i = (y * 32 + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(255 * (0.15 + 0.85 * (1 - along)) * edge);
      }
    c.putImageData(img, 0, 0);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 바닥에 떨어진 창문 모양 햇빛: 가장자리 흐림 + 가운데 창살 십자 그림자 */
export function sunPatch() {
  const t = canvasTex(128, (c) => {
    c.shadowColor = '#fff';
    c.shadowBlur = 8;
    c.shadowOffsetX = 128; // 사각형은 밖에 그리고 흐린 그림자만 안쪽에 남김
    c.fillStyle = '#fff';
    c.fillRect(10 - 128, 10, 108, 108);
    c.shadowColor = 'transparent';
    c.globalCompositeOperation = 'destination-out';
    c.fillRect(62, 0, 4, 128);
    c.fillRect(0, 62, 128, 4);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
