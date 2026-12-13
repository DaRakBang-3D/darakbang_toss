// WebView 첫 로딩 보호: 청크별 gzip 크기가 한도를 넘으면 CI 실패
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

/** 청크 이름 접두사별 gzip 한도(KB). 나머지는 DEFAULT */
const LIMIT_KB = { three: 160, index: 90 };
const DEFAULT_KB = 30;

const dir = process.argv[2] ?? 'dist-web/assets';
let failed = false;
for (const file of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
  const kb = gzipSync(readFileSync(join(dir, file))).length / 1024;
  const prefix = file.split('-')[0] ?? '';
  const limit = LIMIT_KB[prefix] ?? DEFAULT_KB;
  const ok = kb <= limit;
  if (!ok) failed = true;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${file} ${kb.toFixed(1)}KB / ${limit}KB`);
}
process.exit(failed ? 1 : 0);
