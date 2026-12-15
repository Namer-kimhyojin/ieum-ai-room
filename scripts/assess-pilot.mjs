// Offline assessment only. Never print the input, even for parsing errors.
import { readFileSync, statSync } from 'node:fs';

import { assessPilot as assess } from '../shared/pilot.mjs';
const incomplete = (reason) => ({ status: 'unverified', reason });
function readAssessment() {
  try {
    if (process.argv.length !== 3) return incomplete('기록 사본 JSON 파일 하나를 지정하세요.');
    const file = process.argv[2];
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 1024 * 1024)
      return incomplete('1MiB 이내의 로컬 JSON 파일을 사용하세요.');
    return assess(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return incomplete('기록 사본을 읽을 수 없습니다. 로컬 파일과 JSON 형식을 확인하세요.');
  }
}
const result = readAssessment();
process.stdout.write(JSON.stringify({ ...result, automatic_enabled: false }) + '\n');
process.exitCode = { threshold_met: 0, below_threshold: 1, unverified: 2, stop: 3 }[result.status];
