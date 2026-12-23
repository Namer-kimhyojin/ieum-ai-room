// PC 연결 도구를 새로 빌드한 뒤 배포 목록(shared/connect-release.json)을 맞춘다.
//   node scripts/connect-release.mjs   → 버전·태그·SHA-256 갱신, 올릴 명령 안내(직접 올리지는 않음)
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const version = readFileSync('daemon/Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)[1];
const files = {};
for (const name of ['ieum-connect.exe', 'ieum-connect-tray.exe'])
  files[name] = createHash('sha256').update(readFileSync('daemon/target/release/' + name)).digest('hex');
const tag = 'pc-v' + version;
writeFileSync('shared/connect-release.json', JSON.stringify({ version, tag, files }, null, 2) + '\n');
console.log('gh release create ' + tag + ' ' + Object.keys(files).map((n) => 'daemon/target/release/' + n).join(' ') + ' --title "PC 연결 도구 ' + version + '"');
